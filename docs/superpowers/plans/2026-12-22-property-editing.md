# Property Type and Value Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users edit vertex and edge property types and values, including multi-valued vertex properties, from the detail pane.

**Architecture:** A new bound Gremlin mutation endpoint validates typed values and replaces the selected property; the detail pane emits typed updates, the browse store owns saving/error state, and a workspace refresh patches loaded results and graph data without re-running the query.

**Tech Stack:** Go 1.25, TinkerPop gremlin-go 3.8.1, Vue 3, Pinia, TypeScript, Vitest, Playwright, TinkerPop 3.7.4/3.8.1 integration servers.

**Spec:** `docs/superpowers/specs/2026-12-22-property-editing-design.md`

## Global Constraints

- No new dependencies; use the existing Vue/Pinia/CSS tokens and Go patterns.
- Never interpolate IDs, keys, or values into Gremlin scripts. IDs, key, and values are bindings; only validated traversal names and allowlisted cardinality tokens appear in script text.
- Supported editable kinds are String, Integer (`int`/`long`), Decimal (`double`), Boolean, Date, and UUID. `bigint`, `null`, and `other` stay read-only.
- Single-valued saves use `single`; multi-valued vertex saves use `set` or `list` with 1–100 values. Edge properties are single-valued only.
- Mutation errors keep the draft; successful saves refresh detail, loaded query results, graph nodes/edges, and browse pages without re-running the user's query.
- The built UI in `web/dist` is committed and refreshed after UI changes.
- Existing untracked files (`.DS_Store`, `dsh-project-manager/`) are not part of the work.

## Review Focus

- A deleted or missing element saved to: returns 404 and leaves an inline error, not a generic 502 or a refreshed stale selection.
- A save response arriving after selection change or reset: does not overwrite the newly selected detail or reset its saving state.
- SET duplicates and LIST ordering after multi-value save: returned detail reflects server deduplication/order.
- Quotes, backslashes, large integer text, and invalid dates/UUIDs: bindings keep values literal, 64-bit values do not pass through JSON numbers, and invalid input is rejected without mutation.
- Query membership after editing a filtered property: loaded values refresh without re-running the query, so membership remains until the user reruns it.

---

### Task 1: Backend typed property mutation

**Files:**
- Create: `internal/gremlin/mutation.go`
- Test: `internal/gremlin/mutation_test.go`

**Interfaces:**
- Produces:
  - `var ErrInvalidPropertyUpdate = errors.New("invalid property update")`
  - `const MaxPropertyValues = 100`
  - `type PropertyValue struct { Kind string \`json:"kind"\`; Value any \`json:"value"\` }`
  - `type PropertyUpdateRequest struct { Kind string \`json:"kind"\`; ID ID \`json:"id"\`; Key string \`json:"key"\`; Cardinality string \`json:"cardinality"\`; Values []PropertyValue \`json:"values"\` }`
  - `func (r *Reader) UpdateProperty(ctx context.Context, req PropertyUpdateRequest) (ElementDetail, error)`

- [ ] **Step 1: Write failing mutation tests** in `internal/gremlin/mutation_test.go` using `recordingSubmitter`:
  - `TestUpdatePropertyVertexSetScriptAndBindings`: request vertex `alice`, key `tags`, cardinality `set`, string values `gamma`/`delta`; assert first script is `g.V(v).properties(k).drop().iterate(); g.V(v).property(Cardinality.set,k,val0).property(Cardinality.set,k,val1).iterate()`, bindings are `v="alice"`, `k="tags"`, `val0="gamma"`, `val1="delta"`, timeout is `DefaultQueryTimeout`, and returned detail is refreshed via `Element`.
  - `TestUpdatePropertyVertexSingleScriptAndBindings`: one string value uses `Cardinality.single` and one `val0`.
  - `TestUpdatePropertyEdgeSingleScriptAndBindings`: edge `k1`, key `weight`, double value text `"7.5"` produces `g.E(e).property(k,val0).iterate()` and binding `val0` is `float64(7.5)`.
  - `TestUpdatePropertyMissingElement`: mutation and detail queries return empty; assert `errors.Is(err, ErrNotFound)`.
  - `TestUpdatePropertyRejectsInvalidRequests`: assert `errors.Is(err, ErrInvalidPropertyUpdate)` and no submit calls for blank key, bad element kind, bad cardinality, zero values, 101 values, edge with `set`/`list`, edge with two values, vertex `single` with two values, unsupported scalar kind, wrong JSON value Go type, out-of-range int, invalid date, and invalid UUID.
  - `TestParsePropertyValueMapsGremlinKinds`: string→`string`, int→`int32`, long→`int64`, double→`float64`, bool→`bool`, date→`time.Time`, uuid→`uuid.UUID`; reject `null`/`other` and malformed text.
  - Add a binding test with a string containing quotes and backslashes and a long integer above JS safe range, asserting the value stays a binding and the long is `int64`.

