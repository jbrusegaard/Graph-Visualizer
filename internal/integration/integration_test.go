//go:build integration

package integration

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jbrusegaard/Graph-Visualizer/internal/gremlin"
)

type target struct {
	name string
	url  string
}

func testTargets() []target {
	u374 := os.Getenv("GREMLIN_TEST_URL_374")
	if u374 == "" {
		u374 = "ws://127.0.0.1:18182/gremlin"
	}
	u381 := os.Getenv("GREMLIN_TEST_URL_381")
	if u381 == "" {
		u381 = "ws://127.0.0.1:18183/gremlin"
	}
	return []target{{"3.7.4", u374}, {"3.8.1", u381}}
}

type fixture struct {
	alice, bob, carol     gremlin.ID
	apollo, borealis      gremlin.ID
	intVertex, uuidVertex gremlin.ID
	knowsAB, knowsBA      gremlin.ID
	createdAP, createdBP  gremlin.ID
	linkInt, linkUUID     gremlin.ID
}

var (
	conns    = map[string]*gremlin.Conn{}
	fixtures = map[string]fixture{}
)

func TestMain(m *testing.M) {
	code := 0
	for _, tgt := range testTargets() {
		conn, err := dialRetry(tgt.url, 90*time.Second)
		if err != nil {
			fmt.Fprintf(os.Stderr, "dial %s (%s): %v\n", tgt.name, tgt.url, err)
			code = 1
			break
		}
		fx, err := seedFixture(conn)
		if err != nil {
			fmt.Fprintf(os.Stderr, "seed %s (%s): %v\n", tgt.name, tgt.url, err)
			_ = conn.Close()
			code = 1
			break
		}
		conns[tgt.name] = conn
		fixtures[tgt.name] = fx
	}
	if code == 0 {
		code = m.Run()
	}
	for _, c := range conns {
		_ = c.Close()
	}
	os.Exit(code)
}

func dialRetry(url string, timeout time.Duration) (*gremlin.Conn, error) {
	deadline := time.Now().Add(timeout)
	var lastErr error
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		conn, err := gremlin.Dial(ctx, gremlin.Config{URL: url, ConnectTimeout: 5 * time.Second})
		cancel()
		if err == nil {
			return conn, nil
		}
		lastErr = err
		if time.Now().After(deadline) {
			return nil, lastErr
		}
		time.Sleep(time.Second)
	}
}

func forEachServer(t *testing.T, fn func(t *testing.T, conn *gremlin.Conn, fx fixture)) {
	t.Helper()
	for _, tgt := range testTargets() {
		name := tgt.name
		conn := conns[name]
		fx := fixtures[name]
		t.Run(name, func(t *testing.T) {
			if conn == nil {
				t.Fatalf("no connection for %s", name)
			}
			fn(t, conn, fx)
		})
	}
}

func runScript(conn *gremlin.Conn, script string) (gremlin.QueryResult, error) {
	return conn.Query(context.Background(), gremlin.QueryRequest{Script: script})
}

func addAndGetID(conn *gremlin.Conn, script string) (gremlin.ID, error) {
	res, err := runScript(conn, script)
	if err != nil {
		return gremlin.ID{}, err
	}
	if len(res.Results) == 0 || res.Results[0].ID == nil {
		return gremlin.ID{}, fmt.Errorf("no id returned for %s (results=%+v)", script, res.Results)
	}
	return *res.Results[0].ID, nil
}

const cardinality = "org.apache.tinkerpop.gremlin.structure.VertexProperty.Cardinality"

func seedFixture(conn *gremlin.Conn) (fixture, error) {
	var fx fixture
	for _, script := range []string{"g.V().drop().iterate()", "g.E().drop().iterate()"} {
		if _, err := runScript(conn, script); err != nil {
			return fx, fmt.Errorf("clean: %w", err)
		}
	}
	vertices := []struct {
		script string
		dst    *gremlin.ID
	}{
		{`g.addV('gvperson').property(T.id, 'alice').property('name', 'Alice').property('age', 31).property('active', true).property('score', 9.5).property(` + cardinality + `.set, 'tags', 'alpha').property(` + cardinality + `.set, 'tags', 'beta').property(` + cardinality + `.list, 'aliases', 'A').property(` + cardinality + `.list, 'aliases', 'Al').next()`, &fx.alice},
		{`g.addV('gvperson').property(T.id, 'bob').property('name', 'Bob').property('age', 44).property(` + cardinality + `.set, 'tags', 'beta').next()`, &fx.bob},
		{`g.addV('gvperson').property(T.id, 1001L).property('name', 'Carol').property('age', 28).next()`, &fx.carol},
		{`g.addV('gvproject').property(T.id, 'p1').property('name', 'Apollo').next()`, &fx.apollo},
		{`g.addV('gvproject').property(T.id, 'p2').property('name', 'Borealis').next()`, &fx.borealis},
		{`g.addV('gvtyped').property(T.id, 7).property('name', 'Int Vertex').next()`, &fx.intVertex},
		{`g.addV('gvtyped').property(T.id, java.util.UUID.fromString('6ba7b810-9dad-11d1-80b4-00c04fd430c8')).property('name', 'UUID Vertex').next()`, &fx.uuidVertex},
	}
	for _, v := range vertices {
		id, err := addAndGetID(conn, v.script)
		if err != nil {
			return fx, fmt.Errorf("add vertex: %w", err)
		}
		*v.dst = id
	}
	edges := []struct {
		script string
		dst    *gremlin.ID
	}{
		{`g.V('alice').addE('gvknows').to(__.V('bob')).property('weight', 0.5).next()`, &fx.knowsAB},
		{`g.V('bob').addE('gvknows').to(__.V('alice')).property('weight', 0.9).next()`, &fx.knowsBA},
		{`g.V('alice').addE('gvcreated').to(__.V('p1')).property('weight', 1.0).next()`, &fx.createdAP},
		{`g.V('bob').addE('gvcreated').to(__.V('p2')).property('weight', 2.0).next()`, &fx.createdBP},
		{`g.V(7).addE('gvlink').to(__.V(java.util.UUID.fromString('6ba7b810-9dad-11d1-80b4-00c04fd430c8'))).next()`, &fx.linkInt},
		{`g.V(java.util.UUID.fromString('6ba7b810-9dad-11d1-80b4-00c04fd430c8')).addE('gvlink').to(__.V(7)).next()`, &fx.linkUUID},
	}
	for _, e := range edges {
		id, err := addAndGetID(conn, e.script)
		if err != nil {
			return fx, fmt.Errorf("add edge: %w", err)
		}
		*e.dst = id
	}
	return fx, nil
}

