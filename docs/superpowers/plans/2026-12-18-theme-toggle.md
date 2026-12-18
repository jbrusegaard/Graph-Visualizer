# Light/Dark Theme Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a persisted System/Light/Dark theme control to both application screens and make the UI, graph canvas, and editor follow the selected theme.

**Architecture:** A small Vue theme module owns the preference, resolved OS theme, persistence, and root attributes. A shared `ThemeToggle` component consumes that module. CSS tokens handle ordinary UI colors; a pure graph color helper feeds Cytoscape, whose stylesheet is updated when the resolved theme changes.

**Tech Stack:** Vue 3, TypeScript, Pinia, CodeMirror 6, Cytoscape, plain CSS, Vitest, @vue/test-utils.

**Spec:** `docs/superpowers/specs/2026-12-18-theme-toggle-design.md`

## Global Constraints

- Frontend only: no Go backend, API, or new npm dependency changes.
- Storage key is exactly `gremlin-viewer.theme`; values are `system`, `light`, or `dark`.
- The toggle cycles `System → Light → Dark → System`; the initial preference is `system`.
- Explicit choices override `prefers-color-scheme`; system mode follows OS changes.
- The built UI in `web/dist` must be refreshed after UI changes.
- Commits use an imperative summary and body only, with no `Co-authored-by` trailer.
- Test with `cd web && npx vitest run <file>`; run `make test`, `make vet`, and `make build` before finishing.

## Review Focus

- Invalid or unavailable `localStorage` and missing `matchMedia` must fall back safely without crashing startup — Task 1 tests.
- Explicit light under an OS-dark preference, and explicit dark under an OS-light preference, must win — Task 1 tests.
- An OS change while in system mode must update the resolved theme and graph without recreating graph state — Tasks 1 and 3 tests.
- The control must be keyboard accessible and present on both connection and workspace screens — Task 2 tests.
- Theme changes must preserve graph elements, selection, and layout, while editor and tooltip colors remain readable — Task 3 tests and visual verification.

---

### Task 1: Theme preference module

**Files:**
- Create: `web/src/theme.ts`
- Test: `web/src/theme.test.ts`

**Interfaces:**
- Consumes: Vue `ref`/`Ref`, browser `localStorage`, `matchMedia`, and `document.documentElement`.
- Produces:
```ts
export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'
export const THEME_STORAGE_KEY = 'gremlin-viewer.theme'
export const themePreference: Ref<ThemePreference>
export const resolvedTheme: Ref<ResolvedTheme>
export function initTheme(): void
export function setThemePreference(preference: ThemePreference): void
export function cycleThemePreference(): ThemePreference
```

- [ ] **Step 1: Write failing tests in `web/src/theme.test.ts`**

Use `vi.resetModules()` and dynamic imports so each test gets fresh module state. Stub `matchMedia` and clear `localStorage`. Cover these assertions:

```ts
expect(themePreference.value).toBe('system')
expect(resolvedTheme.value).toBe('dark') // mocked OS dark
expect(document.documentElement.dataset.theme).toBe('system')
expect(document.documentElement.style.colorScheme).toBe('dark')
```

Also assert stored `light`/`dark` values override the mocked OS, `setThemePreference('dark')` writes `gremlin-viewer.theme` and updates the root, an OS media change updates `resolvedTheme` only in system mode, invalid storage falls back to system, and cycling returns `light`, then `dark`, then `system`.

- [ ] **Step 2: Run the theme tests — expect failure**

Run: `cd web && npx vitest run src/theme.test.ts`
Expected: FAIL because `web/src/theme.ts` does not exist.

- [ ] **Step 3: Implement `web/src/theme.ts`**

Make initialization idempotent. Read storage defensively, resolve system mode through `matchMedia`, apply `data-theme` and `color-scheme`, and register one media-query listener. Persist explicit choices and cycle in the specified order. Do not add a test-only public reset API.

- [ ] **Step 4: Run the theme tests — expect PASS**

Run: `cd web && npx vitest run src/theme.test.ts`

- [ ] **Step 5: Commit**

```bash
git add web/src/theme.ts web/src/theme.test.ts
git commit -m "Add theme preference state"
```

---

### Task 2: Shared theme control and placement

**Files:**
- Create: `web/src/components/ThemeToggle.vue`
- Create: `web/src/components/ThemeToggle.test.ts`
- Create: `web/src/components/ConnectionScreen.test.ts`
- Modify: `web/src/components/TopBar.vue`
- Modify: `web/src/components/ConnectionScreen.vue`
- Modify: `web/src/components/Workspace.test.ts`

**Interfaces:**
- Consumes: `themePreference`, `resolvedTheme`, and `cycleThemePreference` from `../theme` (Task 1).
- Produces: a shared button component with no props or emitted events.

- [ ] **Step 1: Write failing tests**

