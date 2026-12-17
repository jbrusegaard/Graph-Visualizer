package gremlin

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ErrNotFound is returned when a requested element does not exist.
var ErrNotFound = errors.New("element not found")

const (
	// SchemaSampleSize is how many elements schema label/property-key samples read.
	SchemaSampleSize = 1000
	// CountTimeout bounds the exact groupCount queries used for label counts.
	CountTimeout = 10 * time.Second
	// DefaultQueryTimeout is the server-side evaluation timeout for console queries.
	DefaultQueryTimeout = 30 * time.Second
)

// LabelCount is one label and its element count (nil when the count timed out).
type LabelCount struct {
	Label string `json:"label"`
	Count *int64 `json:"count"`
}

// Schema is the connection's label and property-key overview.
type Schema struct {
	VertexLabels       []LabelCount `json:"vertexLabels"`
	EdgeLabels         []LabelCount `json:"edgeLabels"`
	VertexPropertyKeys []string     `json:"vertexPropertyKeys"`
	EdgePropertyKeys   []string     `json:"edgePropertyKeys"`
	Warnings           []string     `json:"warnings,omitempty"`
}

// ElementsRequest asks for one page of elements of a label.
type ElementsRequest struct {
	Kind   string `json:"kind"` // "vertex"|"edge"
	Label  string `json:"label"`
	Offset int64  `json:"offset"`
	Limit  int64  `json:"limit"`
	Search string `json:"search,omitempty"`
}

// ElementsResult is one page of elements plus whether more rows exist.
type ElementsResult struct {
	Elements []Value `json:"elements"`
	HasMore  bool    `json:"hasMore"`
}

// ElementRequest asks for the detail of one vertex or edge.
type ElementRequest struct {
	Kind string `json:"kind"`
	ID   ID     `json:"id"`
}

// ElementDetail carries either a vertex detail or an edge detail.
type ElementDetail struct {
	Kind   string        `json:"kind"`
	Vertex *VertexDetail `json:"vertex,omitempty"`
	Edge   *EdgeDetail   `json:"edge,omitempty"`
}

// VertexDetail is a vertex with its outgoing and incoming edges.
type VertexDetail struct {
	Vertex   Vertex             `json:"vertex"`
	OutEdges []EdgeWithNeighbor `json:"outEdges"`
	InEdges  []EdgeWithNeighbor `json:"inEdges"`
}

// EdgeWithNeighbor is an edge and the vertex at its far end.
type EdgeWithNeighbor struct {
	Edge  Edge   `json:"edge"`
	Other Vertex `json:"other"`
	Dir   string `json:"dir"` // "out"|"in"
}

// EdgeDetail is an edge with its endpoint vertices.
type EdgeDetail struct {
	Edge Edge   `json:"edge"`
	OutV Vertex `json:"outV"`
	InV  Vertex `json:"inV"`
}

// NeighborsRequest asks for the neighborhood of a vertex.
type NeighborsRequest struct {
	ID        ID       `json:"id"`
	Direction string   `json:"direction"` // "out"|"in"|"both"
	Labels    []string `json:"labels,omitempty"`
}

// Subgraph is a set of vertices and the edges between them.
type Subgraph struct {
	Nodes []Vertex `json:"nodes"`
	Edges []Edge   `json:"edges"`
}

// QueryRequest is an arbitrary Gremlin script submitted from the console.
type QueryRequest struct {
	Script     string         `json:"script"`
	Bindings   map[string]any `json:"bindings,omitempty"`
	TimeoutMs  int            `json:"timeoutMs,omitempty"`
	MaxResults int            `json:"maxResults,omitempty"`
}

// QueryResult is the normalized console result.
type QueryResult struct {
	Results   []Value `json:"results"`
	Truncated bool    `json:"truncated"`
}

func (r *Reader) src() string {
	if r.source == "" {
		return "g"
	}
	return r.source
}

func idKey(id ID) string {
	return id.Type + ":" + id.Value
}