func TestSeedFixture(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping fixture check in short mode")
	}
	for _, tgt := range testTargets() {
		t.Run(tgt.name, func(t *testing.T) {
			conn := conns[tgt.name]
			if conn == nil {
				t.Fatalf("no connection for %s", tgt.name)
			}
			res, err := runScript(conn, "g.V().hasLabel('gvperson').count()")
			if err != nil {
				t.Fatalf("count: %v", err)
			}
			if len(res.Results) != 1 || res.Results[0].Scalar == nil || fmt.Sprint(res.Results[0].Scalar.Value) != "3" {
				t.Fatalf("gvperson count = %+v, want 3", res.Results)
			}
		})
	}
}

func TestSchema(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		schema, err := conn.Schema(context.Background())
		if err != nil {
			t.Fatalf("Schema: %v", err)
		}
		wantV := map[string]int64{"gvperson": 3, "gvproject": 2}
		gotV := map[string]*int64{}
		for _, lc := range schema.VertexLabels {
			gotV[lc.Label] = lc.Count
		}
		for label, want := range wantV {
			c, ok := gotV[label]
			if !ok || c == nil || *c != want {
				t.Errorf("vertex label %q count = %v (present=%v), want %d; all=%+v", label, c, ok, want, schema.VertexLabels)
			}
		}
		wantE := map[string]int64{"gvknows": 2, "gvcreated": 2}
		gotE := map[string]*int64{}
		for _, lc := range schema.EdgeLabels {
			gotE[lc.Label] = lc.Count
		}
		for label, want := range wantE {
			c, ok := gotE[label]
			if !ok || c == nil || *c != want {
				t.Errorf("edge label %q count = %v (present=%v), want %d; all=%+v", label, c, ok, want, schema.EdgeLabels)
			}
		}
		for _, key := range []string{"name", "age", "tags"} {
			if !containsString(schema.VertexPropertyKeys, key) {
				t.Errorf("vertex property keys %v missing %q", schema.VertexPropertyKeys, key)
			}
		}
		if !containsString(schema.EdgePropertyKeys, "weight") {
			t.Errorf("edge property keys %v missing weight", schema.EdgePropertyKeys)
		}
		if len(schema.Warnings) != 0 {
			t.Errorf("warnings = %v", schema.Warnings)
		}
	})
}

func TestElementsVertexPaging(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		page1, err := conn.Elements(context.Background(), gremlin.ElementsRequest{Kind: "vertex", Label: "gvperson", Offset: 0, Limit: 2})
		if err != nil {
			t.Fatalf("page 1: %v", err)
		}
		if len(page1.Elements) != 2 || !page1.HasMore {
			t.Fatalf("page 1 = len %d hasMore %v, want 2/true", len(page1.Elements), page1.HasMore)
		}
		page2, err := conn.Elements(context.Background(), gremlin.ElementsRequest{Kind: "vertex", Label: "gvperson", Offset: 2, Limit: 2})
		if err != nil {
			t.Fatalf("page 2: %v", err)
		}
		if len(page2.Elements) != 1 || page2.HasMore {
			t.Fatalf("page 2 = len %d hasMore %v, want 1/false", len(page2.Elements), page2.HasMore)
		}
		all := append(page1.Elements, page2.Elements...)
		if !hasValueID(all, fx.alice) || !hasValueID(all, fx.bob) || !hasValueID(all, fx.carol) {
			t.Fatalf("pages missing fixture vertices: %+v", all)
		}
		if fx.carol.Type != "long" {
			t.Fatalf("carol ID type = %q, want long", fx.carol.Type)
		}
		for _, el := range all {
			if el.ID != nil && *el.ID == fx.carol && el.Props["name"][0].Scalar.Value != "Carol" {
				t.Fatalf("carol row = %+v", el)
			}
		}
	})
}

