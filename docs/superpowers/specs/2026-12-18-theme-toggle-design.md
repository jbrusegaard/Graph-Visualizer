# Light/dark theme toggle — design

## Intent

Give users an explicit way to choose light or dark mode instead of relying only on the operating
system preference. The choice should be remembered, and every visible surface—including the graph
canvas—should follow it.

## Goals

- Add an accessible theme control to both the connection screen and the connected workspace.
- Support `system`, `light`, and `dark` preferences; default to `system`.
- Persist an explicit choice across reloads and honor OS changes while `system` is selected.
- Keep the existing Vue, Pinia, CSS-token, CodeMirror, and Cytoscape architecture.

## Non-goals

- No backend or API changes and no new dependencies.
- No theme-specific data, connection, query, or workspace state changes.
- No automatic time-based theme switching.

## Constraints

- The built UI in `web/dist` is committed after UI changes; run `make web` and include the refreshed
  assets with the implementation.
- Existing CSS variables in `web/src/styles/tokens.css` are the source of truth for UI colors.
- `GraphCanvas.vue` currently contains hard-coded light colors, so changing only CSS variables is
  insufficient.

## Approaches considered

- **Native theme composable (chosen):** a small module manages the preference, resolved theme, OS
  media-query listener, persistence, and root attribute. A shared Vue control renders the toggle.
  This fits the existing code and adds no dependency.
- **VueUse color mode:** could reduce preference code, but adds a dependency for a small, self-contained
  feature. Rejected.
- **CSS-only toggle:** cannot reliably persist the preference or update Cytoscape's canvas styles.
  Rejected.

## Design

### Preference and application

Add a small `web/src/theme.ts` module with a preference type of `system | light | dark` and a resolved
theme type of `light | dark`.

- Storage key: `gremlin-viewer.theme`; missing, invalid, or unavailable storage falls back to `system`.
- Initialize before mounting the Vue app in `main.ts`, and apply the preference to the root element's
  `data-theme` attribute and `color-scheme`.
- For `system`, resolve the current OS preference with `matchMedia('(prefers-color-scheme: dark)')`
  and listen for changes. Explicit `light` or `dark` choices override the OS until changed.
- Restructure `tokens.css` so explicit light mode remains light even when the OS is dark, explicit
  dark mode remains dark even when the OS is light, and system mode follows the media query.

### Control

Add a shared `ThemeToggle.vue` with an inline sun/moon icon and no icon dependency. Place it in
`TopBar.vue` and in the connection screen header.

Use a compact three-state button that cycles **System → Light → Dark → System**. Its accessible name
and title identify the current mode and the action, and it exposes the current preference through
`aria-label`/`title`. The control is usable by keyboard and has a visible focus ring through the
existing global styles.

### Graph and editor

- Replace graph label, outline, border, edge, arrow, and label-background hard-coded colors with
  theme-aware tokens. Keep label identity colors stable where contrast remains acceptable, but verify
  them against both backgrounds.
- Update the Cytoscape stylesheet when the resolved theme changes without resetting graph elements,
  selection, or layout.
- Reuse the existing CSS variables in CodeMirror themes; fill any missing editor background, text,
  tooltip, or autocomplete colors with tokens and check both modes.

### Verification

- Add focused unit tests for preference parsing/persistence, OS-resolution behavior, and toggle
  cycling/root-attribute updates.
- Add or update graph style coverage for light and dark tokens where practical.
- Run `make test`, `make vet`, and `make build`; inspect both screens and a populated graph in light
  and dark modes. Refresh `web/dist` through the existing build flow.
