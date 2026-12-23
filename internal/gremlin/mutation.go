package gremlin

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

// ErrInvalidPropertyUpdate marks a property update rejected before any
// mutation is submitted.
var ErrInvalidPropertyUpdate = errors.New("invalid property update")

// MaxPropertyValues bounds a single multi-valued property update.
const MaxPropertyValues = 100

// PropertyValue is one typed scalar in a property update. Numeric and big
// integer values arrive as text so JSON numbers cannot lose precision.
type PropertyValue struct {
	Kind  string `json:"kind"`
	Value any    `json:"value"`
}

// PropertyUpdateRequest replaces one property's values on a vertex or edge.
type PropertyUpdateRequest struct {
	Kind        string          `json:"kind"`
	ID          ID              `json:"id"`
	Key         string          `json:"key"`
	Cardinality string          `json:"cardinality"`
	Values      []PropertyValue `json:"values"`
}

func invalidPropertyUpdate(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalidPropertyUpdate, fmt.Sprintf(format, args...))
}

func parsePropertyValue(v PropertyValue) (any, error) {
	if v.Kind == "bool" {
		b, ok := v.Value.(bool)
		if !ok {
			return nil, invalidPropertyUpdate("bool value must be a boolean")
		}
		return b, nil
	}
	s, ok := v.Value.(string)
	if !ok {
		return nil, invalidPropertyUpdate("%s value must be text", v.Kind)
	}
	switch v.Kind {
	case "string":
		return s, nil
	case "int":
		n, err := strconv.ParseInt(s, 10, 32)
		if err != nil {
			return nil, invalidPropertyUpdate("invalid int %q", s)
		}
		return int32(n), nil
	case "long":
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return nil, invalidPropertyUpdate("invalid long %q", s)
		}
		return n, nil
	case "double":
		f, err := strconv.ParseFloat(s, 64)
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return nil, invalidPropertyUpdate("invalid double %q", s)
		}
		return f, nil
	case "date":
		t, err := time.Parse(time.RFC3339Nano, s)
		if err != nil {
			return nil, invalidPropertyUpdate("invalid date %q", s)
		}
		return t, nil
	case "uuid":
		u, err := uuid.Parse(s)
		if err != nil {
			return nil, invalidPropertyUpdate("invalid uuid %q", s)
		}
		return u, nil
	default:
		return nil, invalidPropertyUpdate("unsupported value kind %q", v.Kind)
	}
}

func validatePropertyUpdate(req PropertyUpdateRequest) ([]any, error) {
	if req.Kind != "vertex" && req.Kind != "edge" {
		return nil, invalidPropertyUpdate("kind must be vertex or edge")
	}
	if strings.TrimSpace(req.Key) == "" {
		return nil, invalidPropertyUpdate("key is required")
	}
	switch req.Cardinality {
	case "single", "set", "list":
	default:
		return nil, invalidPropertyUpdate("cardinality must be single, set or list")
	}
	if len(req.Values) < 1 || len(req.Values) > MaxPropertyValues {
		return nil, invalidPropertyUpdate("values must contain between 1 and %d items", MaxPropertyValues)
	}
	if req.Kind == "edge" {
		if req.Cardinality != "single" || len(req.Values) != 1 {
			return nil, invalidPropertyUpdate("edge properties are single-valued")
		}
	} else if req.Cardinality == "single" && len(req.Values) != 1 {
		return nil, invalidPropertyUpdate("single cardinality requires one value")
	}
	parsed := make([]any, len(req.Values))
	for i, v := range req.Values {
		p, err := parsePropertyValue(v)
		if err != nil {
			return nil, err
		}
		parsed[i] = p
	}
	return parsed, nil
}

func (r *Reader) propertyUpdateScript(req PropertyUpdateRequest) string {
	if req.Kind == "edge" {
		return fmt.Sprintf("%s.E(e).property(k,val0).iterate()", r.src())
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%s.V(v).properties(k).drop().iterate(); %s.V(v)", r.src(), r.src())
	for i := range req.Values {
		fmt.Fprintf(&b, ".property(Cardinality.%s,k,val%d)", req.Cardinality, i)
	}
	b.WriteString(".iterate()")
	return b.String()
}

// UpdateProperty replaces one property on a vertex or edge using bound values,
// then returns the freshly loaded element detail.
func (r *Reader) UpdateProperty(ctx context.Context, req PropertyUpdateRequest) (ElementDetail, error) {
	parsed, err := validatePropertyUpdate(req)
	if err != nil {
		return ElementDetail{}, err
	}
	idVal, err := idToGo(req.ID)
	if err != nil {
		return ElementDetail{}, invalidPropertyUpdate("invalid id: %v", err)
	}
	bindings := map[string]any{"k": req.Key}
	if req.Kind == "edge" {
		bindings["e"] = idVal
	} else {
		bindings["v"] = idVal
	}
	for i, v := range parsed {
		bindings[fmt.Sprintf("val%d", i)] = v
	}
	if _, err := r.sub.Submit(ctx, r.propertyUpdateScript(req), bindings, DefaultQueryTimeout, 0); err != nil {
		return ElementDetail{}, err
	}
	return r.Element(ctx, ElementRequest{Kind: req.Kind, ID: req.ID})
}
