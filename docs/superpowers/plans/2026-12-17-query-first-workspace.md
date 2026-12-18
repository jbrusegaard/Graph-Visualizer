# Query-First Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Explore/Console tab split with one query-first workspace: a persistent Gremlin editor, a Graph | Table toggle over one result surface (plus Raw JSON), shared detail pane, and sidebar labels as one-click queries.

**Architecture:** Vue 3 + Pinia. A new `workspace` store owns `source`/`view`/`preferredView`/`graphable` and orchestrates query runs, label clicks and lazy graph seeding. A pure `graphExtract` module pulls vertices/edges out of typed query results; the graph store enriches them via `/subgraph`. `QueryBar`, `ResultArea`, and `QueryResultTable` components replace `ConsoleView` and `ExploreView`; existing `GraphCanvas`, `ElementTable`, `ElementDetail`, `ValueView` are reused. No Go changes.

**Tech Stack:** Vue 3, Pinia, TypeScript, CodeMirror 6, Cytoscape + fcose, Vitest + @vue/test-utils, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-17-query-first-workspace-design.md`

## Global Constraints

- Frontend only: no Go backend or API changes; existing `/query`, `/subgraph` (1–500 IDs), `/neighbors`, `/elements`, `/element`, `/schema` are sufficient.
- No new npm dependencies. Typed `Value` model unchanged. Scripts are submitted verbatim, never rewritten.
- Query bar sits outside the view toggle and is visible/editable in Graph, Table and Raw views. `Graph | Table` is a segmented toggle in a fixed result toolbar; `Raw JSON` is a separate button beside it.
- Switching Graph ↔ Table never re-runs the query; graph data is built lazily on first Graph view per result and cached. `preferredView` is session-only.
- Graph canvas renders at most 500 nodes; `/subgraph` requests cap IDs at 500.
- Persistent notice text and `.notice` class stay verbatim: `Executes arbitrary Gremlin — mutations apply immediately. maxResults only limits what is shown, not what the server computes.`
- Keep the localStorage history key `gremlin-viewer.console-history` and existing defaults `timeoutMs: 30000`, `maxResults: 1000`.
- Commits: imperative summary + body only — **no `Co-authored-by` trailer**.
- Test commands: `cd web && npx vitest run <file>`; full `make test`; build `cd web && npm run build`; e2e `make e2e` (Docker fixture on `127.0.0.1:18182`/`18183`). Commit rebuilt `web/dist` after UI changes (`make web`).

## Review Focus

- Typed IDs (`long`/`int`/`uuid`, not just `string`) survive extraction, graph selection and table-row clicks — a wrong guess breaks selection on non-string-ID graphs.
- Stale async responses from rapid label/query switches (or a label click during a running query) never overwrite the newest result, selection, or graph.
- Custom traversal sources (`g2`) and labels containing quotes/backslashes produce valid landing chips and label scripts.
- Empty query results and empty browse pages show the table empty state with Graph disabled and never a stuck loading state.
- Results with more than 500 vertices cap the `/subgraph` request at 500 IDs and keep GraphCanvas's clipped warning behavior.

---

### Task 1: Graph extraction module

**Files:**
- Create: `web/src/graphExtract.ts`
- Test: `web/src/graphExtract.test.ts`

**Interfaces:**
- Consumes: `Value`, `Vertex`, `Edge`, `GremlinID` from `./api/types`; `idKey` from `./id`.
- Produces:
```ts
export type ExtractedGraph = { vertices: Vertex[]; edges: Edge[]; graphable: boolean }
export function extractGraph(values: Value[]): ExtractedGraph
```

- [ ] **Step 1: Write the failing test in `web/src/graphExtract.test.ts`**

```ts
import { describe, expect, it } from 'vitest'
import { extractGraph } from './graphExtract'
import type { GremlinID, Scalar, Value } from './api/types'

const s = (kind: Scalar['kind'], value: unknown): Value => ({ type: 'scalar', scalar: { kind, value } })
const str = (value: string): GremlinID => ({ type: 'string', value })
const long = (value: string): GremlinID => ({ type: 'long', value })
const v = (id: GremlinID): Value => ({ type: 'vertex', id, label: 'gvperson', props: { name: [s('string', id.value)] } })
const e = (id: GremlinID, out: GremlinID, inn: GremlinID): Value => ({ type: 'edge', id, label: 'gvknows', outV: out, inV: inn })

describe('extractGraph', () => {
  it('extracts top-level vertices and edges, deduped in first-seen order', () => {
    const g = extractGraph([v(str('alice')), e(str('k1'), str('alice'), str('bob')), v(str('alice'))])
    expect(g.graphable).toBe(true)
    expect(g.vertices.map((x) => x.id.value)).toEqual(['alice'])
    expect(g.edges.map((x) => x.id.value)).toEqual(['k1'])
  })

  it('walks list, set, path items and map keys/values, preserving typed IDs', () => {
    const nested: Value[] = [
      { type: 'list', items: [v(str('alice'))] },
      { type: 'set', items: [v(str('bob'))] },
      { type: 'path', items: [v(str('carol')), e(str('k1'), str('carol'), str('bob'))] },
      { type: 'map', entries: [{ key: s('string', 'x'), value: { type: 'list', items: [v(long('7'))] } }] },
    ]
    const g = extractGraph(nested)
    expect(g.vertices.map((x) => x.id.type + ':' + x.id.value)).toEqual(['string:alice', 'string:bob', 'string:carol', 'long:7'])
    expect(g.edges.map((x) => x.id.value)).toEqual(['k1'])
  })

  it('is not graphable for valueMap-style maps, scalars and empty results', () => {
    const map: Value = { type: 'map', entries: [{ key: s('string', 'name'), value: s('string', 'Alice') }] }
    expect(extractGraph([map, s('long', '3')]).graphable).toBe(false)
    expect(extractGraph([]).graphable).toBe(false)
  })

  it('ignores malformed elements missing required ids or endpoints', () => {
    const g = extractGraph([
      { type: 'vertex', label: 'no-id', props: {} },
      { type: 'edge', id: str('k1'), label: 'gvknows', props: {} },
    ])
    expect(g.graphable).toBe(false)
  })
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/graphExtract.test.ts` — expect failure** (module missing).

- [ ] **Step 3: Implement `extractGraph` in `web/src/graphExtract.ts`**

Recursive walk: `vertex` requires `id` → `{ id, label: value.label ?? '', props: value.props ?? {} }`; `edge` requires `id && outV && inV` → `{ id, label: value.label ?? '', outV, inV, props: value.props ?? {} }`; recurse into `list`/`set`/`path` `items` and `map` entry `key` and `value`; ignore everything else. Dedup vertices and edges by `idKey`, first-seen order. `graphable = vertices.length > 0 || edges.length > 0`.

- [ ] **Step 4: Run `cd web && npx vitest run src/graphExtract.test.ts` — expect PASS.**

- [ ] **Step 5: Commit**

```bash
git add web/src/graphExtract.ts web/src/graphExtract.test.ts
git commit -m "Add graph extraction from query result values"
```

---

### Task 2: Graph store results seeding and enrichment

**Files:**
- Modify: `web/src/stores/graph.ts`, `web/src/stores/graph.test.ts`

**Interfaces:**
- Consumes: `extractGraph` (Task 1), `fetchSubgraph` from `../api/client`, `idKey`, `MAX_GRAPH_NODES`.
- Produces: `seedFromResults(connId: string, values: Value[]): Promise<void>` on `useGraphStore`. Add state `seedSeq: number` (reset/seed token). Keep `seedFromPage`, `seedFromEdge` and `applySubgraph` temporarily — the old Explore/Console views still call them until Task 11 deletes those views; Task 11 removes the old methods.

- [ ] **Step 1: Rewrite `web/src/stores/graph.test.ts` around `seedFromResults`**

Add helpers `toValue(v: Vertex): Value` and `toEdge(e: Edge): Value`, and tests (keeping the existing expand/collapse/select/reset coverage by seeding via `seedFromResults`):

```ts
it('vertices-only: fetches the subgraph for returned vertices', async () => {
  vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
  const store = useGraphStore()
  await store.seedFromResults('c1', [toValue(alice), toValue(bob)])
  expect(client.fetchSubgraph).toHaveBeenCalledWith('c1', [alice.id, bob.id])
  expect(store.nodes).toEqual([alice, bob])
  expect(store.edges).toEqual([k1])
  expect(store.seedKeys.has('string:v0')).toBe(true)
  expect(store.warning).toBeNull()
})

it('edge-only: fetches endpoint vertices but keeps only the queried edges', async () => {
  const reverse = mkEdge('v1', 'v0', 'k2')
  vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1, reverse] })
  const store = useGraphStore()
  await store.seedFromResults('c1', [toEdge(k1)])
  expect(client.fetchSubgraph).toHaveBeenCalledWith('c1', [alice.id, bob.id])
  expect(store.edges.map((e) => e.id.value)).toEqual(['k1'])
  expect(store.nodes.map((n) => n.id.value)).toEqual(['v0', 'v1'])
})

it('complete vertex+edge results skip the subgraph call', async () => {
  const store = useGraphStore()
  await store.seedFromResults('c1', [toValue(alice), toValue(bob), toEdge(k1)])
  expect(client.fetchSubgraph).not.toHaveBeenCalled()
  expect(store.edges).toHaveLength(1)
})

it('missing endpoints are fetched and unreturned endpoints become placeholders', async () => {
  vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
  const store = useGraphStore()
  await store.seedFromResults('c1', [toValue(alice), toEdge(k1)])
  expect(client.fetchSubgraph).toHaveBeenCalledWith('c1', [alice.id, bob.id])
  expect(store.nodes.map((n) => n.id.value)).toEqual(['v0', 'v1'])
  expect(store.nodes[1].label).toBe('')
})

