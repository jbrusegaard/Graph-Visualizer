# Query-first workspace with a Graph | Table toggle — design

## Intent

After connecting, the app should land on a screen where the first thing you do is write a Gremlin
query and see its result as a graph, with a toggle that swaps the same result into a table. The
query editor stays on screen in both views.

Today Connect lands on **Explore** with an empty "Pick a label in the sidebar" state, and querying
lives in a separate **Console** tab whose results default to a table. Its Graph view only plots
vertices/edges that came back as top-level results: a vertices-only query (`g.V().hasLabel('gvperson')`)
draws disconnected dots because edges are never fetched, map/scalar results plot nothing, and
expand/collapse are no-ops there. Explore's graph already does neighbor expansion, selection sync and
the detail pane, but is tied to a label selection. There are effectively two different graph views
and two entry points.

The chosen shape merges Explore and Console into one query-first workspace (option B from the
brainstorming mockups). Sidebar labels become one-click queries; a single result area below the
query bar renders the current result as Graph, Table, or Raw JSON; the detail pane is shared.

## Goals

- Connect → query bar focused, landing with example query chips; no empty "pick a label" dead end.
- Write Gremlin, run with Run / ⌘Ctrl+Enter, and see a graph by default when the result contains
  vertices or edges; switch to a table with one click and keep writing/running queries there.
- Query bar and result toolbar stay put across Graph/Table/Raw; switching views never re-runs the
  query or loses the script.
- One result surface for both query results and sidebar label clicks (browse), including the detail
  pane, selection sync, expand/collapse and navigation history.
- Graph view is truthful and useful: vertices-only results fetch the edges among the returned
  vertices; edge results get real endpoint vertices; non-graph results fall back to Table with a
  clear note.
- Preserve existing behavior: browse paging/search for labels, autocomplete and return-shape hints,
  history, timeout/maxResults, the persistent mutation notice, node cap (500), raw JSON, 3.7/3.8
  server compatibility.

## Non-goals

- Go backend or API changes — the existing `/query`, `/subgraph`, `/neighbors`, `/elements`,
  `/element`, `/schema` endpoints cover everything.
- Editing data, saved queries, multiple simultaneous result sets, or query tabs.
- Server-side pagination for arbitrary query results (`maxResults` remains a display cap; only label
  browse pages).
- Persisting the chosen view or result across sessions/reloads.
- New keyboard shortcuts beyond the existing ⌘Ctrl+Enter; no new dependencies.
- Edge selection highlighting on the canvas — tapping an edge opens its detail, but only vertices
  get a selected ring.

## Anti-goals

- Two separate graph/table surfaces or tabs.
- Hiding or disabling the query editor in table view.
- Re-running the query when toggling Graph ↔ Table.
- Rewriting the user's script (for example injecting `limit()` or `range()`) to display or page
  query results.

## Constraints

- Vue 3 + Vite + TypeScript, Pinia stores, CodeMirror 6, Cytoscape + fcose, plain CSS tokens; no new
  dependencies.
- Typed `Value` model and script-submission rules stay as-is (bindings only, 3.7.4 + 3.8.1
  compatible); the frontend never builds bytecode.
- `/subgraph` accepts 1–500 vertex IDs; the canvas renders at most 500 nodes.
- The built UI (`web/dist`) is committed; run `make web` after UI changes.

## Approaches considered

