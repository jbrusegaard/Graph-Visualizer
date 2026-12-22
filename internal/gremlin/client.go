package gremlin

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net/url"
	"sync"
	"time"

	gremlingo "github.com/apache/tinkerpop/gremlin-go/v3/driver"
)

// Config describes how to connect to a Gremlin Server.
type Config struct {
	URL                string
	TraversalSource    string // default "g"
	Username           string
	Password           string
	InsecureSkipVerify bool
	ConnectTimeout     time.Duration // default 10s
}

// SubmitResult is the outcome of one script submission.
type SubmitResult struct {
	Results   []any
	Truncated bool
}

// Submitter executes Gremlin scripts against a server.
type Submitter interface {
	Submit(ctx context.Context, script string, bindings map[string]any, timeout time.Duration, maxResults int) (SubmitResult, error)
}

// resultStream abstracts a gremlin-go ResultSet so collection logic can be
// tested without a live server.
type resultStream interface {
	One() (any, bool, error)
	Err() error
	Close()
}

type driverStream struct {
	rs gremlingo.ResultSet
}

func (s driverStream) One() (any, bool, error) {
	r, ok, err := s.rs.One()
	if err != nil || !ok {
		return nil, ok, err
	}
	return r.Data, true, nil
}

func (s driverStream) Err() error {
	return s.rs.GetError()
}

func (s driverStream) Close() {
	s.rs.Close()
}

var errClientClosed = errors.New("gremlin client is closed")

// Client wraps a gremlin-go remote connection.
type Client struct {
	source   string
	submitFn func(script string, opts gremlingo.RequestOptions) (resultStream, error)
	closeFn  func()

	mu        sync.Mutex
	closed    bool
	active    map[*trackedStream]struct{}
	closeOnce sync.Once
	closeDone chan struct{}
}

// trackedStream keeps a submitted stream registered until collection (or the
// background drain after truncation) reaches its terminal result.
type trackedStream struct {
	resultStream
	client *Client
	once   sync.Once
}

func (s *trackedStream) One() (any, bool, error) {
	v, ok, err := s.resultStream.One()
	if err != nil || !ok {
		s.release()
	}
	return v, ok, err
}

func (s *trackedStream) release() {
	s.once.Do(func() {
		s.client.mu.Lock()
		delete(s.client.active, s)
		s.client.mu.Unlock()
	})
}

// Conn is an open, probed connection: a Reader plus the underlying Client.
type Conn struct {
	*Reader
	client *Client
}

// Reader runs browse queries on top of a Submitter. Query methods live in
// queries.go.
type Reader struct {
	sub    Submitter
	source string
}

// NewReader builds a Reader for the given traversal source.
func NewReader(sub Submitter, source string) *Reader {
	if source == "" {
		source = "g"
	}
	return &Reader{sub: sub, source: source}
}

func newClient(source string, fn func(script string, opts gremlingo.RequestOptions) (resultStream, error), closeFn func()) *Client {
	return &Client{
		source:    source,
		submitFn:  fn,
		closeFn:   closeFn,
		active:    make(map[*trackedStream]struct{}),
		closeDone: make(chan struct{}),
	}
}

func newClientWithSubmitter(source string, fn func(script string, opts gremlingo.RequestOptions) (resultStream, error), closeFn func()) *Client {
	return newClient(source, fn, closeFn)
}

// Dial connects to a Gremlin Server, verifies script execution with a probe
// query and returns a ready Conn.
func Dial(ctx context.Context, cfg Config) (*Conn, error) {
	client, err := dialClient(cfg)
	if err != nil {
		return nil, err
	}
	if err := probe(ctx, client, client.source); err != nil {
		_ = client.Close()
		return nil, err
	}
	return &Conn{Reader: NewReader(client, client.source), client: client}, nil
}

