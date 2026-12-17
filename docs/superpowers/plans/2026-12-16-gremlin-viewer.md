# Gremlin Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `gremlin-viewer`: a local, single-binary database viewer for Apache TinkerPop / Gremlin servers — browse labels, elements, properties and neighbors, a graph canvas, and a Gremlin console — working against TinkerPop 3.7.4 and 3.8.1.

**Architecture:** A Go binary (`cmd/gremlin-viewer`) serves an embedded Vue 3 SPA plus a loopback JSON API. `internal/gremlin` wraps `gremlin-go` v3.8.1, submits Gremlin **scripts** (with bindings) through `DriverRemoteConnection.SubmitWithOptions`, normalizes results into a tagged JSON model, and implements the browse queries. `internal/server` exposes the HTTP API and connection manager. `web/` is a Vue 3 + Vite + TypeScript SPA (Pinia, CodeMirror 6, Cytoscape.js).

**Tech Stack:** Go 1.25+, `github.com/apache/tinkerpop/gremlin-go/v3` v3.8.1, Vue 3, Vite, TypeScript, Pinia, Cytoscape.js + cytoscape-fcose, CodeMirror 6, Vitest, Playwright, Docker (integration tests), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-16-gremlin-viewer-design.md`

## Global Constraints

- Module `github.com/jbrusegaard/Graph-Visualizer`; `go 1.25` in `go.mod` (gremlin-go v3.8.1 requires it).
- Pin `github.com/apache/tinkerpop/gremlin-go/v3 v3.8.1`.
- Always submit **scripts**; never build bytecode traversals. All user values (IDs, labels, search text, offsets) go through bindings — never string-interpolated.
- Browse read paths use `valueMap()`-style projection, never `elementMap()` for vertices (3.8.1 silently collapses SET-cardinality properties to the last value).
- Server binds loopback only; API requests with a non-loopback `Host` or a foreign `Origin` are rejected; no CORS headers.
- Browse UI is view-only. Console executes arbitrary Gremlin as typed and shows a persistent notice that mutations apply immediately.
- Graph canvas node cap: 500.
- Commits contain only a summary and body — **no `Co-authored-by` trailer** (user rule overriding any default).
- Toolchain: Go 1.27.4, Node 24, npm 11, Docker 29 are installed. Integration ports: 3.7.4 on `127.0.0.1:18182`, 3.8.1 on `127.0.0.1:18183`.

## Review Focus

- Typed IDs (`string` / `int` / `long` / `uuid`) survive the round-trip from UI selection back into a binding — a wrong guess breaks every click on a non-string-ID graph.
- Multi-valued SET/LIST properties arrive complete through the browse projection on 3.8.1 (no SET collapse).
- Server errors (syntax error, evaluation timeout) are surfaced as text, never swallowed into an empty result.
- Empty graph, empty probe result, and not-found elements behave distinctly (auth-required server can look empty; never treat empty probe as success).
- Vertex labels and edge labels share a namespace, and vertex/edge IDs are separate spaces — `kind` must always accompany label/ID lookups.

---

### Task 1: Scaffold repo, binary, embedded UI fallback, health endpoint

**Files:**
- Create: `go.mod`, `.gitignore`, `LICENSE`, `README.md`, `Makefile`, `.github/workflows/ci.yml`
- Create: `cmd/gremlin-viewer/main.go`, `cmd/gremlin-viewer/main_test.go`
- Create: `internal/server/server.go`, `internal/server/server_test.go`
- Create: `web/embed.go`, `web/dist/.keep`
- Create: `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json`, `web/index.html`, `web/src/main.ts`, `web/src/App.vue`, `web/src/styles/tokens.css`, `web/src/styles/base.css`
- Create: `docs/superpowers/specs/2026-12-16-gremlin-viewer-design.md` (already written), `docs/superpowers/plans/2026-12-16-gremlin-viewer.md` (this file)

**Interfaces:**
- Produces: `web.Dist embed.FS` (embedded `dist/` via `//go:embed all:dist`).
- Produces: `server.New(ui fs.FS, opts ...Option) *Server`; `(*Server).Handler() http.Handler`.
- Produces: `GET /api/health` → `200 {"ok":true}`.
- Produces: `main` flags `--addr` (default `127.0.0.1:8765`), `--no-open`, `--url`.

- [ ] **Step 1: Write failing tests in `internal/server/server_test.go`**

```go
func TestHealth(t *testing.T) {
    rec := httptest.NewRecorder()
    New(fstest.MapFS{}).Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
    if rec.Code != http.StatusOK { t.Fatalf("status = %d", rec.Code) }
    if strings.TrimSpace(rec.Body.String()) != `{"ok":true}` { t.Fatalf("body = %q", rec.Body.String()) }
}

func TestUIFallbackWhenDistEmpty(t *testing.T) {
    rec := httptest.NewRecorder()
    New(fstest.MapFS{}).Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
    if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Type"), "text/html") {
        t.Fatalf("status=%d ct=%q", rec.Code, rec.Header().Get("Content-Type"))
    }
}

func TestServesIndexForSPARoutes(t *testing.T) {
    ui := fstest.MapFS{"index.html": {Data: []byte("<html>ui</html>")}}
    for _, path := range []string{"/", "/labels/gvperson"} {
        rec := httptest.NewRecorder()
        New(ui).Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
        if rec.Code != http.StatusOK || rec.Body.String() != "<html>ui</html>" {
            t.Fatalf("%s: status=%d body=%q", path, rec.Code, rec.Body.String())
        }
    }
}
```

- [ ] **Step 2: Run `go test ./internal/server/` — expect failure** (package/function missing).

- [ ] **Step 3: Implement `internal/server/server.go`**

```go
type Option func(*Server)
type Server struct { ui fs.FS; opts []Option /* dialer added in Task 6 */ }
func New(ui fs.FS, opts ...Option) *Server
func (s *Server) Handler() http.Handler
```

`Handler` uses `http.NewServeMux()` with `GET /api/health` and a catch-all `/`. The catch-all reads `fs.ReadFile(s.ui, name)` (`name` = cleaned path, `/` → `index.html`); on success serve with `http.ServeContent`; on missing file serve `index.html` if present, else a built-in placeholder HTML page ("UI not built — run `make web`") with `text/html`. `/api/` paths not matched return 404.

- [ ] **Step 4: Run `go test ./internal/server/` — expect PASS.**

- [ ] **Step 5: Write `cmd/gremlin-viewer/main.go`** — parse flags, reject non-loopback `--addr` host (must be `127.0.0.1`, `localhost`, or `::1`), `fs.Sub(web.Dist, "dist")`, listen, print `gremlin-viewer listening on http://<addr>/` (append `?url=<escaped --url>` when `--url` is set), `openBrowser(url)` unless `--no-open` (`open` on darwin, `xdg-open` on linux, `rundll32 url.dll,FileProtocolHandler` on windows), `http.Serve`. Add `cmd/gremlin-viewer/main_test.go` testing the loopback-address check (rejects `0.0.0.0:8765`, accepts `127.0.0.1:0`).

- [ ] **Step 6: Create the web scaffold** — `web/embed.go` with `//go:embed all:dist` + `web/dist/.keep`; minimal Vue 3 + Vite + TS app (`App.vue` shows "gremlin-viewer"); `vite.config.ts` with `build.outDir: "dist"`, `server.proxy: {"/api": "http://127.0.0.1:8765"}`, and Vitest `test: {environment: "jsdom", globals: true}`. Dependencies: `vue`, `pinia`, `cytoscape`, `cytoscape-fcose`, `@codemirror/state`, `@codemirror/view`, `@codemirror/commands`, `@codemirror/language`, `@codemirror/legacy-modes`; dev: `vite`, `@vitejs/plugin-vue`, `typescript`, `vue-tsc`, `vitest`, `@vue/test-utils`, `jsdom`, `@playwright/test`. Scripts: `dev`, `build` (`vue-tsc -b && vite build`), `test` (`vitest`), `e2e` (`playwright test`).

