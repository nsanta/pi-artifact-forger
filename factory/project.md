# Project notes for the factory

The factory's agents read this file. Each role reads its own section, and what
it says there adds to the role's prompt. Keep it short: paths, names and rules a
reviewer or the approver can act on. Delete a section you don't need.

The model of each step (intake, spec, builder, the code reviewer per risk tier,
ux, ui, security, approver) lives in `factory/config.json`: show and change it
with `factory/bin/job models` or `/factory models`, never by hand.

## What this project is

`pi-artifact-forger` is a pi package that turns plans, reports and data into
single-file, `file://`-safe HTML artifacts (dashboards, reports, tech/product
specs, manuals, decision records, roadmaps, simulations). Pieces: the versioned
design contract `resources/artifact-forger/_template.html` (`<!-- contract:artifact-forger vN -->`), the zero-context
`artifact-forger` subagent (`agents/artifact-forger.md`), the shipped skill
(`skills/artifact-forger/SKILL.md`), the installer (`scripts/install-agent.mjs`),
the PDF exporter (`scripts/export_pdf.py`), generated `examples/`, and the
vendored `skills/diagram-design/` (upstream MIT import). Users are pi users in
any project; nothing here runs as a service. Out of bounds: a dev server, an app
UI, accounts; and anything in `skills/diagram-design/` beyond
`docs/plan-diagram-design-integration.md`.

## Security hot spots

- `resources/artifact-forger/_template.html` — inline JS rendered in a browser from
  task content: the `data-playground` Web Worker must stay pure computation (no
  DOM, no network, no `importScripts`); `innerHTML` writers (TOC, tables,
  callouts) must only receive text or the template's own markup; `localStorage`
  is for theme/palette only. No `fetch()`, ESM or relative imports may enter an
  artifact: artifacts must work over `file://` and never phone home.
- CDN pins (template `<head>` + the snippet registry in `agents/artifact-forger.md`):
  pinned UMD builds only, never `@latest`; a new pin must be verified to exist
  and be UMD. `tests/template.test.ts` pins the current ones.
- `scripts/export_pdf.py` and `skills/diagram-design/scripts/export_*.py` launch a
  local browser (Playwright/Chrome) to render HTML: they read local files only,
  never install anything, never open a print dialog.
- `skills/diagram-design/scripts/{drawio,mermaid,excalidraw,plantuml}_extract.py`
  parse user-supplied diagram files (XML/JSON): keep XML parsing from resolving
  external entities and keep output paths inside the target directory.
- `scripts/install-agent.mjs` writes into `~/.pi/agent/` and removes legacy
  copies: it must stay idempotent and touch only the named paths.

## Design system

- `resources/artifact-forger/_template.html` is the single source: CSS custom
  property tokens, the `THEMES` palette registry (dusk default, editorial,
  nordic, okabe, botanical), light/dark via `applyTheme`, series colors via
  `getActiveTheme().series`, Chart.js/Mermaid theming, and the PRINT-MODE v4
  stylesheet (`@page`, covers, running header/footer, `--print-*` token twins).
- Document Kit CSS is scoped under `.doc`; its JS no-ops without a `.doc`
  element. Vocabulary: `.callout`, `.doc-table`, `pre.doc-code`,
  `figure.doc-figure`, `.spec-meta`, `ol.steps`, `ul.checklist`, `.prereq`,
  `.pros-cons`, `.milestone`, `.diff-pair`, `.changelog-list`, `.diagram-stage`,
  `header.doc-cover`, `.doc-landscape`; interactive: `webgl-stage`/`WEBGL_SCENES`,
  `graph-stage`/`GRAPHS`, `sm-sim`/`SM_SIMS`, `.param-panel`/`onParams`,
  `data-playground`, `geo-stage`/`REGION_VALUES`/`MAP_POINTS`.
- `examples/*.html` (generated, one per genre) show the intended look;
  `examples/index.html` is the gallery. Typography Inter + JetBrains Mono; icons
  Lucide, never emoji. `skills/diagram-design/` carries its own skins and
  `references/profiles.md` for hand-authored SVG diagrams.

## Who uses it

