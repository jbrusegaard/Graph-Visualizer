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

// Client wraps a gremlin-go remote connection.
type Client struct {
	source   string
	submitFn func(script string, opts gremlingo.RequestOptions) (resultStream, error)
	closeFn  func()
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

	mu         sync.Mutex
	vertexKeys []string
	edgeKeys   []string
}

// NewReader builds a Reader for the given traversal source.
func NewReader(sub Submitter, source string) *Reader {
	if source == "" {
		source = "g"
	}
	return &Reader{sub: sub, source: source}
}

func newClientWithSubmitter(source string, fn func(script string, opts gremlingo.RequestOptions) (resultStream, error), closeFn func()) *Client {
	return &Client{source: source, submitFn: fn, closeFn: closeFn}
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
	return &Client{
		source: source,
		submitFn: func(script string, opts gremlingo.RequestOptions) (resultStream, error) {
			rs, err := drc.SubmitWithOptions(script, opts)
			if err != nil {
				return nil, err
			}
			return driverStream{rs: rs}, nil
		},
		closeFn: func() { drc.Close() },
	}, nil
}

// Close closes the underlying driver connection.
func (c *Client) Close() error {
	if c != nil && c.closeFn != nil {
		c.closeFn()
	}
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
	type outcome struct {
		res SubmitResult
		err error
	}
	done := make(chan outcome, 1)
	go func() {
		res, err := collect(stream, maxResults)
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
// connection is released. We never call ResultSet.Close() mid-stream: the
// driver may be sending into the channel concurrently.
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
