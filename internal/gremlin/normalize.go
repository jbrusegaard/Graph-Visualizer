package gremlin

import (
	"fmt"
	"math"
	"math/big"
	"reflect"
	"sort"
	"strconv"
	"time"

	gremlingo "github.com/apache/tinkerpop/gremlin-go/v3/driver"
	"github.com/google/uuid"
)

// Normalize converts a gremlin-go result value into the tagged JSON model.
func Normalize(v any) Value {
	switch x := v.(type) {
	case nil:
		return scalarValue("null", nil)
	case string:
		return scalarValue("string", x)
	case bool:
		return scalarValue("bool", x)
	case int8:
		return scalarValue("int", strconv.FormatInt(int64(x), 10))
	case int16:
		return scalarValue("int", strconv.FormatInt(int64(x), 10))
	case int32:
		return scalarValue("int", strconv.FormatInt(int64(x), 10))
	case int:
		return scalarValue("long", strconv.FormatInt(int64(x), 10))
	case int64:
		return scalarValue("long", strconv.FormatInt(x, 10))
	case float32:
		return floatValue(float64(x))
	case float64:
		return floatValue(x)
	case big.Int:
		return scalarValue("bigint", x.String())
	case *big.Int:
		if x == nil {
			return scalarValue("null", nil)
		}
		return scalarValue("bigint", x.String())
	case *gremlingo.BigDecimal:
		if x == nil {
			return scalarValue("null", nil)
		}
		return bigDecimalValue(x)
	case gremlingo.BigDecimal:
		return bigDecimalValue(&x)
	case time.Time:
		return scalarValue("date", x.Format(time.RFC3339Nano))
	case uuid.UUID:
		return scalarValue("uuid", x.String())
	case *gremlingo.Vertex:
		if x == nil {
			return scalarValue("null", nil)
		}
		id := idFromAny(x.Id)
		return Value{Type: "vertex", ID: &id, Label: x.Label, Props: collectProps(x.Properties)}
	case gremlingo.Vertex:
		return Normalize(&x)
	case *gremlingo.Edge:
		if x == nil {
			return scalarValue("null", nil)
		}
		id := idFromAny(x.Id)
		outID := idFromAny(x.OutV.Id)
		inID := idFromAny(x.InV.Id)
		return Value{Type: "edge", ID: &id, Label: x.Label, OutV: &outID, InV: &inID, Props: collectProps(x.Properties)}
	case gremlingo.Edge:
		return Normalize(&x)
	case *gremlingo.VertexProperty:
		if x == nil {
			return scalarValue("null", nil)
		}
		pv := Normalize(x.Value)
		return Value{Type: "vertexProperty", Key: propertyKey(x.Label, x.Key), PropValue: &pv}
	case gremlingo.VertexProperty:
		return Normalize(&x)
	case *gremlingo.Property:
		if x == nil {
			return scalarValue("null", nil)
		}
		pv := Normalize(x.Value)
		return Value{Type: "property", Key: x.Key, PropValue: &pv}
	case gremlingo.Property:
		return Normalize(&x)
	case *gremlingo.Path:
		if x == nil {
			return scalarValue("null", nil)
		}
		return pathValue(x.Objects, x.Labels)
	case gremlingo.Path:
		return Normalize(&x)
	case gremlingo.Set:
		rv := reflect.ValueOf(x)
		if rv.Kind() == reflect.Pointer && rv.IsNil() {
			return scalarValue("null", nil)
		}
		items := make([]Value, 0, len(x.ToSlice()))
		for _, item := range x.ToSlice() {
			items = append(items, Normalize(item))
		}
		return Value{Type: "set", Items: items}
	}

	rv := reflect.ValueOf(v)
	switch rv.Kind() {
	case reflect.Slice, reflect.Array:
		items := make([]Value, 0, rv.Len())
		for i := 0; i < rv.Len(); i++ {
			items = append(items, Normalize(rv.Index(i).Interface()))
		}
		return Value{Type: "list", Items: items}
	case reflect.Map:
		return mapValue(rv)
	case reflect.Pointer:
		if rv.IsNil() {
			return scalarValue("null", nil)
		}
		return Normalize(rv.Elem().Interface())
	}
	return scalarValue("other", fmt.Sprint(v))
}

func floatValue(f float64) Value {
	switch {
	case math.IsNaN(f):
		return scalarValue("double", "NaN")
	case math.IsInf(f, 1):
		return scalarValue("double", "+Inf")
	case math.IsInf(f, -1):
		return scalarValue("double", "-Inf")
	default:
		return scalarValue("double", f)
	}
}