it('subgraph failure keeps the extracted graph, adds placeholders and warns', async () => {
  vi.mocked(client.fetchSubgraph).mockRejectedValue(new Error('boom'))
  const store = useGraphStore()
  await store.seedFromResults('c1', [toValue(alice), toEdge(k1)])
  expect(store.nodes.map((n) => n.id.value)).toEqual(['v0', 'v1'])
  expect(store.edges).toHaveLength(1)
  expect(store.warning).toBe('Could not load edges: boom')
  expect(store.loading).toBe(false)
})

it('ignores a stale seed response after reset', async () => {
  let resolve!: (v: { nodes: Vertex[]; edges: Edge[] }) => void
  vi.mocked(client.fetchSubgraph).mockReturnValue(new Promise((r) => { resolve = r }))
  const store = useGraphStore()
  const pending = store.seedFromResults('c1', [toValue(alice)])
  store.reset()
  resolve({ nodes: [alice], edges: [] })
  await pending
  expect(store.nodes).toEqual([])
  expect(store.loading).toBe(false)
})

it('caps the subgraph ids at 500 and keeps the clipped warning path', async () => {
  const many = Array.from({ length: 502 }, (_, i) => mkVertex(i))
  vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: many.slice(0, 500), edges: [] })
  const store = useGraphStore()
  await store.seedFromResults('c1', many.map(toValue))
  expect(vi.mocked(client.fetchSubgraph).mock.calls[0][1]).toHaveLength(500)
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/stores/graph.test.ts` — expect failure** (`seedFromResults` missing).

- [ ] **Step 3: Implement `seedFromResults` in `web/src/stores/graph.ts`**

Rules:
- Capture `const seq = ++this.seedSeq` first. Call `extractGraph(values)`. Reset `nodes`, `edges`, `selectedKey`, `seedKeys`, `warning`, `error`; if not graphable return.
- `missingEndpoints` = unique edge `outV`/`inV` not present in extracted vertex IDs (deduped by `idKey`, edge order).
- If edges are non-empty and `missingEndpoints` is empty: apply extracted vertices/edges directly; set `seedKeys`; no fetch.
- Otherwise `fetchIds` = unique extracted vertex IDs followed by `missingEndpoints`, sliced to `MAX_GRAPH_NODES`; `loading = true`; `await fetchSubgraph(connId, fetchIds)`.
- After any `await`, return without applying if `seq !== this.seedSeq`; clear `loading` only when `seq === this.seedSeq` (also in `finally`).
- On success:
  - edges empty (vertices-only): `nodes = sub.nodes.length ? sub.nodes : extracted.vertices`, `edges = sub.edges`.
  - edges non-empty: `nodes` = extracted vertices overlaid with `sub.nodes` (subgraph wins per key) plus placeholder `{ id, label: '', props: {} }` for any edge endpoint still missing; `edges = extracted.edges` only (ignore `sub.edges`).
- On failure: keep extracted vertices plus endpoint placeholders and `extracted.edges`; `warning = \`Could not load edges: ${message}\``.
- After applying: `seedKeys = new Set(nodes.map((n) => idKey(n.id)))`.
- `reset()` increments `seedSeq` and clears graph state.
- Keep `expand`, `collapse`, `select`, `reset` behavior. Leave `seedFromPage`/`seedFromEdge`/`applySubgraph` in place for the old views until Task 11 removes them.

- [ ] **Step 4: Run `cd web && npx vitest run src/stores/graph.test.ts` — expect PASS** (adapt the existing expand/collapse/select tests to seed via `seedFromResults` with mocked `fetchSubgraph`).

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/graph.ts web/src/stores/graph.test.ts
git commit -m "Seed query graphs from results with subgraph enrichment"
```

---

### Task 3: Browse and schema store guards

**Files:**
- Modify: `web/src/stores/browse.ts`, `web/src/stores/browse.test.ts`, `web/src/stores/schema.ts`, `web/src/stores/schema.test.ts`

**Interfaces:**
- Produces: `resetSelection(): void` on `useBrowseStore`; internal `loadSeq` and `selectionSeq` state; `clearSelection(): void` on `useSchemaStore`.

- [ ] **Step 1: Add failing tests**

`browse.test.ts`:

```ts
it('resetSelection clears selection, detail, history and error', async () => {
  vi.mocked(client.fetchElement).mockImplementation(async (_c, req) => detailFor(req.id))
  const store = useBrowseStore()
  await store.selectElement('c1', 'vertex', alice)
  store.error = 'old'
  store.resetSelection()
  expect(store.selected).toBeNull()
  expect(store.detail).toBeNull()
  expect(store.history).toEqual([])
  expect(store.historyIndex).toBe(-1)
  expect(store.error).toBeNull()
})

it('ignores a stale page response after a newer label load', async () => {
  let resolveA!: (v: { elements: Value[]; hasMore: boolean }) => void
  vi.mocked(client.fetchElements)
    .mockReturnValueOnce(new Promise((r) => { resolveA = r }))
    .mockResolvedValueOnce({ elements: [vertexValue(bob)], hasMore: false })
  const store = useBrowseStore()
  const first = store.selectLabel('c1', 'vertex', 'labelA')
  const second = store.selectLabel('c1', 'vertex', 'labelB')
  await second
  resolveA({ elements: [vertexValue(alice)], hasMore: false })
  await first
  expect(store.label).toBe('labelB')
  expect(store.elements.map((e) => e.id?.value)).toEqual(['bob'])
})