- [ ] **Step 2: Run tests and verify failure**

Run: `go test ./internal/gremlin -run 'Test(UpdateProperty|ParsePropertyValue)' -v`

Expected: FAIL because `PropertyUpdateRequest`, `ErrInvalidPropertyUpdate`, and `UpdateProperty` do not exist.

- [ ] **Step 3: Implement `internal/gremlin/mutation.go`**
  - Validate kind (`vertex`/`edge`), non-empty key (`strings.TrimSpace(req.Key) == ""` rejects), cardinality (`single`/`set`/`list`), values 1–100, and edge rules (`single` and exactly one value); wrap failures with `%w` and `ErrInvalidPropertyUpdate`.
  - `parsePropertyValue` requires string text for `string`, `int`, `long`, `double`, `date`, `uuid` and a `bool` for `bool`. Parse `int` with `strconv.ParseInt(..., 10, 32)` to `int32`, `long` to `int64`, `double` with `ParseFloat(..., 64)`, date with `time.Parse(time.RFC3339Nano, ...)`, UUID with `uuid.Parse`.
  - Build bindings with `idToGo(req.ID)` under `v` for vertex or `e` for edge, `k` for key, and `val0..valN-1` for parsed values.
  - Vertex script: `src.V(v).properties(k).drop().iterate(); ` then chained `.property(Cardinality.<cardinality>,k,valN)` calls ending `.iterate()`. Edge script: `src.E(e).property(k,val0).iterate()`.
  - Submit with `DefaultQueryTimeout` and maxResults 0, ignore results, then return `r.Element(ctx, ElementRequest{Kind: req.Kind, ID: req.ID})`.

- [ ] **Step 4: Run tests and verify pass**

Run: `go test ./internal/gremlin -run 'Test(UpdateProperty|ParsePropertyValue)' -v`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add internal/gremlin/mutation.go internal/gremlin/mutation_test.go
git commit -m "add typed property mutation core"
```

---

### Task 2: Property mutation HTTP endpoint

**Files:**
- Modify: `internal/server/api.go`
- Test: `internal/server/api_test.go`

**Interfaces:**
- Consumes: `gremlin.PropertyUpdateRequest`, `gremlin.ErrInvalidPropertyUpdate`, `gremlin.ErrNotFound`, `gremlin.ElementDetail`.
- Produces: `Backend.UpdateProperty(context.Context, gremlin.PropertyUpdateRequest) (gremlin.ElementDetail, error)` and `POST /api/connections/{id}/element/property`.

- [ ] **Step 1: Write failing API tests** in `internal/server/api_test.go`:
  - Extend `fakeBackend` with `updateReq gremlin.PropertyUpdateRequest`, `updateResult gremlin.ElementDetail`, `updateErr error`, `updateCalled bool` and an `UpdateProperty` method recording the request.
  - `TestUpdatePropertyForwardsRequestAndReturnsDetail`: connect, POST a vertex `alice`/`tags`/`set`/two string values; fake backend returns a detail with `name=Alicia`; assert 200, decoded detail, request fields preserved.
  - `TestUpdatePropertyMapsErrors`: backend error `ErrInvalidPropertyUpdate`→400, `ErrNotFound`→404, `errors.New("mutation boom")`→502 with body containing `mutation boom`.
  - Add `/api/connections/nope/element/property` to `TestUnknownConnectionIs404`.

- [ ] **Step 2: Run tests and verify failure**

Run: `go test ./internal/server -run 'TestUpdateProperty|TestUnknownConnection' -v`

Expected: FAIL because the route, handler, and backend method are missing.

- [ ] **Step 3: Implement endpoint in `internal/server/api.go`**
  - Add `UpdateProperty` to `Backend`; register `POST /api/connections/{id}/element/property`.
  - Handler decodes `gremlin.PropertyUpdateRequest`, calls the connection backend's `UpdateProperty`, maps `ErrInvalidPropertyUpdate`→400, `ErrNotFound`→404, other errors→502, and returns the detail as JSON on 200.

- [ ] **Step 4: Run tests and verify pass**

Run: `go test ./internal/server -run 'TestUpdateProperty|TestUnknownConnection' -v`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add internal/server/api.go internal/server/api_test.go
git commit -m "expose property mutation endpoint"
```