func TestElementsVertexSearch(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		ctx := context.Background()
		// Property value match (case-sensitive substring of "Alice").
		res, err := conn.Elements(ctx, gremlin.ElementsRequest{Kind: "vertex", Label: "gvperson", Offset: 0, Limit: 50, Search: "Ali"})
		if err != nil {
			t.Fatalf("search Ali: %v", err)
		}
		if len(res.Elements) != 1 || res.Elements[0].ID == nil || *res.Elements[0].ID != fx.alice {
			t.Fatalf("search Ali = %+v, want alice", res.Elements)
		}
		// ID substring match (lowercase "bob" is only in the ID, not in "Bob").
		res, err = conn.Elements(ctx, gremlin.ElementsRequest{Kind: "vertex", Label: "gvperson", Offset: 0, Limit: 50, Search: "bob"})
		if err != nil {
			t.Fatalf("search bob: %v", err)
		}
		if len(res.Elements) != 1 || res.Elements[0].ID == nil || *res.Elements[0].ID != fx.bob {
			t.Fatalf("search bob = %+v, want bob", res.Elements)
		}
		// Long-ID vertex found by its property value.
		res, err = conn.Elements(ctx, gremlin.ElementsRequest{Kind: "vertex", Label: "gvperson", Offset: 0, Limit: 50, Search: "Carol"})
		if err != nil {
			t.Fatalf("search Carol: %v", err)
		}
		if len(res.Elements) != 1 || res.Elements[0].ID == nil || *res.Elements[0].ID != fx.carol {
			t.Fatalf("search Carol = %+v, want carol", res.Elements)
		}
		// Case-sensitive property match: lowercase "apollo" does not match "Apollo"
		// (and no ID contains "apollo").
		res, err = conn.Elements(ctx, gremlin.ElementsRequest{Kind: "vertex", Label: "gvproject", Offset: 0, Limit: 50, Search: "apollo"})
		if err != nil {
			t.Fatalf("search apollo: %v", err)
		}
		if len(res.Elements) != 0 {
			t.Fatalf("search apollo = %+v, want no matches", res.Elements)
		}
		res, err = conn.Elements(ctx, gremlin.ElementsRequest{Kind: "vertex", Label: "gvproject", Offset: 0, Limit: 50, Search: "Apollo"})
		if err != nil {
			t.Fatalf("search Apollo: %v", err)
		}
		if len(res.Elements) != 1 || res.Elements[0].ID == nil || *res.Elements[0].ID != fx.apollo {
			t.Fatalf("search Apollo = %+v, want apollo project", res.Elements)
		}
	})
}

func TestElementsEdgeRows(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		res, err := conn.Elements(context.Background(), gremlin.ElementsRequest{Kind: "edge", Label: "gvknows", Offset: 0, Limit: 10})
		if err != nil {
			t.Fatalf("Elements edge: %v", err)
		}
		if len(res.Elements) != 2 || res.HasMore {
			t.Fatalf("edge rows = %d hasMore=%v, want 2/false", len(res.Elements), res.HasMore)
		}
		for _, el := range res.Elements {
			if el.Type != "edge" || el.OutV == nil || el.InV == nil || len(el.Props["weight"]) != 1 {
				t.Fatalf("edge row = %+v", el)
			}
		}
		if !hasValueID(res.Elements, fx.knowsAB) || !hasValueID(res.Elements, fx.knowsBA) {
			t.Fatalf("edge rows missing fixture edges: %+v", res.Elements)
		}
	})
}

func TestElementVertexDetail(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		detail, err := conn.Element(context.Background(), gremlin.ElementRequest{Kind: "vertex", ID: fx.alice})
		if err != nil {
			t.Fatalf("Element: %v", err)
		}
		if detail.Kind != "vertex" || detail.Vertex == nil {
			t.Fatalf("detail = %+v", detail)
		}
		v := detail.Vertex.Vertex
		if v.ID != fx.alice || v.Label != "gvperson" {
			t.Fatalf("vertex = %+v", v)
		}
		tags := v.Props["tags"]
		if len(tags) != 2 || tags[0].Scalar.Value != "alpha" || tags[1].Scalar.Value != "beta" {
			t.Fatalf("tags = %+v, want alpha+beta", tags)
		}
		aliases := v.Props["aliases"]
		if len(aliases) != 2 || aliases[0].Scalar.Value != "A" || aliases[1].Scalar.Value != "Al" {
			t.Fatalf("aliases = %+v, want A+Al", aliases)
		}
		if len(v.Props["name"]) != 1 || v.Props["name"][0].Scalar.Value != "Alice" {
			t.Fatalf("name = %+v", v.Props["name"])
		}
		if !hasNeighborEdge(detail.Vertex.OutEdges, fx.knowsAB, "gvknows", fx.bob) {
			t.Errorf("outEdges missing knows edge to bob: %+v", detail.Vertex.OutEdges)
		}
		if !hasNeighborEdge(detail.Vertex.OutEdges, fx.createdAP, "gvcreated", fx.apollo) {
			t.Errorf("outEdges missing created edge to apollo: %+v", detail.Vertex.OutEdges)
		}
		if !hasNeighborEdge(detail.Vertex.InEdges, fx.knowsBA, "gvknows", fx.bob) {
			t.Errorf("inEdges missing knows edge from bob: %+v", detail.Vertex.InEdges)
		}
		for _, e := range detail.Vertex.OutEdges {
			if e.Dir != "out" {
				t.Errorf("out edge dir = %q", e.Dir)
			}
		}
		for _, e := range detail.Vertex.InEdges {
			if e.Dir != "in" {
				t.Errorf("in edge dir = %q", e.Dir)
			}
		}
		if !hasNeighborVertex(detail.Vertex.OutEdges, fx.bob, "Bob") {
			t.Errorf("neighbor summary missing Bob with name: %+v", detail.Vertex.OutEdges)
		}
	})
}

