# Dual-renderer graph viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an opt-in Three.js graph renderer with vivid lighting, color, depth, and orbit controls while retaining Cytoscape as the default and preserving the existing graph workflow.

**Architecture:** A shared graph model and Cytoscape layout helper feed two renderer components. `GraphCanvas.vue` remains the public graph shell and owns the renderer switch, toolbar, legend, labels state, and WebGL fallback; `CytoscapeGraph.vue` contains the existing renderer, and `ThreeGraph.vue` implements the WebGL renderer.

**Tech Stack:** Vue 3, Vite, TypeScript, Pinia, Cytoscape, cytoscape-fcose, Three.js, Vitest, @vue/test-utils, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-dual-renderer-graph-design.md`

## Global Constraints

- Cytoscape is the default renderer; Three.js is opt-in and must not replace the existing renderer.
- No backend, Gremlin query, API, or data-model changes.
- Render at most 500 nodes and retain the existing clipping warning.
- Use the same stable `labelColor(label)` identity in the legend and both renderers.
- Preserve vertex selection/detail synchronization, edge selection/detail opening, expand/collapse, Force/Concentric/Grid layouts, Fit, label controls, light/dark themes, and existing Cytoscape drag/pin behavior.
- If Three.js cannot initialize, return to Cytoscape with a status message; selecting Three.js again retries.
- The Three.js Labels control shows every node label, edge hover shows the edge label, and double-clicking a node expands it.
- Refresh `web/dist` through the existing build flow after UI changes.
- Test with `cd web && npx vitest run <file>`; run `make test`, `make vet`, and `make build` before finishing.
- Do not commit unless the user explicitly requests a commit.

## Review Focus

- Switching renderers must preserve nodes, edges, selection, labels state, and layout — Task 2 shell tests.
- WebGL initialization failure must not leave a blank canvas or a stuck Three.js switch — Tasks 3 and 4 fallback tests.
- Three.js label, edge-hover, and double-click behavior must match Cytoscape — Task 3 renderer tests.
- Theme changes and resizing must update the active renderer without resetting graph state — Tasks 3 and 4 tests.
- Orbit/pointer dragging must not accidentally select an element; the 500-node cap must apply before scene creation — Task 4 tests and visual verification.

## File map

- Create `web/src/graphModel.ts`: shared node cap, label truncation/counts, element mapping, and GraphLayout type.
- Create `web/src/graphLayout.ts`: shared Cytoscape layout options and headless position computation.
- Create `web/src/components/CytoscapeGraph.vue`: extracted existing Cytoscape canvas and interactions.
- Create `web/src/components/ThreeGraph.vue`: Three.js scene, camera, picking, labels, and lifecycle.
- Modify `web/src/components/GraphCanvas.vue`: shared shell and renderer switch.
- Modify `web/src/stores/graph.ts`: import the shared GraphLayout type without changing store behavior.
- Create `web/src/graphModel.test.ts` and `web/src/graphLayout.test.ts`.
- Modify `web/src/components/GraphCanvas.test.ts`; create `web/src/components/ThreeGraph.test.ts`.
- Modify `web/package.json` and `web/package-lock.json` for Three.js and its TypeScript declarations.
- Generated: `web/dist/**` through the production build.

---

### Task 1: Shared graph model and layout helpers

**Files:**
- Create: `web/src/graphModel.ts`
- Create: `web/src/graphModel.test.ts`
- Create: `web/src/graphLayout.ts`
- Create: `web/src/graphLayout.test.ts`
- Modify: `web/src/stores/graph.ts`

**Interfaces:**
- Consumes: `Vertex`, `Edge`, `displayName`, `idKey`, and `labelColor`.
- Produces:
```ts
export const MAX_GRAPH_NODES = 500
export const MAX_LABEL_CHARS = 32
export type GraphLayout = 'fcose' | 'concentric' | 'grid'
export interface GraphElementModel {
  id: string
  label: string
  color?: string
  kind?: 'vertex'
  source?: string
  target?: string
}
export function graphLabel(text: string): string
export function visibleGraphNodes(nodes: Vertex[]): Vertex[]
export function graphLabelCounts(nodes: Vertex[]): Array<{ label: string; count: number; color: string }>
export function buildGraphElements(nodes: Vertex[], edges: Edge[]): GraphElementModel[]
export function layoutOptions(name: GraphLayout): cytoscape.LayoutOptions
export function computeLayoutPositions(
  elements: GraphElementModel[],
  name: GraphLayout,
): Map<string, { x: number; y: number }>
```

- [ ] **Step 1: Write failing model and layout tests**

In `graphModel.test.ts`, assert whitespace flattening, 32-character truncation with `…`, the 500-node cap, filtering of edges whose endpoints are outside the visible set, stable node colors, and source-label edge colors. In `graphLayout.test.ts`, assert the existing fcose options (`idealEdgeLength: 120`, `nodeRepulsion: 16000`, `nodeDimensionsIncludeLabels: false`) and that headless layout returns positions for every node and destroys its temporary Cytoscape instance.

- [ ] **Step 2: Run the new tests — expect failure**

Run: `cd web && npx vitest run src/graphModel.test.ts src/graphLayout.test.ts`
Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement the shared helpers**

Move the existing graph-label and element-mapping behavior into `graphModel.ts`, preserving current labels and IDs. Move `layoutOptions` and fcose registration into `graphLayout.ts`; `computeLayoutPositions` creates a headless Cytoscape instance, runs the requested layout, copies node positions, and destroys the instance in `finally`. Update `stores/graph.ts` to import/re-export the shared GraphLayout type only.

- [ ] **Step 4: Run the new tests — expect PASS**

Run: `cd web && npx vitest run src/graphModel.test.ts src/graphLayout.test.ts`

---

### Task 2: Extract Cytoscape and add the renderer shell

**Files:**
- Create: `web/src/components/CytoscapeGraph.vue`
- Modify: `web/src/components/GraphCanvas.vue`
- Modify: `web/src/components/GraphCanvas.test.ts`

**Interfaces:**
- Consumes: Task 1 `buildGraphElements`, `graphLabelCounts`, `visibleGraphNodes`, `layoutOptions`, and `GraphLayout`.
- `CytoscapeGraph` props: `nodes`, `edges`, `selectedKey`, `layout`, `showLabels`.
- `CytoscapeGraph` emits: `select`, `select-edge`, `expand`; exposes `fit(): void`.
- `GraphCanvas` retains its existing public props/events and adds internal renderer state with default `cytoscape`.

- [ ] **Step 1: Write failing shell tests**

Extend `GraphCanvas.test.ts` to assert Cytoscape is active initially, the renderer group exposes Cytoscape and Three.js buttons with `aria-pressed`, switching renderers preserves the graph props and Labels state, Fit delegates to the active renderer, and a Three.js `fallback` event returns to Cytoscape with a visible status message. Mock `ThreeGraph.vue` for these shell tests so no WebGL context is needed.

- [ ] **Step 2: Run the graph component tests — expect failure**

Run: `cd web && npx vitest run src/components/GraphCanvas.test.ts`
Expected: FAIL because the renderer switch and extracted component contract are missing.

- [ ] **Step 3: Implement the shell and Cytoscape extraction**

Move the current Cytoscape script, canvas template, label overlay, and stage styles into `CytoscapeGraph.vue`, using Task 1 helpers and the `showLabels` prop. Leave toolbar, legend, empty/clipping states, Expand/Collapse actions, and public event forwarding in `GraphCanvas.vue`. Add the accessible renderer group and delegate Fit to the active component. Preserve existing Cytoscape behavior, including hover cleanup, selection, double-click expand, theme style updates, fit clamping, and ResizeObserver refitting.

- [ ] **Step 4: Run the graph component tests — expect PASS**

Run: `cd web && npx vitest run src/components/GraphCanvas.test.ts`
Expected: existing assertions still pass plus the new shell assertions.

---

### Task 3: Implement the Three.js renderer

**Files:**
- Modify: `web/package.json`
- Modify: `web/package-lock.json`
- Create: `web/src/components/ThreeGraph.vue`
- Create: `web/src/components/ThreeGraph.test.ts`

**Interfaces:**
- Consumes: Task 1 `buildGraphElements`, `computeLayoutPositions`, `labelColor`, `graphThemeColors`, and `resolvedTheme`.
- Props: `nodes`, `edges`, `selectedKey`, `layout`, `showLabels`.
- Emits: `select`, `select-edge`, `expand`, `fallback` with a human-readable message.
- Exposes: `fit(): void`.

- [ ] **Step 1: Write failing renderer tests**

Create `ThreeGraph.test.ts` with mocked Three.js/WebGL boundaries. Assert that a graph produces node and edge scene objects using the shared element model, selection and double-click emit the existing events, `showLabels` controls all node labels, edge hover produces an edge label, theme/layout/prop updates reuse the scene where appropriate, and renderer initialization failure emits `fallback` rather than throwing.

- [ ] **Step 2: Run the renderer tests — expect failure**

Run: `cd web && npx vitest run src/components/ThreeGraph.test.ts`
Expected: FAIL because ThreeGraph.vue and the Three.js dependency are missing.

- [ ] **Step 3: Install Three.js and implement the renderer**

Run `cd web && npm install three && npm install --save-dev @types/three`. Implement a transparent WebGL renderer with a perspective camera and OrbitControls, headless Cytoscape positions mapped into 3D with a small deterministic depth offset, lit sphere nodes, colored line/arrow edges, restrained glow, and theme-aware lighting. Use raycasting for node/edge picking, projected DOM labels for active/all labels and edge hover, and pointer tracking that distinguishes clicks from orbit drags. Expose Fit, handle ResizeObserver and theme/prop watches, and dispose animation frames, observers, controls, geometries, materials, and renderer on unmount. Catch initialization/layout failure and emit `fallback` with a useful message.

- [ ] **Step 4: Run the renderer tests — expect PASS**

Run: `cd web && npx vitest run src/components/ThreeGraph.test.ts`

---

### Task 4: Integrate fallback, interaction, and visual polish

**Files:**
- Modify: `web/src/components/GraphCanvas.vue`
- Modify: `web/src/components/GraphCanvas.test.ts`
- Modify: `web/src/components/ThreeGraph.vue`
- Modify: `web/src/components/ThreeGraph.test.ts`

**Interfaces:**
- Consumes: Task 2 renderer shell contract and Task 3 ThreeGraph events.
- Produces: a usable Cytoscape/Three.js switch with no blank fallback state and consistent visual hierarchy in both themes.

- [ ] **Step 1: Write failing integration tests**

Add assertions for automatic Cytoscape fallback and retry, preservation of the 500-node warning in Three.js mode, pointer-drag versus click behavior, and theme updates without losing selection. Retain the existing Cytoscape interaction assertions.

- [ ] **Step 2: Run the integration tests — expect failure**

Run: `cd web && npx vitest run src/components/GraphCanvas.test.ts src/components/ThreeGraph.test.ts`
Expected: FAIL until fallback and interaction integration is complete.

- [ ] **Step 3: Finish the integration**

Wire ThreeGraph `fallback` to the shell’s Cytoscape fallback/status path. Keep the shared Labels state across renderer switches. Apply stronger Cytoscape node outlines and source-label-colored edge emphasis on hover without changing default edge readability. In Three.js, use saturated but restrained emissive materials, brighter hover/selection states, and readable light/dark labels; ensure orbit dragging does not emit selection and all scene objects are capped before creation.

- [ ] **Step 4: Run the integration tests — expect PASS**

Run: `cd web && npx vitest run src/components/GraphCanvas.test.ts src/components/ThreeGraph.test.ts`

---

### Task 5: Verify the complete viewer and rebuild assets

**Files:**
- Generated: `web/dist/**`
- Modify only if verification exposes a defect in the files listed above.

- [ ] **Step 1: Run automated verification**

Run `make test && make vet && make build` from the repository root. Expected: all Go and Vitest tests pass, `vue-tsc --noEmit` succeeds, and the production build succeeds.

- [ ] **Step 2: Run browser verification**

Run `make e2e` when the Docker fixture environment is available. Expected: the existing Playwright suite passes; additionally inspect populated graphs in Cytoscape and Three.js modes in light and dark themes at wide and narrow sizes. Verify renderer switching, Fit, all three layouts, Labels, node/edge selection, double-click Expand, Expand/Collapse, resize behavior, and WebGL fallback/retry. If WebGL or Docker is unavailable, report that limitation rather than claiming visual verification.

- [ ] **Step 3: Review generated changes**

Inspect the `web/dist` diff and ensure it contains the new renderer assets and no unrelated generated changes. Leave all changes uncommitted unless the user explicitly asks for a commit.
