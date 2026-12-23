# Token Usage Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a DSH plugin with a left-sidebar **Token usage** entry and a dashboard showing lifetime, monthly, weekly, and daily token usage plus the most-used model.

**Architecture:** The host reads durable session logs through `ctx.sessionQuery`, extracts provider-reported usage from `assistant/message` events, and serves flat records from an owner-authenticated route. The browser panel polls that route and buckets records in the local timezone for charts, totals, model ranking, and drilldowns. No new storage is added.

**Tech Stack:** Plain ESM JavaScript for the DSH host plugin, browser-loaded React factory (`window.__ModuleLoader__`), Node's built-in `node:test` runner and `vm` for tests, inline CSS using DSH theme tokens.

**Spec:** `docs/superpowers/specs/2026-12-22-token-usage-dashboard-design.md`

## Global Constraints

- Bundle id is `@local/dsh-token-usage`; patch row id is `token-usage`; target DSH `^0.3.0-rc.4`.
- Sidebar slot: `sidebar.panellist` with id `token-usage`, order `12`, label from locale key `panel.label`.
- Main slot: `main` with key `token-usage`, locale namespace `tokenUsage`, component receives `openSession` through slot inject.
- Host route: owner-authenticated `GET /api/token-usage/snapshot`, JSON only, `cache-control: no-store`.
- Client may `require('react')` only. No Harness client package imports, no literal hex/rgb/hsl colors, no iframe, no external fonts/images/scripts.
- Count only `assistant/message` events with `seq >= snapshot.inheritedEventCount` and a valid usage object.
- Total tokens: provider `totalTokens` when finite and non-negative; otherwise `input + output + cacheRead + cacheWrite`, treating invalid/missing components as zero. Reasoning tokens are never added to the total.
- Dates bucket with local calendar components; weeks start Monday; DST must not shift day keys.
- All timers and effects clean up on unmount. A failed refresh keeps the last successful snapshot visible.

## Review Focus

- A forked/rewound session repeats parent events — those inherited events must not inflate totals or model counts. Tested in Task 1 (`excludes inherited events below inheritedEventCount`).
- Usage may omit `totalTokens`, contain zero/negative/non-finite fields, or report reasoning tokens — totals and ranking must stay finite and not double-count reasoning. Tested in Tasks 1 and 2.
- One corrupt/unreadable session or a missing title must not blank the dashboard — partial snapshots report skipped sessions and missing titles. Tested in Task 1.
- Local midnight boundaries, Sunday dates, month lengths, and DST transitions must produce the right buckets and Monday-start weeks. Tested in Task 2.
- Empty history, initial failure, stale refresh failure, and non-owner requests must be handled explicitly. Tested in Tasks 1 and 3.

---

### Task 1: Host usage extraction and snapshot route

**Files:**
- Create: `dsh-token-usage/package.json`
- Create: `dsh-token-usage/cordis.patch.yml`
- Create: `dsh-token-usage/usage.js`
- Create: `dsh-token-usage/index.js`
- Create: `dsh-token-usage/test/host.test.mjs`

**Interfaces:**
- Consumes: `ctx.webServer.register(route)`, `ctx.sessionQuery.listSessions()`, `ctx.sessionQuery.readSession(id)`, `ctx.sessionQuery.readTitle(id)`, `ctx.effect(fn)`.
- Produces:
  - `usageTotal(usage) -> number`
  - `extractUsageRecords(snapshot, meta = {}) -> UsageRecord[]`, where `UsageRecord = { time, provider, model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, totalTokens, sessionId, sessionTitle, cwd, origin }`
  - `collectUsage(sessionQuery, logger) -> Promise<{ generatedAt, records, sessionsScanned, sessionsWithUsage, skippedSessions }>`
  - `apply(ctx, config)` registers `GET /api/token-usage/snapshot`.

- [ ] **Step 1: Write the failing host tests**