// Schema discovers labels, property keys and (best-effort) label counts.
func (r *Reader) Schema(ctx context.Context) (Schema, error) {
	type sampleOut struct {
		res SubmitResult
		err error
	}
	type indexed struct {
		idx int
		out sampleOut
	}
	ch := make(chan indexed, 6)
	n := map[string]any{"n": int64(SchemaSampleSize)}
	run := func(idx int, script string, bindings map[string]any) {
		res, err := r.sub.Submit(ctx, script, bindings, CountTimeout, 0)
		ch <- indexed{idx: idx, out: sampleOut{res: res, err: err}}
	}
	go run(0, r.src()+".V().limit(n).label().dedup().fold()", n)
	go run(1, r.src()+".E().limit(n).label().dedup().fold()", n)
	go run(2, r.src()+".V().limit(n).properties().key().dedup().fold()", n)
	go run(3, r.src()+".E().limit(n).properties().key().dedup().fold()", n)
	go run(4, r.src()+".V().groupCount().by(T.label)", nil)
	go run(5, r.src()+".E().groupCount().by(T.label)", nil)
	out := make([]sampleOut, 6)
	for i := 0; i < 6; i++ {
		item := <-ch
		out[item.idx] = item.out
	}

	if out[0].err != nil {
		return Schema{}, fmt.Errorf("vertex label sample: %w", out[0].err)
	}
	if out[1].err != nil {
		return Schema{}, fmt.Errorf("edge label sample: %w", out[1].err)
	}
	vLabels, err := parseStringList(out[0].res)
	if err != nil {
		return Schema{}, fmt.Errorf("vertex label sample: %w", err)
	}
	eLabels, err := parseStringList(out[1].res)
	if err != nil {
		return Schema{}, fmt.Errorf("edge label sample: %w", err)
	}

	var warnings []string
	var vKeys, eKeys []string
	if out[2].err != nil {
		warnings = append(warnings, fmt.Sprintf("vertex property keys unavailable: %v", out[2].err))
	} else if keys, err := parseStringList(out[2].res); err != nil {
		warnings = append(warnings, fmt.Sprintf("vertex property keys unavailable: %v", err))
	} else {
		vKeys = keys
		r.setKeys("vertex", keys)
	}
	if out[3].err != nil {
		warnings = append(warnings, fmt.Sprintf("edge property keys unavailable: %v", out[3].err))
	} else if keys, err := parseStringList(out[3].res); err != nil {
		warnings = append(warnings, fmt.Sprintf("edge property keys unavailable: %v", err))
	} else {
		eKeys = keys
		r.setKeys("edge", keys)
	}

	var vCounts, eCounts map[string]int64
	if out[4].err != nil {
		warnings = append(warnings, fmt.Sprintf("vertex label counts unavailable: %v", out[4].err))
	} else if counts, err := parseCountMapResult(out[4].res); err != nil {
		warnings = append(warnings, fmt.Sprintf("vertex label counts unavailable: %v", err))
	} else {
		vCounts = counts
	}
	if out[5].err != nil {
		warnings = append(warnings, fmt.Sprintf("edge label counts unavailable: %v", out[5].err))
	} else if counts, err := parseCountMapResult(out[5].res); err != nil {
		warnings = append(warnings, fmt.Sprintf("edge label counts unavailable: %v", err))
	} else {
		eCounts = counts
	}

	sort.Strings(vKeys)
	sort.Strings(eKeys)
	return Schema{
		VertexLabels:       mergeLabels(vLabels, vCounts),
		EdgeLabels:         mergeLabels(eLabels, eCounts),
		VertexPropertyKeys: vKeys,
		EdgePropertyKeys:   eKeys,
		Warnings:           warnings,
	}, nil
}

func mergeLabels(sampled []string, counts map[string]int64) []LabelCount {
	seen := make(map[string]bool, len(sampled)+len(counts))
	for _, l := range sampled {
		seen[l] = true
	}
	for l := range counts {
		seen[l] = true
	}
	labels := make([]string, 0, len(seen))
	for l := range seen {
		labels = append(labels, l)
	}
	sort.Strings(labels)
	out := make([]LabelCount, 0, len(labels))
	for _, l := range labels {
		lc := LabelCount{Label: l}
		if counts != nil {
			c := counts[l]
			lc.Count = &c
		}
		out = append(out, lc)
	}
	return out
}