- Pi users (developers) who ask their session for an artifact; the
  `artifact-forger` subagent reads the template, they never do.
- Readers of artifacts: people opening an HTML file over `file://` in a browser
  (five palettes, light/dark, Ctrl+K search) or a PDF from `scripts/export_pdf.py`.
- The factory's agents reading the HTML reports forged on
  `artifacts/_template.html` (a symlink to this repo's v4 contract).
- No sign-in, roles or accounts anywhere.

## Design review

- Artifacts stay single-file and `file://`-safe: inline CSS/JS, no `fetch()`,
  no ESM, no relative imports. External libraries are pinned UMD CDN builds
  (tailwind cdn, lucide, chart.js, mermaid, three + OrbitControls, highlight.js
  cdn-assets, cytoscape, d3-array, d3-geo, topojson-client) — a spec that adds
  `@latest`, an ESM build or a runtime fetch is a Blocker.
- The template is a versioned contract. A change to its shared `<script>` or
  print stylesheet needs a `contract:artifact-forger vN` marker bump and a
  CHANGELOG entry, and must stay backward-tolerant: older artifacts embed older
  copies and bootstrapped project templates are never edited surgically
  (upgrade = full re-bootstrap). Shared boot stays deferred to `DOMContentLoaded`
  (the fit-to-container race with kit CSS).
- The Document Kit is self-inert (CSS under `.doc`, DOM-guarded JS); stripping
  it from dashboards is optional, never correctness-bearing.
- Colors come from the theme (`getActiveTheme().series` + `_colorIdx`,
  `ctx.theme` in scenes): no hardcoded hex in datasets or scenes.
- Honesty rules: invented data badged `Sample Data`, estimates badged
  `Estimates`, plans/specs carry the "Markdown remains the source of truth"
  footer. Figure numbers are static (`Fig. N — caption`; JS only validates).
  Checklists have no persistence by design.
- Mermaid 11 frontmatter: the closing `---` must be un-indented.
- `examples/` are generated by `npm run make-examples` (`-- --with-geo` for the
  map): never hand-edit; regenerate when the template changes. `examples/pdf/`
  come from `npm run make:pdf` (needs Python Playwright; never auto-installed).
- `skills/diagram-design/` is a byte-identical upstream import (pin in
  `ORIGIN.md`); only `docs/plan-diagram-design-integration.md` phases may change
  it. Redistributed assets must be listed in `THIRD_PARTY_LICENSES.md`.
- Installed copies under `~/.pi/agent/` are refreshed by `npm run install:agent`,
  never edited in place; the agent file's `__PACKAGE_DIR__` /
  `__DIAGRAM_SKILL_DIR__` tokens are resolved by the installer.
- `tests/agent.test.ts` and `tests/package.test.ts` pin wording in the agent,
  skill and package: a change to those files updates the pins in the same
  change; weakening a pin needs a stated reason.
- Done means: `npm test` green, examples regenerated when the template changed,
  a sample artifact renders in headless Chrome with no console errors, and the
  CHANGELOG has an entry under `[Unreleased]`.

## Always escalate when

- `resources/artifact-forger/_template.html` changes its shared `<script>`,
  `@media print`, or the `contract:artifact-forger vN` marker.
- A CDN pin changes or a new external script is added.
- `agents/artifact-forger.md` hard rules (§3) or the snippet registry change.
- `scripts/install-agent.mjs` changes what it deletes or where it writes.
- Anything under `skills/diagram-design/` changes outside the integration plan,
  or `LICENSE` / `THIRD_PARTY_LICENSES.md` / the `package.json` `files` list
  change.
- An export script gains network, install or shell-out behavior.
- A test pin is removed or a test is skipped without a stated reason.

## Reports

Read on one machine by the maintainer. Terms the forger should use correctly:
*contract* = `_template.html` at version vN; *kit* = its Document Kit; *genre* =
dashboard / report / tech-spec / product-spec / manual / decision / roadmap /
simulation; *forger* = the `artifact-forger` agent (and this pipeline's reporter
step); *artifact* = one generated HTML file. Reports are forged on this repo's
own v4 contract via `artifacts/_template.html`.
