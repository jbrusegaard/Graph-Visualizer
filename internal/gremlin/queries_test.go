package gremlin

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

type recordedCall struct {
	script     string
	bindings   map[string]any
	timeout    time.Duration
	maxResults int
}

type recordingSubmitter struct {
	mu    sync.Mutex
	calls []recordedCall
	fn    func(call recordedCall) (SubmitResult, error)
}

func (s *recordingSubmitter) Submit(ctx context.Context, script string, bindings map[string]any, timeout time.Duration, maxResults int) (SubmitResult, error) {
	call := recordedCall{script: script, bindings: bindings, timeout: timeout, maxResults: maxResults}
	s.mu.Lock()
	s.calls = append(s.calls, call)
	s.mu.Unlock()
	if s.fn != nil {
		return s.fn(call)
	}
	return SubmitResult{}, nil
}

func (s *recordingSubmitter) callsFor(substr string) []recordedCall {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []recordedCall
	for _, c := range s.calls {
		if strings.Contains(c.script, substr) {
			out = append(out, c)
		}
	}
	return out
}

func (s *recordingSubmitter) allCalls() []recordedCall {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]recordedCall(nil), s.calls...)
}

func vertexRow(id any, label string, props map[any]any) any {
	if props == nil {
		props = map[any]any{}
	}
	return map[any]any{"id": id, "label": label, "props": props}
}

func edgeRow(id any, label string, outV, inV any, props map[any]any) any {
	if props == nil {
		props = map[any]any{}
	}
	return map[any]any{"id": id, "label": label, "outV": outV, "inV": inV, "props": props}
}

func TestReaderSchemaMergesCountsAndSamples(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		switch {
		case strings.Contains(c.script, ".V().limit(") && strings.Contains(c.script, ".label()"):
			return SubmitResult{Results: []any{[]any{"gvperson", "gvproject"}}}, nil
		case strings.Contains(c.script, ".E().limit(") && strings.Contains(c.script, ".label()"):
			return SubmitResult{Results: []any{[]any{"gvknows"}}}, nil
		case strings.Contains(c.script, ".V().limit(") && strings.Contains(c.script, "properties().key()"):
			return SubmitResult{Results: []any{[]any{"name", "age"}}}, nil
		case strings.Contains(c.script, ".E().limit(") && strings.Contains(c.script, "properties().key()"):
			return SubmitResult{Results: []any{[]any{"weight"}}}, nil
		case strings.Contains(c.script, ".V().groupCount()"):
			return SubmitResult{Results: []any{map[any]any{"gvperson": int64(3), "gvproject": int64(2), "gvextra": int64(1)}}}, nil
		case strings.Contains(c.script, ".E().groupCount()"):
			return SubmitResult{}, errors.New("count timeout")
		}
		return SubmitResult{}, nil
	}}
	r := NewReader(sub, "g")
	schema, err := r.Schema(context.Background())
	if err != nil {
		t.Fatalf("Schema error: %v", err)
	}
	wantVertex := []LabelCount{
		{Label: "gvextra", Count: int64Ptr(1)},
		{Label: "gvperson", Count: int64Ptr(3)},
		{Label: "gvproject", Count: int64Ptr(2)},
	}
	if !reflect.DeepEqual(schema.VertexLabels, wantVertex) {
		t.Fatalf("vertex labels = %+v, want %+v", schema.VertexLabels, wantVertex)
	}
	if len(schema.EdgeLabels) != 1 || schema.EdgeLabels[0].Label != "gvknows" || schema.EdgeLabels[0].Count != nil {
		t.Fatalf("edge labels = %+v", schema.EdgeLabels)
	}
	if len(schema.Warnings) == 0 || !strings.Contains(strings.Join(schema.Warnings, " "), "count timeout") {
		t.Fatalf("warnings = %v", schema.Warnings)
	}
	if !reflect.DeepEqual(schema.VertexPropertyKeys, []string{"age", "name"}) {
		t.Fatalf("vertex keys = %v", schema.VertexPropertyKeys)
	}
	if !reflect.DeepEqual(schema.EdgePropertyKeys, []string{"weight"}) {
		t.Fatalf("edge keys = %v", schema.EdgePropertyKeys)
	}
}

func int64Ptr(n int64) *int64 { return &n }