- [ ] **Step 7: Create Makefile, .gitignore, LICENSE (MIT, "The gremlin-viewer Authors"), README stub, CI skeleton**

Makefile targets: `web` (`cd web && npm ci && npm run build`), `build` (depends on `web`; `go build -o bin/gremlin-viewer ./cmd/gremlin-viewer`), `test` (`go test ./...` and `cd web && npm test -- --run`), `vet` (`go vet ./...`), `test-int`, `e2e`. `.gitignore`: `bin/`, `node_modules/`, `web/dist/*`, `!web/dist/.keep`, `web/test-results/`, `web/playwright-report/`. CI skeleton runs `go vet ./... && go test ./...` and the web build + Vitest.

- [ ] **Step 8: Verify build and run** — `cd web && npm install && npm run build`, `go build -o bin/gremlin-viewer ./cmd/gremlin-viewer`, start `./bin/gremlin-viewer --no-open --addr 127.0.0.1:8765 &`, `curl -s http://127.0.0.1:8765/api/health` → `{"ok":true}`, `curl -s http://127.0.0.1:8765/ | head -1` → HTML; kill the process. `go test ./...` → PASS.

- [ ] **Step 9: Commit** — `git init`, `git add -A`, `git commit -m "Scaffold gremlin-viewer: Go binary with embedded Vue UI skeleton"`.

---

### Task 2: Typed value model and normalizer

**Files:**
- Create: `internal/gremlin/value.go`, `internal/gremlin/normalize.go`, `internal/gremlin/normalize_test.go`

**Interfaces:**
- Produces:
```go
type ID struct { Type string `json:"type"`; Value string `json:"value"` } // Type: string|int|long|uuid|other
type Scalar struct { Kind string `json:"kind"`; Value any `json:"value"` } // Kind: string|int|long|bigint|double|bool|date|uuid|null|other
type MapEntry struct { Key Value `json:"key"`; Value Value `json:"value"` }
type Value struct {
    Type string `json:"type"` // vertex|edge|vertexProperty|property|map|list|set|path|scalar
    Scalar *Scalar `json:"scalar,omitempty"`
    ID *ID `json:"id,omitempty"`
    Label string `json:"label,omitempty"`
    Props map[string][]Value `json:"props,omitempty"`
    OutV *ID `json:"outV,omitempty"`
    InV *ID `json:"inV,omitempty"`
    Key string `json:"key,omitempty"`
    PropValue *Value `json:"propValue,omitempty"`
    Entries []MapEntry `json:"entries,omitempty"`
    Items []Value `json:"items,omitempty"`
    Labels [][]string `json:"labels,omitempty"`
}
type Vertex struct { ID ID `json:"id"`; Label string `json:"label"`; Props map[string][]Value `json:"props"` }
type Edge struct { ID ID `json:"id"`; Label string `json:"label"`; OutV ID `json:"outV"`; InV ID `json:"inV"`; Props map[string][]Value `json:"props,omitempty"` }

func Normalize(v any) Value
func scalarToID(s Scalar) ID
func idToGo(id ID) (any, error)
```
- `Normalize` rules: string→scalar `string`; bool→`bool`; int/int8/int16/int32→`int` (decimal string); int64/int→`long` (decimal string); float32/float64→`double` (number, or `"NaN"`/`"+Inf"`/`"-Inf"` string); `big.Int`/`*big.Int`→`bigint` (decimal string); `time.Time`→`date` (RFC3339Nano); `uuid.UUID`→`uuid`; nil→`null`. Slices/arrays→`list`; `gremlingo.Set` (e.g. `*SimpleSet`)→`set` (`Items`); maps→`map` with entries sorted by key string form. `*gremlingo.Vertex`→`vertex` with `Props` built from `Properties` (`[]any` of `*VertexProperty`); **property key is `VertexProperty.Label` first, falling back to `VertexProperty.Key`** (v3.7.4 leaves `Key` empty). `*gremlingo.Edge`→`edge` with `OutV`/`InV` IDs and props from `Properties` (`*Property`/`VertexProperty`). `*gremlingo.VertexProperty`→`vertexProperty` (`Key` from Label fallback Key, `PropValue`). `*gremlingo.Property`→`property`. `*gremlingo.Path`→`path` (`Items` from Objects, `Labels` from `Labels[].ToSlice()` as strings). Anything else→scalar `other` (`fmt.Sprint`).
- `idToGo`: `string`→`string`; `int`→`int32`; `long`→`int64`; `uuid`→`uuid.UUID` (parse); `other`/invalid → error.

- [ ] **Step 1: Write failing tests in `internal/gremlin/normalize_test.go`**

```go
func TestNormalizeScalars(t *testing.T) // table: "hi"→string/"hi"; true→bool/true; int32(7)→int/"7";
// int64(1)<<40→long/"1099511627776"; 2.5→double/2.5; math.NaN()→double/"NaN";
// big.NewInt(123)→bigint/"123"; time.Date(2026,1,2,3,4,5,0,time.UTC)→date/"2026-01-02T03:04:05Z";
// uuid.MustParse("6ba7b810-9dad-11d1-80b4-00c04fd430c8")→uuid/"6ba7b810-..."; nil→null/nil
func TestNormalizeVertexProperties(t *testing.T) // Vertex{Id:"v42", Label:"person", Properties:[]any{
//   &VertexProperty{Element:Element{Label:"name"}, Value:"Alice"},
//   &VertexProperty{Element:Element{Label:"tags"}, Value:"alpha"},
//   &VertexProperty{Element:Element{Label:"tags"}, Value:"beta"}}}
// → Type "vertex", ID{string,"v42"}, Label "person", Props["name"]=[Alice], Props["tags"]=[alpha,beta]
func TestNormalizeVertexPropertyKeyFallback(t *testing.T) // VertexProperty{Key:"name", Value:"x"} with empty Label → Props["name"]
func TestNormalizeEdge(t *testing.T) // Edge{Id:"e1",Label:"knows",Properties:[]any{&Property{Key:"weight",Value:0.5}},
//   OutV:Vertex{Id:"v1",Label:"person"}, InV:Vertex{Id:"v2",Label:"person"}}
// → Type "edge", OutV{string,"v1"}, InV{string,"v2"}, Props["weight"]=[double 0.5]
func TestNormalizeMapSortedAndNonStringKeys(t *testing.T) // map[any]any{"name":"Alice","age":int32(31)} → entries age,name;
// map[any]any{int32(1):"x"} → entry key scalar kind "int" value "1"
func TestNormalizeListSetPath(t *testing.T) // []any{"a","b"}→list; gremlingo.NewSimpleSet("a","b")→set; &Path{Labels:[]Set{...},Objects:[]any{"a"}}→path
func TestIDToGo(t *testing.T) // string→"alice"; int→int32(7); long→int64(7); uuid→uuid.UUID; other→error; int with "abc"→error
```

- [ ] **Step 2: Run `go test ./internal/gremlin/` — expect failure.**