it('ignores a stale detail response after resetSelection', async () => {
  let resolve!: (d: ElementDetail) => void
  vi.mocked(client.fetchElement).mockReturnValue(new Promise((r) => { resolve = r }))
  const store = useBrowseStore()
  const pending = store.selectElement('c1', 'vertex', alice)
  store.resetSelection()
  resolve(detailFor(alice))
  await pending
  expect(store.detail).toBeNull()
  expect(store.selected).toBeNull()
  expect(store.history).toEqual([])
})
```

`schema.test.ts`:

```ts
it('clearSelection clears the selected label', () => {
  const store = useSchemaStore()
  store.select('vertex', 'gvperson')
  store.clearSelection()
  expect(store.selected).toBeNull()
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/stores/browse.test.ts src/stores/schema.test.ts` — expect failure.**

- [ ] **Step 3: Implement in `web/src/stores/browse.ts` and `web/src/stores/schema.ts`**

- `loadPage`: `const seq = ++this.loadSeq` before `loading = true`; after `await fetchElements`, return early if `seq !== this.loadSeq`; clear `loading` in `finally` only when `seq === this.loadSeq`.
- `selectLabel`: reset kind/label/search/offset/elements/hasMore, call `this.resetSelection()`, then `await this.loadPage(connId, 0)`.
- `resetSelection()`: `this.selectionSeq++`; set `selected = null`, `detail = null`, `detailLoading = false`, `history = []`, `historyIndex = -1`, `error = null`.
- `selectElement` and `navigateHistory`: capture `const seq = ++this.selectionSeq` at start; after each `await`, ignore results/errors if `seq !== this.selectionSeq`; clear `detailLoading` only when current.
- `reset()`: increment `loadSeq` and `selectionSeq`, reset all existing state plus `detailLoading = false`.
- `schema.ts`: add `clearSelection() { this.selected = null }`.

- [ ] **Step 4: Run `cd web && npx vitest run src/stores/browse.test.ts src/stores/schema.test.ts` — expect PASS** (existing tests remain green).

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/browse.ts web/src/stores/browse.test.ts web/src/stores/schema.ts web/src/stores/schema.test.ts
git commit -m "Guard browse loads and selections against stale responses"
```

---

### Task 4: Query script helpers

**Files:**
- Create: `web/src/queryScripts.ts`, `web/src/queryScripts.test.ts`

**Interfaces:**
- Consumes: `Schema` from `./api/types`.
- Produces:
```ts
export function escapeGremlinString(value: string): string
export function labelScript(source: string, kind: 'vertex' | 'edge', label: string): string
export type QueryChip = { label: string; script: string }
export function landingChips(source: string, schema: Schema | null): QueryChip[]
```

- [ ] **Step 1: Write the failing test in `web/src/queryScripts.test.ts`**

```ts
import { describe, expect, it } from 'vitest'
import { escapeGremlinString, labelScript, landingChips } from './queryScripts'
import type { Schema } from './api/types'

const schema: Schema = {
  vertexLabels: [
    { label: 'gvperson', count: 3 },
    { label: "o'neil\\x", count: 1 },
    { label: 'third', count: 1 },
  ],
  edgeLabels: [],
  vertexPropertyKeys: [],
  edgePropertyKeys: [],
}

describe('query scripts', () => {
  it('escapes quotes and backslashes in labels', () => {
    expect(escapeGremlinString("o'neil\\x")).toBe("o\\'neil\\\\x")
  })

  it('builds vertex and edge label scripts with the active traversal source', () => {
    expect(labelScript('g2', 'vertex', 'gvperson')).toBe("g2.V().hasLabel('gvperson')")
    expect(labelScript('g', 'edge', "a'b")).toBe("g.E().hasLabel('a\\'b')")
    expect(labelScript('', 'vertex', 'p')).toBe("g.V().hasLabel('p')")
  })

  it('builds landing chips with generic samples, up to two labels and a count', () => {
    const chips = landingChips('g2', schema)
    expect(chips.map((c) => c.label)).toEqual([
      'Sample vertices',
      'Sample edges',
      'gvperson',
      "o'neil\\x",
      'Count vertices',
    ])
    expect(chips[0].script).toBe('g2.V().limit(25)')
    expect(chips[1].script).toBe('g2.E().limit(50)')
    expect(chips[2].script).toBe("g2.V().hasLabel('gvperson').limit(25)")
    expect(chips[4].script).toBe('g2.V().count()')
  })

  it('shows only generic chips while the schema is not loaded', () => {
    expect(landingChips('g', null).map((c) => c.label)).toEqual([
      'Sample vertices',
      'Sample edges',
      'Count vertices',
    ])
  })
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/queryScripts.test.ts` — expect failure.**

- [ ] **Step 3: Implement `web/src/queryScripts.ts`**

`escapeGremlinString` replaces `\` with `\\` then `'` with `\'`. `labelScript` uses `source || 'g'`, `.V()` for vertex, `.E()` for edge, and `hasLabel('<escaped>')`. `landingChips` returns Sample vertices (`${src}.V().limit(25)`), Sample edges (`${src}.E().limit(50)`), one chip per the first two `schema?.vertexLabels` (label text = `lc.label`, script `${src}.V().hasLabel('<escaped>').limit(25)`), then Count vertices (`${src}.V().count()`).

- [ ] **Step 4: Run `cd web && npx vitest run src/queryScripts.test.ts` — expect PASS.**

- [ ] **Step 5: Commit**

```bash
git add web/src/queryScripts.ts web/src/queryScripts.test.ts
git commit -m "Add traversal-source query script helpers"
```

---

### Task 5: Add the query store

**Files:**
- Create: `web/src/stores/query.ts`, `web/src/stores/query.test.ts`

**Interfaces:**
- Produces: `useQueryStore` (Pinia id `'query'`) with state `script: string`, `history: string[]`, `timeoutMs: number`, `maxResults: number`, `running: boolean`, `result: QueryResult | null`, `error: string | null`; actions `pushHistory(script: string)`, `useHistory(index: number)`, `clearHistory()`, `clearResult()`. Execution moves to the workspace store (Task 6). `console.ts` stays in place until Task 11 deletes `ConsoleView` and the old store.

- [ ] **Step 1: Write `web/src/stores/query.test.ts`**

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useQueryStore } from './query'

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

describe('query store', () => {
  it('loads persisted history from the console-history localStorage key', () => {
    localStorage.setItem('gremlin-viewer.console-history', JSON.stringify(['g.V()']))
    expect(useQueryStore().history).toEqual(['g.V()'])
  })

  it('pushHistory prepends, dedupes, caps at 50 and persists', () => {
    const store = useQueryStore()
    store.pushHistory('g.V()')
    store.pushHistory('g.E()')
    store.pushHistory('g.V()')
    expect(store.history).toEqual(['g.V()', 'g.E()'])
    for (let i = 0; i < 60; i++) store.pushHistory(`g.V().limit(${i})`)
    expect(store.history).toHaveLength(50)
    expect(JSON.parse(localStorage.getItem('gremlin-viewer.console-history') ?? '[]')).toEqual(store.history)
  })

  it('useHistory sets the script and clearHistory empties and persists', () => {
    const store = useQueryStore()
    store.pushHistory('g.V()')
    store.pushHistory('g.E()')
    store.useHistory(1)
    expect(store.script).toBe('g.V()')
    store.clearHistory()
    expect(store.history).toEqual([])
    expect(JSON.parse(localStorage.getItem('gremlin-viewer.console-history') ?? '[]')).toEqual([])
  })

  it('clearResult clears result and error but keeps script and history', () => {
    const store = useQueryStore()
    store.script = 'g.V()'
    store.pushHistory('g.V()')
    store.result = { results: [], truncated: false }
    store.error = 'boom'
    store.clearResult()
    expect(store.result).toBeNull()
    expect(store.error).toBeNull()
    expect(store.script).toBe('g.V()')
    expect(store.history).toEqual(['g.V()'])
  })
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/stores/query.test.ts` — expect failure** (module missing).

- [ ] **Step 3: Create `web/src/stores/query.ts`**

Copy the state, `loadHistory`/`persistHistory` (same `gremlin-viewer.console-history` key, `MAX_HISTORY = 50`), defaults (`timeoutMs: 30000`, `maxResults: 1000`), and `pushHistory`/`useHistory`/`clearHistory` from `console.ts` (leave `console.ts` untouched until Task 11). Remove the `run` action; add `clearResult() { this.result = null; this.error = null }`.

- [ ] **Step 4: Run `cd web && npx vitest run src/stores/query.test.ts` — expect PASS.**

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/query.ts web/src/stores/query.test.ts
git commit -m "Add query store for script, history and run options"
```

---

### Task 6: Workspace store

**Files:**
- Create: `web/src/stores/workspace.ts`, `web/src/stores/workspace.test.ts`

**Interfaces:**
- Consumes: `runQuery` from `../api/client` (import as `submitQuery`), `extractGraph` (Task 1), `labelScript` (Task 4), `useQueryStore` (Task 5), `useBrowseStore`, `useGraphStore`, `useSchemaStore`.
- Produces:
```ts
export type ResultSource = 'query' | 'browse' | null
export type ResultView = 'graph' | 'table' | 'raw'
export type ToggleView = 'graph' | 'table'
// useWorkspaceStore() state:
//   source: ResultSource; view: ResultView; preferredView: ToggleView | null;
//   graphable: boolean; graphBuilt: boolean; generation: number
// actions:
//   reset(): void
//   applyResultGraphability(graphable: boolean): void
//   runQuery(connId: string): Promise<void>
//   runLabel(connId: string, kind: 'vertex' | 'edge', label: string, source: string): Promise<void>
//   browsePageChanged(connId: string): Promise<void>
//   setView(view: ResultView, connId?: string): Promise<void>
//   ensureGraph(connId: string): Promise<void>
```

- [ ] **Step 1: Write `web/src/stores/workspace.test.ts`**

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkspaceStore } from './workspace'
import { useQueryStore } from './query'
import { useBrowseStore } from './browse'
import { useGraphStore } from './graph'
import * as client from '../api/client'
import type { Edge, QueryResult, Scalar, Value, Vertex } from '../api/types'

vi.mock('../api/client', () => ({
  runQuery: vi.fn(),
  fetchElements: vi.fn(),
  fetchSubgraph: vi.fn(),
  fetchElement: vi.fn(),
}))

const s = (kind: Scalar['kind'], value: unknown): Value => ({ type: 'scalar', scalar: { kind, value } })
const alice: Vertex = { id: { type: 'string', value: 'alice' }, label: 'gvperson', props: {} }
const bob: Vertex = { id: { type: 'string', value: 'bob' }, label: 'gvperson', props: {} }
const k1: Edge = { id: { type: 'string', value: 'k1' }, label: 'gvknows', outV: alice.id, inV: bob.id }
const toValue = (v: Vertex): Value => ({ type: 'vertex', id: v.id, label: v.label, props: v.props })

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
})

