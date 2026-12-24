package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/jbrusegaard/Graph-Visualizer/internal/gremlin"
)

type fakeBackend struct {
	closed bool

	schema    gremlin.Schema
	schemaErr error

	elementsResult gremlin.ElementsResult
	elementsReq    gremlin.ElementsRequest
	elementsCalled bool

	elementResult gremlin.ElementDetail
	elementErr    error

	updateReq    gremlin.PropertyUpdateRequest
	updateResult gremlin.ElementDetail
	updateErr    error
	updateCalled bool

	neighborsResult gremlin.Subgraph
	neighborsReq    gremlin.NeighborsRequest
	neighborsCalled bool

	subgraphResult gremlin.Subgraph
	subgraphIDs    []gremlin.ID
	subgraphCalled bool

	queryResult gremlin.QueryResult
	queryReq    gremlin.QueryRequest
	queryCalled bool
	queryErr    error
	queryFn     func(context.Context, gremlin.QueryRequest) (gremlin.QueryResult, error)
}

func (f *fakeBackend) Schema(context.Context) (gremlin.Schema, error) {
	return f.schema, f.schemaErr
}

func (f *fakeBackend) Elements(_ context.Context, req gremlin.ElementsRequest) (gremlin.ElementsResult, error) {
	f.elementsReq = req
	f.elementsCalled = true
	return f.elementsResult, nil
}

func (f *fakeBackend) Element(_ context.Context, req gremlin.ElementRequest) (gremlin.ElementDetail, error) {
	return f.elementResult, f.elementErr
}

func (f *fakeBackend) UpdateProperty(_ context.Context, req gremlin.PropertyUpdateRequest) (gremlin.ElementDetail, error) {
	f.updateReq = req
	f.updateCalled = true
	return f.updateResult, f.updateErr
}

func (f *fakeBackend) Neighbors(_ context.Context, req gremlin.NeighborsRequest) (gremlin.Subgraph, error) {
	f.neighborsReq = req
	f.neighborsCalled = true
	return f.neighborsResult, nil
}

func (f *fakeBackend) Subgraph(_ context.Context, ids []gremlin.ID) (gremlin.Subgraph, error) {
	f.subgraphIDs = ids
	f.subgraphCalled = true
	return f.subgraphResult, nil
}

func (f *fakeBackend) Query(ctx context.Context, req gremlin.QueryRequest) (gremlin.QueryResult, error) {
	f.queryReq = req
	f.queryCalled = true
	if f.queryFn != nil {
		return f.queryFn(ctx, req)
	}
	return f.queryResult, f.queryErr
}

func (f *fakeBackend) Close() error {
	f.closed = true
	return nil
}

type testEnv struct {
	handler http.Handler
	backend *fakeBackend
	dialErr error
	dialed  []gremlin.Config
	dialFn  func(context.Context, gremlin.Config) (Backend, error)
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	env := &testEnv{backend: &fakeBackend{}}
	env.handler = New(fstest.MapFS{}, WithDialer(func(ctx context.Context, cfg gremlin.Config) (Backend, error) {
		env.dialed = append(env.dialed, cfg)
		if env.dialErr != nil {
			return nil, env.dialErr
		}
		if env.dialFn != nil {
			return env.dialFn(ctx, cfg)
		}
		return env.backend, nil
	})).Handler()
	return env
}

const testHost = "127.0.0.1:8765"

func (e *testEnv) do(t *testing.T, method, path, host, origin string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body: %v", err)
		}
		reader = bytes.NewReader(b)
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, reader)
	req.Host = host
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	return rec
}

func (e *testEnv) connect(t *testing.T) string {
	t.Helper()
	rec := e.do(t, http.MethodPost, "/api/connections", testHost, "", map[string]any{
		"url": "ws://127.0.0.1:18182/gremlin",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("connect status = %d body = %s", rec.Code, rec.Body.String())
	}
	var out struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode connect response: %v", err)
	}
	if len(out.ID) != 32 {
		t.Fatalf("connection id = %q, want 32 hex chars", out.ID)
	}
	return out.ID
}

