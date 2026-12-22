package gremlin

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	gremlingo "github.com/apache/tinkerpop/gremlin-go/v3/driver"
)

type fakeStream struct {
	mu      sync.Mutex
	items   []any
	pos     int
	err     error
	errAt   int
	block   chan struct{}
	drained chan struct{}
	closed  bool
}

func newFakeStream(items ...any) *fakeStream {
	return &fakeStream{items: items, drained: make(chan struct{})}
}

func (s *fakeStream) One() (any, bool, error) {
	if s.block != nil {
		<-s.block
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil && s.errAt > 0 && s.pos == s.errAt {
		s.markDrainedLocked()
		return nil, false, s.err
	}
	if s.pos >= len(s.items) {
		s.markDrainedLocked()
		return nil, false, nil
	}
	v := s.items[s.pos]
	s.pos++
	return v, true, nil
}

func (s *fakeStream) Err() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.err
}

func (s *fakeStream) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.markDrainedLocked()
}

func (s *fakeStream) markDrainedLocked() {
	if !s.closed {
		s.closed = true
		close(s.drained)
	}
}

func TestCollectReadsAllResults(t *testing.T) {
	got, err := collect(newFakeStream("a", "b"), 0)
	if err != nil {
		t.Fatalf("err = %v", err)
	}
	if len(got.Results) != 2 || got.Results[0] != "a" || got.Results[1] != "b" || got.Truncated {
		t.Fatalf("got %+v", got)
	}
}

func TestCollectPropagatesStreamError(t *testing.T) {
	s := newFakeStream("a", "b")
	s.err = errors.New("boom")
	s.errAt = 1
	_, err := collect(s, 0)
	if err == nil || err.Error() != "boom" {
		t.Fatalf("err = %v", err)
	}
}

func TestCollectTruncatesAndDrains(t *testing.T) {
	s := newFakeStream("a", "b", "c", "d", "e")
	got, err := collect(s, 3)
	if err != nil {
		t.Fatalf("err = %v", err)
	}
	if !got.Truncated || len(got.Results) != 3 {
		t.Fatalf("got %+v", got)
	}
	select {
	case <-s.drained:
	case <-time.After(time.Second):
		t.Fatal("drain did not finish")
	}
	s.mu.Lock()
	pos := s.pos
	s.mu.Unlock()
	if pos != 5 {
		t.Fatalf("consumed %d items, want 5", pos)
	}
}

func TestSubmitReturnsContextError(t *testing.T) {
	block := make(chan struct{})
	s := newFakeStream("a")
	s.block = block
	t.Cleanup(func() { close(block) })
	c := newClientWithSubmitter("g", func(script string, opts gremlingo.RequestOptions) (resultStream, error) {
		return s, nil
	}, func() {})
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	_, err := c.Submit(ctx, "g.inject(1)", nil, time.Second, 0)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err = %v, want DeadlineExceeded", err)
	}
}

type blockingStream struct {
	oneStarted   chan struct{}
	release      chan struct{}
	oneReturned  chan struct{}
	errCalled    chan struct{}
	startOnce    sync.Once
	returnedOnce sync.Once
	errOnce      sync.Once
	closeOnce    sync.Once

	mu         sync.Mutex
	closeCalls int
	onClose    func()
}

func newBlockingStream() *blockingStream {
	return &blockingStream{
		oneStarted:  make(chan struct{}),
		release:     make(chan struct{}),
		oneReturned: make(chan struct{}),
		errCalled:   make(chan struct{}),
	}
}

func (s *blockingStream) One() (any, bool, error) {
	s.startOnce.Do(func() { close(s.oneStarted) })
	<-s.release
	s.returnedOnce.Do(func() { close(s.oneReturned) })
	return nil, false, nil
}

func (s *blockingStream) Err() error {
	s.errOnce.Do(func() { close(s.errCalled) })
	return nil
}

func (s *blockingStream) Close() {
	s.closeOnce.Do(func() {
		s.mu.Lock()
		s.closeCalls++
		onClose := s.onClose
		s.mu.Unlock()
		if onClose != nil {
			onClose()
		}
		close(s.release)
	})
}

func (s *blockingStream) closeCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.closeCalls
}

type drainStream struct {
	items        []any
	drainStarted chan struct{}
	release      chan struct{}
	oneReturned  chan struct{}
	startedOnce  sync.Once
	returnedOnce sync.Once
	closeOnce    sync.Once

	mu         sync.Mutex
	pos        int
	closeCalls int
	onClose    func()
}