describe('workspace store', () => {
  it('graphable query result defaults to graph and seeds the graph', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice), toValue(bob)], truncated: false })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    await ws.runQuery('c1')
    expect(client.runQuery).toHaveBeenCalledWith('c1', { script: 'g.V()', timeoutMs: 30000, maxResults: 1000 })
    expect(ws.source).toBe('query')
    expect(ws.view).toBe('graph')
    expect(ws.graphable).toBe(true)
    expect(ws.graphBuilt).toBe(true)
    expect(useGraphStore().nodes).toHaveLength(2)
    expect(query.history).toEqual(['g.V()'])
  })

  it('scalar result falls back to table and does not fetch a graph', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [s('long', '3')], truncated: false })
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V().count()'
    await ws.runQuery('c1')
    expect(ws.view).toBe('table')
    expect(ws.graphable).toBe(false)
    expect(ws.graphBuilt).toBe(false)
    expect(client.fetchSubgraph).not.toHaveBeenCalled()
  })

  it('table preference sticks and graph builds lazily once per result', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice)], truncated: false })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V()'
    await ws.runQuery('c1')
    await ws.setView('table', 'c1')
    expect(ws.preferredView).toBe('table')
    vi.mocked(client.fetchSubgraph).mockClear()
    await ws.runQuery('c1')
    expect(ws.view).toBe('table')
    expect(client.fetchSubgraph).not.toHaveBeenCalled()
    await ws.setView('graph', 'c1')
    expect(ws.view).toBe('graph')
    expect(client.fetchSubgraph).toHaveBeenCalledTimes(1)
    await ws.setView('table', 'c1')
    await ws.setView('graph', 'c1')
    expect(client.fetchSubgraph).toHaveBeenCalledTimes(1)
  })

  it('graph preference falls back for a scalar result and returns for the next graphable one', async () => {
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V()'
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [toValue(alice)], truncated: false })
    await ws.runQuery('c1')
    await ws.setView('graph', 'c1')
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [s('long', '3')], truncated: false })
    await ws.runQuery('c1')
    expect(ws.view).toBe('table')
    expect(ws.graphable).toBe(false)
    expect(ws.preferredView).toBe('graph')
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [toValue(alice)], truncated: false })
    await ws.runQuery('c1')
    expect(ws.view).toBe('graph')
    expect(ws.preferredView).toBe('graph')
  })

  it('Raw leaves preferredView unchanged and Graph is ignored while non-graphable', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [s('long', '3')], truncated: false })
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V().count()'
    await ws.runQuery('c1')
    await ws.setView('raw', 'c1')
    expect(ws.view).toBe('raw')
    expect(ws.preferredView).toBeNull()
    await ws.setView('graph', 'c1')
    expect(ws.view).toBe('raw')
    await ws.setView('table', 'c1')
    expect(ws.preferredView).toBe('table')
    await ws.setView('raw', 'c1')
    expect(ws.preferredView).toBe('table')
  })

  it('failed query resets source to landing, sets error and keeps preferredView', async () => {
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [toValue(alice)], truncated: false })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    await ws.runQuery('c1')
    await ws.setView('table', 'c1')
    vi.mocked(client.runQuery).mockRejectedValueOnce(new Error('syntax error'))
    await ws.runQuery('c1')
    expect(ws.source).toBeNull()
    expect(query.error).toBe('syntax error')
    expect(query.result).toBeNull()
    expect(ws.preferredView).toBe('table')
    expect(useGraphStore().nodes).toEqual([])
  })

  it('running clears the previous result immediately and blocks concurrent runs', async () => {
    vi.mocked(client.runQuery).mockResolvedValueOnce({ results: [toValue(alice)], truncated: false })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    await ws.runQuery('c1')
    let resolve!: (v: QueryResult) => void
    vi.mocked(client.runQuery).mockReturnValueOnce(new Promise((r) => { resolve = r }))
    const pending = ws.runQuery('c1')
    expect(query.running).toBe(true)
    expect(query.result).toBeNull()
    expect(ws.source).toBe('query')
    expect(useGraphStore().nodes).toEqual([])
    void ws.runQuery('c1')
    expect(client.runQuery).toHaveBeenCalledTimes(2)
    resolve({ results: [s('long', '1')], truncated: false })
    await pending
    expect(query.running).toBe(false)
    expect(ws.view).toBe('table')
  })

  it('stale query response is ignored after a label click', async () => {
    let resolveQuery!: (v: QueryResult) => void
    vi.mocked(client.runQuery).mockReturnValueOnce(new Promise((r) => { resolveQuery = r }))
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice), toValue(bob)], hasMore: false })
    const ws = useWorkspaceStore()
    const query = useQueryStore()
    query.script = 'g.V()'
    const pending = ws.runQuery('c1')
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g2')
    resolveQuery({ results: [s('long', '99')], truncated: false })
    await pending
    expect(ws.source).toBe('browse')
    expect(ws.view).toBe('graph')
    expect(query.result).toBeNull()
    expect(query.error).toBeNull()
    expect(query.script).toBe("g2.V().hasLabel('gvperson')")
    expect(useGraphStore().nodes).toHaveLength(2)
    expect(query.running).toBe(false)
  })

  it('label click loads the browse page and seeds the graph from page elements', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice), toValue(bob)], hasMore: false })
    const ws = useWorkspaceStore()
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g')
    expect(client.fetchElements).toHaveBeenCalledWith('c1', {
      kind: 'vertex', label: 'gvperson', offset: 0, limit: 50, search: undefined,
    })
    expect(ws.source).toBe('browse')
    expect(ws.view).toBe('graph')
    expect(ws.graphable).toBe(true)
    expect(useGraphStore().nodes).toHaveLength(2)
    expect(useQueryStore().script).toBe("g.V().hasLabel('gvperson')")
  })

  it('browse page changes keep the current view, update graphability and re-seed in graph view', async () => {
    vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice)], hasMore: false })
    vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice], edges: [] })
    const ws = useWorkspaceStore()
    await ws.runLabel('c1', 'vertex', 'gvperson', 'g')
    expect(ws.view).toBe('graph')
    useBrowseStore().elements = []
    await ws.browsePageChanged('c1')
    expect(ws.graphable).toBe(false)
    expect(ws.view).toBe('table')
    expect(ws.preferredView).toBeNull()
    useBrowseStore().elements = [toValue(alice), toValue(bob)]
    await ws.browsePageChanged('c1')
    expect(ws.graphable).toBe(true)
    expect(ws.view).toBe('table')
    expect(useGraphStore().nodes).toEqual([])
  })

  it('reset clears result, selection, graph and view preference', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice)], truncated: false })
    const ws = useWorkspaceStore()
    useQueryStore().script = 'g.V()'
    await ws.runQuery('c1')
    await ws.setView('table', 'c1')
    useBrowseStore().selected = { kind: 'vertex', id: alice.id }
    ws.reset()
    expect(ws.source).toBeNull()
    expect(ws.view).toBe('graph')
    expect(ws.preferredView).toBeNull()
    expect(ws.graphable).toBe(false)
    expect(useQueryStore().result).toBeNull()
    expect(useGraphStore().nodes).toEqual([])
    expect(useBrowseStore().selected).toBeNull()
  })
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/stores/workspace.test.ts` — expect failure** (module missing).

- [ ] **Step 3: Implement `web/src/stores/workspace.ts`**

Rules:
- State: `source: null`, `view: 'graph'`, `preferredView: null`, `graphable: false`, `graphBuilt: false`, `generation: 0`.
- `reset()`: `generation++`; source `null`; view `'graph'`; preferredView `null`; graphable/graphBuilt `false`; `query.clearResult()`; `query.running = false`; `graph.reset()`; `browse.resetSelection()`; `schema.clearSelection()`.
- `applyResultGraphability(g)`: set `graphable = g`; if `preferredView === 'table'` → `view = 'table'`; else if `g` → `view = 'graph'`; else `view = 'table'`.
- `runQuery(connId)`: read query store; return if `script.trim()` is empty or `query.running`. `const gen = ++this.generation`; `query.pushHistory(script)`; set `running = true`, `result = null`, `error = null`; reset graph, browse selection, schema selection; `source = 'query'`, `graphable = false`, `graphBuilt = false`. Declare `let result: QueryResult | null = null`; in `try { result = await submitQuery(connId, { script, timeoutMs: query.timeoutMs, maxResults: query.maxResults }) }`, in `catch (err) { if (gen === this.generation) { query.result = null; query.error = message; source = null; graphable = false; graphBuilt = false }; return }`, in `finally { query.running = false }`. After the try: if `gen !== this.generation || result === null` return. Set `query.result = result`; `applyResultGraphability(extractGraph(result.results).graphable)`; if `view === 'graph'` await `ensureGraph(connId)`.
- `runLabel(connId, kind, label, sourceName)`: `const gen = ++this.generation`; `query.result = null`; `query.error = null`; `query.script = labelScript(sourceName, kind, label)`; `graph.reset()`; `browse.resetSelection()`; `source = 'browse'`; `graphable = false`; `graphBuilt = false`. `await browse.selectLabel(connId, kind, label)`; if `gen !== this.generation` return. Compute `graphable = browse.elements.some((el) => el.type === 'vertex' || el.type === 'edge')`; `applyResultGraphability(graphable)`; if `view === 'graph'` await `ensureGraph(connId)`.
- `browsePageChanged(connId)`: return if `source !== 'browse'`. Recompute `graphable` from `browse.elements` as above; if `view === 'graph' && !graphable` set `view = 'table'`; `graphBuilt = false`; `graph.reset()`; if `view === 'graph' && graphable` await `ensureGraph(connId)`. Do not touch `preferredView`.
- `setView(view, connId?)`: if `view === 'graph' && !graphable` return; set `view`; if `view === 'graph' || view === 'table'` set `preferredView = view`; if `view === 'graph' && connId` await `ensureGraph(connId)`.
- `ensureGraph(connId)`: return if `graphBuilt || !graphable || source === null`. Pick values: `source === 'query' ? query.result?.results ?? [] : browse.elements`. Set `graphBuilt = true`; await `graph.seedFromResults(connId, values)`.

- [ ] **Step 4: Run `cd web && npx vitest run src/stores/workspace.test.ts` — expect PASS.**

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/workspace.ts web/src/stores/workspace.test.ts
git commit -m "Add workspace store for result source, view toggle and graph seeding"
```

---

### Task 7: GraphCanvas edge taps and generic empty copy

**Files:**
- Modify: `web/src/components/GraphCanvas.vue`, `web/src/components/GraphCanvas.test.ts`

**Interfaces:**
- Produces: new emit `(e: 'select-edge', edge: Edge): void` on `GraphCanvas`; existing emits/props unchanged.

- [ ] **Step 1: Update `GraphCanvas.test.ts`**

Change the cytoscape mock to record handlers (`const handlers: Record<string, (evt: any) => void> = {}` at module scope; `on: vi.fn((event: string, selector: string, cb: (evt: any) => void) => { handlers[\`${event}:${selector}\`] = cb })`). Update the empty-state test expectation from `'No nodes'` to `'No vertices or edges'`. Add:

```ts
it('emits select-edge when an edge is tapped', () => {
  const wrapper = mount(GraphCanvas, {
    props: { nodes: [alice, bob], edges: [edge], selectedKey: null, layout: 'fcose' },
  })
  handlers['tap:edge']({ target: { id: () => 'edge:string:k1' } })
  expect(wrapper.emitted('select-edge')?.[0]?.[0]).toEqual(edge)
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/components/GraphCanvas.test.ts` — expect failure.**

- [ ] **Step 3: Implement in `web/src/components/GraphCanvas.vue`**

- Add `select-edge` to `defineEmits`.
- In `createCy`, build `const edgeByKey = new Map<string, Edge>()` from `props.edges` keyed by `` `edge:${idKey(e.id)}` `` (same id format as `buildElements`), and register `cy.on('tap', 'edge', (evt) => { const e = edgeByKey.get(evt.target.id()); if (e) emit('select-edge', e) })`.
- Replace the empty-state copy with `No vertices or edges to plot.`

- [ ] **Step 4: Run `cd web && npx vitest run src/components/GraphCanvas.test.ts` — expect PASS.**

- [ ] **Step 5: Commit**

```bash
git add web/src/components/GraphCanvas.vue web/src/components/GraphCanvas.test.ts
git commit -m "Add edge tap selection and query-generic empty copy to GraphCanvas"
```

---

### Task 8: QueryBar component

**Files:**
- Create: `web/src/components/QueryBar.vue`, `web/src/components/QueryBar.test.ts`

**Interfaces:**
- Consumes: `useQueryStore`, `useWorkspaceStore` (`runQuery`), `useConnectionsStore`, `useSchemaStore`, `useBrowseStore`; `gremlinAutocompletion`, `gremlinHint`.
- Produces: component mounted by Workspace; no props/emits. DOM classes: `.notice`, `.console-error`, `.editor-host`, `.history-popover`, `.history-item`, `.options-popover`.

- [ ] **Step 1: Write `web/src/components/QueryBar.test.ts`**

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import QueryBar from './QueryBar.vue'
import { useQueryStore } from '../stores/query'
import { useWorkspaceStore } from '../stores/workspace'
import { useConnectionsStore } from '../stores/connections'
import { useBrowseStore } from '../stores/browse'
import * as client from '../api/client'

