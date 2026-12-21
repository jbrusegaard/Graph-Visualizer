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
