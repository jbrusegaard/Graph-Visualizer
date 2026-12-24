package gremlin

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func vertexDetailSubmitter(t *testing.T, id any, props map[any]any) *recordingSubmitter {
	t.Helper()
	return vertexDetailSubmitterWithMeta(t, id, props, nil)
}

func vertexDetailSubmitterWithMeta(t *testing.T, id any, props map[any]any, snapshots []any) *recordingSubmitter {
	t.Helper()
	return &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		switch {
		case strings.Contains(c.script, ".properties(k).project('value','meta')"):
			return SubmitResult{Results: []any{snapshots}}, nil
		case strings.Contains(c.script, ".properties(k).drop()"):
			return SubmitResult{}, nil
		case strings.Contains(c.script, ".V(v).property(Cardinality."):
			return SubmitResult{}, nil
		case strings.Contains(c.script, ".V(v).project"):
			return SubmitResult{Results: []any{vertexRow(id, "gvperson", props)}}, nil
		case strings.Contains(c.script, ".outE()"), strings.Contains(c.script, ".inE()"):
			return SubmitResult{Results: []any{[]any{}}}, nil
		default:
			t.Fatalf("unexpected script: %s", c.script)
			return SubmitResult{}, nil
		}
	}}
}

func TestUpdatePropertyVertexSetScriptAndBindings(t *testing.T) {
	sub := vertexDetailSubmitter(t, "alice", map[any]any{"tags": []any{"gamma", "delta"}})
	r := NewReader(sub, "g")
	detail, err := r.UpdateProperty(context.Background(), PropertyUpdateRequest{
		Kind:        "vertex",
		ID:          ID{Type: "string", Value: "alice"},
		Key:         "tags",
		Cardinality: "set",
		Values: []PropertyValue{
			{Kind: "string", Value: "gamma"},
			{Kind: "string", Value: "delta"},
		},
	})
	if err != nil {
		t.Fatalf("UpdateProperty error: %v", err)
	}
	calls := sub.allCalls()
	if len(calls) == 0 {
		t.Fatal("no submit calls")
	}
	mutation := mutationCall(t, calls)
	wantScript := "g.V(v).properties(k).drop().iterate(); g.V(v).property(Cardinality.set,k,val0).property(Cardinality.set,k,val1).iterate()"
	if mutation.script != wantScript {
		t.Fatalf("script = %q, want %q", mutation.script, wantScript)
	}
	if mutation.bindings["v"] != "alice" || mutation.bindings["k"] != "tags" ||
		mutation.bindings["val0"] != "gamma" || mutation.bindings["val1"] != "delta" {
		t.Fatalf("bindings = %#v", mutation.bindings)
	}
	if mutation.timeout != DefaultQueryTimeout {
		t.Fatalf("timeout = %v, want %v", mutation.timeout, DefaultQueryTimeout)
	}
	if detail.Kind != "vertex" || detail.Vertex == nil {
		t.Fatalf("detail = %+v", detail)
	}
	tags := detail.Vertex.Vertex.Props["tags"]
	if len(tags) != 2 || tags[0].Scalar.Value != "gamma" || tags[1].Scalar.Value != "delta" {
		t.Fatalf("refreshed tags = %+v", tags)
	}
}

func TestUpdatePropertyVertexSingleScriptAndBindings(t *testing.T) {
	sub := vertexDetailSubmitter(t, "alice", map[any]any{"name": []any{"Alicia"}})
	r := NewReader(sub, "g")
	_, err := r.UpdateProperty(context.Background(), PropertyUpdateRequest{
		Kind:        "vertex",
		ID:          ID{Type: "string", Value: "alice"},
		Key:         "name",
		Cardinality: "single",
		Values:      []PropertyValue{{Kind: "string", Value: "Alicia"}},
	})
	if err != nil {
		t.Fatalf("UpdateProperty error: %v", err)
	}
	calls := sub.allCalls()
	if len(calls) == 0 {
		t.Fatal("no submit calls")
	}
	mutation := mutationCall(t, calls)
	wantScript := "g.V(v).property(Cardinality.single,k,val0).iterate()"
	if mutation.script != wantScript {
		t.Fatalf("script = %q, want %q", mutation.script, wantScript)
	}
	if mutation.bindings["val0"] != "Alicia" {
		t.Fatalf("bindings = %#v", mutation.bindings)
	}
}