// Elements returns one page of vertices or edges for a label.
func (r *Reader) Elements(ctx context.Context, req ElementsRequest) (ElementsResult, error) {
	if req.Kind != "vertex" && req.Kind != "edge" {
		return ElementsResult{}, fmt.Errorf("invalid kind %q", req.Kind)
	}
	if req.Label == "" {
		return ElementsResult{}, errors.New("label is required")
	}
	if req.Limit <= 0 {
		return ElementsResult{}, errors.New("limit must be positive")
	}
	if req.Offset < 0 {
		return ElementsResult{}, errors.New("offset must be non-negative")
	}
	bindings := map[string]any{
		"l":  req.Label,
		"lo": req.Offset,
		"hi": req.Offset + req.Limit + 1,
	}
	var script string
	if req.Kind == "vertex" {
		script = r.src() + ".V().hasLabel(l)"
	} else {
		script = r.src() + ".E().hasLabel(l)"
	}
	if req.Search != "" {
		keys, err := r.propertyKeys(ctx, req.Kind)
		if err != nil {
			return ElementsResult{}, err
		}
		fragment, kb := searchOr(keys)
		script += fragment
		for k, v := range kb {
			bindings[k] = v
		}
		bindings["s"] = req.Search
	}
	if req.Kind == "vertex" {
		script += ".range(lo, hi).project('id','label','props').by(T.id).by(T.label).by(valueMap()).fold()"
	} else {
		script += ".range(lo, hi).project('id','label','outV','inV','props').by(T.id).by(T.label).by(outV().id()).by(inV().id()).by(valueMap()).fold()"
	}
	res, err := r.sub.Submit(ctx, script, bindings, DefaultQueryTimeout, 0)
	if err != nil {
		return ElementsResult{}, err
	}
	rows, err := firstList(res)
	if err != nil {
		return ElementsResult{}, err
	}
	elements := make([]Value, 0, len(rows))
	for _, row := range rows {
		m := Normalize(row)
		if req.Kind == "vertex" {
			v, err := vertexFromMapValue(m)
			if err != nil {
				return ElementsResult{}, err
			}
			elements = append(elements, vertexToValue(v))
		} else {
			e, err := edgeFromMapValue(m)
			if err != nil {
				return ElementsResult{}, err
			}
			elements = append(elements, edgeToValue(e))
		}
	}
	hasMore := int64(len(elements)) > req.Limit
	if hasMore {
		elements = elements[:req.Limit]
	}
	return ElementsResult{Elements: elements, HasMore: hasMore}, nil
}

// searchOr builds the or(...) filter used for substring search. Binding
// names are generated (k0, k1, ...) — values are never interpolated.
func searchOr(keys []string) (string, map[string]any) {
	bindings := make(map[string]any, len(keys))
	var b strings.Builder
	b.WriteString(".or(hasId(TextP.containing(s))")
	for i, key := range keys {
		name := fmt.Sprintf("k%d", i)
		bindings[name] = key
		// asString() keeps TextP.containing from casting non-string property
		// values (e.g. an integer age) to String and failing the whole query.
		fmt.Fprintf(&b, ", values(%s).asString().is(TextP.containing(s))", name)
	}
	b.WriteString(")")
	return b.String(), bindings
}

func (r *Reader) propertyKeys(ctx context.Context, kind string) ([]string, error) {
	r.mu.Lock()
	var cached []string
	if kind == "edge" {
		cached = r.edgeKeys
	} else {
		cached = r.vertexKeys
	}
	r.mu.Unlock()
	if cached != nil {
		return cached, nil
	}
	script := r.src() + ".V().limit(n).properties().key().dedup().fold()"
	if kind == "edge" {
		script = r.src() + ".E().limit(n).properties().key().dedup().fold()"
	}
	res, err := r.sub.Submit(ctx, script, map[string]any{"n": int64(SchemaSampleSize)}, CountTimeout, 0)
	if err != nil {
		return nil, err
	}
	keys, err := parseStringList(res)
	if err != nil {
		return nil, err
	}
	r.setKeys(kind, keys)
	return keys, nil
}

