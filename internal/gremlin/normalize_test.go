package gremlin

import (
	"math"
	"math/big"
	"reflect"
	"testing"
	"time"

	gremlingo "github.com/apache/tinkerpop/gremlin-go/v3/driver"
	"github.com/google/uuid"
)

func TestNormalizeScalars(t *testing.T) {
	cases := []struct {
		name string
		in   any
		kind string
		want any
	}{
		{"string", "hi", "string", "hi"},
		{"bool", true, "bool", true},
		{"int32", int32(7), "int", "7"},
		{"int", 7, "long", "7"},
		{"int64", int64(1) << 40, "long", "1099511627776"},
		{"double", 2.5, "double", 2.5},
		{"nan", math.NaN(), "double", "NaN"},
		{"bigint", big.NewInt(123), "bigint", "123"},
		{"bigintPtr", big.NewInt(456), "bigint", "456"},
		{"bigdecimal", &gremlingo.BigDecimal{Scale: 1, UnscaledValue: big.NewInt(5)}, "double", 0.5},
		{"bigdecimalValue", gremlingo.BigDecimal{Scale: 0, UnscaledValue: big.NewInt(42)}, "double", 42.0},
		{"date", time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), "date", "2026-01-02T03:04:05Z"},
		{"uuid", uuid.MustParse("6ba7b810-9dad-11d1-80b4-00c04fd430c8"), "uuid", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"},
		{"nil", nil, "null", nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := Normalize(tc.in)
			if got.Type != "scalar" || got.Scalar == nil {
				t.Fatalf("Normalize(%#v) = %+v, want scalar", tc.in, got)
			}
			if got.Scalar.Kind != tc.kind || !reflect.DeepEqual(got.Scalar.Value, tc.want) {
				t.Fatalf("Normalize(%#v) = kind %q value %#v, want kind %q value %#v",
					tc.in, got.Scalar.Kind, got.Scalar.Value, tc.kind, tc.want)
			}
		})
	}
}

func TestNormalizeVertexProperties(t *testing.T) {
	v := &gremlingo.Vertex{Element: gremlingo.Element{
		Id:    "v42",
		Label: "person",
		Properties: []any{
			&gremlingo.VertexProperty{Element: gremlingo.Element{Label: "name"}, Value: "Alice"},
			&gremlingo.VertexProperty{Element: gremlingo.Element{Label: "tags"}, Value: "alpha"},
			&gremlingo.VertexProperty{Element: gremlingo.Element{Label: "tags"}, Value: "beta"},
		},
	}}
	got := Normalize(v)
	if got.Type != "vertex" || got.ID == nil || *got.ID != (ID{Type: "string", Value: "v42"}) || got.Label != "person" {
		t.Fatalf("vertex header = %+v", got)
	}
	if len(got.Props["name"]) != 1 || got.Props["name"][0].Scalar == nil || got.Props["name"][0].Scalar.Value != "Alice" {
		t.Fatalf("name props = %+v", got.Props["name"])
	}
	tags := got.Props["tags"]
	if len(tags) != 2 || tags[0].Scalar.Value != "alpha" || tags[1].Scalar.Value != "beta" {
		t.Fatalf("tags props = %+v", tags)
	}
}

func TestNormalizeVertexPropertyKeyFallback(t *testing.T) {
	v := &gremlingo.Vertex{Element: gremlingo.Element{
		Id:    "v1",
		Label: "p",
		Properties: []any{
			&gremlingo.VertexProperty{Key: "name", Value: "x"},
		},
	}}
	got := Normalize(v)
	if len(got.Props["name"]) != 1 || got.Props["name"][0].Scalar == nil || got.Props["name"][0].Scalar.Value != "x" {
		t.Fatalf("props = %+v", got.Props)
	}
}

func TestNormalizeEdge(t *testing.T) {
	e := &gremlingo.Edge{
		Element: gremlingo.Element{
			Id:    "e1",
			Label: "knows",
			Properties: []any{
				&gremlingo.Property{Key: "weight", Value: 0.5},
			},
		},
		OutV: gremlingo.Vertex{Element: gremlingo.Element{Id: "v1", Label: "person"}},
		InV:  gremlingo.Vertex{Element: gremlingo.Element{Id: "v2", Label: "person"}},
	}
	got := Normalize(e)
	if got.Type != "edge" || got.ID == nil || *got.ID != (ID{Type: "string", Value: "e1"}) || got.Label != "knows" {
		t.Fatalf("edge header = %+v", got)
	}
	if got.OutV == nil || *got.OutV != (ID{Type: "string", Value: "v1"}) {
		t.Fatalf("outV = %+v", got.OutV)
	}
	if got.InV == nil || *got.InV != (ID{Type: "string", Value: "v2"}) {
		t.Fatalf("inV = %+v", got.InV)
	}
	w := got.Props["weight"]
	if len(w) != 1 || w[0].Scalar == nil || w[0].Scalar.Kind != "double" || w[0].Scalar.Value != 0.5 {
		t.Fatalf("weight = %+v", w)
	}
}