func TestConnectCloseLifecycle(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)

	rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/close", testHost, "", nil)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("close status = %d body = %s", rec.Code, rec.Body.String())
	}
	if !env.backend.closed {
		t.Fatal("backend not closed")
	}
	rec = env.do(t, http.MethodPost, "/api/connections/"+id+"/close", testHost, "", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("second close status = %d", rec.Code)
	}
	rec = env.do(t, http.MethodGet, "/api/connections/"+id+"/schema", testHost, "", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("schema after close status = %d", rec.Code)
	}
}

func TestConnectDialErrorIs502(t *testing.T) {
	env := newTestEnv(t)
	env.dialErr = errors.New("dial boom")
	rec := env.do(t, http.MethodPost, "/api/connections", testHost, "", map[string]any{
		"url": "ws://127.0.0.1:18182/gremlin",
	})
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "dial boom") {
		t.Fatalf("body = %s, want dial boom", rec.Body.String())
	}
}

func TestConnectRejectsBadURL(t *testing.T) {
	env := newTestEnv(t)
	for _, u := range []string{"http://localhost:8182/gremlin", "https://x", "", "ws://"} {
		rec := env.do(t, http.MethodPost, "/api/connections", testHost, "", map[string]any{"url": u})
		if rec.Code != http.StatusBadRequest {
			t.Errorf("url %q: status = %d, want 400", u, rec.Code)
		}
	}
	if len(env.dialed) != 0 {
		t.Fatalf("dialer called for invalid urls: %+v", env.dialed)
	}
}

func TestConnectRejectsURLWithCredentials(t *testing.T) {
	env := newTestEnv(t)
	rec := env.do(t, http.MethodPost, "/api/connections", testHost, "", map[string]any{
		"url": "wss://alice:secret@127.0.0.1:18182/gremlin",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d body = %s, want 400", rec.Code, rec.Body.String())
	}
	if len(env.dialed) != 0 {
		t.Fatalf("dialer called for URL with credentials: %+v", env.dialed)
	}
}

func TestConnectRejectsBadTraversalSource(t *testing.T) {
	env := newTestEnv(t)
	rec := env.do(t, http.MethodPost, "/api/connections", testHost, "", map[string]any{
		"url":             "ws://127.0.0.1:18182/gremlin",
		"traversalSource": "g; drop()",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
	if len(env.dialed) != 0 {
		t.Fatalf("dialer called: %+v", env.dialed)
	}
}

func TestSchemaReturnsBackendJSON(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)
	env.backend.schema = gremlin.Schema{
		VertexLabels:       []gremlin.LabelCount{{Label: "gvperson", Count: int64Ptr(3)}},
		VertexPropertyKeys: []string{"name"},
	}
	rec := env.do(t, http.MethodGet, "/api/connections/"+id+"/schema", testHost, "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
	var got gremlin.Schema
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(got.VertexLabels) != 1 || got.VertexLabels[0].Label != "gvperson" || got.VertexLabels[0].Count == nil || *got.VertexLabels[0].Count != 3 {
		t.Fatalf("schema = %+v", got)
	}
}

func int64Ptr(n int64) *int64 { return &n }

func TestElementsPassesKindAndValidates(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)
	rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/elements", testHost, "", map[string]any{
		"kind": "vertex", "label": "gvperson", "offset": 0, "limit": 10,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
	if !env.backend.elementsCalled || env.backend.elementsReq.Kind != "vertex" || env.backend.elementsReq.Label != "gvperson" {
		t.Fatalf("elements req = %+v", env.backend.elementsReq)
	}
	bad := []map[string]any{
		{"kind": "vertex", "label": "gvperson", "limit": 0},
		{"kind": "vertex", "label": "gvperson", "limit": 501},
		{"kind": "vertex", "label": "gvperson", "offset": -1, "limit": 10},
		{"kind": "foo", "label": "gvperson", "limit": 10},
		{"kind": "vertex", "label": "", "limit": 10},
	}
	for _, body := range bad {
		rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/elements", testHost, "", body)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("body %v: status = %d, want 400", body, rec.Code)
		}
	}
}

func TestElementNotFoundIs404(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)
	env.backend.elementErr = gremlin.ErrNotFound
	rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/element", testHost, "", map[string]any{
		"kind": "vertex", "id": map[string]string{"type": "string", "value": "missing"},
	})
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
}