func (s *drainStream) One() (any, bool, error) {
	s.mu.Lock()
	if s.pos < len(s.items) {
		v := s.items[s.pos]
		s.pos++
		s.mu.Unlock()
		return v, true, nil
	}
	s.mu.Unlock()
	s.startedOnce.Do(func() { close(s.drainStarted) })
	<-s.release
	s.returnedOnce.Do(func() { close(s.oneReturned) })
	return nil, false, nil
}

func (s *drainStream) Err() error {
	return nil
}

func (s *drainStream) Close() {
	s.closeOnce.Do(func() {
		s.mu.Lock()
		s.closeCalls++
		onClose := s.onClose
		s.mu.Unlock()
		if onClose != nil {
			onClose()
		}
		close(s.release)
	})
}

func (s *drainStream) closeCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.closeCalls
}

func TestCloseIsIdempotent(t *testing.T) {
	closes := 0
	c := newClientWithSubmitter("g", func(string, gremlingo.RequestOptions) (resultStream, error) {
		return newFakeStream(), nil
	}, func() { closes++ })
	if err := c.Close(); err != nil {
		t.Fatalf("first Close error = %v", err)
	}
	if err := c.Close(); err != nil {
		t.Fatalf("second Close error = %v", err)
	}
	if closes != 1 {
		t.Fatalf("closeFn calls = %d, want 1", closes)
	}
}