func TestUpdatePropertyEdgeSingleScriptAndBindings(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		switch {
		case strings.Contains(c.script, ".E(e).property(k,val0).iterate()"):
			return SubmitResult{}, nil
		case strings.Contains(c.script, ".E(e).project"):
			return SubmitResult{Results: []any{map[any]any{
				"id": "k1", "label": "gvknows", "outV": "alice", "inV": "bob",
				"props":     map[any]any{"weight": []any{7.5}},
				"outVertex": vertexRow("alice", "gvperson", nil),
				"inVertex":  vertexRow("bob", "gvperson", nil),
			}}}, nil
		default:
			t.Fatalf("unexpected script: %s", c.script)
			return SubmitResult{}, nil
		}
	}}
	r := NewReader(sub, "g")
	detail, err := r.UpdateProperty(context.Background(), PropertyUpdateRequest{
		Kind:        "edge",
		ID:          ID{Type: "string", Value: "k1"},
		Key:         "weight",
		Cardinality: "single",
		Values:      []PropertyValue{{Kind: "double", Value: "7.5"}},
	})
	if err != nil {
		t.Fatalf("UpdateProperty error: %v", err)
	}
	calls := sub.allCalls()
	if len(calls) == 0 {
		t.Fatal("no submit calls")
	}
	if calls[0].script != "g.E(e).property(k,val0).iterate()" {
		t.Fatalf("script = %q", calls[0].script)
	}
	if calls[0].bindings["e"] != "k1" || calls[0].bindings["k"] != "weight" || calls[0].bindings["val0"] != float64(7.5) {
		t.Fatalf("bindings = %#v", calls[0].bindings)
	}
	if detail.Edge == nil || len(detail.Edge.Edge.Props["weight"]) != 1 || detail.Edge.Edge.Props["weight"][0].Scalar.Value != 7.5 {
		t.Fatalf("detail = %+v", detail)
	}
}

func TestUpdatePropertyMissingElement(t *testing.T) {
	sub := &recordingSubmitter{}
	r := NewReader(sub, "g")
	_, err := r.UpdateProperty(context.Background(), PropertyUpdateRequest{
		Kind:        "vertex",
		ID:          ID{Type: "string", Value: "missing"},
		Key:         "name",
		Cardinality: "single",
		Values:      []PropertyValue{{Kind: "string", Value: "x"}},
	})
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
}