func (r *Reader) setKeys(kind string, keys []string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if kind == "edge" {
		r.edgeKeys = keys
	} else {
		r.vertexKeys = keys
	}
}

// Element returns the detail view of a vertex or an edge.
func (r *Reader) Element(ctx context.Context, req ElementRequest) (ElementDetail, error) {
	if req.Kind != "vertex" && req.Kind != "edge" {
		return ElementDetail{}, fmt.Errorf("invalid kind %q", req.Kind)
	}
	idVal, err := idToGo(req.ID)
	if err != nil {
		return ElementDetail{}, err
	}
	if req.Kind == "edge" {
		return r.edgeDetail(ctx, idVal)
	}
	return r.vertexDetail(ctx, idVal)
}

func (r *Reader) vertexScript() string {
	return r.src() + ".V(v).project('id','label','props').by(T.id).by(T.label).by(valueMap())"
}

func (r *Reader) edgesWithOtherScript(direction string, labels []string) string {
	var b strings.Builder
	b.WriteString(r.src())
	b.WriteString(".V(v).")
	if direction == "in" {
		b.WriteString("inE()")
	} else {
		b.WriteString("outE()")
	}
	if len(labels) > 0 {
		b.WriteString(".hasLabel(within(labels))")
	}
	if direction == "in" {
		b.WriteString(".project('id','label','outV','inV','props','other').by(T.id).by(T.label).by(outV().id()).by(inV().id()).by(valueMap()).by(outV().project('id','label','props').by(T.id).by(T.label).by(valueMap())).fold()")
	} else {
		b.WriteString(".project('id','label','outV','inV','props','other').by(T.id).by(T.label).by(outV().id()).by(inV().id()).by(valueMap()).by(inV().project('id','label','props').by(T.id).by(T.label).by(valueMap())).fold()")
	}
	return b.String()
}

func (r *Reader) vertexDetail(ctx context.Context, id any) (ElementDetail, error) {
	bindings := map[string]any{"v": id}
	vertexRes, err := r.sub.Submit(ctx, r.vertexScript(), bindings, DefaultQueryTimeout, 0)
	if err != nil {
		return ElementDetail{}, err
	}
	if len(vertexRes.Results) == 0 {
		return ElementDetail{}, ErrNotFound
	}
	vertex, err := vertexFromMapValue(Normalize(vertexRes.Results[0]))
	if err != nil {
		return ElementDetail{}, err
	}
	outRes, err := r.sub.Submit(ctx, r.edgesWithOtherScript("out", nil), bindings, DefaultQueryTimeout, 0)
	if err != nil {
		return ElementDetail{}, err
	}
	inRes, err := r.sub.Submit(ctx, r.edgesWithOtherScript("in", nil), bindings, DefaultQueryTimeout, 0)
	if err != nil {
		return ElementDetail{}, err
	}
	outEdges, err := parseEdgeWithNeighborRows(outRes, "out")
	if err != nil {
		return ElementDetail{}, err
	}
	inEdges, err := parseEdgeWithNeighborRows(inRes, "in")
	if err != nil {
		return ElementDetail{}, err
	}
	return ElementDetail{
		Kind: "vertex",
		Vertex: &VertexDetail{
			Vertex:   vertex,
			OutEdges: outEdges,
			InEdges:  inEdges,
		},
	}, nil
}

