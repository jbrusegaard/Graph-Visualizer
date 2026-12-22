# Fix Audit Findings 1–5 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the five "Must fix" findings from the repository audit: console map results, failed browse requests, sampled search, reload connection leaks, and canceled console queries.

**Architecture:** Keep the existing Go server and Vue/Pinia stores. Make focused fixes in the result flattener, browse store, Gremlin search query, browser unload handling, and console-query connection lifecycle. No new dependencies or frameworks.

**Tech Stack:** Go 1.25, gremlin-go v3.8.1, Vue 3, Pinia, TypeScript, Vitest, Playwright.

**Spec:** Findings 1–5 in the audit report delivered on 2026-12-21. The exact requirements are restated in the tasks below.

## Global Constraints

- Fix only findings 1–5. Do not change findings 6–16.
- Do not add production dependencies.
- Follow TDD: write the failing regression test, run it and observe the expected failure, then write the minimal fix and rerun tests.
- Keep the existing API response shapes unless a task explicitly changes behavior.
- Preserve one browser connection profile per server entry. Keep `connEntry.cfg` because Task 5 needs it to open an isolated query backend.
- Use `GOCACHE=/tmp/gremlin-viewer-gocache` for Go commands if the default build cache is not writable.
- Run the full Go and frontend suites before the final commit. The worktree already has `web/node_modules` linked from the main checkout.

## Review Focus

- Console map results with non-scalar keys (vertices, edges, tokens) must remain visible, and scalar keys with the same text but different types must not collide.
- Browse requests that fail must not leave old rows labeled as a new page or search, and must not advance the offset.
- Search must cover property keys that do not appear in the first 1,000 sampled elements.
- Reloading or closing the page must tell the backend to close the active Gremlin connection.
- A canceled `/query` request must stop submitting new work, close the dedicated query connection, and unblock its collector goroutine.

---

### Task 1: Preserve map data in the console table

**Files:**
- Modify: `web/src/consoleResult.ts`
- Modify: `web/src/consoleResult.test.ts`
- Modify if needed: `web/src/components/QueryResultTable.test.ts`

**Interfaces:**
- Consumes: `flattenResults(results: Value[]): ConsoleTable` from `web/src/consoleResult.ts`.
- Produces: the same `ConsoleTable` shape `{ columns: string[]; rows: Value[][] }`.

- [ ] **Step 1: Write failing tests**
  - A map keyed by a vertex must fall back to one `value` column whose cell is the whole map, so the map is not blank.
  - A map with scalar keys `long: 1` and `string: "1"` must produce two distinct columns, e.g. `1 (long)` and `1 (string)`, and each row must read its own value by typed key.
  - An empty map must also use the `value` fallback rather than producing no columns.

```ts
const vertexKey: Value = { type: 'vertex', id: { type: 'string', value: 'alice' }, label: 'person', props: {} }
const keyedByVertex: Value = { type: 'map', entries: [{ key: vertexKey, value: s('long', '2') }] }
expect(flattenResults([keyedByVertex]).columns).toEqual(['value'])

const collision: Value = { type: 'map', entries: [
  { key: s('long', '1'), value: s('string', 'numeric') },
  { key: s('string', '1'), value: s('string', 'text') },
] }
const table = flattenResults([collision])
expect(table.columns).toHaveLength(2)
expect(table.rows[0].map((cell) => cell.scalar?.value)).toEqual(['numeric', 'text'])
```

- [ ] **Step 2: Run the focused test and verify RED**
  - Run: `cd web && npm test -- --run src/consoleResult.test.ts`
  - Expected: the new tests fail because vertex-key maps return no columns and colliding scalar keys collapse into one column.

