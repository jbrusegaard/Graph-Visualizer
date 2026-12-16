# Gremlin / TinkerPop database viewer — design

## Context

There is no good open-source **database viewer** for Apache TinkerPop / Gremlin. The existing tools
are query-in → graph-out demos and mostly stale: graphexp (~790★, D3 page, last touched 2023),
gremlin-visualizer (~240★, Node proxy + D3, 2024), AWS graph-explorer (~500★, React, Neptune/SPARQL
flavored). None does label/element browsing, schema counts, a table view, or navigation history.

The author works against TinkerPop graphs daily (GSM ORM, local gremlin-server on `:8182`) and
wants to inspect what is stored without writing throwaway traversals in Gremlin Console. This
builds a new open-source project — working name `gremlin-viewer`.

## Decisions

| Decision | Choice |
|---|---|
| Core loop | **Browse-first**: schema sidebar → element table → detail pane (properties, in/out edges) → neighborhood graph. Console tab for arbitrary Gremlin. |
| Packaging | **Go single binary + embedded web UI**. One `gremlin-viewer` binary serves the UI on loopback, opens the browser, talks to Gremlin Server over WebSocket via `gremlin-go`. Ships as GitHub release binaries / `go install`. |
| Data changes | **View-only UI** — no edit/delete controls in browse screens. Console executes whatever Gremlin is typed (mutations apply immediately, no undo; persistent notice). |
| Frontend | **Vue 3 + Vite + TypeScript**, Pinia stores, CodeMirror 6 for the editor, Cytoscape.js (+ fcose) for the graph canvas, plain CSS tokens (no UI kit). |
| v1 server scope | Any generic TinkerPop Gremlin Server over WebSocket (`ws://` / `wss://`, no auth or basic auth), one traversal source (`g`) per connection. Neptune/Cosmos adapters sit behind the same connection layer later. |

## Goals / non-goals / anti-goals

**Goals**
- Connect to a Gremlin Server and browse its data: vertex/edge labels with counts, paged element
  tables, element detail with all properties and in/out edges, neighborhood graph, query console.
- Read data faithfully: typed IDs (string/int/long/UUID), multi-valued properties preserved
  (no SET-cardinality collapse), server errors surfaced as text.
- Work against **both TinkerPop 3.7.4 and 3.8.1** servers (GSM runs both).
- Single binary, no runtime deps, local-first, loopback-only API.

**Non-goals (v1)**
- Editing data through the browse UI; auth beyond basic (SigV4, Kerberos); multiple traversal
  sources in one view; WebGL-scale graphs (>5k rendered nodes); autocomplete/LSP; server-side saved
  queries; desktop wrapper; hosted service.

**Anti-goals**
- Becoming another query-only visualizer (browsing is the gap being filled).
- Coupling browse queries to client-built bytecode, whose wire format breaks across 3.7/3.8.
- Looking like a generic template app — it should read as a dense developer database tool.

## Architecture

```
gremlin-viewer/
  go.mod
  cmd/gremlin-viewer/main.go        flags: --addr 127.0.0.1:8765, --no-open, --url ws://...
  internal/gremlin/
    client.go       connect (endpoint, source, AuthInfo, TLS), probe, Submit(script, bindings, timeout), Close
    queries.go      parameterized scripts: schema, elements page, element detail, neighbors, search
    normalize.go    gremlin-go results -> typed JSON values
    *_test.go
  internal/server/
    server.go       HTTP mux, loopback bind, Origin/Host guard, embed web/dist
    api.go          JSON handlers + connection manager (id -> client, schema cache)
    api_test.go     handler tests against a fake gremlin client
  internal/integration/  build-tagged tests against live 3.7.4 and 3.8.1 servers
  web/              Vue 3 + Vite + TS app: src/api.ts, stores/, components/, graph/
  docker-compose.test.yml   tinkerpop/gremlin-server 3.7.4 + 3.8.1 with a fixture graph
  Makefile  .github/workflows/  README.md  LICENSE (MIT)
```

### Talking to the server (`internal/gremlin`)

- Use `gremlin-go/v3` v3.8.1 `DriverRemoteConnection` with `TraversalSource`, `AuthInfo`,
  `TlsConfig`, `ConnectionTimeout`; execute via `SubmitWithOptions(script, RequestOptionsBuilder{...})`
  with `SetBindings` and `SetEvaluationTimeout`.