func TestElementEdgeDetail(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		detail, err := conn.Element(context.Background(), gremlin.ElementRequest{Kind: "edge", ID: fx.knowsAB})
		if err != nil {
			t.Fatalf("Element: %v", err)
		}
		if detail.Kind != "edge" || detail.Edge == nil {
			t.Fatalf("detail = %+v", detail)
		}
		e := detail.Edge.Edge
		if e.ID != fx.knowsAB || e.Label != "gvknows" || e.OutV != fx.alice || e.InV != fx.bob {
			t.Fatalf("edge = %+v", e)
		}
		if len(e.Props["weight"]) != 1 || e.Props["weight"][0].Scalar.Value != 0.5 {
			t.Fatalf("weight = %+v", e.Props["weight"])
		}
		if detail.Edge.OutV.ID != fx.alice || detail.Edge.InV.ID != fx.bob {
			t.Fatalf("endpoints = %+v / %+v", detail.Edge.OutV.ID, detail.Edge.InV.ID)
		}
		if len(detail.Edge.OutV.Props["name"]) != 1 || detail.Edge.OutV.Props["name"][0].Scalar.Value != "Alice" {
			t.Fatalf("outV props = %+v", detail.Edge.OutV.Props)
		}
		if len(detail.Edge.InV.Props["name"]) != 1 || detail.Edge.InV.Props["name"][0].Scalar.Value != "Bob" {
			t.Fatalf("inV props = %+v", detail.Edge.InV.Props)
		}
	})
}

func TestElementNotFound(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		_, err := conn.Element(context.Background(), gremlin.ElementRequest{Kind: "vertex", ID: gremlin.ID{Type: "string", Value: "gv-missing"}})
		if !errors.Is(err, gremlin.ErrNotFound) {
			t.Fatalf("err = %v, want ErrNotFound", err)
		}
	})
}

func TestNeighbors(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		ctx := context.Background()
		out, err := conn.Neighbors(ctx, gremlin.NeighborsRequest{ID: fx.alice, Direction: "out"})
		if err != nil {
			t.Fatalf("out: %v", err)
		}
		if len(out.Nodes) != 3 || len(out.Edges) != 2 {
			t.Fatalf("out nodes=%d edges=%d, want 3/2", len(out.Nodes), len(out.Edges))
		}
		if !hasVertex(out.Nodes, fx.alice) || !hasVertex(out.Nodes, fx.bob) || !hasVertex(out.Nodes, fx.apollo) {
			t.Fatalf("out nodes = %+v", out.Nodes)
		}
		if !hasEdge(out.Edges, fx.knowsAB) || !hasEdge(out.Edges, fx.createdAP) {
			t.Fatalf("out edges = %+v", out.Edges)
		}

		in, err := conn.Neighbors(ctx, gremlin.NeighborsRequest{ID: fx.alice, Direction: "in"})
		if err != nil {
			t.Fatalf("in: %v", err)
		}
		if len(in.Nodes) != 2 || len(in.Edges) != 1 || !hasEdge(in.Edges, fx.knowsBA) {
			t.Fatalf("in = nodes %d edges %+v", len(in.Nodes), in.Edges)
		}

		both, err := conn.Neighbors(ctx, gremlin.NeighborsRequest{ID: fx.alice, Direction: "both"})
		if err != nil {
			t.Fatalf("both: %v", err)
		}
		if len(both.Nodes) != 3 || len(both.Edges) != 3 {
			t.Fatalf("both nodes=%d edges=%d, want 3/3", len(both.Nodes), len(both.Edges))
		}

		filtered, err := conn.Neighbors(ctx, gremlin.NeighborsRequest{ID: fx.alice, Direction: "out", Labels: []string{"gvknows"}})
		if err != nil {
			t.Fatalf("filtered: %v", err)
		}
		if len(filtered.Nodes) != 2 || len(filtered.Edges) != 1 || !hasEdge(filtered.Edges, fx.knowsAB) {
			t.Fatalf("filtered = nodes %d edges %+v", len(filtered.Nodes), filtered.Edges)
		}
	})
}

func TestSubgraph(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		g, err := conn.Subgraph(context.Background(), []gremlin.ID{fx.alice, fx.bob})
		if err != nil {
			t.Fatalf("Subgraph: %v", err)
		}
		if len(g.Nodes) != 2 || !hasVertex(g.Nodes, fx.alice) || !hasVertex(g.Nodes, fx.bob) {
			t.Fatalf("nodes = %+v", g.Nodes)
		}
		if len(g.Edges) != 2 || !hasEdge(g.Edges, fx.knowsAB) || !hasEdge(g.Edges, fx.knowsBA) {
			t.Fatalf("edges = %+v", g.Edges)
		}
		for _, e := range g.Edges {
			if e.Label != "gvknows" {
				t.Fatalf("unexpected edge in subgraph: %+v", e)
			}
		}
	})
}