- [ ] **Step 3: Implement `value.go` and `normalize.go`.** For property collections use a helper that accepts both `[]any` and typed slices via reflection; handle both pointer and value forms of `VertexProperty`/`Property`. Normalize maps via reflection (`reflect.Map`) with keys normalized via `Normalize`; sort entries by `fmt.Sprint(key value)`.

- [ ] **Step 4: Run `go test ./internal/gremlin/` — expect PASS.**

- [ ] **Step 5: Commit** — `git add internal/gremlin && git commit -m "Add typed Gremlin value model and result normalizer"`.

---

### Task 3: Gremlin client wrapper

**Files:**
- Create: `internal/gremlin/client.go`, `internal/gremlin/client_test.go`

**Interfaces:**
- Consumes: Task 2 types.
- Produces:
```go
type Config struct {
    URL                string
    TraversalSource    string        // default "g"
    Username           string
    Password           string
    InsecureSkipVerify bool
    ConnectTimeout     time.Duration // default 10s
}
type SubmitResult struct { Results []any; Truncated bool }
type Submitter interface {
    Submit(ctx context.Context, script string, bindings map[string]any, timeout time.Duration, maxResults int) (SubmitResult, error)
}
type Client struct{ /* drc, source, submitFn, closeFn */ }
type Conn struct { *Reader; client *Client }

func Dial(ctx context.Context, cfg Config) (*Conn, error) // connects, probes, builds Reader
func (c *Client) Submit(ctx context.Context, script string, bindings map[string]any, timeout time.Duration, maxResults int) (SubmitResult, error)
func (c *Client) Close() error
func (c *Conn) Close() error
func probe(ctx context.Context, sub Submitter, source string) error
```
- `probe` submits `<source>.inject(1)` with a 5s timeout; error → error; **empty results with no error → error** ("server returned no result for probe query (authentication may be required)"); non-empty → nil.
- `Submit`: builds `gremlingo.RequestOptionsBuilder` (`SetBindings`, `SetEvaluationTimeout(int(ms))`), calls `submitFn`, collects via a `resultStream` abstraction (`One() (any, bool, error)`, `Err() error`) in a goroutine, selects on `ctx.Done()`. `collect(stream, maxResults)` reads up to `maxResults+1`; if the extra result exists, sets `Truncated`, trims to `maxResults`, and drains the rest in a background goroutine; on channel close reads `Err()`.
- `Dial`: validates URL scheme `ws`/`wss` (reject `http`/`https` with a message), default source `"g"`, `NewDriverRemoteConnection` with `TraversalSource`, `LogVerbosity: gremlingo.Error`, `ConnectionTimeout`, `AuthInfo` when `Username != ""`, `TlsConfig: &tls.Config{InsecureSkipVerify: cfg.InsecureSkipVerify}`; `submitFn` wraps `drc.SubmitWithOptions(script, opts)` into a `driverStream`; `closeFn` wraps `drc.Close()`. Then `probe`; on probe error close and return the error. `Conn{Reader: NewReader(client, source), client: client}`.
- Do not call `ResultSet.Close()` mid-stream (unsafe concurrent send race); truncation drains instead.

- [ ] **Step 1: Write failing tests in `internal/gremlin/client_test.go`** (fake `resultStream` and fake `submitFn`; `RequestOptions` fields are unexported so bindings/timeout are verified in Task 5 integration):
```go
func TestCollectReadsAllResults(t *testing.T) // fake stream yields "a","b" → Results ["a","b"], Truncated false
func TestCollectPropagatesStreamError(t *testing.T) // stream returns error on second One → error returned
func TestCollectTruncatesAndDrains(t *testing.T) // fake yields 5 items, maxResults 3 → 3 results, Truncated true; remaining 2 consumed (drain)
func TestSubmitReturnsContextError(t *testing.T) // blocking stream, cancel ctx → Submit returns context.Canceled promptly
func TestProbeEmptyResultIsError(t *testing.T) // fake Submitter returns SubmitResult{} with nil err → error mentioning authentication
func TestProbeSuccess(t *testing.T) // fake returns Results [1] → nil
func TestProbePropagatesSubmitError(t *testing.T)
func TestDialRejectsHTTPURL(t *testing.T) // Dial with http://... → error mentioning ws://
```
- [ ] **Step 2: Run `go test ./internal/gremlin/ -run 'TestCollect|TestSubmit|TestProbe|TestDial'` — expect failure.**

- [ ] **Step 3: Implement `client.go`.** `newClientWithSubmitter(source string, fn func(script string, opts gremlingo.RequestOptions) (resultStream, error), closeFn func()) *Client` is the test seam used by `Submit`/`collect` tests.

- [ ] **Step 4: Run tests — expect PASS.** Also `go build ./...`.

- [ ] **Step 5: Commit** — `git commit -am "Add gremlin-go client wrapper with probe, bindings and result truncation"`.

---

### Task 4: Read queries and Reader

**Files:**
- Create: `internal/gremlin/queries.go`, `internal/gremlin/queries_test.go`

**Interfaces:**
- Consumes: `Submitter`, `SubmitResult`, `Normalize`, `idToGo`.
- Produces:
```go
var ErrNotFound = errors.New("element not found")

const (
    SchemaSampleSize      = 1000
    CountTimeout          = 10 * time.Second
    DefaultQueryTimeout   = 30 * time.Second
)

type LabelCount struct { Label string `json:"label"`; Count *int64 `json:"count"` }
type Schema struct {
    VertexLabels []LabelCount `json:"vertexLabels"`
    EdgeLabels []LabelCount `json:"edgeLabels"`
    VertexPropertyKeys []string `json:"vertexPropertyKeys"`
    EdgePropertyKeys []string `json:"edgePropertyKeys"`
    Warnings []string `json:"warnings,omitempty"`
}
type ElementsRequest struct {
    Kind string `json:"kind"` // "vertex"|"edge"
    Label string `json:"label"`
    Offset int64 `json:"offset"`
    Limit int64 `json:"limit"`
    Search string `json:"search,omitempty"`
}
type ElementsResult struct { Elements []Value `json:"elements"`; HasMore bool `json:"hasMore"` }
type ElementRequest struct { Kind string `json:"kind"`; ID ID `json:"id"` }
type ElementDetail struct { Kind string `json:"kind"`; Vertex *VertexDetail `json:"vertex,omitempty"`; Edge *EdgeDetail `json:"edge,omitempty"` }
type VertexDetail struct { Vertex Vertex `json:"vertex"`; OutEdges []EdgeWithNeighbor `json:"outEdges"`; InEdges []EdgeWithNeighbor `json:"inEdges"` }
type EdgeWithNeighbor struct { Edge Edge `json:"edge"`; Other Vertex `json:"other"`; Dir string `json:"dir"` } // Dir "out"|"in"
type EdgeDetail struct { Edge Edge `json:"edge"`; OutV Vertex `json:"outV"`; InV Vertex `json:"inV"` }
type NeighborsRequest struct { ID ID `json:"id"`; Direction string `json:"direction"`; Labels []string `json:"labels,omitempty"` } // "out"|"in"|"both"
type Subgraph struct { Nodes []Vertex `json:"nodes"`; Edges []Edge `json:"edges"` }
type QueryRequest struct {
    Script string `json:"script"`
    Bindings map[string]any `json:"bindings,omitempty"`
    TimeoutMs int `json:"timeoutMs,omitempty"`
    MaxResults int `json:"maxResults,omitempty"`
}
type QueryResult struct { Results []Value `json:"results"`; Truncated bool `json:"truncated"` }

type Reader struct{ /* sub Submitter; source string; mu; vertexKeys, edgeKeys []string */ }
func NewReader(sub Submitter, source string) *Reader
func (r *Reader) Schema(ctx context.Context) (Schema, error)
func (r *Reader) Elements(ctx context.Context, req ElementsRequest) (ElementsResult, error)
func (r *Reader) Element(ctx context.Context, req ElementRequest) (ElementDetail, error)
func (r *Reader) Neighbors(ctx context.Context, req NeighborsRequest) (Subgraph, error)
func (r *Reader) Subgraph(ctx context.Context, ids []ID) (Subgraph, error)
func (r *Reader) Query(ctx context.Context, req QueryRequest) (QueryResult, error)
```