- **A. Query tab lands first, graph is the default result.** Keep Explore and Console as two tabs,
  rename Console → Query, land there, default results to Graph with Table one click away. Smallest
  change, but leaves two tabs and two separate graph/table surfaces (query graph still differs from
  Explore's), and sidebar clicks while on the query tab load invisible browse data. Rejected.
- **B. One workspace: query bar over the graph canvas (chosen).** Merge Explore and Console into one
  screen: persistent query bar on top, one result toolbar with Graph | Table (plus Raw JSON), graph
  or table below, detail pane on the right. Sidebar labels run their label query; node/row selection
  is shared. Matches the write-query → see-graph → toggle-to-table loop and removes duplicate graph
  views. Biggest structural change, but the result is one coherent surface.
- **C. Explore stays home; add a query bar and default to Graph.** Smallest change to the existing
  Explore chrome: add a query bar above the label header, default label pages to Graph, keep the
  Console tab for scripts. Rejected: the empty-state landing remains, and there are two query entry
  points (Explore bar + Console).

### Toggle decision (follow-up mockup)

- Query bar sits **outside** the toggle: always visible and editable in Graph, Table and Raw views.
- `Graph | Table` is a segmented toggle in a fixed result toolbar under the query bar; clicking it
  swaps only the result body.
- `Raw JSON` is a separate button beside the toggle (not a third segment); it shows the current
  result's raw values and leaves the Graph/Table preference unchanged.
- The last explicit Graph/Table choice sticks for the session; first graph-shaped result defaults to
  Graph; results with nothing to graph fall back to Table with a one-line note.

## Design

### Layout

```
Workspace (connected)
├─ TopBar: brand · connection URL + source · Disconnect          (no tabs)
├─ SchemaSidebar: vertex/edge labels + counts, Refresh
│    caption: "Click a label to run its query."
└─ main column (flex, fills remaining height)
   ├─ QueryBar: CodeMirror editor · Run · History ▾ · Options ▾
   ├─ Notice line: "Executes arbitrary Gremlin — mutations apply immediately…" (persistent)
   ├─ Error pane (when the query failed)
   ├─ ResultToolbar: count/range · [Graph | Table] · Raw JSON   (when a result exists)
   │    truncated banner when maxResults clipped the result
   ├─ Result body (fills remaining height, internal scroll)
   │    ├─ Graph view: GraphCanvas (own toolbar: Fit, layout, Expand/Collapse, legend)
   │    │    + ElementDetail pane on the right when an element is selected
   │    ├─ Table view: result table (query) or search + ElementTable + pager (browse)
   │    │    + ElementDetail pane on the right when an element is selected
   │    └─ Raw view: pretty-printed JSON
   └─ Landing panel (when source is null): hint + example query chips
```

`GraphCanvas` keeps its own toolbar (Fit, layout select, Expand, Collapse, legend, node count);
the result toolbar carries the count, the view toggle and Raw JSON. Both toolbars are visible in
graph view.

### Landing

On connect the workspace resets result/source/view/preferred view/graph/selection, loads the schema,
focuses the query editor, and shows the landing panel in the result body:

- Hint: "Write a Gremlin query above, or pick a label on the left."
- Example chips generated from the loaded schema (generic chips while the schema loads), written
  with the active traversal source (`profile.traversalSource || 'g'`; shown below with the default
  `g`):
  - `g.V().limit(25)` — Sample vertices
  - `g.E().limit(50)` — Sample edges
  - up to two vertex labels from the schema: `g.V().hasLabel('<escaped>').limit(25)`
  - `g.V().count()` — Count vertices (lands in Table, demonstrating the fallback)
- Clicking a chip fills the editor and runs it immediately.
- Script, history (localStorage), timeout and maxResults survive disconnect/reconnect; result, graph,
  selection and view state do not.

### Query bar

- CodeMirror 6 with the existing Groovy highlighting, `gremlinAutocompletion`, `gremlinHint` and
  `Mod-Enter` run binding. Compact height: starts at about two lines and grows with content up to a
  cap of roughly six lines, then scrolls internally. Multi-line scripts remain supported.
- Run button (`Run` / `Running…`, disabled while running) and the `⌘/Ctrl+Enter` hint.
- **History ▾** popover: newest-first list of stored scripts (up to 50, existing localStorage key
  `gremlin-viewer.console-history`), clicking an entry loads it into the editor without running it;
  `Clear history` inside the popover.
- **Options ▾** popover: `Timeout (ms)` and `Max results` inputs with the existing defaults
  (30000 / 1000) and validation, `aria-label`s `Timeout ms` and `Max results`.
- The persistent mutation notice stays visible as a compact line directly under the query bar with
  the existing text and `.notice` class.
- Server errors appear in the existing `.console-error` pane (query and browse errors share it; the
  script stays in the editor and history). A failed query clears `result` and the graph, resets
  `source` to `null` so the landing panel shows under the error, and keeps the view preference. A
  failed browse load keeps `source = 'browse'` and the label context, leaves the previous page in
  place (empty after a label switch, as today), and disables Graph when there are no elements.
- Pressing Run clears the previous result, graph and selection immediately and sets
  `source = 'query'`; the result body shows a "Running…" hint with no result toolbar until the
  response arrives. Run stays disabled while running. A request generation counter makes the latest
  action win: clicking a label while a query is running switches to browse and the stale query
  response is ignored (and a stale browse page does not overwrite a newer query result).

### Result sources

Two sources feed the same result area.

**Query source** — Run in the query bar:

- Calls `/query` with `{script, timeoutMs, maxResults}`; result is `{results, truncated}`.
- Table view uses the existing `flattenResults(results)` (maps become columns, vertices/edges become
  id/label/props columns, scalars/mixed become a `value` column). Row click selects the element when
  that row's value is a vertex or edge; nested vertex/edge chips in cells navigate via `ValueView`'s
  `navigate` event. Rows that are not elements are not selectable.
- Raw view shows `JSON.stringify(results, null, 2)`.
- Truncated banner (existing text) is shown while `truncated` is true.
- Running a query clears any selected element/detail/history and the previous graph, and clears the
  sidebar label highlight.

**Browse source** — click a label in the sidebar:

- Sets `schema.selected` (highlight), writes the label script into the editor using the active
  traversal source (`g.V().hasLabel('<escaped>')` for vertices, `g.E().hasLabel('<escaped>')` for
  edges; escape `\` and `'`), clears selection/detail/history and the graph, and loads page 1 via
  the existing `/elements` endpoint (50 per page, server-side paging and search).
- Table view shows the browse search row (`Search IDs and string properties` input with
  `aria-label="Search elements"`, `Search`, `Clear`) above the existing `ElementTable`, and the
  pager (`Previous`, `offset+1–offset+n`, `Next`) below it.
- Raw view shows `JSON.stringify(elements, null, 2)`.
- Pressing Run after a label click submits the editor text as an arbitrary query (query source,
  flat result table, `maxResults` semantics). Search/pager controls exist only in browse + table.

### View toggle and preference

State: `source: 'query' | 'browse' | null`, `view: 'graph' | 'table' | 'raw'`,
`preferredView: 'graph' | 'table' | null`, and a `graphable` flag derived from the current result.

- Query result is **graphable** when the result value tree contains at least one vertex or edge
  (top-level or nested in list/set/path/map entries). Browse result is graphable when the page has
  at least one element.
- On a new result:
  - `preferredView === 'table'` → Table.
  - otherwise (preferredView is `graph` or `null`): graphable → Graph; not graphable → Table with
    the note "No vertices or edges in this result — showing Table." The Graph segment is disabled
    while the result is not graphable; `preferredView` is left as it was (a `graph` preference
    returns to Graph on the next graphable result).
- Clicking Graph or Table sets `view` and `preferredView` to that choice. Clicking Raw sets
  `view = 'raw'` and leaves `preferredView` unchanged. Clicking Graph/Table from Raw sets both.
- Toggling Graph ↔ Table never re-runs the query or re-fetches the graph: the current result is
  re-rendered. Graph data is built lazily when Graph is first shown for a result and cached for
  that result; a new result clears it.
- `preferredView` is session-only and resets on connect/disconnect.

### Graph extraction and enrichment

A pure frontend module (e.g. `web/src/graphExtract.ts`) walks the current result values:

- `vertex` → node; `edge` → edge (outV/inV endpoints recorded); `list`/`set` → items;
  `path` → items; `map` → entry keys and values; `vertexProperty`/`property`/scalars ignored.
- Dedup nodes and edges by `idKey`, preserving first-seen order.
- Returns extracted vertices, edges, and `graphable = vertices.size + edges.size > 0`.

When the Graph view is shown, the graph store enriches the extraction via `/subgraph`:

- Let V = extracted vertices, E = extracted edges. Cap the IDs sent to `/subgraph` at 500 in
  encounter order (the endpoint limit).
- If E is non-empty and every endpoint is already in V → use V + E as-is, no network call (covers
  `path()` results and complete vertex+edge results).
- If E is empty and V is non-empty (vertices-only) → fetch `/subgraph` for the unique V IDs; nodes
  come from the subgraph response (falling back to V), edges come from the subgraph response.
- If E is non-empty and some endpoints are missing from V (edge-only or partial results) → fetch
  `/subgraph` for the unique IDs in V ∪ endpoints; nodes come from the subgraph response merged with
  V; edges are E only (do not add unqueried edges from the subgraph).
- After enrichment, any edge endpoint still missing from the nodes gets a placeholder vertex
  (`label: ''`, `props: {}`), as the Console graph does today, so edges still render.
- All extracted nodes stay in the graph store; `GraphCanvas` renders the first 500 and shows its
  clipped warning. Subgraph edges are only fetched among the first 500 IDs, so edges touching nodes
  beyond the cap are not drawn.
- If `/subgraph` fails: keep the extracted graph (with placeholder endpoints), set a non-fatal graph
  warning shown in the graph view (e.g. "Could not load edges: <message>"), and do not clear the
  query result. The table and raw views remain usable.
- Browse pages reuse the same path: vertex pages are vertices-only (subgraph among the page
  vertices); edge pages are edge-only (endpoint enrichment, keeping the page's edges).

`seedKeys` for collapse is the initial node set of the built graph, so collapsing removes only
nodes added by expansion. Graph expand/collapse/select stay in the graph store; expand merges
`/neighbors` results deduped and capped at 500 nodes.

Graph interactions reuse `GraphCanvas`'s existing props/emits: tap node → select element (vertex)
and load detail; tap edge → select edge and open edge detail (no edge highlight styling); dbltap
node or Expand button → `graph.expand(connId, vertex)` (1-hop neighbors merged, capped at 500);
Collapse → `graph.collapse(vertex)` (removes non-seed neighbors); Fit/layout work as today.
Selection stays in sync with table rows and the detail pane. `GraphCanvas` gains an edge-tap emit
(looking the edge up from its `props.edges` by id).

### Selection, detail pane and history

- One selected element shared by graph, table and detail: `{kind: 'vertex' | 'edge', id, label?}`.
  Clicking a graph node, a selectable table row, or a detail chip selects that element and loads
  `/element` via the browse store (`selected`, `detail`, `detailLoading`). Graph node selection
  highlights the node when the selection is a vertex; an edge selection clears the node highlight.
- The detail pane (`ElementDetail`) renders on the right when an element is selected (or loading);
  with no selection the result body takes the full width. The detail pane stays in sync across
  Graph ↔ Table toggles.
- Navigation history (`browse.history` / `historyIndex`) is kept: Back/Forward controls move to the
  detail pane header/nav area, disabled at the ends, and reset whenever a new result arrives (query
  run or label click). Navigating detail chips updates the shared selection and graph highlight.
- Selecting or navigating to an edge (table row, detail chip, Back/Forward, or tapping an edge on
  the canvas) opens its edge detail without changing the graph: the graph stays the current result's
  graph and `seedKeys`/expansions are untouched. This intentionally replaces Explore's old
  `seedFromEdge` watcher. Navigating to a vertex that is not in the current graph selects it and
  loads its detail; the canvas simply has no node to highlight.

### State ownership (suggested)

- `connections`, `schema`: unchanged; add a way to clear the sidebar selection when a manual query
  runs.
- `browse`: label paging/search state plus the shared selection/detail/history; add a
  `resetSelection()` for new query results.
- `console` store: becomes the query store (rename optional) holding script, history, timeoutMs,
  maxResults, running, result, error; keep the existing history localStorage key.
- Workspace-level state (`source`, `view`, `preferredView`, `graphable`) and transitions live in a
  store or composable that coordinates query, browse, graph and selection stores; exact file split is
  the builder's call.
- `graph`: extend with a results-seeding action implementing extraction + enrichment; keep
  expand/collapse/select/reset. The old `seedFromPage`/`seedFromEdge` behavior folds into the
  generalized action.
- Pure extraction lives in its own module with unit tests.

### Components

- `Workspace.vue`: single connected screen (TopBar without tabs, SchemaSidebar, query bar, result
  area).
- New query-bar component (CodeMirror + Run/History/Options + notice/error) and result-area
  component(s) (toolbar, graph/table/raw body, detail pane, landing).
- Reuse `GraphCanvas`, `ElementTable`, `ElementDetail`, `ValueView`, `SchemaSidebar` with the wiring
  above; update `GraphCanvas`'s empty-state copy to be query-generic.
- Remove `ExploreView.vue` and `ConsoleView.vue` (and their tab wiring in `App.vue` / `TopBar.vue`).

### Backend

No Go changes. `/query`, `/subgraph` (1–500 IDs), `/neighbors`, `/elements`, `/element` and
`/schema` already return everything needed in the typed `Value` model.

## Verification

- **Vitest unit tests**
  - `graphExtract`: top-level vertices/edges, nested lists/sets/paths/maps, dedup, graphable vs
    maps/scalars/counts.
  - Graph store: vertices-only fetch, edge-only endpoint enrichment (keeps queried edges only),
    path results skip the fetch, placeholder endpoints, subgraph failure fallback/warning, node cap.
  - View transitions: defaults, preferred view stickiness, non-graphable fallback note and disabled
    Graph segment, Raw leaving preference unchanged, new result clearing selection/graph.
  - Query bar: notice/error/truncation, history load/clear, options inputs, editor persistence in
    table view.
  - Error/running states: failed query resets source to landing; failed browse keeps browse context;
    Run clears the old result and shows Running; stale responses are ignored (generation counter);
    landing chips and label scripts use the active traversal source.
  - Result table row selection, detail-pane navigation, edge selection not mutating the graph, and
    canvas edge tap opening edge detail; existing `ElementDetail`, `GraphCanvas` and `consoleResult`
    tests stay green.
- **Playwright e2e** (fixture server, 3.7.4): connect → landing chips → run sample query → Graph is
  default with legend; toggle Table → 7 rows; editor visible and a new query runs from Table view;
  scalar query → Table + note + disabled Graph; label click → graph/table, search, pager, detail;
  selection sync across toggle; vertices-only query shows edges among returned vertices;
  expand/collapse in a query graph; error text; truncated banner with maxResults 2 via Options;
  history popover; autocomplete popup + hint in the query bar; Raw JSON view.
- `make test`, `cd web && npm run build` (vue-tsc + Vite), `go test ./...`, `make build`, and
  `make e2e` with Docker; commit the refreshed `web/dist`.
- Update README feature/usage bullets and screenshots for the single query workspace.

## Calls made during the design review

- Landing chips and label scripts use the active traversal source (`profile.traversalSource || 'g'`).
- A failed query resets `source` to `null` (landing panel under the error) and keeps the view
  preference; a failed browse load keeps `source = 'browse'` and the label context.
- Run clears the previous result immediately and shows "Running…"; a request generation counter
  makes the latest action win over stale responses.
- Selecting an edge never re-seeds or replaces the graph; the old `seedFromEdge` watcher is removed.
- Tapping an edge on the canvas opens edge detail (no edge highlight styling).

## What's left to the builder

Exact component/store file split and names, CodeMirror auto-grow sizing and CSS polish, popover
markup/accessibility details, example-chip wording, test fixtures, and README/screenshot refresh.