func TestQueryConsole(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		ctx := context.Background()
		res, err := conn.Query(ctx, gremlin.QueryRequest{Script: "g.V().hasLabel('gvperson').count()"})
		if err != nil {
			t.Fatalf("count query: %v", err)
		}
		if len(res.Results) != 1 || res.Results[0].Scalar == nil || fmt.Sprint(res.Results[0].Scalar.Value) != "3" {
			t.Fatalf("count results = %+v", res.Results)
		}

		res, err = conn.Query(ctx, gremlin.QueryRequest{Script: "g.V().hasId(v0)", Bindings: map[string]any{"v0": "alice"}})
		if err != nil {
			t.Fatalf("binding query: %v", err)
		}
		if len(res.Results) != 1 || res.Results[0].Type != "vertex" || res.Results[0].ID == nil || *res.Results[0].ID != fx.alice {
			t.Fatalf("binding results = %+v", res.Results)
		}

		res, err = conn.Query(ctx, gremlin.QueryRequest{Script: "g.V().hasId(v0)", Bindings: map[string]any{"v0": int64(1001)}})
		if err != nil {
			t.Fatalf("long binding query: %v", err)
		}
		if len(res.Results) != 1 || res.Results[0].ID == nil || *res.Results[0].ID != fx.carol {
			t.Fatalf("long binding results = %+v", res.Results)
		}

		if _, err := conn.Query(ctx, gremlin.QueryRequest{Script: "g.V().nope()"}); err == nil {
			t.Fatal("bad script: want error")
		} else if !strings.Contains(err.Error(), "nope") {
			t.Fatalf("bad script error missing server text: %v", err)
		}

		res, err = conn.Query(ctx, gremlin.QueryRequest{Script: "g.V().hasLabel('gvperson')", MaxResults: 2})
		if err != nil {
			t.Fatalf("maxResults query: %v", err)
		}
		if len(res.Results) != 2 || !res.Truncated {
			t.Fatalf("maxResults = len %d truncated %v, want 2/true", len(res.Results), res.Truncated)
		}

		res, err = conn.Query(ctx, gremlin.QueryRequest{Script: "g.V('alice').valueMap()"})
		if err != nil {
			t.Fatalf("valueMap query: %v", err)
		}
		if len(res.Results) != 1 || res.Results[0].Type != "map" {
			t.Fatalf("valueMap result = %+v", res.Results)
		}
		tags := mapLookup(res.Results[0], "tags")
		if tags == nil || len(tags.Items) != 2 {
			t.Fatalf("valueMap tags = %+v, want alpha+beta", tags)
		}
	})
}

func TestTypedIDRoundTrip(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		ctx := context.Background()
		if fx.intVertex.Type != "int" || fx.uuidVertex.Type != "uuid" {
			t.Fatalf("fixture ID types = %q, %q; want int, uuid", fx.intVertex.Type, fx.uuidVertex.Type)
		}
		rows, err := conn.Elements(ctx, gremlin.ElementsRequest{Kind: "vertex", Label: "gvtyped", Offset: 0, Limit: 10})
		if err != nil {
			t.Fatalf("Elements: %v", err)
		}
		if !hasValueID(rows.Elements, fx.intVertex) || !hasValueID(rows.Elements, fx.uuidVertex) {
			t.Fatalf("typed elements = %+v", rows.Elements)
		}
		for _, id := range []gremlin.ID{fx.intVertex, fx.uuidVertex} {
			detail, err := conn.Element(ctx, gremlin.ElementRequest{Kind: "vertex", ID: id})
			if err != nil {
				t.Fatalf("Element(%+v): %v", id, err)
			}
			if detail.Vertex == nil || detail.Vertex.Vertex.ID != id {
				t.Fatalf("Element(%+v) = %+v", id, detail.Vertex)
			}
		}
		nbInt, err := conn.Neighbors(ctx, gremlin.NeighborsRequest{ID: fx.intVertex, Direction: "out"})
		if err != nil {
			t.Fatalf("Neighbors(int): %v", err)
		}
		if !hasVertex(nbInt.Nodes, fx.uuidVertex) || len(nbInt.Edges) != 1 || !hasEdge(nbInt.Edges, fx.linkInt) {
			t.Fatalf("Neighbors(int) = %+v", nbInt)
		}
		nbUUID, err := conn.Neighbors(ctx, gremlin.NeighborsRequest{ID: fx.uuidVertex, Direction: "out"})
		if err != nil {
			t.Fatalf("Neighbors(uuid): %v", err)
		}
		if !hasVertex(nbUUID.Nodes, fx.intVertex) || len(nbUUID.Edges) != 1 || !hasEdge(nbUUID.Edges, fx.linkUUID) {
			t.Fatalf("Neighbors(uuid) = %+v", nbUUID)
		}
		sub, err := conn.Subgraph(ctx, []gremlin.ID{fx.intVertex, fx.uuidVertex})
		if err != nil {
			t.Fatalf("Subgraph: %v", err)
		}
		if len(sub.Nodes) != 2 || !hasVertex(sub.Nodes, fx.intVertex) || !hasVertex(sub.Nodes, fx.uuidVertex) || len(sub.Edges) != 2 || !hasEdge(sub.Edges, fx.linkInt) || !hasEdge(sub.Edges, fx.linkUUID) {
			t.Fatalf("Subgraph = %+v", sub)
		}
	})
}