func bigDecimalValue(d *gremlingo.BigDecimal) Value {
	if d.UnscaledValue == nil {
		return scalarValue("null", nil)
	}
	f := new(big.Float).SetInt(d.UnscaledValue)
	if d.Scale != 0 {
		scale := int64(d.Scale)
		if scale < 0 {
			scale = -scale
		}
		pow := new(big.Float).SetInt(new(big.Int).Exp(big.NewInt(10), big.NewInt(scale), nil))
		if d.Scale > 0 {
			f.Quo(f, pow)
		} else {
			f.Mul(f, pow)
		}
	}
	out, _ := f.Float64()
	return floatValue(out)
}

func pathValue(objects []any, labels []gremlingo.Set) Value {
	items := make([]Value, 0, len(objects))
	for _, o := range objects {
		items = append(items, Normalize(o))
	}
	outLabels := make([][]string, 0, len(labels))
	for _, l := range labels {
		names := []string{}
		if l != nil {
			for _, n := range l.ToSlice() {
				names = append(names, fmt.Sprint(n))
			}
		}
		outLabels = append(outLabels, names)
	}
	return Value{Type: "path", Items: items, Labels: outLabels}
}

func mapValue(rv reflect.Value) Value {
	type sortableEntry struct {
		entry MapEntry
		key   string
	}
	entries := make([]sortableEntry, 0, rv.Len())
	iter := rv.MapRange()
	for iter.Next() {
		k := Normalize(iter.Key().Interface())
		entries = append(entries, sortableEntry{
			entry: MapEntry{Key: k, Value: Normalize(iter.Value().Interface())},
			key:   sortKey(k),
		})
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].key < entries[j].key })
	out := make([]MapEntry, 0, len(entries))
	for _, e := range entries {
		out = append(out, e.entry)
	}
	return Value{Type: "map", Entries: out}
}

func sortKey(v Value) string {
	if v.Type == "scalar" && v.Scalar != nil {
		return fmt.Sprint(v.Scalar.Value)
	}
	if v.ID != nil {
		return v.ID.Value
	}
	return v.Type
}

// collectProps extracts property key -> values from a gremlin-go element's
// Properties field (which holds []any of VertexProperty/Property, or nil).
func collectProps(properties any) map[string][]Value {
	out := make(map[string][]Value)
	if properties == nil {
		return out
	}
	rv := reflect.ValueOf(properties)
	if rv.Kind() != reflect.Slice && rv.Kind() != reflect.Array {
		return out
	}
	for i := 0; i < rv.Len(); i++ {
		switch p := rv.Index(i).Interface().(type) {
		case *gremlingo.VertexProperty:
			if p != nil {
				key := propertyKey(p.Label, p.Key)
				out[key] = append(out[key], Normalize(p.Value))
			}
		case gremlingo.VertexProperty:
			key := propertyKey(p.Label, p.Key)
			out[key] = append(out[key], Normalize(p.Value))
		case *gremlingo.Property:
			if p != nil {
				out[p.Key] = append(out[p.Key], Normalize(p.Value))
			}
		case gremlingo.Property:
			out[p.Key] = append(out[p.Key], Normalize(p.Value))
		}
	}
	return out
}

func propertyKey(label, key string) string {
	if label != "" {
		return label
	}
	return key
}

func idFromAny(v any) ID {
	switch x := v.(type) {
	case string:
		return ID{Type: "string", Value: x}
	case int8:
		return ID{Type: "int", Value: strconv.FormatInt(int64(x), 10)}
	case int16:
		return ID{Type: "int", Value: strconv.FormatInt(int64(x), 10)}
	case int32:
		return ID{Type: "int", Value: strconv.FormatInt(int64(x), 10)}
	case int:
		return ID{Type: "long", Value: strconv.FormatInt(int64(x), 10)}
	case int64:
		return ID{Type: "long", Value: strconv.FormatInt(x, 10)}
	case uuid.UUID:
		return ID{Type: "uuid", Value: x.String()}
	case *big.Int:
		if x != nil {
			return ID{Type: "other", Value: x.String()}
		}
	case big.Int:
		return ID{Type: "other", Value: x.String()}
	case nil:
		return ID{Type: "other", Value: ""}
	default:
		return ID{Type: "other", Value: fmt.Sprint(v)}
	}
	return ID{Type: "other", Value: ""}
}