vi.mock('@codemirror/view', () => ({
  EditorView: class {
    static updateListener = { of: () => ({}) }
    static theme = () => ({})
    destroy() {}
    dispatch() {}
    focus() {}
    state = { doc: { toString: () => '' } }
  },
  keymap: { of: () => ({}) },
}))
vi.mock('@codemirror/state', () => ({ EditorState: { create: () => ({}) } }))
vi.mock('@codemirror/commands', () => ({ defaultKeymap: [] }))
vi.mock('@codemirror/language', () => ({ StreamLanguage: { define: () => ({}) } }))
vi.mock('@codemirror/legacy-modes/mode/groovy', () => ({ groovy: {} }))
vi.mock('../gremlin/completion', () => ({ gremlinAutocompletion: () => ({}) }))
vi.mock('../gremlin/hint', () => ({ gremlinHint: () => ({}) }))
vi.mock('../api/client', () => ({
  runQuery: vi.fn(), fetchElements: vi.fn(), fetchSubgraph: vi.fn(), fetchElement: vi.fn(),
}))

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  vi.clearAllMocks()
  const connections = useConnectionsStore()
  connections.activeId = 'c1'
  connections.activeProfile = { id: 'p1', name: 'Local', url: 'ws://localhost:8182/gremlin', traversalSource: 'g' }
  connections.status = 'connected'
})

const button = (wrapper: ReturnType<typeof mount>, text: string) =>
  wrapper.findAll('button').find((b) => b.text().includes(text))!