---

### Task 3: Frontend API types, client, and property draft helpers

**Files:**
- Modify: `web/src/api/types.ts`, `web/src/api/client.ts`, `web/src/api/client.test.ts`
- Create: `web/src/propertyEdit.ts`, `web/src/propertyEdit.test.ts`

**Interfaces:**
- Produces in `api/types.ts`:
  - `type EditableScalarKind = 'string' | 'int' | 'long' | 'double' | 'bool' | 'date' | 'uuid'`
  - `type PropertyCardinality = 'single' | 'set' | 'list'`
  - `type PropertyValueInput = { kind: EditableScalarKind; value: string | boolean }`
  - `type PropertyUpdateRequest = { kind: 'vertex' | 'edge'; id: GremlinID; key: string; cardinality: PropertyCardinality; values: PropertyValueInput[] }`
- Produces in `api/client.ts`: `export function updateProperty(connId: string, req: PropertyUpdateRequest): Promise<ElementDetail>` posting to `connPath(connId, 'element/property')`.
- Produces in `propertyEdit.ts`:
  - `type EditableType = 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'uuid'`
  - `type PropertyDraftValue = { type: EditableType; value: string; originalKind?: Scalar['kind'] }`
  - `draftFromScalar(scalar: Scalar | undefined): PropertyDraftValue | null`
  - `buildPropertyUpdate(kind: 'vertex' | 'edge', id: GremlinID, key: string, cardinality: PropertyCardinality, drafts: PropertyDraftValue[]): { request: PropertyUpdateRequest } | { error: string }`

- [ ] **Step 1: Write failing tests**
  - In `client.test.ts`: `updateProperty` POSTs the typed request to `/api/connections/c1/element/property`.
  - In `propertyEdit.test.ts`:
    - `draftFromScalar` maps string/int/long/double/bool/date/uuid to their editor types and input text, and returns `null` for `bigint`, `null`, `other`, and `undefined`.
    - `buildPropertyUpdate` preserves `int` as `int`, converts a non-integer draft to `long`, sends numeric text as strings, boolean as boolean, trims date/UUID, and uses `single`/`set`/`list` as supplied.
    - Validation errors: integer `"abc"`→`"Enter a whole number."`; decimal `"1.2.3"`→`"Enter a decimal number."`; vertex `single` with two drafts→`"Single cardinality requires one value."`; edge `set` or two drafts→`"Edges support one single-valued property value."`; 101 drafts→`"Enter between 1 and 100 values."`.

- [ ] **Step 2: Run tests and verify failure**

Run: `cd web && npm test -- --run src/api/client.test.ts src/propertyEdit.test.ts`

Expected: FAIL because `updateProperty`, the types, and `propertyEdit.ts` are missing.