func TestReaderElementsVerticesHasMore(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		return SubmitResult{Results: []any{[]any{
			vertexRow("alice", "gvperson", map[any]any{"name": []any{"Alice"}}),
			vertexRow(int64(1001), "gvperson", map[any]any{"name": []any{"Carol"}}),
			vertexRow("bob", "gvperson", map[any]any{"name": []any{"Bob"}}),
		}}}, nil
	}}
	r := NewReader(sub, "g")
	res, err := r.Elements(context.Background(), ElementsRequest{Kind: "vertex", Label: "gvperson", Offset: 0, Limit: 2})
	if err != nil {
		t.Fatalf("Elements error: %v", err)
	}
	if !res.HasMore || len(res.Elements) != 2 {
		t.Fatalf("got hasMore=%v len=%d", res.HasMore, len(res.Elements))
	}
	if res.Elements[0].Type != "vertex" || res.Elements[0].ID == nil || *res.Elements[0].ID != (ID{Type: "string", Value: "alice"}) {
		t.Fatalf("element 0 = %+v", res.Elements[0])
	}
	if res.Elements[1].ID == nil || *res.Elements[1].ID != (ID{Type: "long", Value: "1001"}) {
		t.Fatalf("element 1 id = %+v", res.Elements[1].ID)
	}
	calls := sub.allCalls()
	if len(calls) != 1 {
		t.Fatalf("calls = %d", len(calls))
	}
	b := calls[0].bindings
	if b["l"] != "gvperson" || b["lo"] != int64(0) || b["hi"] != int64(3) {
		t.Fatalf("bindings = %#v", b)
	}
}

func TestReaderElementsNoMore(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		return SubmitResult{Results: []any{[]any{
			vertexRow("alice", "gvperson", nil),
			vertexRow("bob", "gvperson", nil),
		}}}, nil
	}}
	r := NewReader(sub, "g")
	res, err := r.Elements(context.Background(), ElementsRequest{Kind: "vertex", Label: "gvperson", Offset: 0, Limit: 2})
	if err != nil {
		t.Fatalf("Elements error: %v", err)
	}
	if res.HasMore || len(res.Elements) != 2 {
		t.Fatalf("got hasMore=%v len=%d", res.HasMore, len(res.Elements))
	}
}

func TestReaderElementsSearchUsesAllPropertyValues(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		return SubmitResult{Results: []any{[]any{
			vertexRow("alice", "gvperson", map[any]any{"name": []any{"Alice"}}),
		}}}, nil
	}}
	r := NewReader(sub, "g")
	res, err := r.Elements(context.Background(), ElementsRequest{Kind: "vertex", Label: "gvperson", Offset: 0, Limit: 50, Search: "Ali"})
	if err != nil {
		t.Fatalf("Elements error: %v", err)
	}
	if len(res.Elements) != 1 || res.HasMore {
		t.Fatalf("got %+v", res)
	}
	calls := sub.allCalls()
	if len(calls) != 1 {
		t.Fatalf("calls = %d: %+v", len(calls), calls)
	}
	if strings.Contains(calls[0].script, "properties().key()") {
		t.Fatalf("unexpected property key discovery: %s", calls[0].script)
	}
	if !strings.Contains(calls[0].script, ".or(hasId(TextP.containing(s)), values().asString().is(TextP.containing(s)))") {
		t.Fatalf("script = %s", calls[0].script)
	}
	b := calls[0].bindings
	if b["s"] != "Ali" {
		t.Fatalf("s binding = %#v", b["s"])
	}
	if _, ok := b["k0"]; ok {
		t.Fatalf("unexpected k0 binding: %#v", b)
	}
	if _, ok := b["k1"]; ok {
		t.Fatalf("unexpected k1 binding: %#v", b)
	}
}

func TestReaderElementsEdgeRows(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		return SubmitResult{Results: []any{[]any{
			edgeRow("k1", "gvknows", "alice", "bob", map[any]any{"weight": []any{0.5}}),
		}}}, nil
	}}
	r := NewReader(sub, "g")
	res, err := r.Elements(context.Background(), ElementsRequest{Kind: "edge", Label: "gvknows", Offset: 0, Limit: 10})
	if err != nil {
		t.Fatalf("Elements error: %v", err)
	}
	if len(res.Elements) != 1 || res.Elements[0].Type != "edge" {
		t.Fatalf("elements = %+v", res.Elements)
	}
	el := res.Elements[0]
	if el.OutV == nil || *el.OutV != (ID{Type: "string", Value: "alice"}) || el.InV == nil || *el.InV != (ID{Type: "string", Value: "bob"}) {
		t.Fatalf("edge endpoints = %+v %+v", el.OutV, el.InV)
	}
	if len(el.Props["weight"]) != 1 || el.Props["weight"][0].Scalar.Value != 0.5 {
		t.Fatalf("props = %+v", el.Props)
	}
	calls := sub.callsFor(".E().hasLabel(l)")
	if len(calls) != 1 || calls[0].bindings["l"] != "gvknows" {
		t.Fatalf("calls = %+v", calls)
	}
}