func TestUpdatePropertyRejectsInvalidRequests(t *testing.T) {
	tooMany := make([]PropertyValue, MaxPropertyValues+1)
	for i := range tooMany {
		tooMany[i] = PropertyValue{Kind: "string", Value: "x"}
	}
	twoValues := []PropertyValue{{Kind: "string", Value: "x"}, {Kind: "string", Value: "y"}}
	cases := []struct {
		name string
		req  PropertyUpdateRequest
	}{
		{"blank key", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "  ", Cardinality: "single", Values: twoValues[:1]}},
		{"bad element kind", PropertyUpdateRequest{Kind: "graph", ID: ID{Type: "string", Value: "alice"}, Key: "name", Cardinality: "single", Values: twoValues[:1]}},
		{"bad cardinality", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "name", Cardinality: "many", Values: twoValues[:1]}},
		{"no values", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "name", Cardinality: "single"}},
		{"too many values", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "name", Cardinality: "list", Values: tooMany}},
		{"edge set", PropertyUpdateRequest{Kind: "edge", ID: ID{Type: "string", Value: "k1"}, Key: "weight", Cardinality: "set", Values: twoValues[:1]}},
		{"edge list", PropertyUpdateRequest{Kind: "edge", ID: ID{Type: "string", Value: "k1"}, Key: "weight", Cardinality: "list", Values: twoValues[:1]}},
		{"edge two values", PropertyUpdateRequest{Kind: "edge", ID: ID{Type: "string", Value: "k1"}, Key: "weight", Cardinality: "single", Values: twoValues}},
		{"vertex single two values", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "name", Cardinality: "single", Values: twoValues}},
		{"unsupported scalar kind", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "n", Cardinality: "single", Values: []PropertyValue{{Kind: "bigint", Value: "1"}}}},
		{"wrong value go type", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "age", Cardinality: "single", Values: []PropertyValue{{Kind: "int", Value: 42}}}},
		{"int out of range", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "age", Cardinality: "single", Values: []PropertyValue{{Kind: "int", Value: "2147483648"}}}},
		{"invalid date", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "when", Cardinality: "single", Values: []PropertyValue{{Kind: "date", Value: "2026-99-99"}}}},
		{"invalid uuid", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "uid", Cardinality: "single", Values: []PropertyValue{{Kind: "uuid", Value: "not-a-uuid"}}}},
		{"bool wrong type", PropertyUpdateRequest{Kind: "vertex", ID: ID{Type: "string", Value: "alice"}, Key: "active", Cardinality: "single", Values: []PropertyValue{{Kind: "bool", Value: "true"}}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			sub := &recordingSubmitter{}
			r := NewReader(sub, "g")
			_, err := r.UpdateProperty(context.Background(), tc.req)
			if !errors.Is(err, ErrInvalidPropertyUpdate) {
				t.Fatalf("err = %v, want ErrInvalidPropertyUpdate", err)
			}
			if calls := sub.allCalls(); len(calls) != 0 {
				t.Fatalf("submitted %d calls for invalid request: %+v", len(calls), calls)
			}
		})
	}
}

func TestParsePropertyValueMapsGremlinKinds(t *testing.T) {
	wantUUID := uuid.MustParse("6ba7b810-9dad-11d1-80b4-00c04fd430c8")
	cases := []struct {
		kind string
		in   any
		want any
	}{
		{"string", "hello", "hello"},
		{"int", "31", int32(31)},
		{"long", "9007199254740993", int64(9007199254740993)},
		{"double", "7.5", float64(7.5)},
		{"bool", true, true},
		{"date", "2026-01-02T03:04:05Z", time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)},
		{"uuid", "6ba7b810-9dad-11d1-80b4-00c04fd430c8", wantUUID},
	}
	for _, tc := range cases {
		got, err := parsePropertyValue(PropertyValue{Kind: tc.kind, Value: tc.in})
		if err != nil {
			t.Errorf("%s: unexpected error: %v", tc.kind, err)
			continue
		}
		if !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: got %#v (%T), want %#v (%T)", tc.kind, got, got, tc.want, tc.want)
		}
	}
	bad := []PropertyValue{
		{Kind: "null", Value: nil},
		{Kind: "other", Value: "x"},
		{Kind: "int", Value: "abc"},
		{Kind: "long", Value: "abc"},
		{Kind: "double", Value: "abc"},
		{Kind: "double", Value: "NaN"},
		{Kind: "double", Value: "+Inf"},
		{Kind: "double", Value: "-Inf"},
		{Kind: "date", Value: "not-a-date"},
		{Kind: "uuid", Value: "not-a-uuid"},
		{Kind: "string", Value: true},
	}
	for _, v := range bad {
		if _, err := parsePropertyValue(v); !errors.Is(err, ErrInvalidPropertyUpdate) {
			t.Errorf("parsePropertyValue(%+v) err = %v, want ErrInvalidPropertyUpdate", v, err)
		}
	}
}

