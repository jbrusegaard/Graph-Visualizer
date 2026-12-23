# Edit property types and values from the element detail pane — design

## Intent

Let users correct a vertex or edge property directly from the detail pane that opens when they click
the element, without leaving the viewer or writing a Gremlin mutation. Users need to change both the
property value's type and its value. Multi-valued vertex properties must be editable too.

## Goals

- Edit a property value and its scalar type from the existing detail pane for vertices and edges.
- Support String, Integer, Decimal, Boolean, Date, and UUID values.
- Support multi-valued vertex properties by editing all values for that property and choosing SET or
  LIST cardinality on save.
- Validate input before mutation, pass IDs, keys, and values as Gremlin bindings, and surface server
  validation or mutation errors next to the editor without discarding the draft.
- Refresh the detail pane and the loaded graph/table data after a successful save.
- Work against both TinkerPop 3.7.4 and 3.8.1.

## Non-goals

- Changing element labels, IDs, endpoints, or property keys.
- Adding new properties or deleting properties or values.
- Editing nested/list/map property values, `null`, or unrecognized scalar types.
- Undo, confirmation dialogs, or transactions across multiple properties.
- Re-running the current query after an edit.

## Anti-goals

- Building Gremlin scripts in the browser or interpolating user values into scripts.
- Making property editing a modal or a separate bulk edit mode.
- Re-running an arbitrary user query (which may be expensive or have side effects) just to refresh
  the screen.
- Treating an edit as successful when the server rejected it.

## Constraints

- Vue 3 + Vite + TypeScript, Pinia stores, existing CSS tokens, and no new dependencies.
- Go backend uses scripts with bindings; IDs are typed and values must round-trip with their Gremlin
  scalar kind.
- TinkerPop does not expose the original cardinality of a vertex property through the current read
  responses. The editor therefore asks for SET or LIST when saving a multi-valued property.
- Edge properties are single-valued; multi-valued edge requests are rejected.
- The built UI in `web/dist` is committed and must be refreshed after UI changes.

## Approaches considered

- **A. Inline editor with a dedicated mutation endpoint — chosen.** Each property row gets an Edit
  action. The editor submits a structured, typed update to a backend endpoint that validates it,
  builds a bound mutation, applies it, and returns refreshed detail. Keeps mutation rules and tests
  on the backend and fits the sidebar workflow.
- **B. Inline editor through the existing query endpoint.** Less backend work, but the browser would
  construct Gremlin and duplicate mutation/validation rules, making them harder to test and keep
  consistent. Rejected.
- **C. Element-wide edit mode.** One form saves every property at once. More convenient for changing
  several fields, but larger UI and partial failures leave some edits applied. More than this request
  needs. Rejected.

### Multi-value follow-up

TinkerPop's read results do not include cardinality, and a cardinality flag on `.property(...)`
alone does not replace existing values: plain `.property(key, value)` replaced all values of a SET
property in the fixture, while explicit `Cardinality.set` appended to a LIST property. The chosen
design edits all values of a multi-valued property together, lets the user choose SET or LIST, drops
the existing key, and recreates the values with the chosen cardinality. This is slightly more than a
flag but avoids silently losing or duplicating values.

## Design

### Detail pane

- Single-valued property rows show Edit. Editing reveals a type selector and value input with Save
  and Cancel. Save sends one typed scalar with cardinality `single`.
- Multi-valued property rows show Edit. Editing reveals one type selector and value input for each
  existing value, plus a Set/List choice. Save sends all values with cardinality `set` or `list`.
  Values are not added or removed.
- Only one property editor is active at a time. Changing selection closes/discards the editor.
- Inputs: String (text), Integer (integer text), Decimal (decimal text), Boolean (true/false),
  Date (RFC3339 text), UUID (UUID text). Integer preserves an existing `int` or `long` kind; switching
  another type to Integer saves as `long`. Other scalar kinds are read-only.
- Save disables the editor controls while in flight. Errors appear inline and keep the draft.
- Replace the read-only footer with a note that property changes apply immediately and cannot be
  undone.

### API and backend

- Add `POST /api/connections/{id}/element/property` with:
  - `kind`: `vertex` or `edge`
  - `id`: existing typed `GremlinID`
  - `key`: non-empty property key
  - `cardinality`: `single`, `set`, or `list`
  - `values`: one or more `{kind, value}` scalars
- Return the refreshed `ElementDetail` on success.
- Validate request shape, scalar kinds and values, allowed cardinalities, edge restrictions, and
  value count (1–100). Numeric and big integer text is parsed on the backend so 64-bit values are not
  lost through JSON numbers. Reject `null`, `other`, empty keys, and invalid dates/UUIDs with 400;
  return 404 when the element no longer exists.
- Backend `UpdateProperty` builds scripts using only allowlisted traversal/cardinality fragments;
  IDs, key, and values are bindings. It drops the existing key's properties, then adds the requested
  values with the chosen cardinality (vertex) or replaces the single property (edge), and returns
  fresh detail. It runs on the connection's existing backend and uses the normal query timeout.
- Mutation responses are authoritative; the client replaces its detail with the returned detail.

### Store and refresh

- The API client sends typed property updates. The browse store exposes an update action, guards
  against stale selections, stores the returned detail, and exposes saving/error state.
- On success, refresh loaded data without re-running the user's query:
  - Patch matching vertex/edge values in the current query result so the table and raw JSON reflect
    the change.
  - Patch matching nodes, edges, and endpoint summaries in the graph store from the returned detail,
    preserving the existing layout where practical.
  - In browse mode, reload the current browse page so the table reflects server state.
- On failure, keep the current detail and editor draft, show the error, and leave graph/table data
  unchanged.

### Documentation and build

- Update README's view-only limitation and mutation notes to describe property editing.
- Run `make web` and commit the refreshed `web/dist` assets.

## Verification

- Go unit tests for validation, script/binding construction, edge restrictions, and API behavior.
- Integration tests against both fixture servers covering vertex single-value type/value changes,
  SET and LIST replacement (including list order and set deduplication), edge changes, invalid input,
  and missing elements.
- Vitest tests for detail editing, typed payloads, saving/error/stale-selection handling, refresh
  patching, and API client behavior.
- Type check/build, existing Go/Vitest suites, and a browser check of the edit flow in light and dark
  themes.