func TestUpdatePropertyForwardsRequestAndReturnsDetail(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)
	updated := gremlin.ElementDetail{
		Kind: "vertex",
		Vertex: &gremlin.VertexDetail{
			Vertex: gremlin.Vertex{
				ID:    gremlin.ID{Type: "string", Value: "alice"},
				Label: "gvperson",
				Props: map[string][]gremlin.Value{
					"name": {gremlin.Value{Type: "scalar", Scalar: &gremlin.Scalar{Kind: "string", Value: "Alicia"}}},
				},
			},
			OutEdges: []gremlin.EdgeWithNeighbor{},
			InEdges:  []gremlin.EdgeWithNeighbor{},
		},
	}
	env.backend.updateResult = updated
	body := map[string]any{
		"kind":        "vertex",
		"id":          map[string]string{"type": "string", "value": "alice"},
		"key":         "tags",
		"cardinality": "set",
		"values": []map[string]any{
			{"kind": "string", "value": "gamma"},
			{"kind": "string", "value": "delta"},
		},
	}
	rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/element/property", testHost, "", body)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
	if !env.backend.updateCalled {
		t.Fatal("UpdateProperty was not called")
	}
	req := env.backend.updateReq
	if req.Kind != "vertex" || req.ID != (gremlin.ID{Type: "string", Value: "alice"}) ||
		req.Key != "tags" || req.Cardinality != "set" || len(req.Values) != 2 ||
		req.Values[0].Kind != "string" || req.Values[0].Value != "gamma" ||
		req.Values[1].Kind != "string" || req.Values[1].Value != "delta" {
		t.Fatalf("request = %+v", req)
	}
	var got gremlin.ElementDetail
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if got.Kind != "vertex" || got.Vertex == nil || len(got.Vertex.Vertex.Props["name"]) != 1 ||
		got.Vertex.Vertex.Props["name"][0].Scalar.Value != "Alicia" {
		t.Fatalf("detail = %+v", got)
	}
}

func TestUpdatePropertyMapsErrors(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)
	valid := map[string]any{
		"kind":        "vertex",
		"id":          map[string]string{"type": "string", "value": "alice"},
		"key":         "name",
		"cardinality": "single",
		"values":      []map[string]any{{"kind": "string", "value": "x"}},
	}
	for _, tc := range []struct {
		name       string
		err        error
		wantStatus int
		wantBody   string
	}{
		{"invalid", gremlin.ErrInvalidPropertyUpdate, http.StatusBadRequest, "invalid property update"},
		{"missing", gremlin.ErrNotFound, http.StatusNotFound, "element not found"},
		{"backend", errors.New("mutation boom"), http.StatusBadGateway, "mutation boom"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			env.backend.updateErr = tc.err
			rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/element/property", testHost, "", valid)
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d; body = %s", rec.Code, tc.wantStatus, rec.Body.String())
			}
			if !strings.Contains(rec.Body.String(), tc.wantBody) {
				t.Fatalf("body = %s, want %q", rec.Body.String(), tc.wantBody)
			}
		})
	}
}

