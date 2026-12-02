# Plan — Print styles and versioned PDF export (print v2)

**Status:** implemented 2026-12-01 (phases 0–2 in one pass; `npm test` 67/67, 15 example PDFs reviewed page by page). Deviations from the proposal are recorded in §9.
**Target release:** 0.4.0, template contract `v4` — shared with diagram view v2
(`plan-diagram-design-integration.md`). This plan lands **first** on the template and
introduces the `v4` marker; diagram view v2 then extends the same contract without a
second bump (§3.7).

**Renderer:** Python Playwright (`scripts/export_pdf.py`), same export rule as the
vendored `diagram-design` skill — never auto-install, show the instruction.

---

## 1. Goal

Make every artifact printable as a real document and exportable as a versioned PDF:

1. **Print stylesheet v2** — paper setup (`@page`), running header/footer with page
   numbers, a cover page for document genres, print presets, deterministic light output
   (no Mermaid race), and a printed form for every interactive component.
2. **Version identity** — every artifact carries version/date/status/source in `<head>`;
   the cover, the running footer, the PDF file name and the PDF metadata all derive from
   it, and nothing is invented.
3. **PDF export** — `python3 scripts/export_pdf.py <artifact.html>` and `/export-pdf`
   produce `<name>-v<version>.pdf` with bookmarks, from the same template the browser
   prints.
4. Existing artifacts keep working (static files); `npm test` stays green and new behavior
   ships with tests; nothing changes for a project until it re-bootstraps.

Success = `npm run make:pdf` exports all 15 examples (9 document genres, 5 interactive
kit artifacts, 1 dashboard) to A4 PDFs that pass a render-and-look review: no dark pixels
from a dark-mode session, no clipped code, diagrams or tables, page numbers and version
stamp on every non-cover page, and a readable printed form for every interactive stage.

---

## 2. Where we are

Batch 1 (0.3.0) shipped a minimal print mode, unchanged in contract `v3`:

| Exists today | Gap |
|---|---|
| `--print-*` twins + `@media print` force the palette's light values; `beforeprint` flips dark→light and `afterprint` restores, never persisting | No `@page` (size, margins), no page numbers, no running header/footer, no cover |
| Hidden in print: header controls, `.btn`, `.table-filter`, `.doc-search`, param panels, playground buttons, column menu, WebGL stage controls | The swatch strip and the sticky header itself still print; WebGL canvases print blank (no `preserveDrawingBuffer`); cytoscape prints at screen resolution with no theme guarantee; playground prints panes without output |
| `break-after: avoid` on h2/h3; `break-inside: avoid` on figures, callouts, spec-meta, table rows, steps, checklist, milestones, diff pairs, changelog entries | `pre.doc-code` is `overflow-x: auto` → clipped on paper; `.diagram-stage` keeps the zoom controller's pixel size; `.doc-toc` prints as an unnumbered list on page 1 |
| Charts re-theme synchronously (`chart.update('none')`) | Mermaid re-render is async → known race with the print snapshot (documented as a tip: "toggle light before printing") |
| Spec headers (`.spec-meta`: Status / Version / Owners / Date / Source) and changelog versions exist on screen only | No machine-readable identity; PDFs are made by hand through the print dialog; the vendored `export_pdf.py` handles single diagrams only |