func TestReaderElementVertexDetail(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		switch {
		case strings.Contains(c.script, ".V(v).project"):
			return SubmitResult{Results: []any{vertexRow("alice", "gvperson", map[any]any{
				"name": []any{"Alice"},
				"tags": []any{"alpha", "beta"},
			})}}, nil
		case strings.Contains(c.script, ".outE()"):
			return SubmitResult{Results: []any{[]any{map[any]any{
				"id": "k1", "label": "gvknows", "outV": "alice", "inV": "bob",
				"props": map[any]any{"weight": []any{0.5}},
				"other": vertexRow("bob", "gvperson", map[any]any{"name": []any{"Bob"}}),
			}}}}, nil
		case strings.Contains(c.script, ".inE()"):
			return SubmitResult{Results: []any{[]any{map[any]any{
				"id": "k2", "label": "gvknows", "outV": "bob", "inV": "alice",
				"props": map[any]any{"weight": []any{0.9}},
				"other": vertexRow("bob", "gvperson", map[any]any{"name": []any{"Bob"}}),
			}}}}, nil
		}
		return SubmitResult{}, nil
	}}
	r := NewReader(sub, "g")
	detail, err := r.Element(context.Background(), ElementRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}})
	if err != nil {
		t.Fatalf("Element error: %v", err)
	}
	if detail.Kind != "vertex" || detail.Vertex == nil || detail.Vertex.Vertex.ID != (ID{Type: "string", Value: "alice"}) {
		t.Fatalf("detail = %+v", detail)
	}
	tags := detail.Vertex.Vertex.Props["tags"]
	if len(tags) != 2 || tags[0].Scalar.Value != "alpha" || tags[1].Scalar.Value != "beta" {
		t.Fatalf("tags = %+v", tags)
	}
	if len(detail.Vertex.OutEdges) != 1 || detail.Vertex.OutEdges[0].Dir != "out" || detail.Vertex.OutEdges[0].Other.ID != (ID{Type: "string", Value: "bob"}) {
		t.Fatalf("out edges = %+v", detail.Vertex.OutEdges)
	}
	if len(detail.Vertex.OutEdges[0].Other.Props["name"]) != 1 || detail.Vertex.OutEdges[0].Other.Props["name"][0].Scalar.Value != "Bob" {
		t.Fatalf("neighbor props = %+v", detail.Vertex.OutEdges[0].Other.Props)
	}
	if len(detail.Vertex.InEdges) != 1 || detail.Vertex.InEdges[0].Dir != "in" {
		t.Fatalf("in edges = %+v", detail.Vertex.InEdges)
	}
	for _, c := range sub.callsFor(".V(v).project") {
		if c.bindings["v"] != "alice" {
			t.Fatalf("v binding = %#v", c.bindings["v"])
		}
	}
}

func TestReaderElementEdgeDetail(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		return SubmitResult{Results: []any{map[any]any{
			"id": "k1", "label": "gvknows", "outV": "alice", "inV": "bob",
			"props":     map[any]any{"weight": []any{0.5}},
			"outVertex": vertexRow("alice", "gvperson", map[any]any{"name": []any{"Alice"}}),
			"inVertex":  vertexRow("bob", "gvperson", map[any]any{"name": []any{"Bob"}}),
		}}}, nil
	}}
	r := NewReader(sub, "g")
	detail, err := r.Element(context.Background(), ElementRequest{Kind: "edge", ID: ID{Type: "string", Value: "k1"}})
	if err != nil {
		t.Fatalf("Element error: %v", err)
	}
	if detail.Kind != "edge" || detail.Edge == nil {
		t.Fatalf("detail = %+v", detail)
	}
	if detail.Edge.Edge.ID != (ID{Type: "string", Value: "k1"}) || detail.Edge.Edge.Label != "gvknows" {
		t.Fatalf("edge = %+v", detail.Edge.Edge)
	}
	if detail.Edge.OutV.ID != (ID{Type: "string", Value: "alice"}) || detail.Edge.InV.ID != (ID{Type: "string", Value: "bob"}) {
		t.Fatalf("endpoints = %+v %+v", detail.Edge.OutV, detail.Edge.InV)
	}
	if len(detail.Edge.OutV.Props["name"]) != 1 || detail.Edge.OutV.Props["name"][0].Scalar.Value != "Alice" {
		t.Fatalf("outV props = %+v", detail.Edge.OutV.Props)
	}
	calls := sub.callsFor(".E(e).project")
	if len(calls) != 1 || calls[0].bindings["e"] != "k1" {
		t.Fatalf("calls = %+v", calls)
	}
}