func TestUpdateProperty(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		ctx := context.Background()
		idA := gremlin.ID{Type: "string", Value: "__gv_edit_probe_a__"}
		idB := gremlin.ID{Type: "string", Value: "__gv_edit_probe_b__"}
		edgeID := gremlin.ID{Type: "string", Value: "__gv_edit_probe_edge__"}
		cleanup := func() {
			_, _ = conn.Query(ctx, gremlin.QueryRequest{Script: fmt.Sprintf(
				"g.E('%s').drop().iterate(); g.V('%s','%s').drop().iterate()",
				edgeID.Value, idA.Value, idB.Value,
			)})
		}
		cleanup()
		t.Cleanup(cleanup)
		for _, script := range []string{
			fmt.Sprintf(`g.addV('gvperson').property(T.id,'%s').property('name','Before').property('age',31).property(%s.set,'tags','alpha').property(%s.set,'tags','beta').property(%s.list,'aliases','A').property(%s.list,'aliases','Al').next()`,
				idA.Value, cardinality, cardinality, cardinality, cardinality),
			fmt.Sprintf(`g.addV('gvperson').property(T.id,'%s').property('name','Other').next()`, idB.Value),
			fmt.Sprintf(`g.V('%s').addE('gvknows').to(__.V('%s')).property(T.id,'%s').property('weight',0.5).next()`,
				idA.Value, idB.Value, edgeID.Value),
		} {
			if _, err := conn.Query(ctx, gremlin.QueryRequest{Script: script}); err != nil {
				t.Fatalf("seed probe: %v", err)
			}
		}

		detail, err := conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "vertex", ID: idA, Key: "name", Cardinality: "single",
			Values: []gremlin.PropertyValue{{Kind: "string", Value: "After"}},
		})
		if err != nil {
			t.Fatalf("update name: %v", err)
		}
		if detail.Vertex == nil {
			t.Fatalf("update name detail = %+v", detail)
		}
		name := detail.Vertex.Vertex.Props["name"]
		if len(name) != 1 || name[0].Scalar == nil || name[0].Scalar.Kind != "string" || name[0].Scalar.Value != "After" {
			t.Fatalf("name = %+v, want string After", name)
		}

		detail, err = conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "vertex", ID: idA, Key: "age", Cardinality: "single",
			Values: []gremlin.PropertyValue{{Kind: "double", Value: "32.5"}},
		})
		if err != nil {
			t.Fatalf("update age: %v", err)
		}
		age := detail.Vertex.Vertex.Props["age"]
		if len(age) != 1 || age[0].Scalar == nil || age[0].Scalar.Kind != "double" || age[0].Scalar.Value != 32.5 {
			t.Fatalf("age = %+v, want double 32.5", age)
		}

		detail, err = conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "vertex", ID: idA, Key: "tags", Cardinality: "set",
			Values: []gremlin.PropertyValue{
				{Kind: "string", Value: "gamma"},
				{Kind: "string", Value: "gamma"},
				{Kind: "string", Value: "delta"},
			},
		})
		if err != nil {
			t.Fatalf("update tags: %v", err)
		}
		tags := detail.Vertex.Vertex.Props["tags"]
		if len(tags) != 2 || tags[0].Scalar.Value != "gamma" || tags[1].Scalar.Value != "delta" {
			t.Fatalf("tags = %+v, want deduplicated gamma/delta", tags)
		}

		detail, err = conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "vertex", ID: idA, Key: "aliases", Cardinality: "list",
			Values: []gremlin.PropertyValue{
				{Kind: "string", Value: "first"},
				{Kind: "string", Value: "second"},
			},
		})
		if err != nil {
			t.Fatalf("update aliases: %v", err)
		}
		aliases := detail.Vertex.Vertex.Props["aliases"]
		if len(aliases) != 2 || aliases[0].Scalar.Value != "first" || aliases[1].Scalar.Value != "second" {
			t.Fatalf("aliases = %+v, want ordered first/second", aliases)
		}

		detail, err = conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "edge", ID: edgeID, Key: "weight", Cardinality: "single",
			Values: []gremlin.PropertyValue{{Kind: "double", Value: "7.5"}},
		})
		if err != nil {
			t.Fatalf("update edge weight: %v", err)
		}
		if detail.Edge == nil {
			t.Fatalf("update edge detail = %+v", detail)
		}
		weight := detail.Edge.Edge.Props["weight"]
		if len(weight) != 1 || weight[0].Scalar == nil || weight[0].Scalar.Kind != "double" || weight[0].Scalar.Value != 7.5 {
			t.Fatalf("weight = %+v, want double 7.5", weight)
		}

		_, err = conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "vertex", ID: gremlin.ID{Type: "string", Value: "__gv_edit_missing__"},
			Key: "name", Cardinality: "single",
			Values: []gremlin.PropertyValue{{Kind: "string", Value: "x"}},
		})
		if !errors.Is(err, gremlin.ErrNotFound) {
			t.Fatalf("missing element err = %v, want ErrNotFound", err)
		}
		_, err = conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "edge", ID: edgeID, Key: "weight", Cardinality: "set",
			Values: []gremlin.PropertyValue{{Kind: "double", Value: "1.0"}},
		})
		if !errors.Is(err, gremlin.ErrInvalidPropertyUpdate) {
			t.Fatalf("invalid cardinality err = %v, want ErrInvalidPropertyUpdate", err)
		}
	})
}