- **Always submit scripts (strings), never client-built bytecode traversals.** The Console must
  accept arbitrary Gremlin text anyway, and script submission avoids the 3.7/3.8 bytecode pairing
  trap (`Iterate()` emits `none` on 3.7.4 vs `discard()` on 3.8.1 — error 87 against the other
  version). 3.8 tightened the grammar for string requests, so browse scripts must be valid under
  both versions — pinned by integration tests.
- **All user values go through bindings** (IDs, search text, labels, offsets) — never string
  interpolation. This also preserves ID types (int vs string vs UUID) on the wire.
- **Read paths use `valueMap()`-style projection, not `elementMap()`**: on 3.8.1 `elementMap()`
  silently collapses SET-cardinality properties to the last value. Keep list-per-key values so
  multi-valued properties render completely. Exact script forms are settled against both servers in
  integration tests (including 3.8's `by()`-modulator rules).
- **Schema discovery**: label lists sampled (`g.V().limit(N).label().dedup()`, same for `E`);
  property keys sampled via `properties().key().dedup()`; counts via `groupCount().by(T.label)`
  executed in parallel with a timeout — render `—` when the server times out (large graphs). Cache
  per connection; explicit refresh.
- **Element reads**: paged `range(offset, offset+limit)` then `fold()` (one list result); detail
  returns properties plus grouped out/in edges with neighbor summaries; neighbors expand uses
  `outE().inV()` / `inE().outV()`.
- **Connect probe**: `g.inject(1)` to verify script execution and auth. Known driver trap: an
  auth-required server with no credentials can return an empty result with no error (gremlin-go
  `Close()` path) — never treat an empty probe as success, surface the driver error when present,
  and document the caveat in the README.
- **Typed value model** (JSON, shared with the frontend):
  `vertex`, `edge` (id/label/outV/inV/props), `map` as `entries: [{key, value}]` (non-string keys
  can't be JSON object keys), `list`, `set`, `path`, `scalar` with kind
  (string/int/long/bigint/double/bool/date/uuid/null/other).
  IDs are `{type, value}` (string/int/long/uuid/other) and round-trip back as a binding.

### Local HTTP API (`internal/server`, loopback only)

```
POST   /api/connections                 {url, username?, password?, traversalSource?, insecureSkipVerify?} -> {id}
POST   /api/connections/{id}/close
GET    /api/connections/{id}/schema     -> vertexLabels[{label,count|null}], edgeLabels[...], propertyKeys
POST   /api/connections/{id}/elements   {kind, label, offset, limit, search?} -> {elements, hasMore}
POST   /api/connections/{id}/element    {kind: "vertex"|"edge", id: GremlinID} -> vertex detail | edge detail
POST   /api/connections/{id}/neighbors  {id, direction, labels?} -> {nodes, edges}
POST   /api/connections/{id}/subgraph   {ids: GremlinID[]} -> {nodes, edges}   // edges among the given vertices
POST   /api/connections/{id}/query      {script, bindings?, timeoutMs?, maxResults?} -> {results, truncated}
```

- Element-scoped reads are POST because typed IDs don't fit cleanly in URLs.
- **`search`**: case-sensitive substring match (`TextP.containing`) over the string values of the
  label's known property keys and the string form of the ID; scoped to the selected label; no
  regex or case-insensitive mode in v1.
- **`query.maxResults`**: a client-side display cap — the handler reads at most N results from the
  `ResultSet` and stops; it never rewrites or wraps the user's script, so it does not limit server
  work. `timeoutMs` (server-side evaluation timeout) is the cost guard. The Console says so.
- **TLS**: system roots by default; `insecureSkipVerify` is a dev-only toggle in the connection
  form/API for self-signed servers. Custom CA bundles deferred.
- **Element detail**: vertex detail = properties + outgoing/incoming edge summaries; edge detail =
  properties + outV/inV endpoint summaries (endpoint chips navigate). Edge-label tables show id,
  outV, inV and property columns; selecting an edge row opens edge detail.
- Bind `127.0.0.1` only; reject requests whose `Origin`/`Host` isn't the local UI (DNS-rebinding
  guard); no CORS headers.
- Connection profiles (name, URL, username, source) live in browser localStorage; the password is
  kept in memory for the session only.
- Per-connection schema cache, request context cancellation, server-side evaluation timeout.

### Frontend (`web/`)

- **Connection screen**: profile list + form (URL, username/password, traversal source, skip TLS
  verify), connect → probe → workspace.
- **Workspace**: top bar (connection selector, source, status); left sidebar (`VERTICES` / `EDGES`
  label lists with counts, refresh, search box); main area with **Explore** and **Console** tabs.
- **Explore**: label header + search + table/graph toggle; element table (id, label, property
  columns from the page, list values rendered as chips); server-side pagination; row select →
  detail pane; back/forward navigation history through clicked elements.
- **Detail pane**: vertex detail (id, label, typed properties — dates, numbers, lists, maps — and
  outgoing/incoming edges grouped by label with neighbor chips that navigate) or edge detail
  (properties + outV/inV endpoint chips). No separate mini-graph in the detail pane — the single
  Explore canvas is the graph view.
- **Graph canvas** (Cytoscape.js + fcose, one instance in Explore): seeded from the current table
  page via `/subgraph` (page nodes + edges among them) or from the selected element's 1-hop
  neighborhood; expanding a node fetches `/neighbors` and merges. Node color by label (stable
  palette shared with the sidebar/legend), node text from display property (first string property,
  else id), edge labels on hover/select, collapse, pin/drag, fit, layout switch, selection synced
  with table and detail, node cap (~500) with a visible warning.
- **Console**: CodeMirror 6 editor (Gremlin/Groovy highlighting), Run on Cmd/Ctrl+Enter, history
  in localStorage, timeout/limit fields; results rendered as table (maps/elements), graph (element
  results) or raw tagged JSON; server error text in an error pane; persistent notice: *executes
  arbitrary Gremlin — mutations apply immediately*.
- **State**: Pinia stores (connections, schema, browse, graph, console); `src/api.ts` typed to the
  Go tagged model. Plain CSS custom-property design tokens, light + dark.

## Implementation phases

1. **Scaffold** — repo, `go.mod`, LICENSE, README stub, Makefile, Vue+Vite+TS app in `web/`,
   `embed.FS` wiring, CI skeleton.
2. **Gremlin core (Go)** — client wrapper and typed-value normalizer with unit tests.
3. **Read queries + integration** — schema, elements page, element detail (vertex + edge),
   neighbors, subgraph, search; docker-compose with 3.7.4 and 3.8.1 servers and a fixture graph;
   the same suite runs against both versions; pin the exact scripts.
4. **HTTP API + connection manager** — handlers, fake-client unit tests, loopback + Origin guard.
5. **Frontend browse** — connection screen, sidebar/schema, element table + pagination, detail
   pane, history, loading/empty/error states; Playwright e2e against the built binary + docker
   server.
6. **Graph canvas** — Cytoscape integration, page-seeded subgraph + neighborhood seeding,
   expand/collapse, selection sync, styling.
7. **Console** — CodeMirror, run/history, table/graph/raw result renderers, error display.
8. **Polish + release** — design pass, README with screenshots, goreleaser config, CI (go tests +
   web build + integration against both server versions), optional Dockerfile.

## Verification

- `make test` — Go unit tests (normalizer, query builders, API handlers with fake client) + Vitest
  frontend tests.
- `make test-int` — `docker compose -f docker-compose.test.yml up` (3.7.4 + 3.8.1 TinkerGraph
  servers), then integration tests: schema, paging, detail, neighbors, console script, multi-valued
  property preserved, typed ID round-trip, error surfacing.
- `make build && ./bin/gremlin-viewer --url ws://localhost:8182/gremlin` against GSM's docker
  gremlin-server; browse labels, click an element, expand the graph, run `g.V().limit(5)` in
  Console; drive it in a browser (Playwright) and check screenshots.
- `go vet ./...` + CI green; release build embeds `web/dist` and starts with no extra files.

## Risks / gotchas

- **3.7 vs 3.8 differences**: 3.8 string-request grammar tightening, `valueMap`/`elementMap`
  behavior, `by()`-modulator rules — every browse script is tested against both servers.
- **Auth-required server looks empty** with gremlin-go (403/151 path closes the result set without
  an error) — don't infer "connected" from an empty probe; document.
- **Large graphs**: exact counts may time out → sampled labels + `—` counts; bounded page sizes;
  rendered-node cap on the canvas.
- **Non-JSON values**: big ints, dates, UUIDs, non-string map keys, typed IDs — all carried by the
  tagged value model.
- **WS-only servers**: TinkerPop's default server has no HTTP query endpoint; the driver's
  WebSocket transport is the only path.