**Spike (2026-11-30, Google Chrome 158 headless `--print-to-pdf` — the same print pipeline
Playwright's `page.pdf()` uses):**

| Feature | Result |
|---|---|
| `@page { size: A4; margin }`; named page `page: landscape` with its own size/margins | ✓ page 3 came out A4 landscape |
| Margin boxes: `@top-right { content: "…" }`, `@bottom-center { content: counter(page) " of " counter(pages) }` | ✓ on every page, including the named landscape page |
| Running title via `string-set` / `string()` | ✗ not rendered → use a custom property set by the shared script |
| TOC page numbers via `target-counter(attr(href), page)` | ✗ not rendered → two-pass in the pipeline (§3.4) |
| `beforeprint` fires during print-to-PDF | ✓ (handler output appeared in the PDF) |

Environment: Python 3.12, Chrome 158, `pdfinfo` + ghostscript present; Python Playwright
**not installed** here (1.65 on PyPI; `page.pdf(outline=, tagged=)` exist since 1.42) —
phase 0 installs it for development only.

---

## 3. Target design

### 3.1 Page setup and presets — `PRINT-MODE` v4 (template shared block)

All print CSS stays inside the existing `PRINT-MODE` `@media print` block (the contract
scoping exemption for bare selectors lives there) plus the kit's own `@media print` block
for `.doc` rules. The `PRINT-MODE:BEGIN/END` markers and the twin names are kept, so the
existing tests extend instead of being rewritten.

| Control | Mechanism | Default |
|---|---|---|
| Sheet | `@page { size: A4; margin: 16mm 15mm 18mm 15mm }`; named pages `sheet-letter`, `sheet-a3`, `sheet-a4-landscape`, `sheet-a3-landscape`, selected by `html[data-page]` → `body { page: sheet-… }` | `a4` |
| Landscape section in a portrait document | `.doc-landscape { page: sheet-a4-landscape }` wrapper around one wide table/figure; Chromium breaks before and after it | opt-in |
| Running header | `@top-left { content: var(--print-title) }`, `@top-right { content: var(--print-stamp) }` — plain-text custom properties set once at boot from `<title>` and the identity meta (§3.2) | on |
| Running footer | `@bottom-left { content: var(--print-footer) }` (source note), `@bottom-right { content: "Page " counter(page) " of " counter(pages) }` | on |
| Cover | `@page cover { margin: 0 }` with all four boxes set to `content: none`; `header.doc-cover { page: cover; break-after: page }` (§3.2) | document genres ≥ 2 printed pages |
| Color preset | `html[data-print="brand"]` = today's `print-color-adjust: exact`; `"economy"` = white surfaces, hairline borders, black text, no shadows, `print-color-adjust: economy` | `brand` |
| Mode | `html[data-print-mode="light"]` = the twin override (today); `"as-is"` disables it so plates/slides print as displayed | `light` |
| Breaks | `html[data-breaks="auto"]` = heading `break-after: avoid`, `orphans/widows: 3`; `"h2"` = every `h2` starts a page (manuals, specs) | `auto` |

Paper typography: body 10.5 pt / 1.5, h2 15 pt, h3 12.5 pt, code 9 pt with
`white-space: pre-wrap; overflow: visible` (fixes the clipping), tables 9 pt with `thead`
repeated (`display: table-header-group`), links keep their underline. The sticky header
prints static for dashboards (title block) and is removed for `.doc` artifacts (the cover
carries the title); the swatch strip never prints. A **Print** button (`#print-button`,
lucide `printer`, `window.print()`) joins the header actions for every genre.

Browser note: margin boxes work in Chromium and Firefox; Safari ignores them and its
dialog supplies its own header/footer. The pipeline is the primary consumer, so this is
graceful degradation only.

### 3.2 Version identity (agent-authored, machine-readable)

New `<head>` contract in every generated artifact:

```html
<meta name="artifact-version" content="0.3.0" />           <!-- only when the SOURCE has one -->
<meta name="artifact-date" content="2026-11-30" />          <!-- always -->
<meta name="artifact-status" content="Review" />            <!-- optional: Draft / Review / Approved -->
<meta name="artifact-source" content="docs/importer-spec.md" /> <!-- optional -->
```

Rules (agent + skill):

- `artifact-date` is always set: the artifact's date (generation date, or the source's
  Date when it has one).
- `artifact-version` only when the source carries one — `.spec-meta` Version for specs,
  the newest `.cl-version` for release notes, the target version for migration manuals.
  **Never invented.** `document.title` stays the running title (already required).

Consumers:

- **CSS variables at boot** (shared script, dashboards too): `--print-title =
  document.title`; `--print-stamp = [v<version> · ]<date>[ · <status>]`; `--print-footer
  = "Source: <source>"` or the standing "Markdown remains the source of truth" note.
  Plain text set before anything renders — no timing involved.
- **Cover block** `header.doc-cover` (first child of `.doc-body`, agent-authored,
  optional): eyebrow (genre / badge), `.cover-title`, subtitle, and a meta list built from
  the identity + `.spec-meta` (Version · Date · Status · Owners). On screen it is the
  document's hero; in print it is a full sheet.
- **PDF**: file name `<stem>-v<version>.pdf` (else `<stem>.pdf`), `--date-stamp` appends
  `-YYYY-MM-DD`; Title from `<title>`, Subject / Keywords / CreationDate written
  post-render when `pypdf` is importable (§3.4). Different versions never overwrite each
  other.