- [ ] **Step 3: Implement the fix**
  - Identify a scalar map key by both `kind` and string value. Use that typed identity internally.
  - If any map entry key is not a scalar, or the map set has no scalar columns, return a single `value` column with each whole map as the cell.
  - When scalar key labels collide across kinds, disambiguate headers with the kind, e.g. `1 (long)` and `1 (string)`, while keeping column lookup by typed identity.
  - Preserve the existing preferred ordering (`key`, `value`, `id`, `label`) for non-colliding scalar keys.

- [ ] **Step 4: Run the focused test and the full frontend suite**
  - Run: `cd web && npm test -- --run src/consoleResult.test.ts`
  - Run: `cd web && npm test -- --run`
  - Expected: all tests pass with no new warnings.

- [ ] **Step 5: Commit**

```bash
git add web/src/consoleResult.ts web/src/consoleResult.test.ts web/src/components/QueryResultTable.test.ts
git commit -m "fix: preserve map data in console table"
```

### Task 2: Keep browse state consistent when requests fail

**Files:**
- Modify: `web/src/stores/browse.ts`
- Modify: `web/src/stores/browse.test.ts`

**Interfaces:**
- Consumes: `loadPage(connId: string, offset?: number)` and `applySearch(connId: string, text: string)` on the browse store.
- Produces: failed loads leave the previous `offset`, `search`, `elements`, and `hasMore` intact and set `error`.

- [ ] **Step 1: Write failing tests**
  - Load page 1 successfully, then reject a `loadPage('c1', 2)` call. Assert `offset` is still `0`, the page-1 elements and `hasMore` remain, `error` is the failure message, and `loading` is false.
  - Load a successful non-zero page with a non-empty search state, then reject `applySearch`. Assert the old `search`, `offset`, `elements`, and `hasMore` remain.

```ts
vi.mocked(client.fetchElements)
  .mockResolvedValueOnce({ elements: [vertexValue(alice), vertexValue(bob)], hasMore: true })
  .mockRejectedValueOnce(new Error('next boom'))
const store = useBrowseStore()
store.limit = 2
await store.selectLabel('c1', 'vertex', 'gvperson')
await store.loadPage('c1', 2)
expect(store.offset).toBe(0)
expect(store.elements.map((e) => e.id?.value)).toEqual(['alice', 'bob'])
expect(store.hasMore).toBe(true)
expect(store.error).toBe('next boom')
```

- [ ] **Step 2: Run the focused test and verify RED**
  - Run: `cd web && npm test -- --run src/stores/browse.test.ts`
  - Expected: the failed Next advances `offset` to 2 and the failed search changes `search`, so the new assertions fail.

- [ ] **Step 3: Implement the fix**
  - Compute the requested offset and search without assigning them to store state before the fetch.
  - On success only, assign `offset`, `search`, `elements`, and `hasMore`.
  - On failure, set `error` and leave the previous page/search state intact so Next can retry the same page.
  - Let `applySearch` delegate to `loadPage(connId, 0, trimmedSearch)`; keep existing stale-request sequence checks.

- [ ] **Step 4: Run focused and full frontend tests**
  - Run: `cd web && npm test -- --run src/stores/browse.test.ts`
  - Run: `cd web && npm test -- --run`
  - Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/browse.ts web/src/stores/browse.test.ts