Create `dsh-token-usage/test/host.test.mjs` using `node:test` and `node:assert/strict`. Cover:
- `usageTotal({ inputTokens: 10, outputTokens: 5, totalTokens: 40, reasoningTokens: 99 }) === 40`.
- `usageTotal({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 7, cacheWriteTokens: 3, reasoningTokens: 99 }) === 25`.
- `usageTotal({ inputTokens: -2, outputTokens: 4, cacheReadTokens: 'bad', totalTokens: NaN }) === 4`.
- `extractUsageRecords` with `inheritedEventCount: 2`, events at seq 0 (valid inherited), seq 2 (valid own: time 20, provider `p1`, model `m1`, input 10, output 5, cacheRead 5, totalTokens 20), seq 3 (invalid usage), and seq 4 (user message) returns exactly one record: seq 2's values, session metadata (`sessionId: 's1'`, `sessionTitle: 'Hello'`, `cwd: '/work/demo'`, `origin: 'subagent'`), and no inherited event.
- `extractUsageRecords` with a missing model source returns provider/model `unknown` and `sessionTitle: null`.
- `collectUsage` over a fake `sessionQuery` with two sessions, where `readSession` for one throws, returns records from the healthy session, `sessionsScanned === 2`, `sessionsWithUsage === 1`, `skippedSessions === 1`, and a finite `generatedAt`.
- A fake `ctx` capturing `webServer.register` returns `403` for peer `{ principal: { kind: 'visitor' } }`, `405` for `POST` from an owner, and `200` with `cache-control: no-store` and the snapshot shape for `GET` from `{ principal: { kind: 'owner' } }`.

Run: `node --test dsh-token-usage/test/host.test.mjs`
Expected: FAIL because the plugin modules do not exist.

- [ ] **Step 2: Add bundle scaffold**

Create `package.json` with name `@local/dsh-token-usage`, version `1.0.0`, private, type module, exports for `.` (`./index.js`), `./client` (`./client.js`), `./locale/*.json`, `./icon` (`./icon.svg`), files list including all runtime/docs/icon files, `engines.dsh: "^0.3.0-rc.4"`, `dsh.bundle.patch: "./cordis.patch.yml"`, and `dsh.client` with `platform: "web"`, `immediately: true`, and inject entries for `@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-ui-layout`, `@deepseek-ai/dsh-client-ui-sidebar`, `@deepseek-ai/dsh-client-ui-workspace`.

Create `cordis.patch.yml`:
```yaml
- insert:
    - id: token-usage
      name: '@local/dsh-token-usage'
```

- [ ] **Step 3: Implement `usage.js`**

Export `usageTotal`, `extractUsageRecords`, and `collectUsage`.
- `usageTotal` checks `totalTokens` first, then sums the four additive components; every candidate must be a finite number >= 0, otherwise it contributes 0. Ignore `reasoningTokens`.
- `extractUsageRecords` walks `snapshot.events`, skips `event.seq < snapshot.inheritedEventCount` (treat missing offset as 0), keeps only `assistant/message` with an object `usage`, reads provider/model from `event.data.message.source`, defaults blank provider/model to `unknown`, uses `event.time` only when finite (otherwise skip), and attaches `sessionId`, `sessionTitle` from `meta.title ?? null`, `cwd` from `snapshot.session.cwd ?? null`, and `origin` from `snapshot.session.origin ?? 'root'`.
- `collectUsage` lists sessions, reads each snapshot and (best-effort) its title, catches per-session read errors into `skippedSessions` and logs a warning, sorts records by `time`, and returns the snapshot shape. Listing failure may reject so the route can return `500`.

- [ ] **Step 4: Implement `index.js` route**

`export const inject = ['webServer', 'sessionQuery']`. In `apply(ctx)`, register an exact route `/api/token-usage/snapshot` with `auth: 'required'`. Reject non-owner peers with `403` JSON `{ ok: false, error: 'Owner access is required.' }`, non-GET with `405` and `Allow: GET`, send `cache-control: no-store`, return `{ ok: true, ...snapshot }` on success, and `500` `{ ok: false, error: 'Could not read token usage.' }` if collection rejects. Log unexpected failures through `ctx.logger?.error?.`.

- [ ] **Step 5: Run host tests and commit**

Run: `node --test dsh-token-usage/test/host.test.mjs`
Expected: all tests PASS.

```bash
git add -- dsh-token-usage/package.json dsh-token-usage/cordis.patch.yml dsh-token-usage/usage.js dsh-token-usage/index.js dsh-token-usage/test/host.test.mjs
git commit -m "add token usage host snapshot"
```

---

### Task 2: Client usage and local-calendar helpers

**Files:**
- Create: `dsh-token-usage/client.js`
- Create: `dsh-token-usage/test/client.test.mjs`