func TestUpdatePropertyEditableKinds(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		ctx := context.Background()
		id := gremlin.ID{Type: "string", Value: "__gv_edit_kinds__"}
		cleanup := func() {
			_, _ = conn.Query(ctx, gremlin.QueryRequest{Script: fmt.Sprintf("g.V('%s').drop().iterate()", id.Value)})
		}
		cleanup()
		t.Cleanup(cleanup)
		if _, err := conn.Query(ctx, gremlin.QueryRequest{
			Script: fmt.Sprintf(`g.addV('gvperson').property(T.id,'%s').property('name','Before').next()`, id.Value),
		}); err != nil {
			t.Fatalf("seed kinds probe: %v", err)
		}

		cases := []struct {
			key, kind string
			value     any
			wantKind  string
			wantText  string
		}{
			{"string_literal", "string", `he said "hi" \ slash`, "string", `he said "hi" \ slash`},
			{"int_value", "int", "42", "int", "42"},
			{"long_value", "long", "9007199254740993", "long", "9007199254740993"},
			{"double_value", "double", "32.5", "double", "32.5"},
			{"bool_value", "bool", true, "bool", "true"},
			{"date_value", "date", "2026-01-02T03:04:05Z", "date", "2026-01-02T03:04:05Z"},
			{"uuid_value", "uuid", "6ba7b810-9dad-11d1-80b4-00c04fd430c8", "uuid", "6ba7b810-9dad-11d1-80b4-00c04fd430c8"},
		}
		for _, tc := range cases {
			detail, err := conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
				Kind: "vertex", ID: id, Key: tc.key, Cardinality: "single",
				Values: []gremlin.PropertyValue{{Kind: tc.kind, Value: tc.value}},
			})
			if err != nil {
				t.Fatalf("update %s: %v", tc.key, err)
			}
			props := detail.Vertex.Vertex.Props[tc.key]
			if len(props) != 1 || props[0].Scalar == nil || props[0].Scalar.Kind != tc.wantKind || fmt.Sprint(props[0].Scalar.Value) != tc.wantText {
				t.Fatalf("%s = %+v, want kind %s value %q", tc.key, props, tc.wantKind, tc.wantText)
			}
		}

		for _, tc := range []struct {
			key, kind, bad string
		}{
			{"date_value", "date", "not-a-date"},
			{"uuid_value", "uuid", "not-a-uuid"},
		} {
			_, err := conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
				Kind: "vertex", ID: id, Key: tc.key, Cardinality: "single",
				Values: []gremlin.PropertyValue{{Kind: tc.kind, Value: tc.bad}},
			})
			if !errors.Is(err, gremlin.ErrInvalidPropertyUpdate) {
				t.Fatalf("invalid %s err = %v, want ErrInvalidPropertyUpdate", tc.kind, err)
			}
			detail, err := conn.Element(ctx, gremlin.ElementRequest{Kind: "vertex", ID: id})
			if err != nil {
				t.Fatalf("read after invalid %s: %v", tc.kind, err)
			}
			props := detail.Vertex.Vertex.Props[tc.key]
			if len(props) != 1 || props[0].Scalar == nil || props[0].Scalar.Kind != tc.kind {
				t.Fatalf("invalid %s changed stored value: %+v", tc.kind, props)
			}
		}
	})
}