func TestCloseUnblocksActiveCollector(t *testing.T) {
	stream := newBlockingStream()
	t.Cleanup(stream.Close)
	var order []string
	c := newClientWithSubmitter("g", func(string, gremlingo.RequestOptions) (resultStream, error) {
		return stream, nil
	}, func() { order = append(order, "transport") })
	stream.onClose = func() { order = append(order, "stream") }

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result := make(chan error, 1)
	go func() {
		_, err := c.Submit(ctx, "g.V()", nil, time.Second, 0)
		result <- err
	}()

	select {
	case <-stream.oneStarted:
	case <-time.After(time.Second):
		t.Fatal("collector did not start reading")
	}
	cancel()
	select {
	case err := <-result:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("Submit error = %v, want context.Canceled", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Submit did not return after cancellation")
	}

	if err := c.Close(); err != nil {
		t.Fatalf("Close error = %v", err)
	}
	select {
	case <-stream.oneReturned:
	case <-time.After(time.Second):
		t.Fatal("collector goroutine did not exit after Close")
	}
	select {
	case <-stream.errCalled:
	case <-time.After(time.Second):
		t.Fatal("collector goroutine did not finish collection after Close")
	}
	if len(order) != 2 || order[0] != "transport" || order[1] != "stream" {
		t.Fatalf("close order = %v, want [transport stream]", order)
	}
	if err := c.Close(); err != nil {
		t.Fatalf("second Close error = %v", err)
	}
	if stream.closeCount() != 1 {
		t.Fatalf("stream Close calls = %d, want 1", stream.closeCount())
	}
}

func TestCloseUnblocksTruncatedQueryDrain(t *testing.T) {
	stream := &drainStream{
		items:        []any{"a", "b", "c"},
		drainStarted: make(chan struct{}),
		release:      make(chan struct{}),
		oneReturned:  make(chan struct{}),
	}
	t.Cleanup(stream.Close)
	var order []string
	c := newClientWithSubmitter("g", func(string, gremlingo.RequestOptions) (resultStream, error) {
		return stream, nil
	}, func() { order = append(order, "transport") })
	stream.onClose = func() { order = append(order, "stream") }

	res, err := c.Submit(context.Background(), "g.V()", nil, time.Second, 2)
	if err != nil {
		t.Fatalf("Submit error = %v", err)
	}
	if !res.Truncated || len(res.Results) != 2 {
		t.Fatalf("result = %+v", res)
	}
	select {
	case <-stream.drainStarted:
	case <-time.After(time.Second):
		t.Fatal("background drain did not start")
	}

	if err := c.Close(); err != nil {
		t.Fatalf("Close error = %v", err)
	}
	select {
	case <-stream.oneReturned:
	case <-time.After(time.Second):
		t.Fatal("background drain did not exit after Close")
	}
	if len(order) != 2 || order[0] != "transport" || order[1] != "stream" {
		t.Fatalf("close order = %v, want [transport stream]", order)
	}
	if stream.closeCount() != 1 {
		t.Fatalf("stream Close calls = %d, want 1", stream.closeCount())
	}
}

func TestSubmitConcurrentWithCloseClosesStream(t *testing.T) {
	stream := newBlockingStream()
	t.Cleanup(stream.Close)
	submitStarted := make(chan struct{})
	releaseSubmit := make(chan struct{})
	closeStarted := make(chan struct{})
	releaseClose := make(chan struct{})
	var order []string
	c := newClientWithSubmitter("g", func(string, gremlingo.RequestOptions) (resultStream, error) {
		close(submitStarted)
		<-releaseSubmit
		return stream, nil
	}, func() {
		close(closeStarted)
		<-releaseClose
		order = append(order, "transport")
	})
	stream.onClose = func() { order = append(order, "stream") }

	submitDone := make(chan error, 1)
	go func() {
		_, err := c.Submit(context.Background(), "g.V()", nil, time.Second, 0)
		submitDone <- err
	}()
	select {
	case <-submitStarted:
	case <-time.After(time.Second):
		t.Fatal("submit did not start")
	}
	closeDone := make(chan error, 1)
	go func() { closeDone <- c.Close() }()
	select {
	case <-closeStarted:
	case <-time.After(time.Second):
		t.Fatal("close did not start")
	}
	close(releaseSubmit)
	select {
	case err := <-submitDone:
		t.Fatalf("Submit returned before transport close finished: %v", err)
	case <-time.After(50 * time.Millisecond):
	}
	if stream.closeCount() != 0 {
		t.Fatal("stream closed while transport close was in progress")
	}
	close(releaseClose)
	select {
	case err := <-closeDone:
		if err != nil {
			t.Fatalf("Close error = %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Close did not return")
	}
	select {
	case err := <-submitDone:
		if err == nil {
			t.Fatal("Submit succeeded after Close")
		}
	case <-time.After(time.Second):
		t.Fatal("Submit did not return after Close")
	}
	if stream.closeCount() != 1 {
		t.Fatalf("stream Close calls = %d, want 1", stream.closeCount())
	}
	if len(order) != 2 || order[0] != "transport" || order[1] != "stream" {
		t.Fatalf("close order = %v, want [transport stream]", order)
	}
}

func TestSubmitRejectsCanceledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	calls := 0
	c := newClientWithSubmitter("g", func(string, gremlingo.RequestOptions) (resultStream, error) {
		calls++
		return newFakeStream(), nil
	}, func() {})
	_, err := c.Submit(ctx, "g.V()", nil, time.Second, 0)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
	if calls != 0 {
		t.Fatalf("submitter calls = %d, want 0", calls)
	}
}

type fakeSubmitter struct {
	calls []string
	res   SubmitResult
	err   error
}

func (f *fakeSubmitter) Submit(ctx context.Context, script string, bindings map[string]any, timeout time.Duration, maxResults int) (SubmitResult, error) {
	f.calls = append(f.calls, script)
	return f.res, f.err
}

func TestProbeEmptyResultIsError(t *testing.T) {
	f := &fakeSubmitter{res: SubmitResult{}}
	err := probe(context.Background(), f, "g")
	if err == nil || !strings.Contains(err.Error(), "authentication") {
		t.Fatalf("err = %v", err)
	}
	if len(f.calls) != 1 || f.calls[0] != "g.inject(1)" {
		t.Fatalf("calls = %v", f.calls)
	}
}

func TestProbeSuccess(t *testing.T) {
	f := &fakeSubmitter{res: SubmitResult{Results: []any{1}}}
	if err := probe(context.Background(), f, "g"); err != nil {
		t.Fatalf("err = %v", err)
	}
}

func TestProbePropagatesSubmitError(t *testing.T) {
	boom := errors.New("dial boom")
	f := &fakeSubmitter{err: boom}
	if err := probe(context.Background(), f, "g"); !errors.Is(err, boom) {
		t.Fatalf("err = %v", err)
	}
}

func TestDialRejectsHTTPURL(t *testing.T) {
	_, err := Dial(context.Background(), Config{URL: "http://localhost:8182/gremlin"})
	if err == nil || !strings.Contains(err.Error(), "ws://") {
		t.Fatalf("err = %v", err)
	}
}