**Interfaces:**
- Consumes: none at runtime except `require('react')` inside the module factory.
- Produces: `plugin.helpers` on the object returned by the module factory, with:
  - `usageTotal(record) -> number`
  - `aggregate(records) -> { totalTokens, inputTokens, outputTokens, cachedTokens, reasoningTokens, replies, sessions, models, topModel }`; model rows are `{ provider, model, label, tokens, inputTokens, outputTokens, cachedTokens, replies, share }` sorted by tokens desc, replies desc, label asc.
  - `localDayKey(ts) -> 'YYYY-MM-DD'`, `localMonthKey(ts) -> 'YYYY-MM'`, `localWeekKey(ts) -> 'YYYY-MM-DD'` (Monday start)
  - `parseDayKey(key) -> Date`, `parseMonthKey(key) -> Date`, `addDays(ts, n) -> number`, `addMonths(ts, n) -> number`, `daysInMonth(ts) -> number`
  - `monthSeries(records, nowTs) -> [{ key, label, stats }]`
  - `daySeries(records, monthKey) -> [{ key, day, weekday, stats }]`
  - `weekSeries(records, weekKey) -> [{ key, day, weekday, stats }]` (seven Monday–Sunday buckets)
  - `monthWeeks(records, monthKey) -> [{ key, label, stats }]` (Monday-start weeks intersecting the month; stats limited to days in that month)
  - `periodStats(records, view, selection) -> stats` for `view` in `lifetime|monthly|weekly|daily` and `selection = { month, week, day }`
  - `daySessions(records, dayKey) -> [{ sessionId, title, cwd, origin, tokens, replies, lastAt }]` sorted by tokens desc, then lastAt desc
  - `defaultSelection(nowTs) -> { month, week, day }`

- [ ] **Step 1: Write the failing helper tests**

Create `test/client.test.mjs` with the `loadPlugin` VM harness from the existing local plugin pattern. Assert:
- `usageTotal({ totalTokens: 30, inputTokens: 99 }) === 30`; `usageTotal({ inputTokens: 2, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 5, reasoningTokens: 99 }) === 14`; invalid fields yield finite non-negative totals.
- `aggregate` over records from two sessions and models ranks `model-a` above `model-b` when it has more total tokens, computes `share` (e.g. 80% for 80/100), counts replies and unique sessions, and ignores reasoning tokens in totals.
- `localDayKey(new Date(2026, 2, 8, 0, 30).getTime()) === '2026-03-08'`; `localWeekKey` of Sunday `2026-03-08` is `'2026-03-02'`; `addDays` from local `2026-03-07 12:00` plus 2 keeps local date `2026-03-09`; `daysInMonth` for February 2028 is 29.
- `monthSeries` fills zero-usage months between first and last/now months; `daySeries` has the calendar day count; `weekSeries` always has 7 buckets Monday→Sunday; `monthWeeks` totals equal the month total; `periodStats` for each view equals filtering records to that period.
- `daySessions` groups by session on the selected local day, includes title/cwd/origin, and sorts by tokens desc.
- `defaultSelection(nowTs)` returns keys matching the local month/week/day helpers.

Run: `node --test dsh-token-usage/test/client.test.mjs`
Expected: FAIL because `client.js` does not exist.

- [ ] **Step 2: Implement helpers and minimal module wrapper**

Create `client.js` registering `id: '@local/dsh-token-usage'` with `factory(require)`, defining the helpers above inside the factory, and returning `{ inject: ['slots', 'locale', 'uiWorkspace'], apply() {}, helpers }`. Use local Date components for keys and arithmetic (`new Date(y, m, d + n)`) rather than UTC methods. For `aggregate`, use provider + model as the model identity, compute `cachedTokens = cacheReadTokens + cacheWriteTokens`, and make totals finite. For series, filter records by local key, include zero buckets, and build labels with `Intl.DateTimeFormat`.

- [ ] **Step 3: Run helper tests and commit**

Run: `node --test dsh-token-usage/test/client.test.mjs`
Expected: all helper tests PASS.

```bash
git add -- dsh-token-usage/client.js dsh-token-usage/test/client.test.mjs
git commit -m "add token usage client aggregation helpers"
```

---

### Task 3: Dashboard UI, slots, metadata, icon, and docs

**Files:**
- Modify: `dsh-token-usage/client.js`
- Modify: `dsh-token-usage/test/client.test.mjs`
- Create: `dsh-token-usage/locale/en.json`
- Create: `dsh-token-usage/locale/zh.json`
- Create: `dsh-token-usage/icon.svg`
- Create: `dsh-token-usage/README.md`