func TestReaderElementNotFound(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		return SubmitResult{Results: []any{}}, nil
	}}
	r := NewReader(sub, "g")
	_, err := r.Element(context.Background(), ElementRequest{Kind: "vertex", ID: ID{Type: "string", Value: "missing"}})
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
}

func TestReaderNeighborsBothDirections(t *testing.T) {
	origin := vertexRow("alice", "gvperson", map[any]any{"name": []any{"Alice"}})
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		switch {
		case strings.Contains(c.script, ".V(v).project"):
			return SubmitResult{Results: []any{origin}}, nil
		case strings.Contains(c.script, ".outE()"):
			return SubmitResult{Results: []any{[]any{map[any]any{
				"id": "k1", "label": "gvknows", "outV": "alice", "inV": "bob",
				"props": map[any]any{},
				"other": vertexRow("bob", "gvperson", map[any]any{"name": []any{"Bob"}}),
			}}}}, nil
		case strings.Contains(c.script, ".inE()"):
			return SubmitResult{Results: []any{[]any{map[any]any{
				"id": "k2", "label": "gvknows", "outV": "bob", "inV": "alice",
				"props": map[any]any{},
				"other": vertexRow("bob", "gvperson", map[any]any{"name": []any{"Bob"}}),
			}}}}, nil
		}
		return SubmitResult{}, nil
	}}
	r := NewReader(sub, "g")
	g, err := r.Neighbors(context.Background(), NeighborsRequest{ID: ID{Type: "string", Value: "alice"}, Direction: "both"})
	if err != nil {
		t.Fatalf("Neighbors error: %v", err)
	}
	if len(g.Nodes) != 2 {
		t.Fatalf("nodes = %+v", g.Nodes)
	}
	if g.Nodes[0].ID != (ID{Type: "string", Value: "alice"}) || g.Nodes[1].ID != (ID{Type: "string", Value: "bob"}) {
		t.Fatalf("node ids = %+v %+v", g.Nodes[0].ID, g.Nodes[1].ID)
	}
	if len(g.Edges) != 2 {
		t.Fatalf("edges = %+v", g.Edges)
	}
}

func TestReaderNeighborsLabelFilter(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		if strings.Contains(c.script, ".V(v).project") {
			return SubmitResult{Results: []any{vertexRow("alice", "gvperson", nil)}}, nil
		}
		return SubmitResult{Results: []any{[]any{}}}, nil
	}}
	r := NewReader(sub, "g")
	_, err := r.Neighbors(context.Background(), NeighborsRequest{
		ID: ID{Type: "string", Value: "alice"}, Direction: "out", Labels: []string{"gvknows"},
	})
	if err != nil {
		t.Fatalf("Neighbors error: %v", err)
	}
	calls := sub.callsFor(".outE()")
	if len(calls) != 1 {
		t.Fatalf("out calls = %d", len(calls))
	}
	if !strings.Contains(calls[0].script, "hasLabel(within(labels))") {
		t.Fatalf("script = %s", calls[0].script)
	}
	if !reflect.DeepEqual(calls[0].bindings["labels"], []any{"gvknows"}) {
		t.Fatalf("labels binding = %#v", calls[0].bindings["labels"])
	}
}