**Scripts** (source prefix `s` = traversal source, default `g`; bindings in braces):
- labels/keys samples: `s.V().limit(n).label().dedup().fold()`, `s.E().limit(n).label().dedup().fold()`, `s.V().limit(n).properties().key().dedup().fold()`, `s.E().limit(n).properties().key().dedup().fold()` (`n` = int64(1000))
- counts: `s.V().groupCount().by(T.label)`, `s.E().groupCount().by(T.label)`
- vertex rows: `s.V().hasLabel(l).range(lo, hi).project('id','label','props').by(T.id).by(T.label).by(valueMap()).fold()`
- vertex rows with search: `s.V().hasLabel(l).or(hasId(TextP.containing(s)), has(k0, TextP.containing(s)), ...).range(lo, hi).project(...).fold()` (`k0..kN` = sampled vertex property keys, `s` = search string)
- edge rows: `s.E().hasLabel(l).range(lo, hi).project('id','label','outV','inV','props').by(T.id).by(T.label).by(outV().id()).by(inV().id()).by(valueMap()).fold()` (search variant adds the same `or(...)` with edge property keys)
- vertex detail: `s.V(v).project('id','label','props').by(T.id).by(T.label).by(valueMap())`; out edges: `s.V(v).outE().project('id','label','outV','inV','props','other').by(T.id).by(T.label).by(outV().id()).by(inV().id()).by(valueMap()).by(inV().project('id','label','props').by(T.id).by(T.label).by(valueMap())).fold()`; in edges symmetric with `inE()` / `outV()`.
- edge detail: `s.E(e).project('id','label','outV','inV','props','outVertex','inVertex').by(T.id).by(T.label).by(outV().id()).by(inV().id()).by(valueMap()).by(outV().project('id','label','props').by(T.id).by(T.label).by(valueMap())).by(inV().project('id','label','props').by(T.id).by(T.label).by(valueMap()))`
- neighbors: origin vertex query + out/in edge queries (`s.V(v).outE()` / `inE()`, optional `.hasLabel(within(labels))`, then the same edge project + nested `other` project, `fold()`); `both` runs out and in and merges; nodes = origin + deduped `other` vertices; edges = projected edges.
- subgraph nodes: `s.V().hasId(within(ids)).project('id','label','props').by(T.id).by(T.label).by(valueMap()).fold()`; subgraph edges: `s.V().hasId(within(ids)).bothE().where(otherV().hasId(within(ids))).dedup().project('id','label','outV','inV','props').by(T.id).by(T.label).by(outV().id()).by(inV().id()).by(valueMap()).fold()` (`ids` = `[]any` of `idToGo` values)
- All of the above are pinned by Task 5 integration tests; adjust only if a script fails on 3.7.4 or 3.8.1 (e.g. token-step spelling), never by adding interpolation.

**Parsing rules:** projected maps arrive as `Value{Type:"map", Entries:...}`; look up fields by scalar string key. `id`/`outV`/`inV` are scalars → `scalarToID`. `props` is a map whose values are lists → `map[string][]Value`. Vertex rows → `Value{Type:"vertex", ID, Label, Props}`; edge rows → `Value{Type:"edge", ID, Label, OutV, InV, Props}`. `Elements` requests `limit+1` rows (bindings `lo=offset`, `hi=offset+limit+1`), trims to `limit`, sets `HasMore` when the extra row arrived. `Element`/`Neighbors`/`Subgraph` with `idToGo` errors return a descriptive error; empty vertex/edge result → `ErrNotFound`. `Schema` runs the six queries concurrently (counts with `CountTimeout`; count failures → `Count: nil` + warning; label samples failing → error), merges labels (union of sampled labels and successful count keys, sorted), property keys sorted. Property-key samples are cached per kind on the Reader; `Elements`/`Element` search uses `propertyKeys(ctx, kind)`. `Query` defaults timeout to `DefaultQueryTimeout` when `TimeoutMs <= 0`, passes `MaxResults` through, normalizes each result, copies `Truncated`. Invalid `Kind`/`Direction` → error.

- [ ] **Step 1: Write failing tests in `internal/gremlin/queries_test.go`** using a `fakeSubmitter` that records `(script, bindings, timeout, maxResults)` and returns canned `SubmitResult`s:
```go
func TestReaderSchemaMergesCountsAndSamples(t *testing.T) // labels sorted; counts parsed from map; edge count query error → Count nil + warning
func TestReaderElementsVerticesHasMore(t *testing.T) // bindings lo=0 hi=3 for offset 0 limit 2; fake returns 3 rows → 2 elements, HasMore true; long ID → ID{Type:"long"}
func TestReaderElementsNoMore(t *testing.T) // 2 rows for limit 2 → HasMore false
func TestReaderElementsSearchUsesSampledKeys(t *testing.T) // key sample ["name","age"]; element query has bindings k0="name", k1="age", s="Ali"; script contains TextP.containing
func TestReaderElementsEdgeRows(t *testing.T) // kind edge → Value{Type:"edge"} with OutV/InV
func TestReaderElementVertexDetail(t *testing.T) // vertex + out/in edge maps → VertexDetail with neighbor summaries; tags list preserves 2 values
func TestReaderElementEdgeDetail(t *testing.T) // edge map with outVertex/inVertex → EdgeDetail
func TestReaderElementNotFound(t *testing.T) // empty results → ErrNotFound
func TestReaderNeighborsBothDirections(t *testing.T) // origin + out + in; nodes deduped; edges merged
func TestReaderNeighborsLabelFilter(t *testing.T) // labels binding []any{"gvknows"}; hasLabel(within(labels)) in script
func TestReaderSubgraph(t *testing.T) // ids binding []any of Go values; nodes + edges parsed
func TestReaderQueryNormalizesAndDefaults(t *testing.T) // TimeoutMs 0 → 30s passed; maxResults passed; results normalized; truncated copied
func TestReaderQueryPropagatesError(t *testing.T)
func TestReaderRejectsInvalidKindAndDirection(t *testing.T)
func TestReaderIDToGoErrors(t *testing.T) // ID{Type:"other"} → error from Element/Neighbors/Subgraph
```

- [ ] **Step 2: Run `go test ./internal/gremlin/ -run TestReader` — expect failure.**

- [ ] **Step 3: Implement `queries.go`.** Build search scripts with a helper `searchOr(keys []string) (scriptFragment string, bindings map[string]any)` so binding names are generated, never interpolated values.

- [ ] **Step 4: Run `go test ./internal/gremlin/` — expect PASS.**

- [ ] **Step 5: Commit** — `git commit -am "Add Reader browse queries: schema, elements, detail, neighbors, subgraph, console query"`.

---

### Task 5: Integration test harness against 3.7.4 and 3.8.1

**Files:**
- Create: `docker-compose.test.yml`, `gremlin-config/gremlin-server.yaml`, `gremlin-config/tinkergraph-empty.properties`
- Create: `internal/integration/integration_test.go` (build tag `integration`)

