# Speedscope TypeScript source

This directory contains the bulk of speedscope's TypeScript frontend source code.

## Subdirectories

- `gl/`: WebGL code for rendering flamecharts and minimaps.
- `import/`: Importers for profiler formats (Chrome, Firefox, Safari, Node.js, pyinstrument, pprof, perf, Java Flight Recorder, Callgrind, etc.).
- `lib/`: Mostly dependency-free core utilities — speedscope's file format specification, profile/flamechart data structures, symbol demangling (`lib/demangle/`), LRU cache, and math helpers — plus this fork's additions:
  - `call-tree-processor.ts`: Builds the Pyinstrument-style hierarchical call tree, computes hotspot heat tiers, groups low-weight (`<1%`) frames, and distinguishes application vs. library frames.
  - `source-attribution.ts`: Multi-language function range detection (Python indentation and brace-delimited languages), hybrid line-level performance attribution (exact line frames, function header totals, and heuristic direct child call-site matching), and zero-dependency syntax tokenization.
  - `local-source-client.ts`: Browser client for the localhost-only `/api/local-source/*` endpoints (availability probing, `sourceRoot` configuration/refresh, frame resolution with caching, and source file fetching).
- `app-state/`: Atom-based application state management (`index.ts`, `active-profile-state.ts`, `profile-group.ts`, `getters.ts`), including theme/color-scheme selection (`color-scheme.ts`, defaulting to the dark slate theme) and local source panel / Call Tree UI atoms (`localSourceAvailableAtom`, `localSourceRootAtom`, `sourcePanelOpenAtom`, `timeFormatAtom`, `hideLibraryFramesAtom`).
- `views/`: View code to generate the HTML & CSS used to construct the UI, implemented using [`preact`](https://preactjs.com/) and [`aphrodite`](https://github.com/Khan/aphrodite), plus color themes in `views/themes/` (`dark-theme.ts`, `light-theme.ts`, `theme.tsx`). Includes:
  - `call-tree-view.tsx`: Default Pyinstrument-style collapsible Call Tree view with summary metrics header, `Time`/`%` formatting, `Hide Libs` toggle, expandable hidden-frame pills, and a resizable split-pane hosting the source panel.
  - `source-code-panel.tsx`: Local-server-only source viewer panel displaying line-level cost heat gutters, syntax highlighting, `sourceRoot` controls, multi-candidate file switching, and clickable call-site navigation back into the Call Tree.
  - `icons.tsx`: Inline SVG icons used across the toolbar and Call Tree UI.
  - `flamechart-*.tsx`, `sandwich-view.tsx`, `profile-table-view.tsx`, `toolbar.tsx`, `application.tsx`: Time Order, Left Heavy, and Sandwich views, search, hovertips, and the top-level application shell.

## Related Local Server Code

When running locally via `yarn serve`, `scripts/dev-server.ts` and `scripts/local-source-server.ts` expose the read-only localhost `/api/local-source/*` API consumed by `src/lib/local-source-client.ts`.