In `ThemeToggle.test.ts`, assert the button exposes `aria-label="Theme: system; change theme"`, displays the current preference, and cycles through light and dark. In `ConnectionScreen.test.ts` and the existing `Workspace.test.ts`, assert that `ThemeToggle` is present on the connection screen and connected workspace respectively.

- [ ] **Step 2: Run the component tests — expect failure**

Run: `cd web && npx vitest run src/components/ThemeToggle.test.ts src/components/ConnectionScreen.test.ts src/components/Workspace.test.ts`
Expected: FAIL because the component or placements are missing.

- [ ] **Step 3: Implement the control and placements**

Create an inline-SVG sun/moon icon based on `resolvedTheme`, visible text for the current preference, and the specified accessible name/title. Place the control before Disconnect in `TopBar.vue` and at the right of the connection header. Keep the existing layout and global focus styles.

- [ ] **Step 4: Run the component tests — expect PASS**

Run: `cd web && npx vitest run src/components/ThemeToggle.test.ts src/components/ConnectionScreen.test.ts src/components/Workspace.test.ts`

- [ ] **Step 5: Commit**

```bash
git add web/src/components/ThemeToggle.vue web/src/components/ThemeToggle.test.ts web/src/components/ConnectionScreen.test.ts web/src/components/TopBar.vue web/src/components/ConnectionScreen.vue web/src/components/Workspace.test.ts
git commit -m "Add theme toggle to app screens"
```

---

### Task 3: Theme-aware tokens and graph styles

**Files:**
- Create: `web/src/graphTheme.ts`
- Create: `web/src/graphTheme.test.ts`
- Modify: `web/src/styles/tokens.css`
- Modify: `web/src/components/GraphCanvas.vue`
- Modify: `web/src/components/GraphCanvas.test.ts`
- Modify: `web/src/components/QueryBar.vue`

**Interfaces:**
- Consumes: `resolvedTheme` from `./theme` (Task 1).
- Produces:
```ts
export interface GraphThemeColors {
  foreground: string
  outline: string
  selected: string
  edge: string
  labelBackground: string
}
export function graphThemeColors(theme: ResolvedTheme): GraphThemeColors
```

Use these exact values:

```ts
light: { foreground: '#1f2933', outline: '#ffffff', selected: '#0f766e', edge: '#9aa5b1', labelBackground: '#ffffff' }
dark:  { foreground: '#e4e9ee', outline: '#101418', selected: '#2dd4bf', edge: '#6b7885', labelBackground: '#171c21' }
```

- [ ] **Step 1: Write failing tests**

In `graphTheme.test.ts`, assert the exact light and dark values above. Extend the Cytoscape mock in `GraphCanvas.test.ts` with `style` support and assert that dark mode supplies dark foreground/outline/edge values and that changing `resolvedTheme` calls the style update without calling the Cytoscape constructor again or losing the current elements.

- [ ] **Step 2: Run the graph tests — expect failure**

Run: `cd web && npx vitest run src/graphTheme.test.ts src/components/GraphCanvas.test.ts`
Expected: FAIL because the helper and theme-aware styles do not exist.

- [ ] **Step 3: Implement theme-aware styling**

Restructure `tokens.css` with explicit light/dark selectors and a system media-query path so explicit choices override the OS. Use `graphThemeColors(resolvedTheme.value)` in `GraphCanvas.vue` for node text, outlines, selection, edges, arrows, and edge-label backgrounds. Watch `resolvedTheme` and update `cy.style(buildStyles())` rather than calling `createCy()`. Extend the existing CodeMirror theme in `QueryBar.vue` with token-based editor background, text, cursor, selection, and tooltip colors; retain the existing variable-based autocomplete styling.

- [ ] **Step 4: Run the graph tests — expect PASS**

Run: `cd web && npx vitest run src/graphTheme.test.ts src/components/GraphCanvas.test.ts`

- [ ] **Step 5: Commit**

```bash
git add web/src/graphTheme.ts web/src/graphTheme.test.ts web/src/styles/tokens.css web/src/components/GraphCanvas.vue web/src/components/GraphCanvas.test.ts web/src/components/QueryBar.vue
git commit -m "Make graph and editor follow theme"
```

---

### Task 4: Initialize and verify the release UI

**Files:**
- Modify: `web/src/main.ts`
- Generated: `web/dist/**` through the existing build

**Interfaces:**
- Consumes: `initTheme` from `./theme` (Task 1).
- Produces: theme initialization before the Vue app mounts.

- [ ] **Step 1: Initialize the theme**

Call `initTheme()` in `web/src/main.ts` before `createApp(App).use(createPinia()).mount('#app')`.

- [ ] **Step 2: Run the full verification**

Run: `make test && make vet && make build`
Expected: all existing and new tests pass, type checking and the production build succeed. Inspect the generated `web/dist` changes and manually check both screens plus a populated graph in light and dark modes, including system-mode OS changes.

- [ ] **Step 3: Commit the implementation and rebuilt assets**

```bash
git add web/src/main.ts web/dist
git commit -m "Initialize and ship theme toggle"
```