**Interfaces:**
- Consumes: `gremlin.Dial`, `gremlin.Conn` methods from Task 4.
- Env: `GREMLIN_TEST_URL_374` (default `ws://127.0.0.1:18182/gremlin`), `GREMLIN_TEST_URL_381` (default `ws://127.0.0.1:18183/gremlin`). Tests loop over both URLs as subtests `t.Run("3.7.4")` / `t.Run("3.8.1")`.

**Server config:** copy `gremlin-server.yaml` from the GSM repo (`~/Documents/github/GraphStructManager/gremlin-config/gremlin-server.yaml`): port 8182, `evaluationTimeout: 30000`, `graphs: {graph: conf/tinkergraph-empty.properties}`, the standard `gremlin-groovy` plugins block with `scripts/empty-sample.groovy`, GraphSONV3 + GraphBinaryV1 serializers, `resultIterationBatchSize: 64`. `tinkergraph-empty.properties`:
```
gremlin.graph=org.apache.tinkerpop.gremlin.tinkergraph.structure.TinkerGraph
gremlin.tinkergraph.vertexIdManager=ANY
gremlin.tinkergraph.edgeIdManager=ANY
gremlin.tinkergraph.vertexPropertyIdManager=ANY
```
`docker-compose.test.yml`: services `gremlin-374` (`image: tinkerpop/gremlin-server:3.7.4`) and `gremlin-381` (`image: tinkerpop/gremlin-server:3.8.1`), each mounting `./gremlin-config:/opt/gremlin-server/conf` and publishing `127.0.0.1:18182:8182` / `127.0.0.1:18183:8182` respectively.

**Fixture** (seeded by traversal scripts through `gremlin.Dial`, so it exercises scripts + bindings; labels prefixed `gv`):
- clean: `g.V().drop().iterate()` then `g.E().drop().iterate()`
- `gvperson`: `alice` (explicit string ID; name Alice, age 31, active true, score 9.5, `tags` SET alpha+beta, `aliases` LIST A+Al), `bob` (explicit string ID; name Bob, age 44, tags SET beta), `carol` (no explicit ID → generated long ID; name Carol, age 28). Scripts use `property(T.id, 'alice')`, `property(org.apache.tinkerpop.gremlin.structure.VertexProperty.Cardinality.set, 'tags', 'alpha')`, etc. Seed helper submits each add and reads the returned `Value`'s `ID` (so generated IDs are captured); edge IDs captured the same way (`addE(...).from(g.V('alice')).to(g.V('bob')).property('weight', 0.5).next()` — if a version rejects custom edge IDs, capture the generated ID from the returned edge).
- `gvproject`: `p1` (Apollo), `p2` (Borealis)
- `gvknows` edges: alice→bob (weight 0.5), bob→alice (weight 0.9); `gvcreated` edges: alice→p1, bob→p2.
- Export `TestSeedFixture` (seeds both servers; used by `make e2e` before Playwright).

- [ ] **Step 1: Write the config, compose file, and integration test file.** Helper `dialRetry(t, url)` retries `gremlin.Dial` every second for up to 90s (servers need ~10–30s to boot; there is no HTTP readiness endpoint). Test names:
```go
func TestSchema(t *testing.T)               // gvperson 3, gvproject 2, gvknows 2, gvcreated 2; keys include name, age, tags
func TestElementsVertexPaging(t *testing.T) // limit 2 → 2 rows, HasMore true; offset 2 → 1 row, HasMore false
func TestElementsVertexSearch(t *testing.T) // "Ali" → Alice; "ali" (case-sensitive) → 0; "bob" → Bob via ID; long-ID carol found by name "Carol"
func TestElementsEdgeRows(t *testing.T)     // kind edge gvknows → 2 rows, OutV/InV set, weight prop
func TestElementVertexDetail(t *testing.T)  // alice: tags has BOTH alpha and beta; outEdges includes gvknows→bob + gvcreated→p1; inEdges includes gvknows from bob; neighbor summary has label + name
func TestElementEdgeDetail(t *testing.T)    // alice→bob edge: outV summary Alice, inV summary Bob, weight 0.5
func TestElementNotFound(t *testing.T)      // random ID → errors.Is(err, gremlin.ErrNotFound)
func TestNeighbors(t *testing.T)            // alice out/both/in; labels filter gvknows excludes gvcreated
func TestSubgraph(t *testing.T)             // ids [alice, bob] → 2 nodes, 2 gvknows edges, 0 gvcreated edges
func TestQueryConsole(t *testing.T)         // count script → 3; binding script g.V().hasId(v0) with v0="alice"; binding with long ID → Carol; bad script → error containing server text; maxResults 2 → 2 results, Truncated true
func TestDialFailure(t *testing.T)          // Dial ws://127.0.0.1:1/gremlin → error within ConnectTimeout
func TestSeedFixture(t *testing.T)          // seeds both servers only (skipped when -short)
```

- [ ] **Step 2: Run `docker compose -f docker-compose.test.yml up -d`, then `go test -tags integration ./internal/integration/ -v` — expect failures initially.**

- [ ] **Step 3: Fix scripts/parsing until the suite passes on both server versions.** Keep every value in bindings; record any script spelling changes in `queries.go` and its unit-test fakes. Do not special-case one server version.

- [ ] **Step 4: Add `test-int` target to Makefile** (`docker compose -f docker-compose.test.yml up -d` + `go test -tags integration ./internal/integration/...`). Run it — expect PASS.

- [ ] **Step 5: Commit** — `git add docker-compose.test.yml gremlin-config internal/integration Makefile && git commit -m "Add 3.7.4/3.8.1 integration harness with fixture graph"`.

---

### Task 6: HTTP API, connection manager, Origin guard

**Files:**
- Modify: `internal/server/server.go`, `cmd/gremlin-viewer/main.go`
- Create: `internal/server/api.go`, `internal/server/api_test.go`

**Interfaces:**
- Consumes: `gremlin.Dial`, `gremlin.Conn`, Task 4 request/result types.
- Produces:
```go
type Backend interface {
    Schema(context.Context) (gremlin.Schema, error)
    Elements(context.Context, gremlin.ElementsRequest) (gremlin.ElementsResult, error)
    Element(context.Context, gremlin.ElementRequest) (gremlin.ElementDetail, error)
    Neighbors(context.Context, gremlin.NeighborsRequest) (gremlin.Subgraph, error)
    Subgraph(context.Context, []gremlin.ID) (gremlin.Subgraph, error)
    Query(context.Context, gremlin.QueryRequest) (gremlin.QueryResult, error)
    Close() error
}
type Dialer func(ctx context.Context, cfg gremlin.Config) (Backend, error)
func WithDialer(d Dialer) Option
```
- `gremlin.Conn` must satisfy `Backend` (compile-time assertion in `api.go`: `var _ Backend = (*gremlin.Conn)(nil)`).
- Endpoints (all JSON; errors `{"error": "..."}`):
  - `POST /api/connections` — body `{url, username?, password?, traversalSource?, insecureSkipVerify?}`; validate URL scheme `ws`/`wss`, traversal source matches `^[A-Za-z_][A-Za-z0-9_]*$` (default `g`); dial with 10s timeout; store `{id: random 16-byte hex, backend, cfg}`; `200 {"id":"..."}`. Dial error → `502`.
  - `POST /api/connections/{id}/close` → close backend, remove, `204`. Unknown id → `404`.
  - `GET /api/connections/{id}/schema` → `Schema` JSON.
  - `POST /api/connections/{id}/elements` — validate `kind` ∈ {vertex, edge}, label non-empty, `offset >= 0`, `1 <= limit <= 500`; forward; `ElementsResult`.
  - `POST /api/connections/{id}/element` — validate kind; `ErrNotFound` → `404`; else `ElementDetail`.
  - `POST /api/connections/{id}/neighbors` — validate direction ∈ {out, in, both}; forward.
  - `POST /api/connections/{id}/subgraph` — body `{ids: []gremlin.ID}`; validate 1..500 ids.
  - `POST /api/connections/{id}/query` — validate non-empty script; default `timeoutMs` 30000 when `<= 0`, cap 300000; default `maxResults` 1000 when `<= 0`, cap 10000; forward `gremlin.QueryRequest`.
  - Backend errors → `502` with the error text; validation → `400`; unknown connection → `404`.