- `.spec-meta` stays the on-screen truth for specs; if both exist and disagree, the kit
  warns in the console.

### 3.3 Deterministic print output and interactive components

- **Mermaid print clones** (fixes the race): `renderAllMermaid()` renders every diagram
  twice — the live SVG and a light-theme clone in a sibling `.diagram-print` wrapper
  (screen `display: none`; print shows the clone, hides the live stage). Re-rendered on
  every `theme:change`; unique ids; natural size (`max-width: 100%`, `max-height: 230mm`);
  never touched by the zoom controller. `beforeprint` keeps the CSS + chart swap and drops
  the Mermaid step.
- **Charts**: the `beforeprint` swap already redraws synchronously; add `devicePixelRatio:
  2` during the swap (restored after) so canvases stay crisp; `max-height: 120mm` in print.
- **Diagram stages**: print CSS releases the controller's inline size
  (`width/height: auto !important; max-width: 100%`); controls hidden (already).
- **Canvas stages** (`webgl-stage`, `graph-stage`): kit snapshot — on `beforeprint` (and at
  boot for `as-is`) render once and `toDataURL()` in the same task (the WebGL renderer is
  created without `preserveDrawingBuffer`); cytoscape uses `cy.png()`. Writes
  `<img class="print-only">` into the stage; print shows the image, hides canvas + controls.
- **Playground**: prints the code pane and the current output pane (code only when the
  output is empty), stacked; buttons hidden (already).
- **Before/after slider** stacks its panes (already); **state-machine simulator,
  geo-stage, SVG figures** print as vectors; **param panels, search, sort indicators** hidden.
- **Readiness flag**: `html[data-print-ready]` is set once clones + charts + snapshots
  exist for the current theme. The pipeline waits for it; the browser does not need to —
  everything is already in the DOM before the print event.

### 3.4 PDF export — `scripts/export_pdf.py` + `/export-pdf`

Shipped with the package (`scripts/` is already in `files`). Same conventions as the
diagram `export_pdf.py`: never auto-install, 15 s `networkidle` then `window.stop()` with
a warning, `document.fonts.ready`.

```
python3 scripts/export_pdf.py <artifact.html> [--out FILE | --out-dir DIR]
  [--page a4|letter|a3|a4-landscape|a3-landscape] [--preset brand|economy]
  [--as-is] [--breaks auto|h2] [--no-cover] [--date-stamp] [--no-toc-pages]
  [--allow-offline] [--timeout-ms N] [--json]
```

1. **Preconditions.** `python3 -c "import playwright"`, else exit 2 with the install line.
   Browser discovery: `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` → Playwright's Chromium →
   `channel="chrome"` (installed Chrome/Edge) → the install instruction. Read-only; no
   downloads.
2. **Load.** `file://` URL, `networkidle` + fallback, fonts. If the CDNs did not load
   (`Chart` / `mermaid` undefined while the artifact uses them) fail with "needs
   network", unless `--allow-offline` (prints without charts/diagrams and says so).
3. **Options → DOM, never to the file** (P8): `page.evaluate` sets
   `html[data-page|data-print|data-print-mode|data-breaks]`, `emulate_media(media="print")`,
   then wait for `data-print-ready` (warning on timeout).
