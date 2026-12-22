# Token usage dashboard design

## Intent

Give the DSH user a local, at-a-glance view of how many tokens their sessions have used and which model they use most. The plugin should make existing history useful immediately, update as new replies land, and let the user move from lifetime totals down to a month, a week, and a day.

## Goals

- Add a **Token usage** entry to the left sidebar that opens a full main panel.
- Compute usage from DSH's durable session logs across all workspaces, including subagent sessions, without creating a second usage ledger.
- Show a default **Lifetime** dashboard with total tokens, input/output/cached breakdown, the most-used model, and a month-by-month chart.
- Provide **Lifetime**, **Monthly**, **Weekly**, and **Daily** views, each with totals and model usage scoped to that period.
- Let the user drill down by clicking a month bar, a week shortcut, or a day bar. Provide previous/next navigation for months, weeks, and days.
- Bucket dates in the browser's local timezone. Weeks start on Monday.
- Use DSH theme tokens so the panel reads correctly in light and dark themes, and keep it usable at narrower panel widths.

## Non-goals

- Dollar cost or pricing estimates. DSH does not log prices.
- Budgets, alerts, exports, CSV downloads, or deleting/editing usage history.
- Capturing events outside DSH's session logs or tracking requests that carry no usage record.
- Adding a database, external service, build step, or runtime dependency.

## Anti-goals

- Double-counting events inherited from a parent session.
- Failing the whole dashboard because one session cannot be read.
- Replacing or overlaying DSH's shell, or rendering the dashboard in an iframe.
- Importing Harness client packages or using literal colors in the client UI.

## Constraints

- Target DSH `0.3.0-rc.4`; use the bundle/plugin API already used by the local Project manager plugin.
- Host registers an owner-authenticated `GET /api/token-usage/snapshot` route through `ctx.webServer`.
- Client registers through `sidebar.panellist` and `main`, and uses only `require('react')` plus theme tokens.
- Read usage through `ctx.sessionQuery`; do not write to session logs.

## Approaches considered

1. **Separate persistent usage ledger** — listen to live replies and store usage in a plugin file. This survives log deletion, but misses history before installation and creates a second source of truth that can drift. Rejected.
2. **Host aggregates into UTC buckets** — return compact month/day/hour totals. This keeps the payload small, but daily boundaries would be wrong for users outside UTC. Rejected.
3. **Read durable logs, return usage records, bucket on the client** — chosen. It works retroactively, follows the session log as the source of truth, needs no new storage, and lets the browser apply its local timezone. Current volume is small (about 1,500 usage-bearing replies across 44 sessions), so returning one record per reply is practical.

## Chosen design

### Host

- The host scans `ctx.sessionQuery.listSessions()` and reads each session with `readSession(sessionId)`.
- For each session it optionally reads the latest title with `readTitle(sessionId)` and uses that as display metadata; missing titles fall back to the working directory basename or short session id on the client.
- It extracts each `assistant/message` event whose `seq` is at least the snapshot's `inheritedEventCount` and whose `usage` is present.
- A record contains the event time, provider, model, token components, and session metadata (id, title, cwd, origin).
- If a session cannot be read, it is skipped and counted in `skippedSessions`; the rest of the snapshot still succeeds.
- The route returns `{ ok, generatedAt, records, sessionsScanned, sessionsWithUsage, skippedSessions }` with `cache-control: no-store`. Non-owner peers receive `403`, and methods other than `GET` receive `405`.

### Token rules

- Use the provider-reported `totalTokens` when it is a finite non-negative number.
- Otherwise sum `inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens`, treating invalid or missing components as zero.
- `reasoningTokens` is shown as context but is not added to the total because providers report it within output.
- Only replies carrying a usage record count toward totals, reply counts, and model ranking. A model's rank is by total tokens; ties break by reply count, then model name.

### Client views

- **Lifetime** is the default. It shows all-time totals, the most-used model, a token breakdown, and stacked monthly bars from the first usage month through the current month.
- **Monthly** shows the selected month's totals, daily stacked bars, and week shortcuts. Clicking a day bar opens Daily; clicking a week shortcut opens Weekly.
- **Weekly** shows the selected Monday–Sunday week's totals and seven daily bars. Clicking a day bar opens Daily.
- **Daily** shows the selected day's totals, model breakdown, and sessions that used tokens on that day, sorted by tokens. A session row can open the session through the workspace service.
- Each period view shows its own totals and most-used model. Previous/next controls move by month, week, or day; next is disabled at the current period.
- Clicking a month bar in Lifetime opens Monthly for that month.

### Client states and styling

- Initial loading shows a progress indicator and loading text. A failed initial load shows an error state with retry.
- A failed refresh keeps the last snapshot visible and shows a warning with retry.
- A successful empty snapshot shows an empty state explaining that usage appears after DSH records a reply with provider usage.
- The panel polls for fresh data while mounted and offers a manual refresh. Poll timers are cleaned up on unmount.
- Styling uses only `--dsw-alias-*` tokens, `color-mix`, `currentColor`, and transparent. It includes visible focus styles, tab semantics, chart-bar labels for assistive technology, and reduced-motion handling.

## Acceptance

- The plugin installs as a bundle and shows its own icon, title, and description in DSH.
- A **Token usage** sidebar entry opens the dashboard in the main area.
- The snapshot route reads real persisted sessions and returns usage records; totals on the dashboard match a direct log calculation.
- Lifetime, Monthly, Weekly, and Daily views show period-scoped totals and model usage, and click-through/navigation work.
- Host unit tests cover extraction, token fallback, inherited-event exclusion, partial session failures, and route authorization.
- Client tests cover pure aggregation/date helpers, slot registration, rendering states, and self-containment rules.
- Live verification checks the installed plugin in the running GUI in light and dark themes, including the console for slot crashes.

## Remaining decisions for the builder

- Exact visual composition and copy, provided it follows the view behavior and theme-token constraints above.
- Poll interval and internal helper names, provided timers are cleaned up and helper behavior matches the rules above.