git commit -m "fix: keep browse state on failed requests"
```

### Task 3: Search every property value without sampling keys

**Files:**
- Modify: `internal/gremlin/queries.go`
- Modify: `internal/gremlin/client.go`
- Modify: `internal/gremlin/queries_test.go`

**Interfaces:**
- Consumes: `Reader.Elements(ctx, ElementsRequest)`.
- Produces: search filters directly on all property values and never submits a separate property-key discovery query.

- [ ] **Step 1: Write a failing test**
  - Replace the sampled-key search test with one that records the submit calls and returns vertex rows on the element query.
  - Assert there is exactly one submit call, its script contains `values().asString().is(TextP.containing(s))` inside the `.or(...)`, its bindings contain `s` and no `k0`/`k1`, and no submit is made for `properties().key()`.

```ts
const calls := sub.allCalls()
expect(calls).toHaveLength(1)
expect(calls[0].script).toContain('values().asString().is(TextP.containing(s))')
expect(calls[0].bindings["s"]).toBe("Ali")
expect(calls[0].bindings).not.toHaveProperty("k0")
```

- [ ] **Step 2: Run the focused Go test and verify RED**
  - Run: `GOCACHE=/tmp/gremlin-viewer-gocache go test ./internal/gremlin -run 'TestReaderElements.*Search' -count=1 -v`
  - Expected: the new test fails because the old code first runs the property-key sample query and uses generated `k0` bindings.

- [ ] **Step 3: Implement the fix**
  - In `Elements`, when `req.Search != ""`, append `.or(hasId(TextP.containing(s)), values().asString().is(TextP.containing(s)))` and bind `"s": req.Search`.
  - Delete `searchOr`, `propertyKeys`, `setKeys`, the reader key cache fields and mutex, and the `setKeys` calls in `Schema`. Remove the now-unused `sync` import from `client.go`.
  - Keep schema property-key discovery unchanged; it still feeds autocomplete.

- [ ] **Step 4: Run focused and full Go tests**
  - Run: `GOCACHE=/tmp/gremlin-viewer-gocache go test ./internal/gremlin -run 'TestReaderElements.*Search' -count=1 -v`
  - Run: `GOCACHE=/tmp/gremlin-viewer-gocache go test ./...`
  - Expected: all Go tests pass.

- [ ] **Step 5: Commit**

```bash
git add internal/gremlin/queries.go internal/gremlin/client.go internal/gremlin/queries_test.go
git commit -m "fix: search all property values without sampling keys"
```

### Task 4: Close the backend connection when the page is hidden

**Files:**
- Modify: `web/src/api/client.ts`
- Modify: `web/src/api/client.test.ts`
- Modify: `web/src/App.vue`
- Create: `web/src/App.test.ts`

**Interfaces:**
- Produces: `closeConnectionOnUnload(connId: string): void` in `web/src/api/client.ts`, which posts to `/api/connections/{id}/close` using `navigator.sendBeacon` when available and `fetch(..., { method: 'POST', keepalive: true })` otherwise.
- `App.vue` registers a `pagehide` listener that calls it for `connections.activeId` and removes the listener on unmount.

- [ ] **Step 1: Write failing tests**
  - In `client.test.ts`, stub `navigator.sendBeacon`, call `closeConnectionOnUnload('c1')`, and assert it was called with `/api/connections/c1/close`.
  - Add an `App.test.ts` test that stubs the child components and API client, sets `connections.activeId = 'c1'`, mounts `App`, dispatches `window.dispatchEvent(new Event('pagehide'))`, and asserts `closeConnectionOnUnload` was called with `'c1'`. Also verify unmounting removes the listener.

- [ ] **Step 2: Run the focused tests and verify RED**
  - Run: `cd web && npm test -- --run src/api/client.test.ts src/App.test.ts`
  - Expected: the tests fail because the helper and listener do not exist yet.

- [ ] **Step 3: Implement the fix**
  - Add `closeConnectionOnUnload` to `api/client.ts` using the existing `connPath` helper and `encodeURIComponent` inside it.
  - In `App.vue`, import `onBeforeUnmount`/`onMounted` and the helper. On `pagehide`, call it only when `connections.activeId` is set. Remove the listener on unmount.
  - Do not call `connections.disconnect()` from `pagehide`; the page is going away, and the beacon must not clear reactive state.

- [ ] **Step 4: Run focused and full frontend tests**
  - Run: `cd web && npm test -- --run src/api/client.test.ts src/App.test.ts`
  - Run: `cd web && npm test -- --run`
  - Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add web/src/api/client.ts web/src/api/client.test.ts web/src/App.vue web/src/App.test.ts
git commit -m "fix: close Gremlin connection on page hide"
```