func dialClient(cfg Config) (*Client, error) {
	u, err := url.Parse(cfg.URL)
	if err != nil {
		return nil, fmt.Errorf("invalid Gremlin URL %q: %w", cfg.URL, err)
	}
	if u.Scheme != "ws" && u.Scheme != "wss" {
		return nil, fmt.Errorf("unsupported URL scheme %q: use ws:// or wss://", u.Scheme)
	}
	source := cfg.TraversalSource
	if source == "" {
		source = "g"
	}
	connectTimeout := cfg.ConnectTimeout
	if connectTimeout <= 0 {
		connectTimeout = 10 * time.Second
	}
	drc, err := gremlingo.NewDriverRemoteConnection(cfg.URL, func(s *gremlingo.DriverRemoteConnectionSettings) {
		s.TraversalSource = source
		s.LogVerbosity = gremlingo.Error
		s.ConnectionTimeout = connectTimeout
		s.TlsConfig = &tls.Config{InsecureSkipVerify: cfg.InsecureSkipVerify} // #nosec G402 -- explicit dev-only opt-in
		if cfg.Username != "" {
			s.AuthInfo = &gremlingo.AuthInfo{Username: cfg.Username, Password: cfg.Password}
		}
	})
	if err != nil {
		return nil, err
	}
	return newClient(source, func(script string, opts gremlingo.RequestOptions) (resultStream, error) {
		rs, err := drc.SubmitWithOptions(script, opts)
		if err != nil {
			return nil, err
		}
		return driverStream{rs: rs}, nil
	}, func() { drc.Close() }), nil
}

// Close stops the underlying driver connection and then closes any result
// streams that are still active. The transport is closed first so the driver
// read loop has exited before result-set channels are closed.
func (c *Client) Close() error {
	if c == nil {
		return nil
	}
	c.closeOnce.Do(func() {
		c.mu.Lock()
		c.closed = true
		closeFn := c.closeFn
		c.mu.Unlock()

		if closeFn != nil {
			closeFn()
		}
		if c.closeDone != nil {
			close(c.closeDone)
		}

		c.mu.Lock()
		streams := make([]*trackedStream, 0, len(c.active))
		for stream := range c.active {
			streams = append(streams, stream)
		}
		c.mu.Unlock()

		for _, stream := range streams {
			stream.Close()
		}
	})
	return nil
}

// Close closes the connection owned by the Conn.
func (c *Conn) Close() error {
	if c == nil || c.client == nil {
		return nil
	}
	return c.client.Close()
}

// Submit runs script with the given bindings and server-side evaluation
// timeout. When maxResults > 0, at most maxResults results are returned and
// the rest are drained in the background.
func (c *Client) Submit(ctx context.Context, script string, bindings map[string]any, timeout time.Duration, maxResults int) (SubmitResult, error) {
	if err := ctx.Err(); err != nil {
		return SubmitResult{}, err
	}
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return SubmitResult{}, errClientClosed
	}
	c.mu.Unlock()

	builder := new(gremlingo.RequestOptionsBuilder)
	if len(bindings) > 0 {
		builder.SetBindings(bindings)
	}
	if timeout > 0 {
		builder.SetEvaluationTimeout(int(timeout.Milliseconds()))
	}
	stream, err := c.submitFn(script, builder.Create())
	if err != nil {
		return SubmitResult{}, err
	}

	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		if c.closeDone != nil {
			<-c.closeDone
		}
		stream.Close()
		return SubmitResult{}, errClientClosed
	}
	tracked := &trackedStream{resultStream: stream, client: c}
	c.active[tracked] = struct{}{}
	c.mu.Unlock()

	type outcome struct {
		res SubmitResult
		err error
	}
	done := make(chan outcome, 1)
	go func() {
		res, err := collect(tracked, maxResults)
		done <- outcome{res: res, err: err}
	}()
	select {
	case <-ctx.Done():
		return SubmitResult{}, ctx.Err()
	case o := <-done:
		return o.res, o.err
	}
}

func collect(stream resultStream, maxResults int) (SubmitResult, error) {
	var results []any
	for {
		v, ok, err := stream.One()
		if err != nil {
			return SubmitResult{}, err
		}
		if !ok {
			break
		}
		results = append(results, v)
		if maxResults > 0 && len(results) == maxResults+1 {
			go drain(stream)
			return SubmitResult{Results: results[:maxResults], Truncated: true}, nil
		}
	}
	if err := stream.Err(); err != nil {
		return SubmitResult{}, err
	}
	return SubmitResult{Results: results, Truncated: false}, nil
}

// drain consumes the rest of a truncated result stream so the driver
// connection is released. Collection never closes a result stream mid-stream:
// Client.Close closes active streams only after stopping the driver transport.
func drain(stream resultStream) {
	for {
		_, ok, err := stream.One()
		if err != nil || !ok {
			return
		}
	}
}

func probe(ctx context.Context, sub Submitter, source string) error {
	res, err := sub.Submit(ctx, source+".inject(1)", nil, 5*time.Second, 0)
	if err != nil {
		return err
	}
	if len(res.Results) == 0 {
		return errors.New("server returned no result for probe query (authentication may be required)")
	}
	return nil
}