func TestNeighborsAndSubgraphValidate(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)
	rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/neighbors", testHost, "", map[string]any{
		"id": map[string]string{"type": "string", "value": "alice"}, "direction": "sideways",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad direction status = %d", rec.Code)
	}
	rec = env.do(t, http.MethodPost, "/api/connections/"+id+"/neighbors", testHost, "", map[string]any{
		"id": map[string]string{"type": "string", "value": "alice"}, "direction": "both",
	})
	if rec.Code != http.StatusOK || !env.backend.neighborsCalled || env.backend.neighborsReq.Direction != "both" {
		t.Fatalf("neighbors status = %d req = %+v", rec.Code, env.backend.neighborsReq)
	}
	rec = env.do(t, http.MethodPost, "/api/connections/"+id+"/subgraph", testHost, "", map[string]any{
		"ids": []any{},
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("empty ids status = %d", rec.Code)
	}
	rec = env.do(t, http.MethodPost, "/api/connections/"+id+"/subgraph", testHost, "", map[string]any{
		"ids": []map[string]string{{"type": "string", "value": "alice"}},
	})
	if rec.Code != http.StatusOK || !env.backend.subgraphCalled || len(env.backend.subgraphIDs) != 1 || env.backend.subgraphIDs[0].Value != "alice" {
		t.Fatalf("subgraph status = %d ids = %+v", rec.Code, env.backend.subgraphIDs)
	}
}

func TestQueryDefaultsAndCaps(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)
	rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/query", testHost, "", map[string]any{
		"script": "g.V()",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
	if env.backend.queryReq.TimeoutMs != 30000 || env.backend.queryReq.MaxResults != 1000 {
		t.Fatalf("defaults = %+v", env.backend.queryReq)
	}
	rec = env.do(t, http.MethodPost, "/api/connections/"+id+"/query", testHost, "", map[string]any{
		"script": "g.V()", "timeoutMs": 999999, "maxResults": 999999,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if env.backend.queryReq.TimeoutMs != 300000 || env.backend.queryReq.MaxResults != 10000 {
		t.Fatalf("caps = %+v", env.backend.queryReq)
	}
	rec = env.do(t, http.MethodPost, "/api/connections/"+id+"/query", testHost, "", map[string]any{"script": "   "})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("blank script status = %d", rec.Code)
	}
}

func TestQueryUsesDedicatedBackendAndClosesOnCancel(t *testing.T) {
	t.Run("normal query dials a dedicated backend with the original config", func(t *testing.T) {
		env := newTestEnv(t)
		id := env.connect(t)
		originalCfg := env.dialed[0]
		queryBackend := &fakeBackend{queryResult: gremlin.QueryResult{}}
		env.dialFn = func(context.Context, gremlin.Config) (Backend, error) {
			return queryBackend, nil
		}

		rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/query", testHost, "", map[string]any{
			"script": "g.V()",
		})
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
		}
		if len(env.dialed) != 2 {
			t.Fatalf("dialed %d times, want 2 (connect + query)", len(env.dialed))
		}
		if env.dialed[1] != originalCfg {
			t.Fatalf("query dial config = %+v, want %+v", env.dialed[1], originalCfg)
		}
		if !queryBackend.queryCalled {
			t.Fatal("query did not use the dedicated backend")
		}
		if env.backend.queryCalled {
			t.Fatal("query reused the main connection backend")
		}
		if !queryBackend.closed {
			t.Fatal("dedicated query backend not closed after query")
		}
		if env.backend.closed {
			t.Fatal("main connection backend closed by query")
		}
	})

	t.Run("canceled query closes the dedicated backend and returns", func(t *testing.T) {
		env := newTestEnv(t)
		id := env.connect(t)
		queryStarted := make(chan struct{})
		queryBackend := &fakeBackend{
			queryFn: func(ctx context.Context, _ gremlin.QueryRequest) (gremlin.QueryResult, error) {
				close(queryStarted)
				<-ctx.Done()
				return gremlin.QueryResult{}, ctx.Err()
			},
		}
		env.dialFn = func(context.Context, gremlin.Config) (Backend, error) {
			return queryBackend, nil
		}

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		req := httptest.NewRequest(http.MethodPost, "/api/connections/"+id+"/query", strings.NewReader(`{"script":"g.V()"}`))
		req.Host = testHost
		req = req.WithContext(ctx)
		rec := httptest.NewRecorder()
		done := make(chan struct{})
		go func() {
			env.handler.ServeHTTP(rec, req)
			close(done)
		}()

		select {
		case <-queryStarted:
		case <-time.After(time.Second):
			t.Fatal("query did not start on the dedicated backend")
		}
		cancel()
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Fatal("query handler did not return after cancellation")
		}
		if !queryBackend.closed {
			t.Fatal("dedicated query backend not closed after cancellation")
		}
		if env.backend.closed {
			t.Fatal("main connection backend closed by canceled query")
		}
	})
}