func TestUpdatePropertyPreservesMetaProperties(t *testing.T) {
	forEachServer(t, func(t *testing.T, conn *gremlin.Conn, fx fixture) {
		ctx := context.Background()
		id := gremlin.ID{Type: "string", Value: "__gv_meta_probe__"}
		cleanup := func() {
			_, _ = conn.Query(ctx, gremlin.QueryRequest{Script: fmt.Sprintf("g.V('%s').drop().iterate()", id.Value)})
		}
		cleanup()
		t.Cleanup(cleanup)
		seed := fmt.Sprintf(`g.addV('gvperson').property(T.id,'%s').property('name','Before','source','import').property(%s.set,'tags','alpha','source','old-a').property(%s.set,'tags','beta','source','old-b').property(%s.list,'aliases','A','source','list-a').property(%s.list,'aliases','Al','source','list-b').next()`,
			id.Value, cardinality, cardinality, cardinality, cardinality)
		if _, err := conn.Query(ctx, gremlin.QueryRequest{Script: seed}); err != nil {
			t.Fatalf("seed meta probe: %v", err)
		}

		if _, err := conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "vertex", ID: id, Key: "name", Cardinality: "single",
			Values: []gremlin.PropertyValue{{Kind: "string", Value: "After"}},
		}); err != nil {
			t.Fatalf("update name: %v", err)
		}
		res, err := conn.Query(ctx, gremlin.QueryRequest{Script: fmt.Sprintf("g.V('%s').properties('name').valueMap().fold()", id.Value)})
		if err != nil {
			t.Fatalf("read name meta: %v", err)
		}
		list := res.Results[0]
		if list.Type != "list" || len(list.Items) != 1 {
			t.Fatalf("name meta rows = %+v", list)
		}
		if source := mapLookup(list.Items[0], "source"); source == nil || source.Scalar == nil || fmt.Sprint(source.Scalar.Value) != "import" {
			t.Fatalf("name source meta = %+v, want import", source)
		}

		if _, err := conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "vertex", ID: id, Key: "tags", Cardinality: "set",
			Values: []gremlin.PropertyValue{
				{Kind: "string", Value: "gamma"},
				{Kind: "string", Value: "delta"},
			},
		}); err != nil {
			t.Fatalf("update tags: %v", err)
		}
		res, err = conn.Query(ctx, gremlin.QueryRequest{Script: fmt.Sprintf("g.V('%s').properties('tags').project('value','meta').by(T.value).by(valueMap()).fold()", id.Value)})
		if err != nil {
			t.Fatalf("read tags meta: %v", err)
		}
		list = res.Results[0]
		if list.Type != "list" || len(list.Items) != 2 {
			t.Fatalf("tags rows = %+v", list)
		}
		for i, want := range []struct{ value, source string }{
			{"gamma", "old-a"},
			{"delta", "old-b"},
		} {
			row := list.Items[i]
			if value := mapLookup(row, "value"); value == nil || value.Scalar == nil || fmt.Sprint(value.Scalar.Value) != want.value {
				t.Fatalf("tags[%d] value = %+v, want %s", i, value, want.value)
			}
			meta := mapLookup(row, "meta")
			if meta == nil || meta.Type != "map" {
				t.Fatalf("tags[%d] meta = %+v, want map", i, meta)
			}
			if source := mapLookup(*meta, "source"); source == nil || source.Scalar == nil || fmt.Sprint(source.Scalar.Value) != want.source {
				t.Fatalf("tags[%d] source meta = %+v, want %s", i, source, want.source)
			}
		}

		if _, err := conn.UpdateProperty(ctx, gremlin.PropertyUpdateRequest{
			Kind: "vertex", ID: id, Key: "aliases", Cardinality: "list",
			Values: []gremlin.PropertyValue{
				{Kind: "string", Value: "first"},
				{Kind: "string", Value: "second"},
			},
		}); err != nil {
			t.Fatalf("update aliases: %v", err)
		}
		res, err = conn.Query(ctx, gremlin.QueryRequest{Script: fmt.Sprintf("g.V('%s').properties('aliases').project('value','meta').by(T.value).by(valueMap()).fold()", id.Value)})
		if err != nil {
			t.Fatalf("read aliases meta: %v", err)
		}
		list = res.Results[0]
		if list.Type != "list" || len(list.Items) != 2 {
			t.Fatalf("aliases rows = %+v", list)
		}
		for i, want := range []struct{ value, source string }{
			{"first", "list-a"},
			{"second", "list-b"},
		} {
			row := list.Items[i]
			if value := mapLookup(row, "value"); value == nil || value.Scalar == nil || fmt.Sprint(value.Scalar.Value) != want.value {
				t.Fatalf("aliases[%d] value = %+v, want %s", i, value, want.value)
			}
			meta := mapLookup(row, "meta")
			if meta == nil || meta.Type != "map" {
				t.Fatalf("aliases[%d] meta = %+v, want map", i, meta)
			}
			if source := mapLookup(*meta, "source"); source == nil || source.Scalar == nil || fmt.Sprint(source.Scalar.Value) != want.source {
				t.Fatalf("aliases[%d] source meta = %+v, want %s", i, source, want.source)
			}
		}
	})
}

func TestDialFailure(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	start := time.Now()
	_, err := gremlin.Dial(ctx, gremlin.Config{URL: "ws://127.0.0.1:1/gremlin", ConnectTimeout: 2 * time.Second})
	if err == nil {
		t.Fatal("Dial to closed port: want error")
	}
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("Dial took %v, want failure within ConnectTimeout", elapsed)
	}
}

func containsString(list []string, s string) bool {
	for _, item := range list {
		if item == s {
			return true
		}
	}
	return false
}

func hasValueID(elements []gremlin.Value, id gremlin.ID) bool {
	for _, el := range elements {
		if el.ID != nil && *el.ID == id {
			return true
		}
	}
	return false
}

func hasVertex(vertices []gremlin.Vertex, id gremlin.ID) bool {
	for _, v := range vertices {
		if v.ID == id {
			return true
		}
	}
	return false
}

func hasEdge(edges []gremlin.Edge, id gremlin.ID) bool {
	for _, e := range edges {
		if e.ID == id {
			return true
		}
	}
	return false
}

func hasNeighborEdge(edges []gremlin.EdgeWithNeighbor, id gremlin.ID, label string, other gremlin.ID) bool {
	for _, e := range edges {
		if e.Edge.ID == id && e.Edge.Label == label && e.Other.ID == other {
			return true
		}
	}
	return false
}

func hasNeighborVertex(edges []gremlin.EdgeWithNeighbor, id gremlin.ID, name string) bool {
	for _, e := range edges {
		if e.Other.ID == id {
			props := e.Other.Props["name"]
			if len(props) == 1 && props[0].Scalar != nil && fmt.Sprint(props[0].Scalar.Value) == name {
				return true
			}
		}
	}
	return false
}

func mapLookup(m gremlin.Value, key string) *gremlin.Value {
	for i := range m.Entries {
		e := m.Entries[i]
		if e.Key.Type == "scalar" && e.Key.Scalar != nil && fmt.Sprint(e.Key.Scalar.Value) == key {
			return &e.Value
		}
	}
	return nil
}
