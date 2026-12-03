# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `scripts/check-render.mjs`: headless render check of one artifact in a detected Chrome/Chromium over the DevTools pipe transport (never installed; no port, no npm dependency) — one compact block with console errors/warnings, per-diagram SVG fit and text size, Chart.js canvases, TOC / scrollspy / Ctrl+K palette, print identity and light clones; exit codes 0 ok-or-skipped / 1 failures / 2 usage, `--json` and `--viewport N`; importable as `renderCheck()` for the upcoming `forge check --render` (#4). `tests/check-render.test.ts` covers the rules without a browser and the CLI end to end when one is detected.
- **PRINT-MODE v4** (template contract `v4`): every artifact prints as a document — `@page` A4 default plus `Letter` / `A3` / landscape sheets (`html[data-page]`), a running header/footer (title, version stamp, source, *Page N of M*) built from new identity meta tags (`artifact-date` always, `artifact-version` only when the source carries one, `artifact-status`, `artifact-source`), full-sheet covers (`header.doc-cover`) for documents of two or more pages, a numbered TOC page, `.doc-landscape` sections, presets (`data-breaks="h2"`, `data-print="economy"`, `data-print-mode="as-is"`), a header **Print** button, and printed forms for every interactive component: Mermaid prints from light clones rendered before any print event (the old `beforeprint` re-render race is gone), charts re-theme synchronously, WebGL and cytoscape stages print from snapshots, playgrounds print code plus current output.
- `scripts/export_pdf.py` + `/export-pdf` (`prompts/export-pdf.md`): versioned PDF export through the artifact's own print stylesheet with Python Playwright (never auto-installed; Chrome/Edge auto-detected) — bookmarks, tagged PDF, `<name>-v<version>.pdf` naming, TOC page numbers and metadata via optional `pypdf`, `--page/--preset/--as-is/--breaks/--no-cover/--date-stamp/--allow-offline/--json` applied to the DOM only. `npm run make:pdf` regenerates three reference PDFs under `examples/pdf/`.
- `scripts/install-agent.mjs` resolves a `__PACKAGE_DIR__` placeholder (package root, for `scripts/export_pdf.py`) next to `__DIAGRAM_SKILL_DIR__`.
- `docs/plan-print-pdf.md` (the design plan and its spike results), `tests/print.test.ts` (shared print handlers, identity, clones) and `tests/export.test.ts` (integration, skipped without Python Playwright/network).
- Vendored the `diagram-design` skill (MIT, © Cathryn Lavery; upstream commit `795eec4`, v2.6.181) under `skills/diagram-design/`: 52 editorial diagram types with layout grammars, import pipelines for draw.io / Mermaid / Excalidraw / PlantUML, SVG / PNG / PDF export scripts, geometry and self-check verifiers, skins, profiles and optional motion. Byte-identical import plus the upstream `LICENSE` and an `ORIGIN.md` pin; adapting it to the artifact shell (fonts, tokens, artifacts instead of standalone files, new examples) follows `docs/plan-diagram-design-integration.md`.
- Pi prompt templates under `prompts/`: `/doctor`, `/export-diagram`, `/import-drawio`, `/import-excalidraw`, `/import-mermaid`, `/import-plantuml`, `/profile`. Six come from upstream; `/import-drawio` is new and mirrors the upstream command.
- `THIRD_PARTY_LICENSES.md` (the MIT skill and the icon licenses the package redistributes) and `docs/diagram-design/` (upstream ADRs + cookbook, provenance only, not shipped).
- `scripts/install-agent.mjs` resolves a `__DIAGRAM_SKILL_DIR__` placeholder in the agent definition to the bundled skill's path — inert until the agent uses it — and is importable for tests.
- `tests/package.test.ts`: skill frontmatter against Pi's limits (name rules, description ≤ 1024), the upstream SKILL.md byte cap, link resolution across SKILL.md and every reference, the script inventory, prompt templates, third-party notices, and the installer.
- `scripts/forge.mjs` (Node built-ins only, importable + CLI, like `scripts/install-agent.mjs`): `build` assembles an artifact from a spec + body on the project's `artifacts/_template.html` — bootstrapped from the canonical template when missing and never modified, a stale copy gets the canonical Document Kit inline exactly once — with auto-detected CDN stripping (Chart.js / Mermaid; Lucide never), literal value insertion, build-time rejections (`</script`, template-literal breakers in diagram sources, unpinned `extraScripts`) and a plain-text report; `check` validates an artifact's structure the way a browser parses it (envelope, `<script>`/`<style>` balance, contract marker, paired `GENRE:` markers, `artifact-date`, `.doc-footer`, `Fig. N` sequence, `&lt;`/`\_` leftovers, `@latest`, `fetch(`/ESM in inline JS) with `--json`. `scripts/make-examples.mjs` now imports its assembler from it, output byte-identical; `tests/forge.test.ts` covers both commands. No contract bump: the template is unchanged.
- `forge components` (`node scripts/forge.mjs components`): prints `resources/artifact-forger/COMPONENTS.md` byte for byte — a ≤ 3 KB cheat sheet of the kit and shell vocabulary (selector / purpose / required children or attributes, taken from the template, including the `#mermaid-<id>` holder and the `REGION_VALUES`/`MAP_POINTS` global-assignment form) — so an agent never has to read the ~100 KB contract. `tests/components.test.ts` holds the sheet under its cap and its selectors against the template, and the shared script's `state` / `charts` / `getActiveTheme` / `sample-chart` declarations against the agent file.

