# Console Gremlin autocomplete and return-shape hints — design

## Intent

Make the Console editor feel like an IDE for Gremlin: as the user types a traversal, the editor
offers the steps that make sense on the current element type (with signature, one-line
description, and return type), completes real labels and property keys from the connected graph
inside string arguments, and shows a live inline hint of the chain's inferred result type
(`→ Vertex`, `→ Long`, `→ Map<String, List<Object>>`).

## Goals

- Method completion after `.` in a traversal chain, filtered by the current step's input type.
- Each completion item shows the step's signature, one-line description, and return type.
- Schema-aware string completion: vertex/edge labels and property keys from the connected graph
  where the argument expects a label or key (`hasLabel`, `out`, `in`, `both`, `outE`, `inE`,
  `bothE`, `has`, `values`, `valueMap`, `elementMap`, `properties`, `propertyMap`, `by`, …).
- Static completion for enum/predicate roots: `P`, `TextP`, `Order`, `T`, `Column`, `Cardinality`.
- Inline, muted `→ Type` hint at the end of the traversal chain containing the cursor, updated on
  every edit.
- Works in the Console tab only; purely client-side.

## Non-goals

- Go backend changes or server-side type checking.
- Groovy-level inference (variables, closures, lambdas, statements outside the chain).
- Hover tooltips, go-to-definition, diagnostics/linting, signature help popups.
- Completion in other inputs (Explore search box, connection form).
- Generating metadata from TinkerPop Java sources (possible later upgrade).

## Constraints

- CodeMirror 6; add `@codemirror/autocomplete` as the only new dependency.
- Must work against both TinkerPop 3.7.4 and 3.8.1 (the curated steps are common to both).
- Unknown steps or unparseable text must degrade quietly: no errors, no hint, generic completion.
- Metadata is static frontend data; inference never executes or submits scripts.

## Approaches considered

- **A. Static metadata table + client-side chain inference (chosen).** A curated step table in the
  frontend, a small chain parser/inference pass, and CodeMirror's `autocompletion()` wired to a
  custom source plus a decoration plugin for the inline hint. Instant, offline, testable, no backend
  work; coverage is a curated core set that can grow.
- **B. Generate metadata from TinkerPop Java sources at build time.** More exhaustive signatures,
  but needs a build-time Java parser/generator and version-drift handling; not worth it for v1 and
  can be layered onto A's data shape later.
- **C. Ask the server for type info.** No standard TinkerPop API gives static return types without
  executing the script; slow and unsafe (mutations). Not viable.

## Design

New frontend module `web/src/gremlin/`:

- `types.ts` — `ValueType` union (`Vertex`, `Edge`, `VertexProperty`, `Property`, `Path`, `Map`,
  `List`, `Set`, `String`, `Number`, `Boolean`, `Object`, `Unknown`), `StepSpec` (`name`, `label`
  or overload text, `signature`, `description`, `input` kinds, `output` rule, `kind`).
- `steps.ts` — curated metadata for source steps (`g.V`, `g.E`, `g.addV`, `g.addE`, `g.inject`,
  `g.withSideEffect`), traversal steps (filter/map/flatMap/branch/repeat/modulator/terminal), and
  enum roots (`P`, `TextP`, `Order`, `T`, `Column`, `Cardinality`). Modulators (`by`, `as`,
  `from`, `to`, `times`, `until`, `emit`, `option`) pass the current type through.
- `chain.ts` — chain tokenizer + inference: find the traversal chain ending at a position (root
  `g` or `__`), split on `.` outside strings/parens, walk steps accumulating input/output types,
  return per-step types and the chain's final emitted type. Unknown steps poison to `Unknown`.
- `completion.ts` — CodeMirror completion source:
  - method position (after `.`, or typing an identifier in a chain) → steps allowed for the input
    type at that point, ranked so element-specific steps lead; item `detail` = return type,
    `info` = signature + description;
  - string literal inside a label/key parameter → schema labels or property keys (vertex vs edge
    chosen from the chain's input type; both when unknown);
  - enum root member position (`P.`, `TextP.`, `Order.`, `T.`, `Column.`, `Cardinality.`);
  - `__` and `g` as chain starters at expression start.
- `hint.ts` — CodeMirror extension (`ViewPlugin`/`StateField` + widget decoration) that renders a
  muted `→ Type` after the end of the chain containing the cursor; hidden when the type is
  `Unknown` or no chain is found.
- `ConsoleView.vue` wires these into the existing `EditorView` extensions and passes the schema
  store's labels/keys into the completion source.

### Return-shape vocabulary

The hint shows the chain's emitted type: element steps show `Vertex`/`Edge`/`VertexProperty`;
value steps show `String`, `Number`, `Boolean`, `Object`, `Map<String, List<Object>>` (`valueMap`),
`List<Vertex>` (`fold`/`toList`), `Path`; terminal `next()` returns the traversal's emitted value
(a folded list stays a list), `toList()`/`toSet()` produce `List<T>`/`Set<T>`, `count()`/`sum()`/`max()` → `Number`,
`iterate()` → no hint.

## What's left to the builder

Exact step table contents and descriptions, overload signature strings, parser edge cases
(comments, multi-line chains, nested parentheses in predicates/closures), completion trigger
tuning, and test fixtures.

## Verification

- Vitest unit tests for chain inference and completion contexts/candidates (pure functions) plus a
  component-level test for hint rendering.
- Playwright e2e in the Console: typing a chain shows the popup with signatures and the inline
  hint; typing inside `hasLabel('` shows fixture labels; completing a step inserts it.
- `make test`, `npm run build` (vue-tsc + Vite), existing Go tests unaffected.