func TestUpdatePropertyKeepsValuesAsBindings(t *testing.T) {
	sub := vertexDetailSubmitter(t, "alice", map[any]any{})
	r := NewReader(sub, "g")
	quoted := `he said "hi" \ slash`
	key := `odd'key`
	_, err := r.UpdateProperty(context.Background(), PropertyUpdateRequest{
		Kind:        "vertex",
		ID:          ID{Type: "string", Value: "alice"},
		Key:         key,
		Cardinality: "set",
		Values: []PropertyValue{
			{Kind: "string", Value: quoted},
			{Kind: "long", Value: "9007199254740993"},
		},
	})
	if err != nil {
		t.Fatalf("UpdateProperty error: %v", err)
	}
	call := mutationCall(t, sub.allCalls())
	if strings.Contains(call.script, quoted) || strings.Contains(call.script, key) || strings.Contains(call.script, "9007199254740993") {
		t.Fatalf("script interpolated user data: %s", call.script)
	}
	if call.bindings["val0"] != quoted {
		t.Fatalf("val0 = %#v, want literal quoted string", call.bindings["val0"])
	}
	if v, ok := call.bindings["val1"].(int64); !ok || v != 9007199254740993 {
		t.Fatalf("val1 = %#v (%T), want int64", call.bindings["val1"], call.bindings["val1"])
	}
	if call.bindings["k"] != key {
		t.Fatalf("k = %#v, want %q", call.bindings["k"], key)
	}
}

func mutationCall(t *testing.T, calls []recordedCall) recordedCall {
	t.Helper()
	for _, call := range calls {
		if strings.Contains(call.script, ".property(Cardinality.") {
			return call
		}
	}
	t.Fatalf("no mutation call in %+v", calls)
	return recordedCall{}
}

func TestUpdatePropertyVertexSinglePreservesMetaProperties(t *testing.T) {
	sub := vertexDetailSubmitterWithMeta(t, "alice", map[any]any{"name": []any{"After"}}, []any{
		map[any]any{
			"value": "Before",
			"meta":  map[any]any{"source": "import", "confidence": 0.9},
		},
	})
	r := NewReader(sub, "g")
	_, err := r.UpdateProperty(context.Background(), PropertyUpdateRequest{
		Kind:        "vertex",
		ID:          ID{Type: "string", Value: "alice"},
		Key:         "name",
		Cardinality: "single",
		Values:      []PropertyValue{{Kind: "string", Value: "After"}},
	})
	if err != nil {
		t.Fatalf("UpdateProperty error: %v", err)
	}
	call := mutationCall(t, sub.allCalls())
	wantScript := "g.V(v).property(Cardinality.single,k,val0,mk0_0,mv0_0,mk0_1,mv0_1).iterate()"
	if call.script != wantScript {
		t.Fatalf("script = %q, want %q", call.script, wantScript)
	}
	if call.bindings["mk0_0"] != "confidence" || call.bindings["mv0_0"] != 0.9 ||
		call.bindings["mk0_1"] != "source" || call.bindings["mv0_1"] != "import" {
		t.Fatalf("meta bindings = %#v", call.bindings)
	}
}

func TestUpdatePropertyVertexSetPreservesMetaProperties(t *testing.T) {
	sub := vertexDetailSubmitterWithMeta(t, "alice", map[any]any{"tags": []any{"gamma", "delta"}}, []any{
		map[any]any{"value": "alpha", "meta": map[any]any{"source": "old-a"}},
		map[any]any{"value": "beta", "meta": map[any]any{"source": "old-b"}},
	})
	r := NewReader(sub, "g")
	_, err := r.UpdateProperty(context.Background(), PropertyUpdateRequest{
		Kind:        "vertex",
		ID:          ID{Type: "string", Value: "alice"},
		Key:         "tags",
		Cardinality: "set",
		Values: []PropertyValue{
			{Kind: "string", Value: "gamma"},
			{Kind: "string", Value: "delta"},
		},
	})
	if err != nil {
		t.Fatalf("UpdateProperty error: %v", err)
	}
	call := mutationCall(t, sub.allCalls())
	wantScript := "g.V(v).properties(k).drop().iterate(); g.V(v).property(Cardinality.set,k,val0,mk0_0,mv0_0).property(Cardinality.set,k,val1,mk1_0,mv1_0).iterate()"
	if call.script != wantScript {
		t.Fatalf("script = %q, want %q", call.script, wantScript)
	}
	if call.bindings["mk0_0"] != "source" || call.bindings["mv0_0"] != "old-a" ||
		call.bindings["mk1_0"] != "source" || call.bindings["mv1_0"] != "old-b" {
		t.Fatalf("meta bindings = %#v", call.bindings)
	}
}