**Interfaces:**
- Consumes: `props.t`, `props.openSession`, `fetch('/api/token-usage/snapshot', { credentials: 'same-origin' })`, theme tokens `--dsw-alias-*`.
- Produces: `TokenUsagePanel` React component registered on `main` and a `sidebar.panellist` icon registration with id `token-usage`.

Before implementing UI, load the `frontend-design` and `test-driven-development` skills, and read the dsh-doc `references/artwork.md` for icon requirements.

- [ ] **Step 1: Add failing UI/metadata tests**

Extend `test/client.test.mjs`:
- Package/export assertions: `pkg.name === '@local/dsh-token-usage'`, `pkg.engines.dsh === '^0.3.0-rc.4'`, exports for `./client`, `./icon`, `./locale/*.json`, patch/client manifest fields, and locales `en`/`zh` both containing `meta.title === 'Token usage'`/Chinese equivalent and a description over 40 characters.
- Icon assertions: `icon.svg` starts with `<svg`, has `viewBox="0 0 64 64"`, contains at least three distinct non-transparent fill/stroke colors, and is <= 256 KiB.
- Registration test with a fake `ctx`: `apply` registers locale namespace `tokenUsage`; `sidebar.panellist` registration has `id: 'token-usage'`, `order: 12`, label `'Token usage'`; `main` registration has `key: 'token-usage'`, locale `tokenUsage`, and `inject().openSession('session-1')` delegates to `uiWorkspace.openSession`.
- Render tests using a fake React hook harness that overrides hook index 0 (snapshot data), 1 (loading), 2 (refreshing), 3 (error), 4 (view), 5 (selection), and 6 (now ref). Assert:
  - loading snapshot renders root `.tu-panel` and loading copy;
  - error with no data renders `.tu-state-error` and retry button;
  - empty snapshot renders `.tu-state-empty` with no-data copy;
  - populated lifetime snapshot renders four range tabs, hero total matching the summed records, top-model card, and monthly bars;
  - daily view renders session rows with an open-session button;
  - failed refresh with existing data renders a warning banner and keeps the totals.
- Self-containment assertions: only `require('react')` appears; no `@deepseek-ai/dsh-client-ui-primitives`, no `/#[0-9a-fA-F]{3,8}\b/`, no `/\brgba?\(/`, has `var(--dsw-alias-bg-base)`, `var(--dsw-alias-brand-primary)`, `prefers-reduced-motion`, `:focus-visible`, `@container`, and `role: 'tablist'`/`'tab'`.

Run: `node --test dsh-token-usage/test/client.test.mjs`
Expected: new UI tests FAIL; helper tests still pass.

- [ ] **Step 2: Implement the panel**

In `client.js`:
- Register `en` and `zh` dictionaries via `ctx.locale.register('tokenUsage', ...)` and bind with `ctx.locale.bind('tokenUsage')`; keep fallbacks for other locales.
- Use a fixed hook order: `[data, setData]` (0), `[loading, setLoading]` (1), `[refreshing, setRefreshing]` (2), `[error, setError]` (3), `[view, setView]` (4), `[selection, setSelection]` (5), `useRef(Date.now())` (6), then one `useEffect` that fetches on mount and polls every 10 seconds with cleanup. Poll only while the panel is mounted; do not overlap requests.
- Fetch `/api/token-usage/snapshot` with same-origin credentials, require `ok === true` and an array `records`, set selection defaults on first data, keep old data on refresh failure, and clear stale errors on success.
- Render a full-height `.tu-panel` using theme tokens, responsive container queries, and `prefers-reduced-motion`. Header: title, short subtitle, refresh button, updated time / refreshing status. Range tabs: Lifetime, Monthly, Weekly, Daily with `role="tablist"`, `role="tab"`, `aria-selected`, and keyboard focus. Period navigator: label, previous/next buttons; hide for Lifetime; disable next at the current month/week/day.
- KPI area: hero total tokens (exact integer with separators and a compact hint), top-model card (provider/model label, share, replies), input/output/cached breakdown, replies/sessions meta. Use a stacked bar chart with legend for input/output/cached. Chart bars are buttons with accessible labels; Lifetime month bar click opens Monthly, Monthly/Weekly day bar click opens Daily. Monthly shows week shortcut buttons that open Weekly. Daily shows model rows and session rows from `daySessions`, with an **Open session** button calling `openSession(sessionId)`.
- Empty state copy: usage appears after DSH records a reply with provider usage. Error state has Retry. Refresh warning has Retry and keeps data visible.
- Register `main` and `sidebar.panellist` through `ctx.slots.inject`; inject `openSession` from `ctx.uiWorkspace.openSession`; use a custom gauge/bar-chart SVG glyph for the sidebar icon and empty state mark.
- Do not run side effects outside `apply`/component effects. Return cleanup from the polling effect.