### Task 5: Stop canceled console queries and isolate their backend

**Files:**
- Modify: `internal/gremlin/client.go`
- Modify: `internal/server/api.go`
- Modify: `internal/gremlin/client_test.go`
- Modify: `internal/server/api_test.go`

**Interfaces:**
- Consumes: `Server.dial`, `connEntry.cfg`, `gremlin.Client.Submit`.
- Produces: `Client.Submit` rejects an already-canceled context before calling the driver. `handleQuery` opens a dedicated backend with `s.dial(r.Context(), entry.cfg)`, runs the query on it, and closes it on return.

- [ ] **Step 1: Write failing tests**
  - In `client_test.go`, create a canceled context and a submitter that records calls. Call `Submit`; assert `errors.Is(err, context.Canceled)` and zero submitter calls.
  - In `api_test.go`, extend the fake backend with an optional query function. Add a test that starts a `/query` request with a cancellable context, waits until the query is blocked on `ctx.Done()`, cancels it, and asserts the query backend was closed and the handler returned. Also assert a normal `/query` triggers a second `s.dial` call using the original config.

```go
ctx, cancel := context.WithCancel(context.Background())
cancel()
c := newClientWithSubmitter("g", func(string, gremlingo.RequestOptions) (resultStream, error) {
  t.Fatal("submitter should not be called")
  return nil, nil
}, func() {})
_, err := c.Submit(ctx, "g.V()", nil, time.Second, 0)
if !errors.Is(err, context.Canceled) { t.Fatalf("err = %v", err) }
```

- [ ] **Step 2: Run the focused Go tests and verify RED**
  - Run: `GOCACHE=/tmp/gremlin-viewer-gocache go test ./internal/gremlin ./internal/server -run 'TestSubmitRejectsCanceledContext|TestQueryUsesDedicatedBackendAndClosesOnCancel' -count=1 -v`
  - Expected: `Submit` still calls the submitter, and `/query` still reuses the connection backend instead of dialing and closing a dedicated one.

- [ ] **Step 3: Implement the fix**
  - At the top of `Client.Submit`, check `ctx.Err()` and return it before building/sending a request.
  - In `handleQuery`, after decoding/validating/normalizing the request, call `s.dial(r.Context(), entry.cfg)` for this query. Return 502 on dial failure. `defer queryBackend.Close()`. Call `queryBackend.Query(r.Context(), req)` instead of `entry.backend.Query`.
  - Keep `connEntry.cfg` and the main `entry.backend` for schema/browse requests. Do not close the main backend from `handleQuery`.
  - Note: gremlin-go has no per-query cancel. Closing the dedicated query backend on handler return is the cancellation mechanism; it closes the WebSocket, releases result sets, and unblocks the collector goroutine.

- [ ] **Step 4: Run focused, full, and race Go tests**
  - Run: `GOCACHE=/tmp/gremlin-viewer-gocache go test ./internal/gremlin ./internal/server -run 'TestSubmitRejectsCanceledContext|TestQueryUsesDedicatedBackendAndClosesOnCancel' -count=1 -v`
  - Run: `GOCACHE=/tmp/gremlin-viewer-gocache go test ./...`
  - Run: `GOCACHE=/tmp/gremlin-viewer-gocache go test -race ./internal/gremlin ./internal/server`
  - Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add internal/gremlin/client.go internal/gremlin/client_test.go internal/server/api.go internal/server/api_test.go
git commit -m "fix: isolate and cancel console query backends"
```

### Final verification

- [ ] Run `GOCACHE=/tmp/gremlin-viewer-gocache go test ./...`.
- [ ] Run `GOCACHE=/tmp/gremlin-viewer-gocache go vet ./...`.
- [ ] Run `cd web && npm test -- --run`.
- [ ] Run `cd web && npm run build`.
- [ ] Check `git status --short` is clean.