- [ ] **Step 3: Implement the types, client function, and draft builder**
  - `draftFromScalar` maps int/long to `integer` with `originalKind`, double to `decimal`, bool to `boolean` with `"true"`/`"false"` text; unsupported kinds return `null`.
  - `buildPropertyUpdate` checks cardinality/edge rules, validates integer with `/^[+-]?\d+$/`, decimal with non-empty finite `Number(...)`, boolean text `true`/`false`, and non-empty date/UUID/string as applicable; date/UUID format validation remains server-side. Map editor type to scalar kind: integer→`originalKind === 'int' ? 'int' : 'long'`, decimal→`double`, boolean→`bool`.

- [ ] **Step 4: Run tests and verify pass**

Run: `cd web && npm test -- --run src/api/client.test.ts src/propertyEdit.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/api/types.ts web/src/api/client.ts web/src/api/client.test.ts web/src/propertyEdit.ts web/src/propertyEdit.test.ts
git commit -m "add typed property update client helpers"
```

---

### Task 4: Browse store property update state

**Files:**
- Modify: `web/src/stores/browse.ts`, `web/src/stores/browse.test.ts`

**Interfaces:**
- Consumes: `updateProperty` from `../api/client` (alias it to avoid colliding with the store action), `PropertyUpdateRequest`, `ElementDetail`.
- Produces: state `propertySaving: boolean`, `propertyError: string | null`; action `async updateProperty(connId: string, update: PropertyUpdateRequest): Promise<ElementDetail | null>`.

- [ ] **Step 1: Write failing tests** in `browse.test.ts` (add `updateProperty: vi.fn()` to the client mock):
  - `updateProperty replaces detail with the returned detail`: after selecting Alice, mock the API to resolve updated detail; assert call args, `store.detail`, cleared `propertyError`, and `propertySaving=false`.
  - `updateProperty exposes server errors and keeps detail`: reject with `new Error('bad value')`; assert returned `null`, `propertyError === 'bad value'`, detail unchanged, `propertySaving=false`.
  - `updateProperty ignores a stale response after resetSelection`: pending promise, call update, reset, resolve; assert detail remains null and saving false.
  - `updateProperty ignores a stale response after selection change`: pending save for Alice, select Bob, resolve Alice response; assert Bob detail remains.

- [ ] **Step 2: Run tests and verify failure**

Run: `cd web && npm test -- --run src/stores/browse.test.ts`

Expected: FAIL because the action/state are missing.

- [ ] **Step 3: Implement in `browse.ts`**
  - Add state fields and clear `propertyError`/`propertySaving` in `resetSelection`, `selectElement`, `navigateHistory`, and `reset` so a new selection never inherits the previous save state.
  - Capture `selectionSeq`; set saving true and error null; call the aliased API; only apply detail if the sequence is unchanged; on error only store `propertyError` when the sequence is unchanged; in `finally` only clear saving for the current sequence. Return the detail or `null`.

- [ ] **Step 4: Run tests and verify pass**

Run: `cd web && npm test -- --run src/stores/browse.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/browse.ts web/src/stores/browse.test.ts
git commit -m "add property update state to browse store"
```

---

### Task 5: Refresh query results, graph data, and browse pages

**Files:**
- Create: `web/src/elementPatch.ts`, `web/src/elementPatch.test.ts`
- Modify: `web/src/stores/graph.ts`, `web/src/stores/graph.test.ts`, `web/src/stores/workspace.ts`, `web/src/stores/workspace.test.ts`

**Interfaces:**
- Consumes: `ElementDetail`, `Value`, `Vertex`, `Edge`, `idKey`, existing graph/query/browse stores.
- Produces:
  - `export function patchElementValue(value: Value, detail: ElementDetail): Value`
  - graph action `applyDetail(detail: ElementDetail): void`
  - workspace action `async propertyUpdated(connId: string, detail: ElementDetail): Promise<void>`

