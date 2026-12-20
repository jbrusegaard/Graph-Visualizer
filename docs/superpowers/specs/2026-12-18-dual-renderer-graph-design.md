# Dual-renderer graph viewer — design

## Intent

Make the graph view feel more vivid without giving up the reliability of the existing Cytoscape
viewer. Keep Cytoscape as the default renderer and add an opt-in Three.js view with colorful,
luminous nodes and edges, depth, and orbit controls. Both views should present the same graph and
support the same core workflow.

## Goals

- Add a keyboard-accessible renderer switch to the graph toolbar: **Cytoscape** (default) and
  **Three.js**.
- Give the Three.js view a distinct visual character: saturated label colors, lit sphere nodes,
  colored edges, subtle glow, and an orbitable camera.
- Preserve the existing graph data flow and behavior: vertex selection and detail-pane
  synchronization, edge selection/detail opening, expand/collapse, Force/Concentric/Grid layouts,
  Fit, label controls, light/dark themes, and the 500-node cap.
- Use the same label-to-color identity in the legend, Cytoscape view, and Three.js view.
- Keep the existing table and raw JSON views unchanged.

## Non-goals

- No backend, Gremlin query, API, or data-model changes.
- No replacement of Cytoscape or removal of its existing interactions.
- No mandatory WebGL dependency for the default view; Cytoscape must remain usable when WebGL is
  unavailable.
- No new graph editing or mutation features.
- No claim of full keyboard navigation inside either canvas; the existing table/detail views remain
  the accessible alternative.

## Constraints

- The project is Vue 3, Vite, TypeScript, Pinia, Cytoscape, and cytoscape-fcose. Build on those
  conventions rather than introducing another application framework.
- The graph canvas currently caps rendering at 500 nodes. The Three.js view must retain that cap and
  warning behavior.
- Existing theme behavior includes `system`, `light`, and `dark`; the resolved theme must update both
  renderers without resetting graph data or selection.
- The built UI in `web/dist` is embedded by the Go binary and is refreshed through the existing
  build flow when implementation is complete.
- Visual changes must remain legible in light and dark modes and at narrow viewport sizes.

## Approaches considered

- **Polish Cytoscape only:** improve the palette, node shapes, edges, and canvas atmosphere while
  retaining one renderer. This is the smallest change, but it cannot provide the WebGL depth and
  lighting effect being explored.
- **Replace Cytoscape with Three.js:** use Three.js as the sole renderer. This could produce the
  strongest visual result, but would risk the established interactions, tests, and non-WebGL
  fallback and is therefore not the chosen approach.
- **Dual renderer (chosen):** keep the current Cytoscape path and add Three.js as an opt-in renderer
  behind a shared graph shell. This directly explores the desired look while retaining a safe
  default and making the two implementations comparable.

## Design

### Shared graph shell

Refactor `GraphCanvas.vue` into a shell that owns the common toolbar, legend, empty/warning states,
renderer choice, and public props/events. Move the current Cytoscape implementation into a dedicated
Cytoscape renderer component, and add a Three.js renderer component with the same graph props and
selection/expand events.

The shell will expose a renderer mode internally, defaulting to `cytoscape`. The renderer switch will
use real buttons with `aria-pressed` state and an accessible group label. Fit and label controls will
delegate to the active renderer. The existing component props and emitted events will remain the
contract between the workspace and the graph shell. `selectedKey` remains vertex-only, matching the
current workspace; edge taps still open edge details but do not introduce a new persistent
edge-highlight state.

Extract only the genuinely shared graph-model helpers needed by both renderers: visible-node
capping, display-label truncation, label counts, stable label colors, and node/edge key mapping. Do
not duplicate graph extraction or server queries in the renderer components.

### Layout and camera

Use Cytoscape headlessly as the layout engine for the Three.js view, then map the resulting positions
into Three.js. This preserves the existing Force, Concentric, and Grid choices instead of maintaining
a second layout algorithm. Add a small deterministic depth offset for visual separation; it is a
presentation aid, not a claim about database structure.

The Three.js camera will use orbit controls for rotation and zoom. Fit will frame the current graph
bounds, and a resize observer will update the camera and renderer dimensions. Switching layouts or
renderers will recompute or reuse positions without losing the selected element.

### Three.js rendering

Use Three.js with shared geometries and theme-aware materials:

- Sphere nodes with saturated label colors, subtle emissive lighting, and a restrained glow sprite or
  equivalent effect. Avoid making every element equally bright; selection and hover should have a
  clear visual hierarchy.
- Colored edges with restrained opacity, brighter hover/selected states, and visible direction
  indicators.
- A theme-aware scene background that complements the existing canvas rather than introducing a
  unrelated dark-only interface.
- WebGL capability detection and automatic Cytoscape fallback if the Three.js renderer cannot
  initialize. The switch returns to Cytoscape, a status message explains the fallback, and selecting
  Three.js again retries initialization.

Bloom post-processing is optional, not required for the first implementation. A lightweight glow
treatment is preferred unless visual review shows it is necessary.

### Cytoscape visual refinement

Retain the existing Cytoscape behavior while applying the shared palette more deliberately: stronger
node outlines, muted default edges, and source-label-colored edge emphasis on hover or selection.
Keep label hiding, hover overlays, show-all labels, fit zoom clamping, and resize refitting intact.
The default view should gain some color and hierarchy without becoming visually noisy.

### Interaction and accessibility

Both renderers will emit the existing select, select-edge, expand, collapse, and layout-update events
where applicable. The current vertex-only `selectedKey` contract is unchanged; edge selection opens
the same detail pane without adding a new edge-highlight state. Three.js will use raycasting for
pointer selection and hover. Its Labels control will show every node label, and hovering an edge
will show its label, matching Cytoscape. Double-clicking a node will expand it in addition to the
toolbar Expand/Collapse buttons. The active-node DOM label treatment will be reused where practical.
Orbit controls must not make the renderer switch, toolbar, or detail pane unusable.

The renderer switch and all toolbar controls will remain keyboard operable. Canvas pointer interaction
will have an accessible description, and users will always be able to use the existing table/detail
views instead.

### Verification

- Add focused tests for renderer switching, shared graph-model behavior, palette/theme behavior, and
  Three.js initialization/fallback using mocks or pure helpers where WebGL is unavailable in jsdom.
- Preserve or update the existing Cytoscape tests to cover the extracted renderer without weakening
  their assertions.
- Run the frontend unit tests, type checking/build, Go tests/vet, and the existing Playwright suite.
- Inspect populated graphs in both renderers, both themes, and narrow/wide viewports; verify selection,
  labels, layouts, double-click/toolbar expand, and the WebGL fallback and retry behavior.
- Refresh `web/dist` through the established build flow after the UI implementation.

## Builder-owned decisions

Exact Three.js dependency versions, geometry/material implementation details, and the precise glow
technique are left to the implementation. The design does not require a particular post-processing
pipeline or a new layout engine.