- Guard middleware on `/api/*`: `req.Host` host part must be `127.0.0.1`, `localhost`, or `::1` (via `net.SplitHostPort`; no port also allowed); if an `Origin` header is present, its host:port must equal `req.Host`; otherwise `403 {"error":"forbidden host"}`. No CORS headers.
- Wire the real dialer in `main.go`: `server.New(ui, server.WithDialer(func(ctx context.Context, cfg gremlin.Config) (server.Backend, error) { return gremlin.Dial(ctx, cfg) }))`.

- [ ] **Step 1: Write failing tests in `internal/server/api_test.go`** with a `fakeBackend` (records calls, returns canned results/errors) and a `fakeDialer`. All requests must set `req.Host = "127.0.0.1:8765"` (`httptest.NewRequest` defaults to `example.com` and would be rejected). Tests:
```go
func TestConnectCloseLifecycle(t *testing.T) // POST connections → 200 {id}; POST close → 204; backend closed
func TestConnectDialErrorIs502(t *testing.T) // dialer error "dial boom" → 502 + body contains "dial boom"
func TestConnectRejectsBadURL(t *testing.T)  // http://... → 400
func TestConnectRejectsBadTraversalSource(t *testing.T) // "g; drop()" → 400
func TestSchemaReturnsBackendJSON(t *testing.T)
func TestElementsPassesKindAndValidates(t *testing.T) // fake sees Kind "vertex"; limit 0 → 400; limit 501 → 400
func TestElementNotFoundIs404(t *testing.T) // fake returns gremlin.ErrNotFound → 404
func TestQueryDefaultsAndCaps(t *testing.T) // no timeout/max → fake sees 30000ms and 1000; timeout 999999 → capped 300000; max 999999 → 10000
func TestQueryErrorIs502(t *testing.T) // fake returns error "syntax error" → 502 with that text
func TestUnknownConnectionIs404(t *testing.T)
func TestRejectsForeignHost(t *testing.T) // Host evil.com → 403
func TestRejectsForeignOrigin(t *testing.T) // Host 127.0.0.1:8765, Origin http://evil.com → 403
func TestAllowsLoopbackOrigin(t *testing.T) // Origin http://127.0.0.1:8765 → 200
```

- [ ] **Step 2: Run `go test ./internal/server/` — expect failure.**

- [ ] **Step 3: Implement `api.go` and update `server.go` (options + middleware) and `main.go` (real dialer).** Use Go 1.22+ method+wildcard patterns (`mux.HandleFunc("POST /api/connections/{id}/close", ...)`).

- [ ] **Step 4: Run `go test ./internal/server/` — expect PASS.** Also `go build ./...`.

- [ ] **Step 5: Commit** — `git commit -am "Add loopback HTTP API, connection manager and Host/Origin guard"`.

---

### Task 7: Frontend foundation — types, API client, stores, connection screen, workspace shell

**Files:**
- Create: `web/src/api/types.ts`, `web/src/api/client.ts`, `web/src/api/client.test.ts`
- Create: `web/src/id.ts` (`idKey(id: GremlinID): string` = `${id.type}:${id.value}`)
- Create: `web/src/stores/connections.ts`, `web/src/stores/connections.test.ts`
- Create: `web/src/stores/schema.ts`, `web/src/stores/schema.test.ts`
- Create: `web/src/components/ConnectionScreen.vue`, `web/src/components/TopBar.vue`, `web/src/components/SchemaSidebar.vue`, `web/src/components/Workspace.vue` (or compose in `App.vue`)
- Modify: `web/src/App.vue`, `web/src/styles/tokens.css`, `web/src/styles/base.css`

**Before styling:** load the `frontend-design` and `ui-taste` skills; set the visual direction and tokens first (light/dark via `prefers-color-scheme`, monospace for IDs/values, dense dev-tool layout).

**Interfaces:**
- `types.ts` mirrors the Go JSON exactly:
```ts
export type GremlinID = { type: 'string'|'int'|'long'|'uuid'|'other'; value: string }
export type Scalar = { kind: 'string'|'int'|'long'|'bigint'|'double'|'bool'|'date'|'uuid'|'null'|'other'; value: unknown }
export type Value = { type: 'vertex'|'edge'|'vertexProperty'|'property'|'map'|'list'|'set'|'path'|'scalar';
  scalar?: Scalar; id?: GremlinID; label?: string; props?: Record<string, Value[]>;
  outV?: GremlinID; inV?: GremlinID; key?: string; propValue?: Value;
  entries?: { key: Value; value: Value }[]; items?: Value[]; labels?: string[][] }
export type Vertex = { id: GremlinID; label: string; props: Record<string, Value[]> }
export type Edge = { id: GremlinID; label: string; outV: GremlinID; inV: GremlinID; props?: Record<string, Value[]> }
export type LabelCount = { label: string; count: number | null }
export type Schema = { vertexLabels: LabelCount[]; edgeLabels: LabelCount[]; vertexPropertyKeys: string[]; edgePropertyKeys: string[]; warnings?: string[] }
export type ElementsRequest = { kind: 'vertex'|'edge'; label: string; offset: number; limit: number; search?: string }
export type ElementsResult = { elements: Value[]; hasMore: boolean }
export type ElementDetail = { kind: 'vertex'|'edge'; vertex?: VertexDetail; edge?: EdgeDetail }
export type VertexDetail = { vertex: Vertex; outEdges: EdgeWithNeighbor[]; inEdges: EdgeWithNeighbor[] }
export type EdgeWithNeighbor = { edge: Edge; other: Vertex; dir: 'out'|'in' }
export type EdgeDetail = { edge: Edge; outV: Vertex; inV: Vertex }
export type NeighborsRequest = { id: GremlinID; direction: 'out'|'in'|'both'; labels?: string[] }
export type Subgraph = { nodes: Vertex[]; edges: Edge[] }
export type QueryRequest = { script: string; bindings?: Record<string, unknown>; timeoutMs?: number; maxResults?: number }
export type QueryResult = { results: Value[]; truncated: boolean }
export type ConnectionRequest = { url: string; username?: string; password?: string; traversalSource?: string; insecureSkipVerify?: boolean }
```
- `client.ts`: `class ApiError extends Error`, and `createConnection`, `closeConnection`, `fetchSchema`, `fetchElements`, `fetchElement`, `fetchNeighbors`, `fetchSubgraph`, `runQuery` — all `fetch` JSON, throwing `ApiError` with the `error` field on non-2xx.
- `useConnectionsStore` (Pinia): state `profiles: ConnectionProfile[]` (localStorage `gremlin-viewer.profiles`: `{id, name, url, username, traversalSource, insecureSkipVerify}` — **no password**), `passwords: Record<string,string>` (memory only), `activeId: string | null`, `status: 'disconnected'|'connecting'|'connected'`, `error: string | null`; actions `connect(profile)`, `disconnect()`. `connect` calls `createConnection`, sets `activeId`/`status`, stores error text on failure.
- `useSchemaStore`: `schema: Schema | null`, `loading`, `error`, `selected: {kind:'vertex'|'edge'; label: string} | null`; `load(connId)`, `refresh(connId)`, `select(kind, label)`.
- `App.vue`: shows `ConnectionScreen` unless `connections.status === 'connected'`; then `Workspace` (TopBar + SchemaSidebar + main area placeholder for Explore/Console tabs; tabs state lives in `App.vue` as `activeTab: 'explore' | 'console'`).
- `SchemaSidebar.vue`: lists VERTICES / EDGES label counts (`—` for null), refresh button, loading/error states, emits/selects via schema store.
- `ConnectionScreen.vue`: profile list + form (name, URL, username, password, traversal source default `g`, "skip TLS verify (dev only)" checkbox); reads `?url=` from `location.search` to prefill URL; shows `connections.error`.