func (r *Reader) edgeDetail(ctx context.Context, id any) (ElementDetail, error) {
	script := r.src() + ".E(e).project('id','label','outV','inV','props','outVertex','inVertex').by(T.id).by(T.label).by(outV().id()).by(inV().id()).by(valueMap()).by(outV().project('id','label','props').by(T.id).by(T.label).by(valueMap())).by(inV().project('id','label','props').by(T.id).by(T.label).by(valueMap()))"
	res, err := r.sub.Submit(ctx, script, map[string]any{"e": id}, DefaultQueryTimeout, 0)
	if err != nil {
		return ElementDetail{}, err
	}
	if len(res.Results) == 0 {
		return ElementDetail{}, ErrNotFound
	}
	m := Normalize(res.Results[0])
	edge, err := edgeFromMapValue(m)
	if err != nil {
		return ElementDetail{}, err
	}
	outVVal, ok := mapGet(m, "outVertex")
	if !ok {
		return ElementDetail{}, errors.New("edge detail missing outVertex")
	}
	outV, err := vertexFromMapValue(outVVal)
	if err != nil {
		return ElementDetail{}, err
	}
	inVVal, ok := mapGet(m, "inVertex")
	if !ok {
		return ElementDetail{}, errors.New("edge detail missing inVertex")
	}
	inV, err := vertexFromMapValue(inVVal)
	if err != nil {
		return ElementDetail{}, err
	}
	return ElementDetail{Kind: "edge", Edge: &EdgeDetail{Edge: edge, OutV: outV, InV: inV}}, nil
}

// Neighbors returns the 1-hop neighborhood of a vertex.
func (r *Reader) Neighbors(ctx context.Context, req NeighborsRequest) (Subgraph, error) {
	switch req.Direction {
	case "out", "in", "both":
	default:
		return Subgraph{}, fmt.Errorf("invalid direction %q", req.Direction)
	}
	idVal, err := idToGo(req.ID)
	if err != nil {
		return Subgraph{}, err
	}
	bindings := map[string]any{"v": idVal}
	if len(req.Labels) > 0 {
		labels := make([]any, len(req.Labels))
		for i, l := range req.Labels {
			labels[i] = l
		}
		bindings["labels"] = labels
	}
	vertexRes, err := r.sub.Submit(ctx, r.vertexScript(), bindings, DefaultQueryTimeout, 0)
	if err != nil {
		return Subgraph{}, err
	}
	if len(vertexRes.Results) == 0 {
		return Subgraph{}, ErrNotFound
	}
	origin, err := vertexFromMapValue(Normalize(vertexRes.Results[0]))
	if err != nil {
		return Subgraph{}, err
	}
	g := Subgraph{Nodes: []Vertex{origin}, Edges: []Edge{}}
	nodeSeen := map[string]bool{idKey(origin.ID): true}
	edgeSeen := map[string]bool{}
	var dirs []string
	if req.Direction == "out" || req.Direction == "both" {
		dirs = append(dirs, "out")
	}
	if req.Direction == "in" || req.Direction == "both" {
		dirs = append(dirs, "in")
	}
	for _, dir := range dirs {
		res, err := r.sub.Submit(ctx, r.edgesWithOtherScript(dir, req.Labels), bindings, DefaultQueryTimeout, 0)
		if err != nil {
			return Subgraph{}, err
		}
		rows, err := firstList(res)
		if err != nil {
			return Subgraph{}, err
		}
		for _, row := range rows {
			m := Normalize(row)
			edge, err := edgeFromMapValue(m)
			if err != nil {
				return Subgraph{}, err
			}
			otherVal, ok := mapGet(m, "other")
			if !ok {
				return Subgraph{}, errors.New("edge row missing other")
			}
			other, err := vertexFromMapValue(otherVal)
			if err != nil {
				return Subgraph{}, err
			}
			ek := idKey(edge.ID)
			if !edgeSeen[ek] {
				edgeSeen[ek] = true
				g.Edges = append(g.Edges, edge)
			}
			nk := idKey(other.ID)
			if !nodeSeen[nk] {
				nodeSeen[nk] = true
				g.Nodes = append(g.Nodes, other)
			}
		}
	}
	return g, nil
}