func TestQueryErrorIs502(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)
	env.backend.queryErr = errors.New("syntax error")
	rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/query", testHost, "", map[string]any{
		"script": "g.V().nope()",
	})
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "syntax error") {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
}

func TestQueryBindingsPreserveNumberTypes(t *testing.T) {
	env := newTestEnv(t)
	id := env.connect(t)
	rec := env.do(t, http.MethodPost, "/api/connections/"+id+"/query", testHost, "", map[string]any{
		"script": "g.V().hasId(v0)",
		"bindings": map[string]any{
			"v0":    1001,
			"ratio": 0.5,
			"name":  "alice",
		},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
	b := env.backend.queryReq.Bindings
	if v, ok := b["v0"].(int64); !ok || v != 1001 {
		t.Fatalf("v0 = %#v (%T), want int64(1001)", b["v0"], b["v0"])
	}
	if v, ok := b["ratio"].(float64); !ok || v != 0.5 {
		t.Fatalf("ratio = %#v (%T), want float64(0.5)", b["ratio"], b["ratio"])
	}
	if v, ok := b["name"].(string); !ok || v != "alice" {
		t.Fatalf("name = %#v (%T), want string", b["name"], b["name"])
	}
}

func TestUnknownConnectionIs404(t *testing.T) {
	env := newTestEnv(t)
	for _, tc := range []struct{ method, path string }{
		{http.MethodGet, "/api/connections/nope/schema"},
		{http.MethodPost, "/api/connections/nope/close"},
		{http.MethodPost, "/api/connections/nope/elements"},
		{http.MethodPost, "/api/connections/nope/element/property"},
		{http.MethodPost, "/api/connections/nope/query"},
	} {
		rec := env.do(t, tc.method, tc.path, testHost, "", map[string]any{"script": "g.V()"})
		if rec.Code != http.StatusNotFound {
			t.Errorf("%s %s: status = %d, want 404", tc.method, tc.path, rec.Code)
		}
	}
}

func TestRejectsForeignHost(t *testing.T) {
	env := newTestEnv(t)
	rec := env.do(t, http.MethodPost, "/api/connections", "evil.com", "", map[string]any{
		"url": "ws://127.0.0.1:18182/gremlin",
	})
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
	rec = env.do(t, http.MethodGet, "/api/connections/nope/schema", "evil.com:8765", "", nil)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
	if len(env.dialed) != 0 {
		t.Fatal("dialer called for foreign host")
	}
}

func TestRejectsForeignOrigin(t *testing.T) {
	env := newTestEnv(t)
	rec := env.do(t, http.MethodPost, "/api/connections", testHost, "http://evil.com", map[string]any{
		"url": "ws://127.0.0.1:18182/gremlin",
	})
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
}

func TestAllowsLoopbackOrigin(t *testing.T) {
	env := newTestEnv(t)
	rec := env.do(t, http.MethodPost, "/api/connections", testHost, "http://127.0.0.1:8765", map[string]any{
		"url": "ws://127.0.0.1:18182/gremlin",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", rec.Code, rec.Body.String())
	}
	rec = env.do(t, http.MethodPost, "/api/connections", "localhost:8765", "", map[string]any{
		"url": "ws://127.0.0.1:18182/gremlin",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("localhost host: status = %d body = %s", rec.Code, rec.Body.String())
	}
}