- [ ] **Step 1: Write failing tests** — `client.test.ts` (mock `globalThis.fetch`): POST target + body for `createConnection`; `fetchElements` URL `/api/connections/c1/elements`; error body `{"error":"boom"}` → rejects with `ApiError("boom")`. `connections.test.ts`: successful connect sets activeId/status and persists profile without password; failed connect sets error and status disconnected. `schema.test.ts`: `load` stores schema; `select` updates selected; error path sets `error`.
- [ ] **Step 2: Run `cd web && npm test -- --run` — expect failure.**
- [ ] **Step 3: Implement the files above** (including tokens/base CSS and component markup).
- [ ] **Step 4: Run Vitest — expect PASS.** `npm run build` passes; `go build ./...` embeds the new dist.
- [ ] **Step 5: Manual smoke** — run fixture server + binary, open the UI, connect to `ws://127.0.0.1:18182/gremlin`, see `gvperson`/`gvproject` labels with counts. (Seed via `go test -tags integration -run TestSeedFixture ./internal/integration`.)
- [ ] **Step 6: Commit** — `git commit -am "Add web foundation: typed API client, connection/schema stores, connection screen and workspace shell"`.

---

### Task 8: Explore view — element table, pagination, search, detail pane, history

**Files:**
- Create: `web/src/stores/browse.ts`, `web/src/stores/browse.test.ts`
- Create: `web/src/display.ts` (`displayName(props: Record<string, Value[]>, id: GremlinID): string` — prefers `name`, then `title`, then first sorted key with a string scalar first value, else `id.value`)
- Create: `web/src/components/ExploreView.vue`, `ElementTable.vue`, `ValueView.vue`, `ElementDetail.vue`, `ElementDetail.test.ts`
- Create: `web/e2e/explore.spec.ts`, `web/playwright.config.ts`
- Modify: `web/src/components/Workspace.vue` / `App.vue` (mount ExploreView), `Makefile` (`e2e` target)

**Interfaces:**
- `useBrowseStore`: `kind: 'vertex'|'edge'`, `label: string`, `limit = 50`, `offset`, `search`, `elements: Value[]`, `hasMore`, `loading`, `error`, `selected: {kind, id: GremlinID} | null`, `detail: ElementDetail | null`, `history: {kind, id, label?}[]`, `historyIndex`; actions `selectLabel(kind, label)`, `loadPage(connId, offset?)`, `applySearch(connId, text)` (resets offset), `selectElement(connId, kind, id)` (fetch detail, push history truncating forward), `back(connId)`, `forward(connId)`.
- `ValueView.vue` props `{ value: Value; compact?: boolean }`; emits `navigate({kind, id})` for vertex/edge chips. Renders scalars by kind (dates, ints, uuid), lists/sets as chips, maps as key: value rows, vertex/edge as `label:id` chip. **Multi-valued properties must show every value.**
- `ElementTable.vue` props `{ elements: Value[]; kind: 'vertex'|'edge'; selectedKey: string | null }`; emits `select(Value)`. Columns: id, label (for edges: `outV → inV`), then union of property keys across the page (sorted). Cells render `ValueView`.
- `ElementDetail.vue` props `{ detail: ElementDetail | null; loading: boolean }`; emits `navigate({kind, id})`. Vertex: id, label, all properties, Outgoing/Incoming edges grouped by edge label with neighbor chips (`displayName(other.props, other.id)`), each chip navigates to the neighbor vertex; edge rows can be clicked to open edge detail. Edge: id, label, properties, OutV/InV endpoint chips.
- `ExploreView.vue`: label header (label + count), search box (submit/Enter), Table|Graph toggle (Graph enabled for vertex labels only in this task; placeholder until Task 9), Prev/Next pagination with range text, back/forward buttons driven by history, loading/empty/error states, side-by-side or split layout with detail pane.

- [ ] **Step 1: Write failing tests** — `browse.test.ts`: `selectLabel` loads page 1; next/prev pagination offsets; `applySearch` resets offset and passes `search`; `selectElement` sets detail and pushes history; `back`/`forward` re-fetch and move index; new selection truncates forward history. `ElementDetail.test.ts` (mount with `@vue/test-utils`): Alice detail renders both `alpha` and `beta` tags; neighbor chip emits `navigate` with Bob's ID.
- [ ] **Step 2: Run Vitest — expect failure.** Implement store, `display.ts`, `ValueView.vue`, `ElementTable.vue`, `ElementDetail.vue`, `ExploreView.vue`, wire into Workspace. Run Vitest — PASS.
- [ ] **Step 3: Write Playwright e2e** — `playwright.config.ts`: `webServer: { command: '../bin/gremlin-viewer --no-open --addr 127.0.0.1:8765', url: 'http://127.0.0.1:8765/api/health', reuseExistingServer: true }`, `use: { baseURL: 'http://127.0.0.1:8765' }`. `explore.spec.ts`: connect to `ws://127.0.0.1:18182/gremlin`; click `gvperson`; expect table rows Alice/Bob/Carol; search `Ali` → 1 row; clear; paginate with limit 50 not needed — assert row click opens detail; Alice detail shows tags `alpha` and `beta`; click neighbor chip Bob → detail shows Bob; Back returns to Alice. Makefile `e2e`: `docker compose up -d`, `go test -tags integration -run TestSeedFixture ./internal/integration`, `make build`, `cd web && npx playwright test`. Run `npx playwright install chromium` once if needed.
- [ ] **Step 4: Run `make e2e` — expect PASS**; take a screenshot for the visual check.
- [ ] **Step 5: Commit** — `git commit -am "Add Explore view: element table, pagination, search, detail pane and history with e2e"`.

---

### Task 9: Graph canvas

**Files:**
- Create: `web/src/stores/graph.ts`, `web/src/stores/graph.test.ts`
- Create: `web/src/colors.ts` (`labelColor(label: string): string` — stable hash into a fixed ~10-color accessible palette; used by nodes, sidebar dots, legend)
- Create: `web/src/components/GraphCanvas.vue`, `web/src/components/GraphCanvas.test.ts`
- Modify: `web/src/components/ExploreView.vue` (Graph toggle, seeding), `web/e2e/explore.spec.ts` (graph assertions)

