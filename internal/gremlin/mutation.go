package gremlin

import (
	"context"
	"errors"
	"fmt"
	"math"
	"reflect"
	"sort"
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

type metaPair struct {
	Key   string
	Value any
}

type vertexPropertySnapshot struct {
	Value any
	Meta  []metaPair
}

func rawMapGet(v any, key string) (any, bool) {
	rv := reflect.ValueOf(v)
	if rv.Kind() != reflect.Map {
		return nil, false
	}
	iter := rv.MapRange()
	for iter.Next() {
		if fmt.Sprint(iter.Key().Interface()) == key {
			return iter.Value().Interface(), true
		}
	}
	return nil, false
}

func metaPairs(v any) []metaPair {
	rv := reflect.ValueOf(v)
	if rv.Kind() != reflect.Map || rv.IsNil() {
		return nil
	}
	pairs := make([]metaPair, 0, rv.Len())
	iter := rv.MapRange()
	for iter.Next() {
		pairs = append(pairs, metaPair{
			Key:   fmt.Sprint(iter.Key().Interface()),
			Value: iter.Value().Interface(),
		})
	}
	sort.Slice(pairs, func(i, j int) bool { return pairs[i].Key < pairs[j].Key })
	return pairs
}

func (r *Reader) vertexPropertySnapshots(ctx context.Context, id any, key string) ([]vertexPropertySnapshot, error) {
	script := r.src() + ".V(v).properties(k).project('value','meta').by(T.value).by(valueMap()).fold()"
	res, err := r.sub.Submit(ctx, script, map[string]any{"v": id, "k": key}, DefaultQueryTimeout, 0)
	if err != nil {
		return nil, err
	}
	rows, err := firstList(res)
	if err != nil {
		return nil, err
	}
	snapshots := make([]vertexPropertySnapshot, 0, len(rows))
	for _, row := range rows {
		value, ok := rawMapGet(row, "value")
		if !ok {
			return nil, errors.New("vertex property snapshot missing value")
		}
		metaRaw, _ := rawMapGet(row, "meta")
		snapshots = append(snapshots, vertexPropertySnapshot{Value: value, Meta: metaPairs(metaRaw)})
	}
	return snapshots, nil
}

func metaBindings(meta []metaPair, bindings map[string]any, prefix string, index int) string {
	var b strings.Builder
	for j, pair := range meta {
		keyBinding := fmt.Sprintf("%sk%d_%d", prefix, index, j)
		valueBinding := fmt.Sprintf("%sv%d_%d", prefix, index, j)
		bindings[keyBinding] = pair.Key
		bindings[valueBinding] = pair.Value
		fmt.Fprintf(&b, ",%s,%s", keyBinding, valueBinding)
	}
	return b.String()
}

func restoreCardinality(old []vertexPropertySnapshot, requested string) string {
	if len(old) <= 1 {
		return "single"
	}
	for i := 0; i < len(old); i++ {
		for j := i + 1; j < len(old); j++ {
			if reflect.DeepEqual(old[i].Value, old[j].Value) {
				return "list"
			}
		}
	}
	// shortcut: TinkerPop does not expose the original cardinality; unique old
	// values use the requested cardinality, duplicates must be restored as LIST.
	if requested == "list" {
		return "list"
	}
	return "set"
}

func (r *Reader) propertyUpdateScript(req PropertyUpdateRequest, old []vertexPropertySnapshot, bindings map[string]any) string {
	if req.Kind == "edge" {
		return fmt.Sprintf("%s.E(e).property(k,val0).iterate()", r.src())
	}
	if req.Cardinality == "single" {
		var b strings.Builder
		fmt.Fprintf(&b, "%s.V(v).property(Cardinality.single,k,val0", r.src())
		if len(old) > 0 {
			b.WriteString(metaBindings(old[0].Meta, bindings, "m", 0))
		}
		b.WriteString(").iterate()")
		return b.String()
	}
	var b strings.Builder
	fmt.Fprintf(&b, "%s.V(v).properties(k).drop().iterate(); %s.V(v)", r.src(), r.src())
	for i := range req.Values {
		fmt.Fprintf(&b, ".property(Cardinality.%s,k,val%d", req.Cardinality, i)
		if i < len(old) {
			b.WriteString(metaBindings(old[i].Meta, bindings, "m", i))
		}
		b.WriteString(")")
	}
	b.WriteString(".iterate()")
	return b.String()
}

func (r *Reader) restoreVertexPropertiesScript(cardinality string, old []vertexPropertySnapshot, bindings map[string]any) string {
	var b strings.Builder
	fmt.Fprintf(&b, "%s.V(v).properties(k).drop().iterate(); %s.V(v)", r.src(), r.src())
	for i, snapshot := range old {
		valueBinding := fmt.Sprintf("old%d", i)
		bindings[valueBinding] = snapshot.Value
		fmt.Fprintf(&b, ".property(Cardinality.%s,k,%s", cardinality, valueBinding)
		b.WriteString(metaBindings(snapshot.Meta, bindings, "o", i))
		b.WriteString(")")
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
	var old []vertexPropertySnapshot
	if req.Kind == "vertex" {
		old, err = r.vertexPropertySnapshots(ctx, idVal, req.Key)
		if err != nil {
			return ElementDetail{}, err
		}
	}
	if _, err := r.sub.Submit(ctx, r.propertyUpdateScript(req, old, bindings), bindings, DefaultQueryTimeout, 0); err != nil {
		if req.Kind == "vertex" && req.Cardinality != "single" && len(old) > 0 {
			restoreBindings := map[string]any{"v": idVal, "k": req.Key}
			restoreScript := r.restoreVertexPropertiesScript(restoreCardinality(old, req.Cardinality), old, restoreBindings)
			if _, restoreErr := r.sub.Submit(ctx, restoreScript, restoreBindings, DefaultQueryTimeout, 0); restoreErr != nil {
				return ElementDetail{}, fmt.Errorf("%w (restore failed: %v)", err, restoreErr)
			}
		}
		return ElementDetail{}, err
	}
	return r.Element(ctx, ElementRequest{Kind: req.Kind, ID: req.ID})
}