4. **Render.** `page.pdf(format, print_background=True, prefer_css_page_size=True,
   outline=True, tagged=True)`; margins from CSS `@page` (phase-0 spike: confirm
   Playwright's unset `margin` lets CSS win; else pass the same values).
5. **TOC page numbers** (two-pass, needs `pypdf`; skipped otherwise with a note). Pass 1 →
   text per page → each TOC heading located in document order after the TOC page →
   `data-print-page` on the TOC links (`a::after { content: " " attr(data-print-page) }`)
   → pass 2. Pagination is stable because the TOC length does not change; the script
   asserts equal page counts and iterates once if not.
6. **Metadata** (with `pypdf`): Title (`<title>`), Subject (`artifact-status`), Keywords
   (`artifact-source`), CreationDate. Chromium writes the Title regardless.
7. **Output.** `<stem>[-v<version>][-YYYY-MM-DD].pdf` next to the artifact or in
   `--out-dir`; refuses to overwrite a *different* version's file. Prints path, pages,
   sheet and skipped niceties; `--json` for the agent.

`/export-pdf <artifact.html> [flags]` (`prompts/export-pdf.md`): locates the package
through a new installer token `__PACKAGE_DIR__` in the agent (same mechanism as
`__DIAGRAM_SKILL_DIR__`), checks Playwright read-only, runs the script, passes warnings
through, reports the path. Agent rule: a PDF request never goes through the Playwright
MCP (no PDF tool there) and never drives the browser's print dialog.

`npm run make:pdf` regenerates the reference PDFs (§3.6).

### 3.5 Agent and skill rules

`agents/artifact-forger.md` — new **Print & PDF** section:

- Identity meta rules (§3.2); `.doc-cover` for document genres of two or more printed
  pages; `data-breaks="h2"` for manuals and specs; `.doc-landscape` for tables wider than
  ~6 columns; `data-print="economy"` and `data-print-mode="as-is"` only on request
  ("handout", "save ink", "print as shown").
- Every interactive component has a printed form (§3.3); the agent never relies on
  hover-only content — print captures one frame.
- PDF requests → `/export-pdf` / `scripts/export_pdf.py`; missing Playwright → show the
  install line and offer the browser's Print → Save as PDF.
- Fix the stale `v2` in the staleness paragraph while touching it (also scheduled in the
  diagram plan — do it once, here).

`skills/artifact-forger/SKILL.md`: trigger phrases ("PDF", "print version", "handout",
"export as PDF") and a two-line summary of identity + presets.

### 3.6 Examples, tests, docs

- **Examples** (`make-examples.mjs`): identity meta on all 15 (narrative dates; versions
  where the source has one — the importer tech-spec 0.3.0, release notes 0.3.0, any other
  `.spec-meta` Version); `.doc-cover` on 7 of the 9 document-genre artifacts (decision
  and roadmap stay cover-less to show the opt-out); one `.doc-landscape` wide table
  (report-world-presence); `data-page="a4-landscape"` on the dashboard starter;
  `examples/pdf/` holds 3 committed reference PDFs (report, tech-spec, manual; ≤ 2 MB
  total) linked from the gallery index, regenerated at release; the rest gitignored.
- **Tests**
  - `template.test.ts`: marker `v4`; `@page`, `@page cover`, `counter(page)`,
    `--print-title|stamp|footer`, `.diagram-print`, `data-print-ready`, `.doc-cover`,
    `#print-button`, the four meta names.
  - `kit.test.ts` (happy-dom): identity composition (version + date + status; date only
    when there is no version — nothing invented); one clone per `MERMAID_DIAGRAMS` entry,
    hidden on screen, re-rendered on `theme:change`; `data-print-ready` after boot; cover
    meta from identity + `.spec-meta`, warning on mismatch; snapshot writes
    `img.print-only` for a mocked canvas stage; print button calls `window.print()`.
  - `agent.test.ts`: identity rules, printed-form rule, `export_pdf.py` + `/export-pdf`,
    `__PACKAGE_DIR__`.
  - `package.test.ts`: script present, `py_compile` when `python3` exists, prompt
    frontmatter valid.
  - `export.test.ts` (new; skipped without Python Playwright or network): exports two
    examples to a temp dir; asserts `%PDF` header, A4 via `pdfinfo` when present, ≥ 2
    pages, `-v0.3.0` in the tech-spec file name, and that a dark-mode session yields no
    dark page (mean luminance of `pdftoppm` page renders > 0.8).
- **Docs**: `docs/user-guide.md` "Printing / PDF" rewritten (presets, identity, cover,
  landscape, the script, what Safari users should expect); README feature matrix rows;
  CHANGELOG 0.4.0 (one entry shared with diagram view v2).

### 3.7 Coordination with diagram view v2

- This plan lands first and introduces `contract:artifact-forger v4`; the diagram plan's
  §3.3/§3.4 then add `.svg-stage` / `.doc--plate` print rules **inside the PRINT-MODE v4
  block** — editorial SVG uses CSS variables, so it follows the twins with no clone;
  plates export through `data-page` + `--as-is`.
- `export_pdf.py` is artifact-level; the diagram `export_pdf.py` stays diagram-level
  (unchanged until its own phase-2 adapters). Both share one install rule and one
  read-only check.
- One re-bootstrap for users at 0.4.0 covers both.

---

## 4. Decisions (settled 2026-11-30)

| # | Decision | Rationale |
|---|---|---|
| P1 | Scope = **PDF export + version identity** (operator) | "PDF versioning" read as both: produce PDF versions, and make each carry its version/date. |
| P2 | Renderer = **Python Playwright**, new `scripts/export_pdf.py` (operator) | One export runtime for the whole package (diagram-design already ships Python Playwright). Cost: Python for non-diagram users — mitigated by the "never auto-install, show the line" rule and Chrome-channel discovery (no browser download when Chrome exists). |
| P3 | Release = **0.4.0 / contract `v4`**, shared with diagram view v2 (operator) | One re-bootstrap; the diagram plan's print rules build on this block. |
| P4 | Running header/footer via **CSS margin boxes + custom properties set at boot** | Verified in the spike; `string-set` is unavailable. Playwright `display_header_footer` templates rejected: they would give the pipeline a different footer from the browser's. |
| P5 | **Mermaid light clones** instead of a `beforeprint` re-render | Only Mermaid is async; precomputing removes the one race without touching the chart path. |
| P6 | Identity in **`<head>` meta tags**, composed into CSS variables and read by the script | Machine-readable, invisible on screen unless the cover shows it, works for dashboards; the PDF name and metadata derive from it. |
| P7 | TOC page numbers and PDF metadata via **optional `pypdf`** | Chromium has no `target-counter` or metadata API; the nicety degrades to "no page numbers / Title only" with a printed note. |
| P8 | Pipeline options are applied **to the DOM at render time, never written into the file** | The artifact stays the single source of truth; `--preset economy` does not fork the file. |
| P9 | Reference PDFs: **3 committed, rest gitignored** | Reviewable output in the gallery without a binaries dump. |
| P10 | `PRINT-MODE` markers and twin names are **kept**; content extends in place | Tests and the "keep the whole shared script region" agent rule survive unchanged. |

---

## 5. Phases

Each phase ends with `npm test` green, examples regenerated, CHANGELOG entry.

### Phase 0 — Spikes and the export skeleton (no contract change)

- `pip install playwright` + Chromium on the dev machine only; the read-only check lives
  in the prompt, never in the package install.
- Spikes: CSS `@page` margins vs Playwright `margin`; `page:` on `body` for the named
  sheets; `outline` / `tagged` output (bookmarks visible); `pypdf` text extraction on a
  Chromium PDF; `devicePixelRatio` bump crispness; clone render cost on the 4-diagram
  examples.
- `scripts/export_pdf.py` v0 (works against today's `v3` print mode): preconditions, load
  + fallbacks, readiness wait, `page.pdf`, versioned naming, `--json`. `prompts/export-pdf.md`;
  installer token `__PACKAGE_DIR__`; agent/skill PDF-request rule; `npm run make:pdf`.
- Tests: `package.test.ts` + `export.test.ts` (skip-aware) on two examples.
- **Value:** every existing artifact can become a versioned PDF immediately.

### Phase 1 — Template: PRINT-MODE v4 + kit (contract `v4`)

Through **EGM brief → draft → Goldfish → resolve** before implementation (design-contract
change).

- Shared block: `@page` + named sheets, margin boxes from the custom properties, presets
  (`data-print`, `data-print-mode`, `data-breaks`), header/swatch print rules, print
  button, identity → CSS variables, `print-ready` flag.
- `renderAllMermaid()` → clones; chart DPR bump; canvas snapshots; playground print form.
- Kit: cover (screen hero / full sheet), TOC print page (`data-toc-print` when ≥ 4
  entries), landscape wrapper, code/table typography, `.doc` header removal.
- Tests per §3.6; examples regenerated with identity + covers + the landscape table; 3
  reference PDFs.

### Phase 2 — Pipeline v1 + docs

- Options → DOM, `--allow-offline`, two-pass TOC page numbers + metadata (`pypdf`),
  overwrite protection, `--json`; `make:pdf` over all examples.
- User guide "Printing / PDF", README matrix, CHANGELOG 0.4.0; `install:agent` refreshed.
- Render-and-look review of all 15 example PDFs — the 5 interactive ones prove the
  printed forms of playground, WebGL, cytoscape, dataset explorer and the before/after
  slider — in light and dark sessions.

---

## 6. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Python Playwright is a heavy optional dependency for non-diagram users | Never required by the package; the browser dialog still works; Chrome-channel discovery avoids the ~150 MB browser download; the prompt reports the exact install line |
| Margin boxes differ across engines | The pipeline is Chromium-only and deterministic; Firefox verified once manually; Safari documented as "dialog header/footer" |
| Clones double Mermaid render time on large documents | Examples have ≤ 4 diagrams; measured in the phase-0 spike; clones render after first paint |
| Two-pass TOC mislocates a heading that also appears in a cross-reference | Search in document order after the TOC page; assert a stable page count; `--no-toc-pages` to disable; failure downgrades to no numbers with a note |
| Cover identity disagrees with the on-screen `.spec-meta` | Kit warns on mismatch; the agent rule sources both from the same place |
| CDN-dependent artifacts fail offline in the pipeline | Detected and reported; `--allow-offline` discloses missing charts/diagrams in the summary |
| Two template work streams (this + diagram view v2) | §3.7: this lands first; one marker bump; one 0.4.0 CHANGELOG entry |
| Committed PDFs churn the repository | 3 files, ≤ 2 MB, regenerated only at release |

---

## 7. What changes, what does not

**Changes:** `_template.html` (PRINT-MODE block, kit print rules, `renderAllMermaid`,
header button, identity composition), `agents/artifact-forger.md`,
`skills/artifact-forger/SKILL.md`, `scripts/install-agent.mjs` (`__PACKAGE_DIR__`),
`scripts/make-examples.mjs`, new `scripts/export_pdf.py`, `prompts/export-pdf.md`,
`package.json` (`make:pdf`), `examples/` (+ `pdf/`), tests, `docs/user-guide.md`, README,
CHANGELOG, `.gitignore`.

**Does not change:** the five palettes and light/dark theming, the `--print-*` twin
mechanism, genre routing, the `diagram-design` skill (byte-identical until its own phase
2), the `file://`-safe single-file contract (no new CDN, no build step), and the
"never edit project templates" rule (upgrade = re-bootstrap).

---

## 8. Next step

Phase 0 is mechanical and reversible. On approval: install Playwright for development,
run the spikes, ship the export skeleton — then take Phase 1 (PRINT-MODE v4) through
`/egm-brainstorm` → `/egm-draft` → Goldfish → resolve gate, since it changes the design
contract.

---

## 9. Implementation notes (2026-12-01)

What shipped, and where it departed from §3:

- **Charts render at ≥2× always** (`devicePixelRatio: Math.max(window.devicePixelRatio, 2)`) instead of a DPR bump during the print swap: Chart.js 4 reads the option only when the context is acquired, so `update('none')` and `resize()` ignore a runtime change (spiked on the dashboard example).
- **The `beforeprint` handler no longer flips `state.mode`**: it re-themes the charts to `printTheme()` only; Mermaid needs nothing because its light clone exists before any print event. The localStorage write-back hack is gone with it.
- **TOC gets its own page only under a cover** (`data-toc-print="on"` = cover present and ≥ 4 headings): a short interactive artifact with four headings otherwise wasted its first page.
- **Paper is white**: `--print-bg` is forced to `#ffffff` for print; surfaces, borders and text keep the palette's light values.
- **Cover header suppression** is injected as a `style[data-print-cover]` rule (`@page :first { … none }`) because `string-set()` is unavailable and `@page :first` cannot be made conditional in CSS; the script's `--no-cover` removes that element and the cover.
- `html[data-cover] body > header` (not `header`) hides the sticky page header — the cover is itself a `<header>`.
- **`data-breaks="h2"` exempts the first `h2`**: with a cover/TOC the body already starts at the top of a page; otherwise the spec header sat alone on a page.
- **Responsive charts**: the script sizes the viewport to the sheet and calls `chart.resize()` before every `page.pdf()` — without it the first pass paginated differently from the TOC pass.
- New `--mode light|dark` flag loads the artifact in that session mode (needed to prove dark sessions print light; useful with `--as-is`).
- cytoscape snapshots use `cy.png({ full: false })` — the fitted viewport the reader sees; `full: true` clipped edge labels.
- The before/after slider prints both panes unclipped with the handle hidden.

Verification: `PYTHON_BIN=.venv/bin/python3 npm test` (67/67, including the integration test that asserts a dark-mode session prints with the same luminance as a light one, and `--as-is` prints dark). Render-and-look over all 15 examples: cover, numbered TOC, chapter breaks, landscape dataset page, Mermaid clones, WebGL/cytoscape snapshots, playground output, geo map, diff pairs all print correctly.
