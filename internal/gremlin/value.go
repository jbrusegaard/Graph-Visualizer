package gremlin

import (
	"fmt"
	"strconv"

	"github.com/google/uuid"
)

// ID is a JSON-safe typed Gremlin element identifier.
type ID struct {
	Type  string `json:"type"` // string|int|long|uuid|other
	Value string `json:"value"`
}

// Scalar is a typed Gremlin scalar value.
type Scalar struct {
	Kind  string `json:"kind"` // string|int|long|bigint|double|bool|date|uuid|null|other
	Value any    `json:"value"`
}

// MapEntry is one entry of a Gremlin map result. Keys can be non-string
// (tokens, elements), so entries are a list rather than a JSON object.
type MapEntry struct {
	Key   Value `json:"key"`
	Value Value `json:"value"`
}

// Value is the tagged JSON representation of any Gremlin result value.
type Value struct {
	Type      string             `json:"type"` // vertex|edge|vertexProperty|property|map|list|set|path|scalar
	Scalar    *Scalar            `json:"scalar,omitempty"`
	ID        *ID                `json:"id,omitempty"`
	Label     string             `json:"label,omitempty"`
	Props     map[string][]Value `json:"props,omitempty"`
	OutV      *ID                `json:"outV,omitempty"`
	InV       *ID                `json:"inV,omitempty"`
	Key       string             `json:"key,omitempty"`
	PropValue *Value             `json:"propValue,omitempty"`
	Entries   []MapEntry         `json:"entries,omitempty"`
	Items     []Value            `json:"items,omitempty"`
	Labels    [][]string         `json:"labels,omitempty"`
}

// Vertex is a vertex summary used by browse endpoints and the graph canvas.
type Vertex struct {
	ID    ID                 `json:"id"`
	Label string             `json:"label"`
	Props map[string][]Value `json:"props"`
}

// Edge is an edge summary used by browse endpoints and the graph canvas.
type Edge struct {
	ID    ID                 `json:"id"`
	Label string             `json:"label"`
	OutV  ID                 `json:"outV"`
	InV   ID                 `json:"inV"`
	Props map[string][]Value `json:"props,omitempty"`
}

func scalarValue(kind string, value any) Value {
	return Value{Type: "scalar", Scalar: &Scalar{Kind: kind, Value: value}}
}

func scalarToID(s Scalar) ID {
	switch s.Kind {
	case "string", "int", "long", "uuid":
		return ID{Type: s.Kind, Value: fmt.Sprint(s.Value)}
	default:
		return ID{Type: "other", Value: fmt.Sprint(s.Value)}
	}
}

// idToGo converts a typed ID back into the Go value used as a binding.
func idToGo(id ID) (any, error) {
	switch id.Type {
	case "string":
		return id.Value, nil
	case "int":
		n, err := strconv.ParseInt(id.Value, 10, 32)
		if err != nil {
			return nil, fmt.Errorf("invalid int id %q: %w", id.Value, err)
		}
		return int32(n), nil
	case "long":
		n, err := strconv.ParseInt(id.Value, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("invalid long id %q: %w", id.Value, err)
		}
		return n, nil
	case "uuid":
		u, err := uuid.Parse(id.Value)
		if err != nil {
			return nil, fmt.Errorf("invalid uuid id %q: %w", id.Value, err)
		}
		return u, nil
	default:
		return nil, fmt.Errorf("unsupported id type %q", id.Type)
	}
}