func TestUpdatePropertyRestoresOldValuesWhenAddFails(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		switch {
		case strings.Contains(c.script, ".properties(k).project('value','meta')"):
			return SubmitResult{Results: []any{[]any{
				map[any]any{"value": "alpha", "meta": map[any]any{"source": "old-a"}},
				map[any]any{"value": "beta", "meta": map[any]any{"source": "old-b"}},
			}}}, nil
		case strings.Contains(c.script, ".property(Cardinality.set,k,old0"):
			return SubmitResult{}, nil
		case strings.Contains(c.script, ".properties(k).drop()"):
			return SubmitResult{}, errors.New("add failed")
		default:
			t.Fatalf("unexpected script: %s", c.script)
			return SubmitResult{}, nil
		}
	}}
	r := NewReader(sub, "g")
	_, err := r.UpdateProperty(context.Background(), PropertyUpdateRequest{
		Kind:        "vertex",
		ID:          ID{Type: "string", Value: "alice"},
		Key:         "tags",
		Cardinality: "set",
		Values: []PropertyValue{
			{Kind: "string", Value: "gamma"},
			{Kind: "string", Value: "delta"},
		},
	})
	if err == nil || err.Error() != "add failed" {
		t.Fatalf("err = %v, want add failed", err)
	}
	calls := sub.allCalls()
	if len(calls) != 3 {
		t.Fatalf("calls = %+v, want snapshot, failed mutation, restore", calls)
	}
	restore := calls[2]
	wantScript := "g.V(v).properties(k).drop().iterate(); g.V(v).property(Cardinality.set,k,old0,ok0_0,ov0_0).property(Cardinality.set,k,old1,ok1_0,ov1_0).iterate()"
	if restore.script != wantScript {
		t.Fatalf("restore script = %q, want %q", restore.script, wantScript)
	}
	if restore.bindings["old0"] != "alpha" || restore.bindings["old1"] != "beta" ||
		restore.bindings["ok0_0"] != "source" || restore.bindings["ov0_0"] != "old-a" ||
		restore.bindings["ok1_0"] != "source" || restore.bindings["ov1_0"] != "old-b" {
		t.Fatalf("restore bindings = %#v", restore.bindings)
	}
}

func TestUpdatePropertyRestoresDuplicateOldValuesAsList(t *testing.T) {
	sub := &recordingSubmitter{fn: func(c recordedCall) (SubmitResult, error) {
		switch {
		case strings.Contains(c.script, ".properties(k).project('value','meta')"):
			return SubmitResult{Results: []any{[]any{
				map[any]any{"value": "alpha", "meta": map[any]any{"source": "old-a"}},
				map[any]any{"value": "alpha", "meta": map[any]any{"source": "old-b"}},
			}}}, nil
		case strings.Contains(c.script, ".property(Cardinality.list,k,old0"):
			return SubmitResult{}, nil
		case strings.Contains(c.script, ".properties(k).drop()"):
			return SubmitResult{}, errors.New("add failed")
		default:
			t.Fatalf("unexpected script: %s", c.script)
			return SubmitResult{}, nil
		}
	}}
	r := NewReader(sub, "g")
	_, err := r.UpdateProperty(context.Background(), PropertyUpdateRequest{
		Kind:        "vertex",
		ID:          ID{Type: "string", Value: "alice"},
		Key:         "tags",
		Cardinality: "set",
		Values:      []PropertyValue{{Kind: "string", Value: "gamma"}},
	})
	if err == nil || err.Error() != "add failed" {
		t.Fatalf("err = %v, want add failed", err)
	}
	calls := sub.allCalls()
	if len(calls) != 3 {
		t.Fatalf("calls = %+v, want snapshot, failed mutation, restore", calls)
	}
	if !strings.Contains(calls[2].script, ".property(Cardinality.list,k,old0") ||
		!strings.Contains(calls[2].script, ".property(Cardinality.list,k,old1") {
		t.Fatalf("restore script = %q, want LIST cardinality", calls[2].script)
	}
}