**Interfaces:**
- `useGraphStore`: `nodes: Vertex[]`, `edges: Edge[]`, `selectedKey: string | null`, `seedKeys: Set<string>`, `warning: string | null`, `layout: 'fcose'|'concentric'|'grid'`; actions:
  - `seedFromPage(connId, elements: Value[])` — vertex elements only; `fetchSubgraph(ids)` → `nodes`/`edges`; `seedKeys` = node keys; cap 500.
  - `seedFromEdge(connId, edge: Edge)` — `fetchSubgraph([edge.outV, edge.inV])`.
  - `expand(connId, vertex: Vertex)` — `fetchNeighbors({id: vertex.id, direction: 'both'})`; merge deduped by `idKey`; enforce cap 500 and set `warning` when clipped.
  - `collapse(vertex: Vertex)` — remove non-seed nodes adjacent to `vertex` (and their edges); `reset()`.
  - `select(key: string | null)` — sync with browse store selection.
- `GraphCanvas.vue` props `{ nodes: Vertex[]; edges: Edge[]; selectedKey: string | null; layout: string }`; emits `select(Vertex)`, `expand(Vertex)`, `collapse(Vertex)`. Uses `cytoscape` + `cytoscape-fcose`. Node style: color `labelColor(label)`, label `displayName(props, id)`, selected highlight; edge label on hover/select. Toolbar: Fit, layout select, Expand/Collapse selected. Empty state text. Re-render on props change via watchers; destroy instance on unmount.

- [ ] **Step 1: Write failing tests** — `graph.test.ts`: `seedFromPage` calls `fetchSubgraph` with the page's vertex IDs and stores nodes/edges; `expand` merges deduped nodes/edges; `expand` past 500 nodes clips and sets warning; `collapse` removes only non-seed neighbors; `reset` clears. `GraphCanvas.test.ts`: mounts with 2 nodes/1 edge and asserts cy data contains both nodes and the edge (mock/stub cytoscape if jsdom canvas is unavailable; assert on the store/instance setup, not pixels).
- [ ] **Step 2: Run Vitest — expect failure.** Implement store, colors, canvas, Explore integration (Graph toggle for vertex labels; selecting a table row selects the node; selecting an edge seeds its endpoints; clicking a node selects it in the detail pane).
- [ ] **Step 3: Run Vitest — expect PASS.**
- [ ] **Step 4: Extend `explore.spec.ts`** — switch to Graph view for `gvperson`; expect canvas nodes; double-click/Expand on Alice adds neighbors (Bob + p1 via edges); node count visible in legend; clicking a node opens its detail. Run `make e2e` — PASS; screenshot for visual check.
- [ ] **Step 5: Commit** — `git commit -am "Add Cytoscape neighborhood graph with page seeding, expand/collapse and selection sync"`.

---

### Task 10: Console tab

**Files:**
- Create: `web/src/stores/console.ts`, `web/src/stores/console.test.ts`
- Create: `web/src/consoleResult.ts`, `web/src/consoleResult.test.ts` (flatten `Value[]` into table columns/rows for maps/elements/scalars)
- Create: `web/src/components/ConsoleView.vue`, `ConsoleView.test.ts`
- Modify: `web/e2e/explore.spec.ts` (add `web/e2e/console.spec.ts`), `App.vue` (mount ConsoleView when tab active)

**Interfaces:**
- `useConsoleStore`: `script`, `history: string[]` (localStorage `gremlin-viewer.console-history`, newest first, max 50), `timeoutMs = 30000`, `maxResults = 1000`, `running`, `result: QueryResult | null`, `error: string | null`; actions `run(connId)`, `useHistory(i)`, `clearHistory()`.
- `consoleResult.ts`: `flattenResults(results: Value[]): {columns: string[]; rows: string[][]}`? — concrete: return `{ columns: string[]; rows: Value[][] }`; maps → columns from string keys (sorted, `key`/`value`/`id`/`label` first); elements (vertex/edge) → columns id, label, (outV, inV), then union of props; scalars → one column `value`; mixed → one column `value` rendered via ValueView.
- `ConsoleView.vue`: CodeMirror 6 editor (`@codemirror/state`, `@codemirror/view`, `@codemirror/commands`, `@codemirror/language` + `@codemirror/legacy-modes/mode/groovy` via `StreamLanguage`); keymap `Mod-Enter` runs; Run button; timeoutMs/maxResults inputs; persistent notice: "Executes arbitrary Gremlin — mutations apply immediately. maxResults only limits what is shown, not what the server computes."; result view toggle Table | Graph | Raw JSON; Graph reuses `GraphCanvas` built from vertex/edge results; Raw shows `JSON.stringify(result.results, null, 2)`; truncated banner when `truncated`; error pane shows `error` text in monospace; history list.

- [ ] **Step 1: Write failing tests** — `console.test.ts`: `run` calls `runQuery` with defaults 30000/1000, stores result, prepends history and persists, error sets `error`; `consoleResult.test.ts`: maps → columns sorted; vertices → id/label/props columns; scalars → value column. `ConsoleView.test.ts`: renders notice and error pane when store has error.
- [ ] **Step 2: Run Vitest — expect failure.** Implement store, helper, view; wire into App tabs.
- [ ] **Step 3: Run Vitest — expect PASS.** `npm run build` passes.
- [ ] **Step 4: Write `web/e2e/console.spec.ts`** — run `g.V().hasLabel('gvperson').count()` → result shows `3`; run `g.V().nope()` → error pane shows server error text; run `g.V().hasLabel('gvperson')` with maxResults 2 → truncated banner; history list has the scripts. Run `make e2e` — PASS.
- [ ] **Step 5: Commit** — `git commit -am "Add Console tab with CodeMirror editor, result views, truncation banner and error pane"`.

---

### Task 11: Polish, README, release workflow, end-to-end verification

**Files:**
- Create: `.goreleaser.yaml`, `.github/workflows/release.yml`, `Dockerfile` (optional), `docs/screenshots/*.png`
- Modify: `README.md`, `.github/workflows/ci.yml`

- [ ] **Step 1: Finish CI** — jobs: `go` (`setup-go` 1.25, `go vet ./...`, `go test ./...`), `web` (`setup-node` 24, `npm ci`, `npm run build`, `npm test -- --run`), `integration` (`docker compose -f docker-compose.test.yml up -d`, `go test -tags integration ./internal/integration/...`, `docker compose down`). Cache npm/go.
- [ ] **Step 2: Release config** — `.goreleaser.yaml`: before hook `cd web && npm ci && npm run build`; build `./cmd/gremlin-viewer` for darwin/linux/windows × amd64/arm64 with `-trimpath`; archives; checksums; GitHub release workflow on `v*` tags. `Dockerfile`: node build stage → go build stage → distroless/alpine runtime exposing 8765.
- [ ] **Step 3: README** — what it is, screenshot(s), install (`go install github.com/jbrusegaard/Graph-Visualizer/cmd/gremlin-viewer@latest`, release binaries), usage/flags, supported servers (tested 3.7.4 + 3.8.1), auth caveat (auth-required server can present as empty with gremlin-go), limitations (view-only UI, Console writes, node cap), development (`make test`, `make test-int`, `make e2e`), license.
- [ ] **Step 4: Full verification** — `make vet`, `make test`, `make test-int`, `make e2e`; `make build && ./bin/gremlin-viewer --url ws://127.0.0.1:18182/gremlin --no-open` and check `/api/health`; capture screenshots (connection, Explore table+detail, Graph, Console) into `docs/screenshots/` and reference them in README. Optional manual check against GSM's gremlin-server on `:8182` if it is running.
- [ ] **Step 5: Commit** — `git add -A && git commit -m "Add CI, release config, Dockerfile and README with screenshots"`.