describe('QueryBar', () => {
  it('renders the persistent mutation notice', () => {
    const wrapper = mount(QueryBar)
    expect(wrapper.find('.notice').text()).toContain('mutations apply immediately')
    expect(wrapper.find('.notice').text()).toContain('maxResults only limits what is shown')
  })

  it('shows query and browse errors in the shared error pane', () => {
    const query = useQueryStore()
    query.error = 'syntax error near nope'
    expect(mount(QueryBar).find('.console-error').text()).toContain('syntax error near nope')
    query.error = null
    useBrowseStore().error = 'elements boom'
    expect(mount(QueryBar).find('.console-error').text()).toContain('elements boom')
  })

  it('Run submits the script with timeout and maxResults', async () => {
    vi.mocked(client.runQuery).mockResolvedValue({ results: [], truncated: false })
    const query = useQueryStore()
    query.script = "g.V().hasLabel('gvperson').count()"
    const wrapper = mount(QueryBar)
    await button(wrapper, 'Run').trigger('click')
    await flushPromises()
    expect(client.runQuery).toHaveBeenCalledWith('c1', {
      script: "g.V().hasLabel('gvperson').count()",
      timeoutMs: 30000,
      maxResults: 1000,
    })
    expect(useWorkspaceStore().source).toBe('query')
  })

  it('History popover loads a stored script without running it and clears history', async () => {
    const query = useQueryStore()
    query.history = ['g.V()', 'g.E()']
    const wrapper = mount(QueryBar)
    await button(wrapper, 'History').trigger('click')
    await wrapper.findAll('.history-item').find((b) => b.text() === 'g.E()')!.trigger('click')
    expect(query.script).toBe('g.E()')
    expect(client.runQuery).not.toHaveBeenCalled()
    expect(wrapper.find('.history-popover').exists()).toBe(false)
    await button(wrapper, 'History').trigger('click')
    await button(wrapper, 'Clear history').trigger('click')
    expect(query.history).toEqual([])
  })

  it('Options popover edits timeout and max results', async () => {
    const query = useQueryStore()
    const wrapper = mount(QueryBar)
    await button(wrapper, 'Options').trigger('click')
    await wrapper.get('input[aria-label="Timeout ms"]').setValue('5000')
    await wrapper.get('input[aria-label="Max results"]').setValue('25')
    expect(query.timeoutMs).toBe(5000)
    expect(query.maxResults).toBe(25)
  })
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/components/QueryBar.test.ts` — expect failure.**

- [ ] **Step 3: Create `web/src/components/QueryBar.vue`**

Copy the CodeMirror setup from the old `ConsoleView.vue` (Groovy `StreamLanguage`, `gremlinAutocompletion(() => schema.schema)`, `gremlinHint()`, `Mod-Enter` → run, doc-change sync to `query.script`, script watch syncing the doc back). Editor sizing: remove fixed `height: '110px'`; use `'&': { minHeight: '34px', fontSize: '12px' }`, `.cm-scroller: { maxHeight: '140px', overflow: 'auto', fontFamily: 'var(--font-mono)' }`, `.cm-content: { padding: '6px 8px' }`; keep tooltip styles. Call `editor.focus()` after creating the editor.

Template:
- `.query-row` containing `.editor-host` (`aria-label="Gremlin script editor"`) and actions: `History ▾` button (`aria-expanded`), `Options ▾` button (`aria-expanded`), `.btn-primary` Run button (`Running…` when `query.running`, disabled while running), `.run-hint` `⌘/Ctrl+Enter`.
- `v-if="historyOpen"` `.history-popover`: list of `.history-item` buttons (`query.useHistory(i)` then close), empty hint `No history yet.`, `Clear history` button.
- `v-if="optionsOpen"` `.options-popover`: `Timeout (ms)` input (`aria-label="Timeout ms"`, `v-model.number="query.timeoutMs"`, min 1) and `Max results` input (`aria-label="Max results"`, `v-model.number="query.maxResults"`, min 1).
- `.notice` paragraph with the exact global-constraints text.
- `<p v-if="errorText" class="console-error mono" role="alert">{{ errorText }}</p>` where `errorText = computed(() => query.error || browse.error)`.
- `run()` calls `workspace.runQuery(connections.activeId)` when connected and not running.

- [ ] **Step 4: Run `cd web && npx vitest run src/components/QueryBar.test.ts` — expect PASS.**

- [ ] **Step 5: Commit**

```bash
git add web/src/components/QueryBar.vue web/src/components/QueryBar.test.ts
git commit -m "Add persistent query bar with history and options popovers"
```

---

### Task 9: QueryResultTable component

**Files:**
- Create: `web/src/components/QueryResultTable.vue`, `web/src/components/QueryResultTable.test.ts`

**Interfaces:**
- Consumes: `flattenResults` from `../consoleResult`, `idKey`, `ValueView`.
- Produces: component with props `{ results: Value[]; selectedKey: string | null }` and emits `(e: 'select', payload: { kind: 'vertex' | 'edge'; id: GremlinID; label?: string }): void`. Root table has class `.result-table`.

- [ ] **Step 1: Write `web/src/components/QueryResultTable.test.ts`**

```ts
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import QueryResultTable from './QueryResultTable.vue'
import type { Scalar, Value } from '../api/types'

const s = (kind: Scalar['kind'], value: unknown): Value => ({ type: 'scalar', scalar: { kind, value } })
const alice: Value = { type: 'vertex', id: { type: 'long', value: '7' }, label: 'gvtyped', props: { name: [s('string', 'Int Vertex')] } }
const bob: Value = { type: 'vertex', id: { type: 'string', value: 'bob' }, label: 'gvperson', props: { name: [s('string', 'Bob')] } }
const k1: Value = {
  type: 'edge', id: { type: 'string', value: 'k1' }, label: 'gvknows',
  outV: { type: 'string', value: 'alice' }, inV: { type: 'string', value: 'bob' },
}

describe('QueryResultTable', () => {
  it('renders flattened columns and selects a vertex row with its typed id', async () => {
    const wrapper = mount(QueryResultTable, { props: { results: [alice, bob], selectedKey: null } })
    expect(wrapper.find('thead').text()).toContain('id')
    expect(wrapper.find('thead').text()).toContain('name')
    await wrapper.findAll('tbody tr')[0].trigger('click')
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual({
      kind: 'vertex', id: { type: 'long', value: '7' }, label: 'gvtyped',
    })
  })

  it('selects edge rows as edges', async () => {
    const wrapper = mount(QueryResultTable, { props: { results: [k1], selectedKey: null } })
    await wrapper.find('tbody tr').trigger('click')
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual({
      kind: 'edge', id: { type: 'string', value: 'k1' }, label: 'gvknows',
    })
  })

  it('does not emit select for scalar rows', async () => {
    const wrapper = mount(QueryResultTable, { props: { results: [s('long', '3')], selectedKey: null } })
    await wrapper.find('tbody tr').trigger('click')
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('highlights the selected element row', () => {
    const wrapper = mount(QueryResultTable, { props: { results: [alice, bob], selectedKey: 'string:bob' } })
    const rows = wrapper.findAll('tbody tr')
    expect(rows[0].classes()).not.toContain('selected')
    expect(rows[1].classes()).toContain('selected')
  })

  it('emits select from nested vertex chips in map cells', async () => {
    const mapResult: Value = { type: 'map', entries: [{ key: s('string', 'v'), value: bob }] }
    const wrapper = mount(QueryResultTable, { props: { results: [mapResult], selectedKey: null } })
    await wrapper.find('tbody tr button').trigger('click')
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual({ kind: 'vertex', id: bob.id })
  })
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/components/QueryResultTable.test.ts` — expect failure.**

- [ ] **Step 3: Create `web/src/components/QueryResultTable.vue`**

- `table = computed(() => flattenResults(props.results))`; render `.result-table` with columns from `table.columns` and cells via `<ValueView :value="cell" compact @navigate="onNavigate" />`.
- Row index maps 1:1 to `props.results` (flattenResults preserves order). `elementAt(i)` returns `{ kind: 'vertex' | 'edge', id: result.id, label: result.label }` when `result.type` is vertex/edge and `result.id` exists.
- Row click emits `select` for element rows only. Row class `selected` when `elementAt(i)` and `idKey(id) === props.selectedKey`.
- `ValueView`'s `navigate` payload is re-emitted as `select`.
- Styles reuse the old Console result table styles (`.result-table`, sticky header, `.selected` row highlight with `var(--accent-soft)`).

- [ ] **Step 4: Run `cd web && npx vitest run src/components/QueryResultTable.test.ts` — expect PASS.**

- [ ] **Step 5: Commit**

```bash
git add web/src/components/QueryResultTable.vue web/src/components/QueryResultTable.test.ts
git commit -m "Add selectable query result table"
```

---

### Task 10: ResultArea component

**Files:**
- Create: `web/src/components/ResultArea.vue`, `web/src/components/ResultArea.test.ts`

**Interfaces:**
- Consumes: `useWorkspaceStore`, `useQueryStore`, `useBrowseStore`, `useGraphStore`, `useConnectionsStore`, `useSchemaStore`, `landingChips`, `idKey`, `GraphCanvas`, `QueryResultTable`, `ElementTable`, `ElementDetail`.
- Produces: component mounted by Workspace; no props/emits. DOM classes: `.landing`, `.running`, `.result-head`, `.view-toggle`, `.graph-note`, `.truncated`, `.result-body`, `.view-body`, `.detail-wrap`, `.detail-nav`, `.warning`, `.raw`.

- [ ] **Step 1: Write `web/src/components/ResultArea.test.ts`**

Mock cytoscape + fcose (same shape as `GraphCanvas.test.ts`) and `../api/client` (`runQuery`, `fetchElements`, `fetchSubgraph`, `fetchElement`). Setup in `beforeEach`: active Pinia, `vi.clearAllMocks()`, connections store `activeId = 'c1'`, `activeProfile` with `traversalSource: 'g'`, `status = 'connected'`; schema store `schema` with vertex label `gvperson`.

```ts
const s = (kind: Scalar['kind'], value: unknown): Value => ({ type: 'scalar', scalar: { kind, value } })
const alice: Vertex = { id: { type: 'string', value: 'alice' }, label: 'gvperson', props: { name: [s('string', 'Alice')] } }
const bob: Vertex = { id: { type: 'string', value: 'bob' }, label: 'gvperson', props: { name: [s('string', 'Bob')] } }
const k1: Edge = { id: { type: 'string', value: 'k1' }, label: 'gvknows', outV: alice.id, inV: bob.id }
const toValue = (v: Vertex): Value => ({ type: 'vertex', id: v.id, label: v.label, props: v.props })

it('shows landing chips and runs the clicked sample query', async () => {
  vi.mocked(client.runQuery).mockResolvedValue({ results: [s('long', '3')], truncated: false })
  const wrapper = mount(ResultArea)
  expect(wrapper.text()).toContain('Write a Gremlin query above, or pick a label on the left.')
  await wrapper.findAll('.landing button').find((b) => b.text() === 'Sample vertices')!.trigger('click')
  await flushPromises()
  expect(useQueryStore().script).toBe('g.V().limit(25)')
  expect(client.runQuery).toHaveBeenCalledWith('c1', { script: 'g.V().limit(25)', timeoutMs: 30000, maxResults: 1000 })
  expect(useWorkspaceStore().view).toBe('table')
})

it('renders graph by default for graphable results and toggles to table without re-running', async () => {
  vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice), toValue(bob)], truncated: false })
  vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
  const wrapper = mount(ResultArea)
  await wrapper.findAll('.landing button').find((b) => b.text() === 'Sample vertices')!.trigger('click')
  await flushPromises()
  expect(useWorkspaceStore().view).toBe('graph')
  expect(wrapper.find('.graph .legend').text()).toContain('2 nodes')
  await wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Table')!.trigger('click')
  await flushPromises()
  expect(wrapper.findAll('.result-table tbody tr')).toHaveLength(2)
  expect(client.runQuery).toHaveBeenCalledTimes(1)
})

it('falls back to table with a note and disables Graph for non-graphable results', async () => {
  vi.mocked(client.runQuery).mockResolvedValue({ results: [s('long', '3')], truncated: false })
  const wrapper = mount(ResultArea)
  await wrapper.findAll('.landing button').find((b) => b.text() === 'Count vertices')!.trigger('click')
  await flushPromises()
  expect(wrapper.find('.graph-note').text()).toContain('No vertices or edges in this result')
  expect(wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Graph')!.attributes('disabled')).toBeDefined()
  expect(wrapper.find('.result-table').text()).toContain('3')
})

it('shows Raw JSON and the truncated banner', async () => {
  vi.mocked(client.runQuery).mockResolvedValue({ results: [s('string', 'hello'), s('string', 'world')], truncated: true })
  const wrapper = mount(ResultArea)
  await wrapper.findAll('.landing button').find((b) => b.text() === 'Count vertices')!.trigger('click')
  await flushPromises()
  expect(wrapper.find('.truncated').text()).toContain('Showing first 2 results (maxResults)')
  await wrapper.findAll('button').find((b) => b.text() === 'Raw JSON')!.trigger('click')
  await flushPromises()
  expect(wrapper.find('.raw').text()).toContain('"hello"')
})

it('shows Running and hides the toolbar while a query is in flight', async () => {
  let resolve!: (v: QueryResult) => void
  vi.mocked(client.runQuery).mockReturnValue(new Promise((r) => { resolve = r }))
  const wrapper = mount(ResultArea)
  await wrapper.findAll('.landing button').find((b) => b.text() === 'Count vertices')!.trigger('click')
  expect(wrapper.find('.running').text()).toBe('Running…')
  expect(wrapper.find('.result-head').exists()).toBe(false)
  resolve({ results: [s('long', '1')], truncated: false })
  await flushPromises()
  expect(wrapper.find('.result-head').exists()).toBe(true)
})

it('renders the browse table with search, pager and detail pane', async () => {
  vi.mocked(client.fetchElements).mockResolvedValue({ elements: [toValue(alice), toValue(bob)], hasMore: true })
  vi.mocked(client.fetchSubgraph).mockResolvedValue({ nodes: [alice, bob], edges: [k1] })
  vi.mocked(client.fetchElement).mockResolvedValue({ kind: 'vertex', vertex: { vertex: alice, outEdges: [], inEdges: [] } })
  const wrapper = mount(ResultArea)
  await useWorkspaceStore().runLabel('c1', 'vertex', 'gvperson', 'g')
  await flushPromises()
  expect(useWorkspaceStore().view).toBe('graph')
  await wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Table')!.trigger('click')
  await flushPromises()
  expect(wrapper.findAll('.element-table tbody tr')).toHaveLength(2)
  expect(wrapper.find('.detail-wrap').exists()).toBe(false)
  await wrapper.get('input[aria-label="Search elements"]').setValue('Ali')
  await wrapper.find('form.search').trigger('submit')
  await flushPromises()
  expect(client.fetchElements).toHaveBeenLastCalledWith('c1', {
    kind: 'vertex', label: 'gvperson', offset: 0, limit: 50, search: 'Ali',
  })
  await wrapper.findAll('.element-table tbody tr')[0].trigger('click')
  await flushPromises()
  expect(client.fetchElement).toHaveBeenCalledWith('c1', { kind: 'vertex', id: alice.id })
  expect(wrapper.find('.detail .detail-id').text()).toBe('alice')
  expect(wrapper.find('.detail-wrap').exists()).toBe(true)
  await wrapper.findAll('.pager button').find((b) => b.text() === 'Next')!.trigger('click')
  await flushPromises()
  expect(client.fetchElements).toHaveBeenLastCalledWith('c1', {
    kind: 'vertex', label: 'gvperson', offset: 50, limit: 50, search: 'Ali',
  })
})

it('shows a graph warning when subgraph enrichment fails', async () => {
  vi.mocked(client.runQuery).mockResolvedValue({ results: [toValue(alice), toValue(bob)], truncated: false })
  vi.mocked(client.fetchSubgraph).mockRejectedValue(new Error('boom'))
  const wrapper = mount(ResultArea)
  await wrapper.findAll('.landing button').find((b) => b.text() === 'Sample vertices')!.trigger('click')
  await flushPromises()
  expect(wrapper.find('.warning').text()).toContain('Could not load edges: boom')
})

it('shows the empty table state for an empty query result with Graph disabled', async () => {
  vi.mocked(client.runQuery).mockResolvedValue({ results: [], truncated: false })
  const wrapper = mount(ResultArea)
  await wrapper.findAll('.landing button').find((b) => b.text() === 'Sample vertices')!.trigger('click')
  await flushPromises()
  expect(useWorkspaceStore().view).toBe('table')
  expect(wrapper.find('.result-table').exists()).toBe(false)
  expect(wrapper.text()).toContain('No results.')
  expect(wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Graph')!.attributes('disabled')).toBeDefined()
})

it('shows the empty table state for an empty browse page with Graph disabled', async () => {
  vi.mocked(client.fetchElements).mockResolvedValue({ elements: [], hasMore: false })
  const wrapper = mount(ResultArea)
  await useWorkspaceStore().runLabel('c1', 'vertex', 'gvperson', 'g')
  await flushPromises()
  expect(useWorkspaceStore().view).toBe('table')
  expect(wrapper.find('.graph-note').text()).toContain('No vertices or edges in this result')
  expect(wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Graph')!.attributes('disabled')).toBeDefined()
  expect(wrapper.text()).toContain('This label has no elements.')
  expect(wrapper.text()).not.toContain('Loading…')
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/components/ResultArea.test.ts` — expect failure.**

- [ ] **Step 3: Create `web/src/components/ResultArea.vue`**

Computed/state:
- `connId = computed(() => connections.activeId)`; `activeSource = computed(() => connections.activeProfile?.traversalSource || 'g')`; `chips = computed(() => landingChips(activeSource.value, schema.schema))`.
- `selectedKey = computed(() => (browse.selected ? idKey(browse.selected.id) : null))`; `graphSelectedKey = computed(() => (browse.selected?.kind === 'vertex' ? idKey(browse.selected.id) : null))`.
- `countText`: query → `${n} result${n === 1 ? '' : 's'}`; browse → non-empty range `${browse.offset + 1}–${browse.offset + browse.elements.length}` else `0 elements`.
- `rawJson`: query → `JSON.stringify(query.result?.results ?? [], null, 2)`; browse → `JSON.stringify(browse.elements, null, 2)`.
- `hasDetail = computed(() => browse.selected !== null || browse.detailLoading)`; `truncated = computed(() => workspace.source === 'query' && query.result?.truncated === true)`.
- Watch `browse.selected` (`{ immediate: true }`) → `graph.select(browse.selected?.kind === 'vertex' ? idKey(browse.selected.id) : null)`. Watch `[browse.kind, browse.label]` → clear `searchInput`.

Template:
- `workspace.source === null` → `.landing`: hint `Write a Gremlin query above, or pick a label on the left.` + `.btn.mono` chip buttons (`chip.label`); click sets `query.script = chip.script` and calls `workspace.runQuery(connId)`.
- `workspace.source === 'query' && query.running` → `<p class="hint running" role="status">Running…</p>` (no toolbar).
- Otherwise: `.result-head` with `.result-count`, `.view-toggle` (Graph button disabled when `!workspace.graphable`, Table button), `.graph-note.hint` when `!workspace.graphable` with text `No vertices or edges in this result — showing Table.`, spacer, `Raw JSON` button (`.raw-toggle`, `aria-pressed`). Then truncated paragraph (exact old text) when `truncated`. Then `.result-body`:
  - `.view-body`:
    - `workspace.source === 'browse' && browse.loading` → `Loading…` hint.
    - else if `workspace.view === 'graph'` → `<GraphCanvas v-if="graph.nodes.length" :nodes="graph.nodes" :edges="graph.edges" :selected-key="graphSelectedKey" :layout="graph.layout" @select="onGraphSelect" @select-edge="onGraphEdgeSelect" @expand="onGraphExpand" @collapse="onGraphCollapse" @update:layout="graph.layout = $event" />`, else `Loading graph…` when `graph.loading`, else `No vertices or edges to plot.`; then `graph.warning` in `.warning` (`role="status"`).
    - else if `workspace.view === 'table'`:
      - browse: `form.search` (`input aria-label="Search elements"`, `Search`, `Clear` when `browse.search`), empty hint (`No elements match.` / `This label has no elements.`), `ElementTable` (`:elements`, `:kind`, `:selected-key="selectedKey"`, `@select`, `@navigate`), `.pager` (`Previous`, `.range`, `Next`).
      - query: `No results.` when empty, else `<QueryResultTable :results="query.result.results" :selected-key="selectedKey" @select="onQuerySelect" />`.
    - else `<pre class="raw mono">{{ rawJson }}</pre>`.
  - detail pane `v-if="hasDetail && workspace.view !== 'raw'"` `.detail-wrap`: `.detail-nav` with `← Back` / `Forward →` buttons disabled by `browse.historyIndex`, then `<ElementDetail :detail="browse.detail" :loading="browse.detailLoading" @navigate="onNavigate" />`.

Handlers:
- `setView(view)` → `await workspace.setView(view, connId.value ?? undefined)`.
- browse search/pager: `await browse.applySearch(connId, ...)` / `await browse.loadPage(...)`, then `await workspace.browsePageChanged(connId)` (search handlers also update local `searchInput`).
- `select(kind, id, label?)` → `browse.selectElement(connId, kind, id, label)`.
- graph handlers: `onGraphSelect(vertex)` → select vertex; `onGraphEdgeSelect(edge)` → select edge; `onGraphExpand` → `graph.expand(connId, vertex)`; `onGraphCollapse` → `graph.collapse(vertex)`.
- table/detail handlers: `onBrowseSelect(el)` uses `browse.kind`; `onQuerySelect(p)` and `onNavigate(p)` call select; `back`/`forward` call `browse.back(connId)` / `browse.forward(connId)`.

Styles: result area fills remaining height (flex column); `.result-body` is a flex row with `.view-body` flex 1 min-width 0; `.detail-wrap` is 340px with border-left, `.detail-wrap :deep(.detail)` width auto and no border-left; reuse toggle/search/table/pager styles from Explore/Console.

- [ ] **Step 4: Run `cd web && npx vitest run src/components/ResultArea.test.ts` — expect PASS.**

- [ ] **Step 5: Commit**

```bash
git add web/src/components/ResultArea.vue web/src/components/ResultArea.test.ts
git commit -m "Add result area with Graph/Table/Raw toggle, landing chips and detail pane"
```

---

### Task 11: Wire the workspace, remove old views

**Files:**
- Modify: `web/src/components/Workspace.vue`, `web/src/components/TopBar.vue`, `web/src/components/SchemaSidebar.vue`, `web/src/App.vue`, `web/src/stores/graph.ts`
- Delete: `web/src/components/ExploreView.vue`, `web/src/components/ConsoleView.vue`, `web/src/components/ConsoleView.test.ts`, `web/src/stores/console.ts`, `web/src/stores/console.test.ts`
- Test: `web/src/components/Workspace.test.ts`

**Interfaces:**
- Consumes: `QueryBar` (Task 8), `ResultArea` (Task 10), `useWorkspaceStore` (Task 6).
- Produces: connected workspace layout with no tabs; `schema.selected` changes trigger `workspace.runLabel(activeId, sel.kind, sel.label, activeProfile?.traversalSource || 'g')`; App resets workspace/schema on connect and disconnect.

- [ ] **Step 1: Write `web/src/components/Workspace.test.ts`**

Mocks: CodeMirror modules (same as QueryBar test), `../gremlin/completion`, `../gremlin/hint`, `cytoscape`, `cytoscape-fcose`, `../api/client` (`runQuery`, `fetchElements`, `fetchSubgraph`, `fetchElement`).

```ts
it('keeps the query editor mounted while the result view is Table', async () => {
  const connections = useConnectionsStore()
  connections.activeId = 'c1'
  connections.activeProfile = { id: 'p1', name: 'Local', url: 'ws://localhost:8182/gremlin', traversalSource: 'g' }
  connections.status = 'connected'
  const query = useQueryStore()
  query.script = 'g.V()'
  query.result = {
    results: [{ type: 'vertex', id: { type: 'string', value: 'alice' }, label: 'gvperson', props: {} }],
    truncated: false,
  }
  const ws = useWorkspaceStore()
  ws.source = 'query'
  ws.graphable = true
  ws.view = 'table'
  ws.preferredView = 'table'
  const wrapper = mount(Workspace)
  expect(wrapper.find('.editor-host').exists()).toBe(true)
  expect(wrapper.findAll('.result-table tbody tr')).toHaveLength(1)
  expect(wrapper.find('.notice').text()).toContain('mutations apply immediately')
})

it('clicking a sidebar label runs its query and shows the browse table', async () => {
  const connections = useConnectionsStore()
  connections.activeId = 'c1'
  connections.activeProfile = { id: 'p1', name: 'Local', url: 'ws://localhost:8182/gremlin', traversalSource: 'g2' }
  connections.status = 'connected'
  useSchemaStore().schema = {
    vertexLabels: [{ label: 'gvperson', count: 3 }],
    edgeLabels: [],
    vertexPropertyKeys: [],
    edgePropertyKeys: [],
  }
  vi.mocked(client.fetchElements).mockResolvedValue({
    elements: [{ type: 'vertex', id: { type: 'string', value: 'alice' }, label: 'gvperson', props: {} }],
    hasMore: false,
  })
  vi.mocked(client.fetchSubgraph).mockResolvedValue({
    nodes: [{ id: { type: 'string', value: 'alice' }, label: 'gvperson', props: {} }],
    edges: [],
  })
  const wrapper = mount(Workspace)
  await wrapper.findAll('.sidebar .label-row').find((b) => b.text().includes('gvperson'))!.trigger('click')
  await flushPromises()
  expect(client.fetchElements).toHaveBeenCalledWith('c1', {
    kind: 'vertex', label: 'gvperson', offset: 0, limit: 50, search: undefined,
  })
  expect(useQueryStore().script).toBe("g2.V().hasLabel('gvperson')")
  expect(useWorkspaceStore().source).toBe('browse')
  await wrapper.findAll('.view-toggle button').find((b) => b.text() === 'Table')!.trigger('click')
  await flushPromises()
  expect(wrapper.findAll('.element-table tbody tr')).toHaveLength(1)
  expect(wrapper.find('.editor-host').exists()).toBe(true)
})
```

- [ ] **Step 2: Run `cd web && npx vitest run src/components/Workspace.test.ts` — expect failure.**

- [ ] **Step 3: Update components**

- `TopBar.vue`: remove the `tab` model and `.tabs` nav; keep brand, connection URL/source and Disconnect.
- `SchemaSidebar.vue`: add the caption `Click a label to run its query.` under the sidebar head.
- `Workspace.vue`: render `<TopBar />`, `<SchemaSidebar />`, `<main class="workspace-main"><QueryBar /><ResultArea /></main>`; watch `schema.selected` → `workspace.runLabel(...)` with the active traversal source; remove Explore/Console tab state and the old browse watcher.
- `App.vue`: remove `activeTab`; watch `connections.status`: on connected → `workspace.reset()` then `schema.load(connections.activeId)`; on any non-connected status → `schema.reset()` and `workspace.reset()`. Template renders `ConnectionScreen` or `<Workspace />` without tab props.
- Delete `ExploreView.vue`, `ConsoleView.vue`, `ConsoleView.test.ts`, `stores/console.ts`, `stores/console.test.ts`; remove `seedFromPage`, `seedFromEdge` and `applySubgraph` from `stores/graph.ts` now that nothing calls them.
- CSS: `.workspace-main` is a flex column (`min-height: 0; overflow: hidden`) with `QueryBar` fixed-height and `ResultArea` `flex: 1; min-height: 0`.

- [ ] **Step 4: Run `cd web && npx vitest run src/components/Workspace.test.ts` and `cd web && npm test -- --run` — expect PASS** (then `cd web && npm run build` — expect clean vue-tsc).

- [ ] **Step 5: Commit**

```bash
git rm web/src/components/ExploreView.vue web/src/components/ConsoleView.vue web/src/components/ConsoleView.test.ts web/src/stores/console.ts web/src/stores/console.test.ts
git add web/src/components/Workspace.vue web/src/components/Workspace.test.ts web/src/components/TopBar.vue web/src/components/SchemaSidebar.vue web/src/App.vue web/src/stores/graph.ts
git commit -m "Replace Explore/Console tabs with the query-first workspace"
```

---

### Task 12: Playwright e2e for the workspace

**Files:**
- Modify: `web/e2e/console-autocomplete.spec.ts`
- Delete: `web/e2e/explore.spec.ts`, `web/e2e/console.spec.ts`
- Create: `web/e2e/workspace.spec.ts`

**Interfaces:**
- Consumes: the built binary on `127.0.0.1:8765`, fixture graph on `127.0.0.1:18182` (seeded by `make e2e`).
- Produces: workspace selectors used below: `.landing`, `.editor-host`, `.graph .legend`, `.view-toggle`, `.result-table`, `.element-table`, `.graph-note`, `.truncated`, `.history-popover`, `.history-item`, `.detail-wrap`, `.detail .detail-id`, `.pager`.

- [ ] **Step 1: Update `web/e2e/console-autocomplete.spec.ts`**

Replace `openConsole` with `openWorkspace`: remove the `Console` tab click; the query-bar editor is `.cm-content`. Keep the rest of the autocomplete assertions unchanged.

- [ ] **Step 2: Write `web/e2e/workspace.spec.ts`**

```ts
import { expect, test, type Page } from '@playwright/test'

async function connect(page: Page) {
  await page.goto('/')
  await page.getByLabel('Server URL').fill('ws://127.0.0.1:18182/gremlin')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.locator('.sidebar').getByRole('button', { name: /gvperson/ })).toBeVisible()
}

async function runScript(page: Page, script: string) {
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type(script)
  await page.getByRole('button', { name: 'Run' }).click()
}

test('lands on the query workspace, shows graph by default and keeps the editor in table view', async ({ page }) => {
  await connect(page)
  await expect(page.locator('.landing')).toContainText('Write a Gremlin query above')
  await page.locator('.landing').getByRole('button', { name: 'Sample vertices' }).click()
  await expect(page.locator('.graph .legend')).toContainText('7 nodes')
  await expect(page.locator('.graph .legend')).toContainText('gvperson')
  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await expect(page.locator('.result-table tbody tr')).toHaveCount(7)
  await expect(page.locator('.cm-content')).toBeVisible()
  await runScript(page, "g.V().hasLabel('gvperson').count()")
  await expect(page.locator('.result-table')).toContainText('3')
})

test('non-graphable results fall back to table, errors reset to landing, and history/options work', async ({ page }) => {
  await connect(page)
  await page.locator('.landing').getByRole('button', { name: 'Count vertices' }).click()
  await expect(page.locator('.graph-note')).toContainText('No vertices or edges in this result')
  await expect(page.getByRole('button', { name: 'Graph', exact: true })).toBeDisabled()
  await expect(page.locator('.result-table')).toContainText('7')

  await runScript(page, 'g.V().nope()')
  await expect(page.locator('.console-error')).toContainText('nope')
  await expect(page.locator('.landing')).toBeVisible()

  await page.getByRole('button', { name: /Options/ }).click()
  await page.getByLabel('Max results').fill('2')
  await runScript(page, "g.V().hasLabel('gvperson')")
  await expect(page.locator('.truncated')).toBeVisible()
  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await expect(page.locator('.result-table tbody tr')).toHaveCount(2)
  await page.getByRole('button', { name: 'Raw JSON', exact: true }).click()
  await expect(page.locator('.raw')).toContainText('"type": "vertex"')

  await page.getByRole('button', { name: /History/ }).click()
  await expect(page.locator('.history-popover')).toContainText("g.V().hasLabel('gvperson')")
  await expect(page.locator('.history-popover')).toContainText('g.V().nope()')
  await page.locator('.history-item', { hasText: 'g.V().nope()' }).click()
  await expect(page.locator('.cm-content')).toContainText('g.V().nope()')
})

test('sidebar label browse keeps graph/table, search, pager and detail navigation', async ({ page }) => {
  await connect(page)
  await page.locator('.sidebar').getByRole('button', { name: /gvperson/ }).click()
  await expect(page.locator('.graph .legend')).toContainText('3 nodes')
  await page.getByRole('button', { name: 'Table', exact: true }).click()
  const rows = page.locator('.element-table tbody tr')
  await expect(rows).toHaveCount(3)
  await page.getByLabel('Search elements').fill('Ali')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(rows).toHaveCount(1)
  await expect(page.locator('.element-table')).toContainText('Alice')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(rows).toHaveCount(3)
  await rows.filter({ hasText: 'Alice' }).click()
  const detail = page.locator('.detail')
  await expect(detail.locator('.detail-id')).toHaveText('alice')
  await expect(detail).toContainText('alpha')
  await expect(detail).toContainText('beta')
  await detail.getByRole('button', { name: 'Bob' }).first().click()
  await expect(detail.locator('.detail-id')).toHaveText('bob')
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(detail.locator('.detail-id')).toHaveText('alice')
})

test('query graph selection syncs with the table and expands neighbors', async ({ page }) => {
  await connect(page)
  await runScript(page, "g.V().hasLabel('gvperson')")
  await expect(page.locator('.graph .legend')).toContainText('3 nodes')
  await page.waitForFunction(() => {
    const host = document.querySelector('.graph-canvas') as any
    return host && host.__cy && host.__cy.nodes().length === 3
  })
  const edgeCount = await page.evaluate(() => {
    const host = document.querySelector('.graph-canvas') as any
    return host.__cy.edges().length
  })
  expect(edgeCount).toBe(2)

  const pos = await page.evaluate(() => {
    const host = document.querySelector('.graph-canvas') as any
    const rect = host.getBoundingClientRect()
    const p = host.__cy.getElementById('string:alice').renderedPosition()
    return { x: rect.left + p.x, y: rect.top + p.y }
  })
  await page.mouse.click(pos.x, pos.y)
  await expect(page.locator('.detail .detail-id')).toHaveText('alice')

  await page.getByRole('button', { name: 'Expand' }).click()
  await expect(page.locator('.graph .legend')).toContainText('4 nodes')
  await expect(page.locator('.graph .legend')).toContainText('gvproject')

  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await expect(page.locator('.result-table tbody tr.selected')).toContainText('alice')
  await page.locator('.result-table tbody tr').filter({ hasText: 'bob' }).first().click()
  await expect(page.locator('.detail .detail-id')).toHaveText('bob')
  await page.getByRole('button', { name: 'Graph', exact: true }).click()
  await expect(page.locator('.graph .legend')).toContainText('4 nodes')
  const bobSelected = await page.evaluate(() => {
    const host = document.querySelector('.graph-canvas') as any
    return host.__cy.getElementById('string:bob').selected()
  })
  expect(bobSelected).toBe(true)
})
```

- [ ] **Step 3: Run `make e2e` (Docker fixture on 18182/18183, build, seed, Playwright) — expect PASS.** If Docker is unavailable, report that e2e was not run; unit tests and build must still pass.

- [ ] **Step 4: Commit**

```bash
git rm web/e2e/explore.spec.ts web/e2e/console.spec.ts
git add web/e2e/workspace.spec.ts web/e2e/console-autocomplete.spec.ts
git commit -m "Cover the query-first workspace in Playwright e2e"
```

---

### Task 13: README, screenshots and rebuilt web assets

**Files:**
- Modify: `README.md`, `web/dist/*` (rebuilt), `docs/screenshots/connection.png`, `docs/screenshots/graph.png`, `docs/screenshots/table.png`
- Delete: `docs/screenshots/explore.png`, `docs/screenshots/console.png`

**Interfaces:**
- Consumes: built binary, fixture graph, Playwright chromium.

- [ ] **Step 1: Update `README.md`**

- Replace the top `![Explore view](docs/screenshots/explore.png)` with `![Graph workspace](docs/screenshots/graph.png)`.
- Feature bullets: replace the **Console** bullet with **Query workspace** (landing example chips, CodeMirror editor with autocomplete/hints, Run + ⌘Ctrl+Enter, History, Options for timeout/maxResults, Graph | Table toggle, Raw JSON, truncation banner and server error text); update **Element table** to describe sidebar label clicks loading paged browse tables with search; keep schema sidebar, detail pane, graph canvas (add that vertices-only query results fetch edges among returned vertices), and navigation history (detail-pane Back/Forward).
- Screenshot table: `| Connect | Graph | Table |` referencing `connection.png`, `graph.png`, `table.png`.
- Limitations: change "The **Console executes arbitrary Gremlin**" to "The **query editor executes arbitrary Gremlin** — mutations apply immediately and cannot be undone."; keep the maxResults/timeout wording.

- [ ] **Step 2: Capture screenshots against the fixture**

Start the fixture server and app:

```bash
docker compose -f docker-compose.test.yml up -d
go test -count=1 -tags integration -run TestSeedFixture ./internal/integration
make build
./bin/gremlin-viewer --no-open --addr 127.0.0.1:8765 &
```

Run a throwaway script from `web/` (do not commit it):

```js
// web/scripts/capture-screenshots.mjs
import { chromium } from '@playwright/test'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto('http://127.0.0.1:8765/')
await page.screenshot({ path: '../docs/screenshots/connection.png' })
await page.getByLabel('Server URL').fill('ws://127.0.0.1:18182/gremlin')
await page.getByRole('button', { name: 'Connect' }).click()
await page.locator('.landing').waitFor()
await page.locator('.landing').getByRole('button', { name: 'Sample vertices' }).click()
await page.locator('.graph .legend').waitFor()
await page.screenshot({ path: '../docs/screenshots/graph.png' })
await page.getByRole('button', { name: 'Table', exact: true }).click()
await page.locator('.result-table tbody tr').first().waitFor()
await page.screenshot({ path: '../docs/screenshots/table.png' })
await browser.close()
```

Run `cd web && mkdir -p scripts && node scripts/capture-screenshots.mjs`, then remove `web/scripts/capture-screenshots.mjs` and stop the app process. `git rm docs/screenshots/explore.png docs/screenshots/console.png`.

- [ ] **Step 3: Rebuild embedded assets and run full verification**

```bash
make web            # rebuilds web/dist (commit the refreshed bundle)
make test           # go test + Vitest
go vet ./...
cd web && npm run build
make e2e            # if Docker is available
```

Expect: all tests pass; `web/dist` contains the new build.

- [ ] **Step 4: Commit**

```bash
git rm docs/screenshots/explore.png docs/screenshots/console.png
git add README.md docs/screenshots/connection.png docs/screenshots/graph.png docs/screenshots/table.png web/dist
git commit -m "Update README, screenshots and embedded UI for the query workspace"
```