// Subgraph returns the given vertices and the edges among them.
func (r *Reader) Subgraph(ctx context.Context, ids []ID) (Subgraph, error) {
	if len(ids) == 0 {
		return Subgraph{Nodes: []Vertex{}, Edges: []Edge{}}, nil
	}
	goIDs := make([]any, 0, len(ids))
	for _, id := range ids {
		v, err := idToGo(id)
		if err != nil {
			return Subgraph{}, err
		}
		goIDs = append(goIDs, v)
	}
	bindings := map[string]any{"ids": goIDs}
	nodesRes, err := r.sub.Submit(ctx, r.src()+".V().hasId(within(ids)).project('id','label','props').by(T.id).by(T.label).by(valueMap()).fold()", bindings, DefaultQueryTimeout, 0)
	if err != nil {
		return Subgraph{}, err
	}
	edgesRes, err := r.sub.Submit(ctx, r.src()+".V().hasId(within(ids)).bothE().where(otherV().hasId(within(ids))).dedup().project('id','label','outV','inV','props').by(T.id).by(T.label).by(outV().id()).by(inV().id()).by(valueMap()).fold()", bindings, DefaultQueryTimeout, 0)
	if err != nil {
		return Subgraph{}, err
	}
	nodeRows, err := firstList(nodesRes)
	if err != nil {
		return Subgraph{}, err
	}
	edgeRows, err := firstList(edgesRes)
	if err != nil {
		return Subgraph{}, err
	}
	nodes := make([]Vertex, 0, len(nodeRows))
	for _, row := range nodeRows {
		v, err := vertexFromMapValue(Normalize(row))
		if err != nil {
			return Subgraph{}, err
		}
		nodes = append(nodes, v)
	}
	edges := make([]Edge, 0, len(edgeRows))
	for _, row := range edgeRows {
		e, err := edgeFromMapValue(Normalize(row))
		if err != nil {
			return Subgraph{}, err
		}
		edges = append(edges, e)
	}
	return Subgraph{Nodes: nodes, Edges: edges}, nil
}

// Query runs an arbitrary Gremlin script and normalizes its results.
func (r *Reader) Query(ctx context.Context, req QueryRequest) (QueryResult, error) {
	timeout := DefaultQueryTimeout
	if req.TimeoutMs > 0 {
		timeout = time.Duration(req.TimeoutMs) * time.Millisecond
	}
	res, err := r.sub.Submit(ctx, req.Script, req.Bindings, timeout, req.MaxResults)
	if err != nil {
		return QueryResult{}, err
	}
	out := QueryResult{Truncated: res.Truncated, Results: make([]Value, 0, len(res.Results))}
	for _, v := range res.Results {
		out.Results = append(out.Results, Normalize(v))
	}
	return out, nil
}

func firstList(res SubmitResult) ([]any, error) {
	if len(res.Results) == 0 || res.Results[0] == nil {
		return nil, nil
	}
	rows, ok := res.Results[0].([]any)
	if !ok {
		return nil, fmt.Errorf("expected list result, got %T", res.Results[0])
	}
	return rows, nil
}

func parseStringList(res SubmitResult) ([]string, error) {
	rows, err := firstList(res)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(rows))
	for _, row := range rows {
		if row == nil {
			continue
		}
		out = append(out, fmt.Sprint(row))
	}
	return out, nil
}

func parseCountMapResult(res SubmitResult) (map[string]int64, error) {
	out := make(map[string]int64)
	if len(res.Results) == 0 || res.Results[0] == nil {
		return out, nil
	}
	m := Normalize(res.Results[0])
	if m.Type != "map" {
		return nil, fmt.Errorf("expected map result, got %s", m.Type)
	}
	for _, e := range m.Entries {
		if e.Key.Type != "scalar" || e.Key.Scalar == nil {
			continue
		}
		name := fmt.Sprint(e.Key.Scalar.Value)
		if e.Value.Type != "scalar" || e.Value.Scalar == nil {
			continue
		}
		switch e.Value.Scalar.Kind {
		case "int", "long", "bigint":
			n, err := strconv.ParseInt(fmt.Sprint(e.Value.Scalar.Value), 10, 64)
			if err != nil {
				return nil, fmt.Errorf("count for %q: %w", name, err)
			}
			out[name] = n
		default:
			return nil, fmt.Errorf("count for %q has unexpected kind %q", name, e.Value.Scalar.Kind)
		}
	}
	return out, nil
}