func TestReaderSubgraph(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		if strings.Contains(c.script, "bothE()") {
			return SubmitResult{Results: []any{[]any{
				edgeRow("k1", "gvknows", "alice", "bob", map[any]any{}),
			}}}, nil
		}
		return SubmitResult{Results: []any{[]any{
			vertexRow("alice", "gvperson", nil),
			vertexRow("bob", "gvperson", nil),
		}}}, nil
	}}
	r := NewReader(sub, "g")
	g, err := r.Subgraph(context.Background(), []ID{
		{Type: "string", Value: "alice"},
		{Type: "string", Value: "bob"},
	})
	if err != nil {
		t.Fatalf("Subgraph error: %v", err)
	}
	if len(g.Nodes) != 2 || len(g.Edges) != 1 {
		t.Fatalf("subgraph = %+v", g)
	}
	if g.Edges[0].ID != (ID{Type: "string", Value: "k1"}) {
		t.Fatalf("edge = %+v", g.Edges[0])
	}
	calls := sub.allCalls()
	if len(calls) != 2 {
		t.Fatalf("calls = %d", len(calls))
	}
	for _, c := range calls {
		if !reflect.DeepEqual(c.bindings["ids"], []any{"alice", "bob"}) {
			t.Fatalf("ids binding = %#v", c.bindings["ids"])
		}
	}
}

func TestReaderQueryNormalizesAndDefaults(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		return SubmitResult{Results: []any{int64(3), "x"}, Truncated: true}, nil
	}}
	r := NewReader(sub, "g")
	res, err := r.Query(context.Background(), QueryRequest{Script: "g.V().count()", MaxResults: 2})
	if err != nil {
		t.Fatalf("Query error: %v", err)
	}
	if !res.Truncated || len(res.Results) != 2 {
		t.Fatalf("result = %+v", res)
	}
	if res.Results[0].Type != "scalar" || res.Results[0].Scalar.Kind != "long" || res.Results[0].Scalar.Value != "3" {
		t.Fatalf("result 0 = %+v", res.Results[0])
	}
	if res.Results[1].Scalar.Kind != "string" || res.Results[1].Scalar.Value != "x" {
		t.Fatalf("result 1 = %+v", res.Results[1])
	}
	calls := sub.allCalls()
	if len(calls) != 1 || calls[0].timeout != DefaultQueryTimeout || calls[0].maxResults != 2 || calls[0].script != "g.V().count()" {
		t.Fatalf("calls = %+v", calls)
	}

	// A custom timeout is passed through in milliseconds.
	_, _ = r.Query(context.Background(), QueryRequest{Script: "g.inject(1)", TimeoutMs: 1500})
	calls = sub.allCalls()
	if calls[len(calls)-1].timeout != 1500*time.Millisecond {
		t.Fatalf("custom timeout = %v", calls[len(calls)-1].timeout)
	}
}

func TestReaderQueryPropagatesError(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		return SubmitResult{}, errors.New("syntax error")
	}}
	r := NewReader(sub, "g")
	_, err := r.Query(context.Background(), QueryRequest{Script: "g.V().nope()"})
	if err == nil || !strings.Contains(err.Error(), "syntax error") {
		t.Fatalf("err = %v", err)
	}
}

func TestReaderRejectsInvalidKindAndDirection(t *testing.T) {
	sub := &recordingSubmitter{}
	r := NewReader(sub, "g")
	if _, err := r.Elements(context.Background(), ElementsRequest{Kind: "foo", Label: "x", Limit: 10}); err == nil {
		t.Fatal("Elements with invalid kind: want error")
	}
	if _, err := r.Element(context.Background(), ElementRequest{Kind: "foo", ID: ID{Type: "string", Value: "x"}}); err == nil {
		t.Fatal("Element with invalid kind: want error")
	}
	if _, err := r.Neighbors(context.Background(), NeighborsRequest{ID: ID{Type: "string", Value: "x"}, Direction: "sideways"}); err == nil {
		t.Fatal("Neighbors with invalid direction: want error")
	}
	if got := sub.allCalls(); len(got) != 0 {
		t.Fatalf("invalid requests reached the submitter: %+v", got)
	}
}

func TestReaderIDToGoErrors(t *testing.T) {
	sub := &recordingSubmitter{}
	r := NewReader(sub, "g")
	bad := ID{Type: "other", Value: "x"}
	if _, err := r.Element(context.Background(), ElementRequest{Kind: "vertex", ID: bad}); err == nil {
		t.Fatal("Element with other ID: want error")
	}
	if _, err := r.Neighbors(context.Background(), NeighborsRequest{ID: bad, Direction: "out"}); err == nil {
		t.Fatal("Neighbors with other ID: want error")
	}
	if _, err := r.Subgraph(context.Background(), []ID{bad}); err == nil {
		t.Fatal("Subgraph with other ID: want error")
	}
	if got := sub.allCalls(); len(got) != 0 {
		t.Fatalf("invalid IDs reached the submitter: %+v", got)
	}
}