- [ ] **Step 1: Write failing tests**
  - `elementPatch.test.ts`: top-level matching vertex/edge gets updated label/props; nested map/list/path values are patched; non-matching values remain unchanged; scalar/property values remain intact.
  - `graph.test.ts`: seed a graph with Alice/Bob/k1; `applyDetail` for a vertex detail with renamed Alice, updated incident edge weight, and updated Bob props mutates existing objects in place without replacing `store.nodes`/`store.edges`; edge detail updates the existing edge props and endpoint nodes; unknown ids are no-ops.
  - `workspace.test.ts`: after a graphable query, `propertyUpdated` patches `query.result.results` and graph node props while `runQuery`/`fetchSubgraph` call counts stay unchanged; in browse mode it calls `fetchElements` again with current offset/search, patches the graph from detail, and does not call `fetchSubgraph` again.

- [ ] **Step 2: Run tests and verify failure**

Run: `cd web && npm test -- --run src/elementPatch.test.ts src/stores/graph.test.ts src/stores/workspace.test.ts`

Expected: FAIL because the helper/actions are missing.

- [ ] **Step 3: Implement refresh path**
  - `patchElementValue`: when a vertex/edge value matches detail's kind and typed ID, return a copy with refreshed label/props; otherwise recursively patch `props`, `entries` (key/value), `items`, and `propValue` without mutating the input.
  - `graph.applyDetail`: collect updated vertices/edges from vertex detail (vertex, out/in edges, other vertices) or edge detail (edge, outV/inV); find existing nodes/edges by `idKey` and assign `label`/`props` in place. Do not replace arrays.
  - `workspace.propertyUpdated`: apply graph detail; for query source replace `query.result` with patched results via `patchElementValue`; for browse source `await useBrowseStore().loadPage(connId)`.

- [ ] **Step 4: Run tests and verify pass**

Run: `cd web && npm test -- --run src/elementPatch.test.ts src/stores/graph.test.ts src/stores/workspace.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/elementPatch.ts web/src/elementPatch.test.ts web/src/stores/graph.ts web/src/stores/graph.test.ts web/src/stores/workspace.ts web/src/stores/workspace.test.ts
git commit -m "refresh loaded views after property edits"
```

---

### Task 6: Detail pane editor and ResultArea wiring

**Files:**
- Modify: `web/src/components/ElementDetail.vue`, `web/src/components/ElementDetail.test.ts`, `web/src/components/ResultArea.vue`, `web/src/components/ResultArea.test.ts`

**Interfaces:**
- Consumes: `draftFromScalar`, `buildPropertyUpdate`, `PropertyDraftValue`, `PropertyUpdateRequest`, browse store `updateProperty`, workspace `propertyUpdated`.
- Produces:
  - `ElementDetail` props `{ detail: ElementDetail | null; loading: boolean; saving?: boolean; error?: string | null }`
  - `ElementDetail` emit `update-property(payload: PropertyUpdateRequest)`
  - `ResultArea` handler that calls `browse.updateProperty(connId, update)` then `workspace.propertyUpdated(connId, detail)` only on a non-null result.

- [ ] **Step 1: Write failing component tests**
  - In `ElementDetail.test.ts`:
    - clicking Edit on a single string property reveals type/value/Save/Cancel and submits `{kind:'vertex', id:alice.id, key:'name', cardinality:'single', values:[{kind:'string', value:'Alicia'}]}`.
    - changing an `int` property to value `"32"` keeps `{kind:'int', value:'32'}`; changing a non-integer type to Integer sends `{kind:'long', value:'32'}`.
    - multi-valued `tags` shows two value editors and Set/List radios; choosing List and changing a value emits cardinality `list` with both values.
    - invalid integer shows `"Enter a whole number."` and emits nothing; an `error` prop renders `role="alert"` and keeps the editor open; `saving=true` disables Save/Cancel and labels Save `Saving…`; a new detail prop closes the editor.
    - unsupported scalar kind has no Edit button; edge properties submit cardinality `single`.
  - In `ResultArea.test.ts` (add `updateProperty: vi.fn()` to the client mock): select Alice in browse table, edit name to Alicia, mock the API returning updated detail; assert API args, detail shows Alicia, and browse page reloads via `fetchElements`; a rejected update shows the inline error and leaves the editor open.

- [ ] **Step 2: Run tests and verify failure**

Run: `cd web && npm test -- --run src/components/ElementDetail.test.ts src/components/ResultArea.test.ts`