func TestNormalizeMapSortedAndNonStringKeys(t *testing.T) {
	got := Normalize(map[any]any{"name": "Alice", "age": int32(31)})
	if got.Type != "map" || len(got.Entries) != 2 {
		t.Fatalf("map = %+v", got)
	}
	if got.Entries[0].Key.Scalar == nil || got.Entries[0].Key.Scalar.Value != "age" {
		t.Fatalf("first entry key = %+v", got.Entries[0].Key)
	}
	if got.Entries[1].Key.Scalar == nil || got.Entries[1].Key.Scalar.Value != "name" {
		t.Fatalf("second entry key = %+v", got.Entries[1].Key)
	}

	nonString := Normalize(map[any]any{int32(1): "x"})
	if nonString.Type != "map" || len(nonString.Entries) != 1 {
		t.Fatalf("non-string map = %+v", nonString)
	}
	k := nonString.Entries[0].Key
	if k.Type != "scalar" || k.Scalar == nil || k.Scalar.Kind != "int" || k.Scalar.Value != "1" {
		t.Fatalf("non-string key = %+v", k)
	}
}

func TestNormalizeListSetPath(t *testing.T) {
	list := Normalize([]any{"a", "b"})
	if list.Type != "list" || len(list.Items) != 2 || list.Items[0].Scalar == nil || list.Items[0].Scalar.Value != "a" {
		t.Fatalf("list = %+v", list)
	}

	set := Normalize(gremlingo.NewSimpleSet("a", "b"))
	if set.Type != "set" || len(set.Items) != 2 {
		t.Fatalf("set = %+v", set)
	}

	p := &gremlingo.Path{
		Labels:  []gremlingo.Set{gremlingo.NewSimpleSet("a"), gremlingo.NewSimpleSet("b")},
		Objects: []any{"x", "y"},
	}
	got := Normalize(p)
	if got.Type != "path" || len(got.Items) != 2 || len(got.Labels) != 2 {
		t.Fatalf("path = %+v", got)
	}
	if got.Labels[0][0] != "a" || got.Labels[1][0] != "b" {
		t.Fatalf("path labels = %+v", got.Labels)
	}
}

func TestScalarToID(t *testing.T) {
	cases := []struct {
		s    Scalar
		want ID
	}{
		{Scalar{Kind: "string", Value: "alice"}, ID{Type: "string", Value: "alice"}},
		{Scalar{Kind: "int", Value: "7"}, ID{Type: "int", Value: "7"}},
		{Scalar{Kind: "long", Value: "1001"}, ID{Type: "long", Value: "1001"}},
		{Scalar{Kind: "uuid", Value: "6ba7b810-9dad-11d1-80b4-00c04fd430c8"}, ID{Type: "uuid", Value: "6ba7b810-9dad-11d1-80b4-00c04fd430c8"}},
		{Scalar{Kind: "double", Value: 1.5}, ID{Type: "other", Value: "1.5"}},
	}
	for _, tc := range cases {
		if got := scalarToID(tc.s); got != tc.want {
			t.Errorf("scalarToID(%+v) = %+v, want %+v", tc.s, got, tc.want)
		}
	}
}

func TestIDToGo(t *testing.T) {
	u := uuid.MustParse("6ba7b810-9dad-11d1-80b4-00c04fd430c8")
	cases := []struct {
		id      ID
		want    any
		wantErr bool
	}{
		{ID{Type: "string", Value: "alice"}, "alice", false},
		{ID{Type: "int", Value: "7"}, int32(7), false},
		{ID{Type: "long", Value: "7"}, int64(7), false},
		{ID{Type: "uuid", Value: "6ba7b810-9dad-11d1-80b4-00c04fd430c8"}, u, false},
		{ID{Type: "other", Value: "x"}, nil, true},
		{ID{Type: "int", Value: "abc"}, nil, true},
		{ID{Type: "long", Value: "abc"}, nil, true},
		{ID{Type: "uuid", Value: "not-a-uuid"}, nil, true},
	}
	for _, tc := range cases {
		got, err := idToGo(tc.id)
		if tc.wantErr {
			if err == nil {
				t.Errorf("idToGo(%+v) = %v, want error", tc.id, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("idToGo(%+v) error: %v", tc.id, err)
			continue
		}
		if !reflect.DeepEqual(got, tc.want) {
			t.Errorf("idToGo(%+v) = %#v, want %#v", tc.id, got, tc.want)
		}
	}
}