### Removed

- Design-process artifacts from the repository root: EGM brainstorm briefs (`concepts_brief*.md`), design drafts (`design_draft*.md`), Goldfish review reports (`egm/`), the `print-dark-emulation.png` dev screenshot, and the one-off `scripts/patch-fit-zoom.mjs` migration (already applied everywhere). All remain retrievable from git history.

### Changed

- The `artifact-forger` agent no longer reads `artifacts/_template.html` (nor the installed canonical copy) — §1 forbids `read`/`grep` on either copy, with the reason, and a name the cheat sheet lacks is reported to the delegator instead of looked up — and no longer hand-assembles artifacts: it writes `spec.json`, `body.html` and an optional `authoring.js` to a scratch directory outside `artifacts/`, runs `forge build` then `forge check`, and takes component signatures from `forge components`. Bootstrap and staleness are the build's job; the agent relays the report's `bootstrapped` / stale-template / `warning:` lines. Palette/mode overrides (`state.palette` / `state.mode`, the five palettes and two modes named) and dashboard charts (`new Chart` pushed onto `charts`) moved to authoring JS, with the `localStorage` write-back stated; `tests/agent.test.ts` pins the new flow. No contract bump and no examples regeneration: the template is unchanged.
- Template Document Kit comment now points to `tests/kit.test.ts` instead of the removed `design_draft.md`; examples regenerated (`npm run make-examples -- --with-geo`).
- Template contract `v5` (marker `contract:artifact-forger v5`): gantt bars take the palette's series colours — section N → series N, done bars faded to 40 %, active bars ringed in the surface colour, crit bars outlined with a dashed stroke in the contrasting theme colour (a cue that does not lean on hue: dusk's fourth series is itself a red, on which Mermaid's red crit stroke vanished), inside labels contrast-picked per series — and a gantt's natural width is pinned to its stage (`gantt.useWidth`, floored at 500 SVG px so a phone's time axis keeps its room) instead of the window. Both go through Mermaid's own theming hooks (`themeVariables`, `themeCSS`) under a per-diagram `initialize`, so the live SVG, the print clone and the SVG export all carry them and non-gantt diagrams are unchanged. `agents/artifact-forger.md` gains a Mermaid 11.4.1 gotchas checklist; pinned by the new `tests/mermaid.test.ts`, and the clone test in `tests/print.test.ts` asserts the first/last theme per cycle instead of an `initialize` count (every render now has its own `initialize`).
- `artifact-forger` skill, "Prefer delegation": the parent passes the `subagent` tool's `model` argument as its own model with a `:medium` thinking-level suffix (`<provider>/<model>:medium`) — thinking is counted as output and dominated the subagent's cost at the inherited `high`. A call refused because of the suffix is retried without it, never routed to inline generation. Persistent alternative: `subagents.agentOverrides.artifact-forger.model` in `.pi/settings.json`, set to `<provider>/<model>:medium`. Follow-up recorded in `docs/plan-diagram-design-integration.md` §3.6: the `diagram-design` routing keeps `high` once phase 2 lands.

### Fixed

- `forge build` rejects a `spec.diagrams` id that is not a JS identifier by name (`spec.diagrams.review-process: the id must be a JS identifier …`): the id becomes a key of `MERMAID_DIAGRAMS`, and the unquoted `review-process` an installed agent wrote was a `SyntaxError` that killed the whole shared script (no diagram, no theme, no icons) while `forge check` still printed `ok`. `setDiagrams` quotes such an id for direct callers, so the object literal always parses; `make-examples` output is unchanged.
- `localStorage` was `undefined` under vitest's happy-dom environment (happy-dom 21 exposes it only as a prototype getter, which vitest does not copy), failing the print-mode persistence test; `tests/setup.ts` now provides DOM tests with an in-memory Storage.

## [0.2.0] - 2026-11-24

### Added

- Document genres: prose documents (report, tech-spec, product-spec, manual) alongside dashboards, with reading layout, table of contents, callouts, step/checklist blocks, and statically numbered figures.
- Self-inert Document Kit inside the canonical `_template.html` (contract `artifact-forger v2`): CSS scoped under `.doc`, DOM-guarded JS — stripping it from dashboard artifacts is optional, never correctness-bearing.
- Genre auto-detection routing in the `artifact-forger` agent (dense data → dashboard; summary → report; proposal → spec; procedure → manual), with explicit genre override.
- Behavioral test suite for the Document Kit (happy-dom).
- Fit-to-container baseline for diagram zoom: `100%` adapts to the diagram's measured size; user zoom is a fit-relative multiplier (fixes Mermaid SVGs collapsing to 300×150 inside flex wrappers).

### Changed

- Template upgrades are a full re-bootstrap of `artifacts/_template.html` (version marker `contract:artifact-forger v2`), never surgical edits of bootstrapped copies.
- `checklist` blocks do not persist checked state (no localStorage) in v1 — stale checkmarks would mislead runbook users.

## [0.1.0] - 2026-11-23

### Added

- Initial package: single-file HTML design contract (`resources/artifact-forger/_template.html`, five palettes, light/dark, Chart.js 4 + Mermaid 11 theming, zoom/copy/export diagram controls), zero-context `artifact-forger` subagent, `artifact-forger` skill with trigger rules and inline-generation fallback, user-global agent installer (`npm run install:agent`), and the package manifest test suite.