func mapGet(m Value, key string) (Value, bool) {
	for _, e := range m.Entries {
		if e.Key.Type == "scalar" && e.Key.Scalar != nil && e.Key.Scalar.Kind == "string" && e.Key.Scalar.Value == key {
			return e.Value, true
		}
	}
	return Value{}, false
}

func scalarString(v Value) string {
	if v.Type != "scalar" || v.Scalar == nil || v.Scalar.Kind == "null" {
		return ""
	}
	return fmt.Sprint(v.Scalar.Value)
}

func mapToProps(v Value) map[string][]Value {
	out := make(map[string][]Value)
	if v.Type != "map" {
		return out
	}
	for _, e := range v.Entries {
		if e.Key.Type != "scalar" || e.Key.Scalar == nil {
			continue
		}
		key := fmt.Sprint(e.Key.Scalar.Value)
		switch e.Value.Type {
		case "list":
			out[key] = append([]Value(nil), e.Value.Items...)
		case "scalar":
			if e.Value.Scalar != nil && e.Value.Scalar.Kind == "null" {
				continue
			}
			out[key] = []Value{e.Value}
		default:
			out[key] = []Value{e.Value}
		}
	}
	return out
}

func vertexFromMapValue(m Value) (Vertex, error) {
	if m.Type != "map" {
		return Vertex{}, fmt.Errorf("expected map, got %s", m.Type)
	}
	idV, ok := mapGet(m, "id")
	if !ok || idV.Scalar == nil {
		return Vertex{}, errors.New("vertex map missing id")
	}
	labelV, _ := mapGet(m, "label")
	propsV, _ := mapGet(m, "props")
	return Vertex{ID: scalarToID(*idV.Scalar), Label: scalarString(labelV), Props: mapToProps(propsV)}, nil
}

func edgeFromMapValue(m Value) (Edge, error) {
	if m.Type != "map" {
		return Edge{}, fmt.Errorf("expected map, got %s", m.Type)
	}
	idV, ok := mapGet(m, "id")
	if !ok || idV.Scalar == nil {
		return Edge{}, errors.New("edge map missing id")
	}
	outV, ok := mapGet(m, "outV")
	if !ok || outV.Scalar == nil {
		return Edge{}, errors.New("edge map missing outV")
	}
	inV, ok := mapGet(m, "inV")
	if !ok || inV.Scalar == nil {
		return Edge{}, errors.New("edge map missing inV")
	}
	labelV, _ := mapGet(m, "label")
	propsV, _ := mapGet(m, "props")
	return Edge{
		ID:    scalarToID(*idV.Scalar),
		Label: scalarString(labelV),
		OutV:  scalarToID(*outV.Scalar),
		InV:   scalarToID(*inV.Scalar),
		Props: mapToProps(propsV),
	}, nil
}

func vertexToValue(v Vertex) Value {
	id := v.ID
	return Value{Type: "vertex", ID: &id, Label: v.Label, Props: v.Props}
}

func edgeToValue(e Edge) Value {
	id, outV, inV := e.ID, e.OutV, e.InV
	return Value{Type: "edge", ID: &id, Label: e.Label, OutV: &outV, InV: &inV, Props: e.Props}
}

func parseEdgeWithNeighborRows(res SubmitResult, dir string) ([]EdgeWithNeighbor, error) {
	rows, err := firstList(res)
	if err != nil {
		return nil, err
	}
	out := make([]EdgeWithNeighbor, 0, len(rows))
	for _, row := range rows {
		m := Normalize(row)
		edge, err := edgeFromMapValue(m)
		if err != nil {
			return nil, err
		}
		otherVal, ok := mapGet(m, "other")
		if !ok {
			return nil, errors.New("edge row missing other")
		}
		other, err := vertexFromMapValue(otherVal)
		if err != nil {
			return nil, err
		}
		out = append(out, EdgeWithNeighbor{Edge: edge, Other: other, Dir: dir})
	}
	return out, nil
}