Expected: FAIL because the editor/events/wiring are missing.

- [ ] **Step 3: Implement editor and wiring**
  - `ElementDetail.vue`: add local state for one active property (`editingKey`, `editingCardinality`, `editingValues`, `localError`), computed `editError = localError || error`, watchers to reset on detail changes, and functions `startEdit`/`cancelEdit`/`submitEdit` using `draftFromScalar` and `buildPropertyUpdate`. Multi-valued rows default to Set, show Set/List radios and per-value type/input rows; boolean uses true/false select, string uses textarea, other types use text inputs. Keep `ValueView` for display mode. Replace the read-only footer with “Changes apply immediately. Property edits cannot be undone.” Add scoped token-based styles for the editor.
  - `ResultArea.vue`: import `PropertyUpdateRequest`, add `onUpdateProperty(update)` that checks `connId`, awaits `browse.updateProperty`, and on success awaits `workspace.propertyUpdated(connId, detail)`. Pass `:saving="browse.propertySaving"` and `:error="browse.propertyError"` to `ElementDetail` and bind `@update-property`.

- [ ] **Step 4: Run tests and verify pass**

Run: `cd web && npm test -- --run src/components/ElementDetail.test.ts src/components/ResultArea.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/ElementDetail.vue web/src/components/ElementDetail.test.ts web/src/components/ResultArea.vue web/src/components/ResultArea.test.ts
git commit -m "add property editor to element detail pane"
```

---

### Task 7: Integration coverage, docs, build, and browser verification

**Files:**
- Modify: `internal/integration/integration_test.go`, `README.md`, `web/e2e/workspace.spec.ts`
- Rebuild and commit: `web/dist` (generated by `make web`)

**Interfaces:**
- Consumes: `Reader.UpdateProperty`, the HTTP endpoint, the UI selectors from Task 6 (`Edit <key>`, type/value controls, Save/Cancel).

- [ ] **Step 1: Add integration test `TestUpdateProperty`** in `integration_test.go` using `forEachServer`. Create unique probe vertices/edge with `conn.Query` and clean them up with `t.Cleanup`. Assert:
  - single-valued vertex change `name` String→String and type change `age` int→double `32.5` return updated detail kinds/values.
  - SET update to `["gamma","gamma","delta"]` returns deduplicated `gamma`/`delta`; LIST update to `["first","second"]` preserves order.
  - edge `weight` single change returns the new double.
  - missing vertex returns `ErrNotFound`.
  - invalid cardinality returns `ErrInvalidPropertyUpdate`.

- [ ] **Step 2: Run Go integration tests against both servers**

Run: `go test -count=1 -tags integration ./internal/integration/...`

Expected: PASS for 3.7.4 and 3.8.1.

- [ ] **Step 3: Add browser test** in `web/e2e/workspace.spec.ts`: create a probe vertex via the query editor, load it with a query, select its table row, edit `name` from `Editable` to `Edited` via the detail editor, assert the detail and table show `Edited`, and clean up the probe vertex in a `finally` block. Keep existing tests passing.

- [ ] **Step 4: Update README**
  - Add detail-pane property editing to Features (type/value, String/Integer/Decimal/Boolean/Date/UUID, multi-valued vertex SET/LIST).
  - Replace the “Browse screens are view-only” limitation with a note that property edits apply immediately, cannot be undone, do not change labels/IDs/keys, and do not re-run the current query.

- [ ] **Step 5: Run full verification and build**

Run:
```bash
go test ./...
go vet ./...
cd web && npm test -- --run
cd .. && make web
go test -count=1 -tags integration ./internal/integration/...
make e2e
```

Expected: all tests/build/e2e pass; `web/dist` contains refreshed assets.

- [ ] **Step 6: Browser check and commit**
  - Manually verify editing a single property and a multi-valued property in light and dark themes, including error display for an invalid value.
  - Commit source, README, e2e, and rebuilt `web/dist` assets together:

```bash
git add README.md internal/integration/integration_test.go web/e2e/workspace.spec.ts web/dist
git commit -m "document and verify property editing"
```
