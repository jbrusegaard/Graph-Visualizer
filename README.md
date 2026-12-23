# gremlin-viewer

An open-source database viewer for Apache TinkerPop / Gremlin. Point one binary at a Gremlin
Server and browse what is actually stored in the graph — labels, elements, properties,
relationships — without writing throwaway traversals in Gremlin Console.

![Graph workspace in the light theme](docs/screenshots/graph.png)

## Features

- **Schema sidebar** — vertex and edge labels with counts (counts that time out show `—`). Clicking
  a label runs its query and loads a paged browse table for that label.
- **Element table** — sidebar label clicks load paged browse tables with search by ID or string
  property, plus a detail pane with every property value (multi-valued SET/LIST properties show all
  values), grouped outgoing and incoming edges, and neighbor chips. Long or multiline string values
  render as clamped previews with `Show more` / `Show less`, and as formatted blocks in the detail pane.
- **Detail-pane property editing** — click a vertex or edge to edit an existing property's value and
  type (String, Integer, Decimal, Boolean, Date, UUID). Multi-valued vertex properties can be edited
  together as SET or LIST. The inline editor shows the expected format with an example for each
  constrained type (for dates, RFC 3339 date-time) and offers quick-fill suggestions such as
  `Use today`, `Use now`, and `Generate` for UUIDs. Saves are validated and applied immediately, then
  refresh the detail pane and loaded table/graph data.
- **Navigation history** — detail-pane Back/Forward through clicked elements.
- **Graph canvas** — Cytoscape graph view seeded from the current result or browse page, with
  expand/collapse, drag/pin, three layouts, label legend, and selection synced with the table and
  detail pane. Vertex names stay hidden until hover or selection, and a `Labels` toggle shows them
  all. Vertices-only query results fetch the edges among the returned vertices.
- **Query workspace** — landing example chips, CodeMirror Gremlin editor with autocomplete and
  return-shape hints, Run (`Cmd/Ctrl+Enter`), History, Options for timeout and `maxResults`, a
  Graph | Table toggle, Raw JSON, truncation banner, and server error text. The query bar stays
  visible and editable in every view.
- **Single binary** — Go backend embeds the Vue UI; the API is loopback-only and guarded against
  foreign `Host`/`Origin` requests.

| Connect | Graph | Table |
|---|---|---|
| ![Connect](docs/screenshots/connection.png) | ![Graph](docs/screenshots/graph.png) | ![Table](docs/screenshots/table.png) |

The workspace also supports a dark reading mode:

![Graph workspace in the dark theme](docs/screenshots/graph-dark.png)

## Install

```sh
go install github.com/jbrusegaard/Graph-Visualizer/cmd/gremlin-viewer@latest
```

The built UI (`web/dist`) is committed so `go install` and `go build` embed a working UI without a
Node toolchain. Release binaries for macOS, Linux and Windows (amd64/arm64) are attached to GitHub
releases. When changing the UI, run `make web` and commit the refreshed `web/dist`.

## Usage

```sh
gremlin-viewer                               # serves http://127.0.0.1:8765/ and opens the browser
gremlin-viewer --url ws://localhost:8182/gremlin
gremlin-viewer --no-open --addr 127.0.0.1:9000
```

Flags:

| Flag | Default | Description |
|---|---|---|
| `--addr` | `127.0.0.1:8765` | Loopback address to listen on (`127.0.0.1`, `localhost` or `::1` only). |
| `--no-open` | `false` | Do not open the browser on start. |
| `--url` | | Prefill the connection form with a Gremlin server URL. |

Connection profiles (name, URL, username, traversal source, skip-TLS toggle) are saved in the
browser's localStorage; the password is kept in memory for the session only.

## Supported servers

Tested against **TinkerPop 3.7.4 and 3.8.1** Gremlin Server (TinkerGraph, GraphBinary). The viewer
talks WebSocket (`ws://` / `wss://`), supports basic auth and one traversal source per connection.

- Browse queries and query editor scripts are submitted as **scripts** (never client-built bytecode), so
  they are evaluated by the server's own version — this avoids the 3.7/3.8 `Iterate()`/`discard()`
  bytecode pairing trap. All user values (IDs, labels, search text, offsets) travel as bindings.
  In `/api/.../query` bindings, JSON integers are sent as Gremlin `Long` (`int64`) and fractional
  numbers as `Double` (`float64`), so numeric IDs match.
- Vertex property reads use `valueMap()`-style projections rather than `elementMap()`, because
  `elementMap()` on 3.8.1 silently collapses SET-cardinality properties to the last value.
- **Auth caveat:** with gremlin-go, a server that requires authentication but receives no credentials
  can close the result set without an error, which looks like an empty response. The connect probe
  (`g.inject(1)`) treats an empty probe result as a failure, but supply credentials for
  auth-protected servers.

## Limitations

- Property edits in the detail pane apply immediately and cannot be undone. They change existing
  property values/types only — not labels, IDs, or property keys. Single-valued rows save as `single`
  cardinality, multi-valued rows let you choose SET or LIST, and edits do not re-run the current
  query (result membership stays as-is until you run it again).
- The **query editor executes arbitrary Gremlin** — mutations apply immediately and cannot be undone.
  `maxResults` only limits what is displayed; it never rewrites your script and does not limit what
  the server computes. Use `timeoutMs` (default 30000) as the server-side guard.
- Search is a case-sensitive substring match over the selected label's string property values (and
  the string form of numeric values) plus the string form of the element ID. No regex.
- Exact label counts scan the graph; they are bounded by a 10s timeout and shown as `—` when they
  time out.
- The graph canvas caps rendered nodes at 500 and shows a warning when it clips.

## Development

Prerequisites: Go 1.25+, Node 24, Docker (for integration and e2e tests).

```sh
make test       # Go unit tests + Vitest
make test-int   # TinkerPop 3.7.4 + 3.8.1 integration tests (docker compose)
make e2e        # build binary, seed fixture graph, run Playwright
make build      # web build + Go binary at bin/gremlin-viewer
make vet
```

Playwright needs a browser once: `cd web && npx playwright install chromium`.

Integration servers: `gremlin-374` on `127.0.0.1:18182` and `gremlin-381` on `127.0.0.1:18183`
(`docker compose -f docker-compose.test.yml up -d`). The e2e suite runs against the seeded 3.7.4
fixture.

Layout: `cmd/gremlin-viewer` (entrypoint), `internal/gremlin` (driver wrapper, normalizer, browse
queries), `internal/server` (HTTP API, connection manager, loopback guard), `internal/integration`
(live tests), `web/` (Vue 3 + Vite + TypeScript UI).

## License

MIT — see [LICENSE](LICENSE).