- [ ] **Step 3: Add locale metadata, icon, and README**

- `locale/en.json`: `meta.title: "Token usage"`, description covering sidebar dashboard, lifetime/monthly/weekly/daily totals, most-used model, durable session logs, local timezone, and no cost estimates.
- `locale/zh.json`: Chinese title `"Token 用量"` and a matching description.
- `icon.svg`: original 64×64 dashboard/gauge mark using a small intentional palette; valid standalone SVG under 256 KiB.
- `README.md`: what it adds, data/token rules, views and drilldowns, route/storage (none added), requirements, and verification limits. Do not claim unverified behavior.

- [ ] **Step 4: Run client tests and syntax checks**

Run: `node --test dsh-token-usage/test/client.test.mjs && node --check dsh-token-usage/client.js && node --check dsh-token-usage/index.js && node --check dsh-token-usage/usage.js`
Expected: all tests PASS and syntax checks exit 0.

- [ ] **Step 5: Commit**

```bash
git add -- dsh-token-usage/client.js dsh-token-usage/test/client.test.mjs dsh-token-usage/locale/en.json dsh-token-usage/locale/zh.json dsh-token-usage/icon.svg dsh-token-usage/README.md
git commit -m "build token usage dashboard panel"
```

---

### Task 4: Install, verify live, review UX, and finish

**Files:**
- Modify: any plugin files needed for defects found during verification.
- Modify: tests for any fixed defects.

**Interfaces:**
- Consumes: `plugin_manager install_bundle` with absolute target `/Users/jbrusegaard/Documents/github/gremlin-viewer/dsh-token-usage`; `cordis_inspect` Client `Slots.listSubTree`; running GUI at `http://127.0.0.1:50597`.
- Produces: installed, active bundle and verification evidence.

- [ ] **Step 1: Run the full test suite and validate the bundle manifest**

Run: `node --test dsh-token-usage/test/host.test.mjs dsh-token-usage/test/client.test.mjs && node --check dsh-token-usage/index.js && node --check dsh-token-usage/client.js && node --check dsh-token-usage/usage.js`
Expected: all tests PASS, no syntax errors. Validate `package.json` parses and exports point to existing files.

- [ ] **Step 2: Install and confirm activation**

Call `plugin_manager` with `action: 'install_bundle'`, `target: '/Users/jbrusegaard/Documents/github/gremlin-viewer/dsh-token-usage'`. Read the result: only continue if `application` reports applied (or handle already-installed by recomposing via `set_plugin` on the row with `enabled: true`). Use `cordis_inspect` Config `listConfigs` filtered by name `@local/dsh-token-usage` to confirm the mounted row, and Client `Slots.listSubTree` with root `main` and root `sidebar.panellist` to confirm both registrations are live. Do not claim visual success from installation alone.

- [ ] **Step 3: Verify the live dashboard and totals**

Use the computer-use skill and the running GUI. Open **Token usage** in the left sidebar. Confirm the panel renders without blanking, check the browser console for `slot entry crashed` or plugin errors, and verify:
- Lifetime totals shown in the dashboard match a direct computation from persisted session logs (compare total tokens, reply count, and top model).
- Clicking a month opens Monthly; clicking a day opens Daily; clicking a week shortcut opens Weekly; previous/next controls change the period; Daily session rows show sessions and Open session works or fails visibly.
- Light and dark themes use readable token colors and focus outlines.
- Restore any state changed during testing.

If live browser control is unavailable, verify syntax, manifest, slot registration, and route via available inspection, and report the visual verification limit explicitly.

- [ ] **Step 4: Run the required UX review**

Dispatch one fresh subagent with the user's goal, plugin location, and the available running-UI evidence (screenshots/observations, not assumptions). Ask it to review discoverability, main flow, feedback states, and visual consistency, with verification limits stated. Apply substantiated issues within scope, add/adjust tests, and re-run verification.

- [ ] **Step 5: Commit fixes and report**

Commit any fixes with a focused message. In the final report include plugin path, what it does, tests run, install/activation status, live verification status (or limits), and the UX review outcome. Do not claim anything not directly verified.
