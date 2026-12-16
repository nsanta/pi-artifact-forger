# User guide

Everything you can ask for and everything you get. This guide covers the
package as of 0.6.0 (contract `artifact-forger v7`).

---

## 1. Generating artifacts

Open a pi session in any project and describe what you want in plain language.
The session delegates to the `artifact-forger` agent (or falls back to the
bundled skill when the agent is not installed), bootstraps the project's
`artifacts/_template.html` if needed, writes `artifacts/<name>.html`, opens it
in your default browser on Linux, macOS and Windows, and returns only the path
plus a one-line summary — the design system never enters your session's context.

### Genre auto-detection

You do not need to name a genre. The agent reads the content's shape:

| Your content looks like… | Genre you get |
|---|---|
| KPIs, time series, comparisons, monitoring views | **Dashboard** |
| A summary of work or events mixing prose and data | **Report** |
| A proposal, design, or contract under review (technical framing) | **Tech spec** |
| A proposal framed around users, problem, and solution | **Product spec** |
| A decision record as the deliverable (ADR, trade-off analysis, "compare options") | **Decision** |
| A milestone or phase plan as the main deliverable | **Roadmap** |
| A procedure to follow (manual, runbook, how-to, SOP) | **Manual** |

Precedence rules, in order:

1. An explicit override in your request always wins ("make it a tech spec",
   "as a runbook", "como manual").
2. Spec/review framing outranks data presence — a proposal with a success-
   metrics section is a spec, not a report.
3. Special cases: a decision-records *section* inside a proposal stays a tech
   spec; a rollout *section* inside a product spec stays a product spec; a
   decision record only becomes the **Decision** genre when it is the
   deliverable itself.
4. Ambiguity: a prose spine with any data → report. Prose is never forced
   onto a dashboard layout.

Two ready-made structures ride on other genres: **release notes / changelogs**
(rendered with a version rail and before/after diffs inside the report genre)
and **migration guides** (manual genre with warning callouts and diffs).

### Per-artifact overrides

- Palette: *"use the nordic palette"* — five palettes: dusk (default),
  editorial, nordic, okabe-ito, botanical.
- Mode: *"dark mode"*, *"light mode"* — default is light.
- Diagram look: `classic` (default), `handDrawn` for explainers, `neo` for
  dashboards — same Mermaid source either way.
- Genre: always overridable, per the precedence rules above.
- Print: *"make it printable"*, *"landscape"*, *"A4 / Letter / A3"*, *"every
  section on its own page"* set the sheet and break presets on the artifact
  (`data-page`, `data-breaks`); *"handout"* / *"save ink"* selects the
  `economy` draft preset; *"print as shown"* keeps dark mode on paper
  (`data-print-mode="as-is"`). See [Printing / PDF](#printing--pdf).
- PDF: *"export this as PDF"*, *"PDF version"*, *"print version"* runs the
  package's export script (below) instead of asking you to print by hand.

### Honesty rules

Real data from your task is used as-is. Invented data is badged `Sample Data`
in the header; estimates carry an `Estimates` badge. Artifacts that present a
plan or spec end with: *"Markdown remains the source of truth — this artifact
is a projection for review."*

### Project bootstrap and the template contract

The first artifact in a project copies the canonical template to
`artifacts/_template.html`. That file is the versioned design contract — it is
never edited by the agent, and it carries a version marker
(`contract:artifact-forger v7` — v4 added PRINT-MODE v4: sheets, running
header/footer, covers, identity, and the PDF export; v5 palette-colours gantt
bars and pins a gantt's width to its stage; v6 builds the Document Kit from its
readable source with comments and indentation stripped — same behaviour,
smaller artifacts; v7 adds a Content-Security-Policy meta that pins the
allowed remote origins and blocks network egress, frames and forms, and the
kit renders all dynamic DOM through text nodes instead of HTML strings).

- If your project's copy predates the marker (stale), document-genre artifacts
  still work: the build (`forge build`) embeds the current kit into the
  generated artifact and reports the stale template; the agent relays that line.
- Upgrading the project template is a **full re-bootstrap**: delete
  `artifacts/_template.html` and generate again — the next `forge build`
  re-bootstraps it from the canonical. Never patch it in place.

### Assembling and checking artifacts from the command line

`scripts/forge.mjs` is the deterministic assembler behind the examples: it
copies the template's shared regions byte for byte and inserts only your
content, so nothing has to read the ~100 KB contract. Node built-ins only, no
network. It is also the structural validator the examples are held to.

```sh
node <package>/scripts/forge.mjs build --project <dir> --spec spec.json --body body.html [--authoring a.js] [--out <path>]
node <package>/scripts/forge.mjs check artifacts/*.html [--json]
node <package>/scripts/forge.mjs components
```

- `--project` only locates `<dir>/artifacts/_template.html` (bootstrapped from
  the canonical template when missing, never modified; a stale copy gets the
  current Document Kit inline, exactly once) and the default output directory;
  the other paths resolve against the current directory. Without `--out` the
  artifact lands in `<dir>/artifacts/<kebab-case title>.html`.
- `spec.json` — `genre` (`dashboard`, `report`, `tech-spec`, `product-spec`,
  `manual`, `decision`, `roadmap`, `simulation`), `title`, `badge`, `subtitle`,
  `identity` (`date` as `YYYY-MM-DD`; optional `version`, `status`, `source`),
  optional `html` presets (`page`: `letter` | `a3` | `a4-landscape` |
  `a3-landscape`; `breaks`: `h2`; `print`: `brand` | `economy`; `printMode`:
  `as-is`), `diagrams` (`{id: mermaid source}`; each id a JS identifier such
  as `reviewFlow`, it becomes a key of `MERMAID_DIAGRAMS`), `extraScripts`
  (pinned `<script src="https://…@version…"></script>` tags, optionally with
  `integrity="sha384-…"` + `crossorigin="anonymous"`), `replaceStarter`
  (default `true` for every genre except `dashboard`) and `strip`
  (`{chart, mermaid}` overrides of the auto-detect: Chart.js stays when the
  content has a `<canvas>`, Mermaid when it has a `.diagram-stage` or
  `diagrams`; Lucide is never stripped).
- `--body` is the artifact's content — the starter replacement for document
  genres, or a dashboard's `<main>` between the kept starter markers;
  `--authoring` is optional inline JS placed right before the Document Kit.
  Every value is inserted literally — spec text fields are HTML-escaped, so a
  title, badge, subtitle or identity value can never inject markup — and
  content that would break the inline script (`</script`, backticks or `${`
  in a diagram source, an unpinned or malformed-`integrity` `extraScripts`
  entry, or a script host outside the pinned CDN allowlist) is rejected before
  anything is written. The assembled artifact is run through `check` first: a
  build whose output would fail it (a document without `.doc-footer`, an inline
  `fetch(`, an off-sequence `Fig. N`, …) exits 1 naming the failures and writes
  nothing. Usage errors (missing arguments, unknown flags, a missing `--spec` or
  `--body`) exit 2 with the usage line on stderr.
- The report is a few lines of plain text — written path and size, contract
  version, CDN tags kept/stripped, `bootstrapped`, the stale notice and one
  `warning:` per skipped region — never HTML.

`check` reads each artifact the way a browser parses it (comments, script and
style bodies, elements and their nesting — omitted `</p>`/`</li>` end tags do
not change a verdict) and names every failure with its line: the
`<!DOCTYPE html>` … `</html>` envelope, balanced `<script>`/`<style>`, the
`contract:artifact-forger vN` marker, paired `GENRE:` marker comments, a dated
`artifact-date`, the `.doc-footer` of a document layout, `Fig. N` captions
running 1, 2, 3…, `&lt;`/`\_` escape leftovers, `@latest`, and `fetch(`,
dynamic `import(` or `import`/`export` statements in inline JS. For
`contract:artifact-forger v7` documents it also requires the CSP meta
(`default-src 'none'`, pinned style/font/script origins, no network connect,
frames or objects), rejects remote subresources outside the font hosts, frames,
objects/embeds, forms, meta refresh, remote SVG hrefs and CSS `url()`/`@import`,
refuses `XMLHttpRequest`/`WebSocket`/`EventSource`/`sendBeacon` in inline JS,
and validates every `<script src>` against the pinned-CDN policy (allowlisted
host, pinned version, SRI + `crossorigin="anonymous"` on jsDelivr); v6
documents keep the older rule set so existing artifacts stay valid. Exit 1
when any file fails (2 for a usage error); `--json` prints one document with an
entry per file.

`components` prints `resources/artifact-forger/COMPONENTS.md` byte for byte:
the selector / purpose / required-children cheat sheet of the kit and shell
vocabulary (callouts, tables, code, figures, spec headers, steps, checklists,
prereqs, pros/cons, milestones, diffs, changelogs, covers, the interactive
stages and the Mermaid holder), so neither you nor the agent has to read the
contract to know what to write. It takes no arguments and is what the
`artifact-forger` agent runs instead of reading the template.

---

## 2. Using artifacts

Artifacts are single self-contained HTML files. Double-click them, open them
from your browser, or share them — everything (styles, scripts, fonts via CDN,
icons) is inline or pinned; no server, no build, no dependencies on the
project.

### Theming

Every artifact carries the palette selector and a light/dark toggle in its
header. Your choice persists in the browser (localStorage) per artifact origin.
All charts and diagrams re-theme live — switching palette or mode never
requires a reload.

### Diagrams

- Diagrams start **fit to their container** — small and wide diagrams fill the
  stage; oversized ones scale down to fit entirely.
- **Zoom out / 100% / Zoom in** buttons sit on each diagram card; 100% always
  means fit-to-container. When zoomed past the container, the stage scrolls.
- **Copy** copies the Mermaid source; **SVG** downloads the diagram at its
  natural size regardless of on-screen zoom.

### Document reading layout

Document genres (report, tech-spec, product-spec, manual, decision, roadmap)
use a reading layout instead of cards:

- Sticky **table of contents** on the left (a plain block on narrow screens),
  built from headings with active-section highlighting.
- A ~72-character reading column with the genre's structure and components.
- **Figures** are numbered and captioned by the generator ("Fig. 1 — …") and
  the numbering is validated.

### Search

Press `Ctrl+K` (or `Cmd+K`), or `/` when no input is focused:

- Type to search headings and section text; heading matches rank first.
- `↑` / `↓` to move, `Enter` to jump, `Esc` or click the backdrop to close.
- Focus returns to where you were when you opened it.

### Tables

- Click a column header — or focus it and press `Enter` / `Space` — to sort.
  Click again to reverse. Numeric columns sort numerically; `aria-sort` keeps
  it screen-reader friendly.
- Tables marked filterable get a **filter box** that hides non-matching rows
  as you type.

### Maps

Artifacts with geographic data embed a real **vector map** (world-atlas countries, Natural Earth data) rendered with d3-geo projections:

- **Choropleth**: countries colored by value on a five-step scale from the artifact's palette; a legend shows the value bins.
- **Markers**: cities or points of interest placed by real latitude/longitude.
- **Hover** any region or marker for its name and value; **scroll** to zoom, **drag** to pan, **double-click** to reset the view.
- An accessible **data table** (collapsed below the map) lists every region and marker with its value.

Map geometry is embedded in the artifact — maps render offline like everything else.

### Components you will see

| Component | Where |
|---|---|
| Callouts (note / warning / decision / danger) | All document genres |
| Spec header (Status, Version, Owners, Date, Source) | Tech spec, product spec, decision |
| Numbered steps with states (done / current / pending) | Manual, roadmaps |
| Checklists | Manuals, milestones |
| Prerequisite chips | Manuals |
| Pros/cons pairs | Decision records |
| Comparison / data tables | Everywhere |
| Before/after diff pairs | Interface changes, migrations, release notes |
| Version rail (changelog) | Release notes, roadmaps |
| Milestone rail with status and owners | Roadmaps |
| Geographic maps (choropleth + markers) | Any genre with geographic data |

Checkboxes are deliberately **not** persisted — reloading resets them, so a
runbook never shows stale completion state.

### Printing / PDF

Every artifact prints as a document, in any genre, from the browser's Print
dialog (or the **Print** button in the header), and can be exported to a
versioned PDF file with the same layout.

**What prints**

- Sheet: A4 by default (`@page`), `Letter` / `A3` / landscape sheets via
  `html[data-page]` (the dashboard example prints on A4 landscape). A block
  wrapped in `.doc-landscape` gets its own landscape page inside a portrait
  document.
- Running header: artifact title (left) and the **version stamp** (right):
  `v<version> · <date> · <status>`, built from the artifact's identity meta.
- Running footer: the source of truth (left) and `Page N of M` (right).
- Cover: documents of two or more printed pages open with a full-sheet cover
  (eyebrow, title, subtitle, Version · Date · Status · Owners · Source). With a
  cover, a TOC of four or more entries gets its own numbered page. Short and
  interactive artifacts print without a cover and keep the sticky header as a
  static title block.
- Presets: `data-breaks="h2"` (manuals, specs) starts every `h2` on a new page;
  `data-print="economy"` prints a toner-saving draft (white surfaces, hairline
  borders); `data-print-mode="as-is"` prints dark mode as displayed.
- Colors: the page stays white; surfaces, borders and text follow the palette's
  light values regardless of the on-screen mode. Mermaid diagrams print from a
  light clone that exists before the print job (no re-render race), charts
  re-render synchronously to light, WebGL and cytoscape stages print from a
  snapshot, playgrounds print code plus the current output, and buttons,
  filters, search and parameter panels are hidden.
- Not supported: Safari ignores the running header/footer (its dialog supplies
  its own); Chromium has no CSS `target-counter()`, so TOC page numbers come
  from the export script, not from the print dialog.

**Version identity**

The agent fills four `<head>` tags in every artifact: `artifact-date` (always),
`artifact-version` (only when the source carries one — never invented),
`artifact-status`, `artifact-source`. They feed the stamp, the cover, the PDF
file name and the PDF metadata. A spec's cover must agree with its on-screen
`.spec-meta`; the kit warns in the console when it does not.

**Exporting a PDF**

```sh
python3 <package>/scripts/export_pdf.py artifacts/<name>.html            # → <name>[-v<version>].pdf next to it
python3 <package>/scripts/export_pdf.py artifacts/<name>.html --out-dir pdf --page letter --date-stamp
python3 <package>/scripts/export_pdf.py artifacts/*.html --json           # several at once, machine-readable summary
```

In a pi session just ask: *"/export-pdf artifacts/spec.html"*, or *"give me a
PDF of this"*. The script prints the artifact through its own print stylesheet
with Chromium (Playwright for Python), then adds bookmarks from the headings, a
tagged PDF, a versioned file name (`spec-v1.2.pdf`, `--date-stamp` appends the
date), TOC page numbers and metadata (Title / Subject / Keywords) when `pypdf`
is installed. Flags: `--page a4|letter|a3|a4-landscape|a3-landscape`,
`--preset brand|economy`, `--as-is` (+ `--mode dark` to load a dark session),
`--breaks auto|h2`, `--no-cover`, `--no-toc-pages`, `--no-meta`, `--allow-offline`
(the pinned CDNs need network), `--json`. Options are applied to the page at
render time only — the artifact file is never modified.

Playwright for Python is required and never auto-installed:
`python3 -m pip install playwright` and `python3 -m playwright install chromium`,
or keep an installed Google Chrome / Edge (detected automatically). Without it,
the browser's Print → Save as PDF still gives the same layout minus the TOC
page numbers and metadata.

### Keyboard reference

| Keys | Context | Action |
|---|---|---|
| `Ctrl+K` / `Cmd+K` | Document artifacts | Open search |
| `/` | No input focused | Open search |
| `↑` / `↓` | Search results open | Move selection |
| `Enter` | Search result selected | Jump to section |
| `Esc` | Search open | Close, restore focus |
| `Tab` | Search open | Cycle within the panel |
| `Enter` / `Space` | Table header focused | Sort by that column |

---

## 3. Genre reference

Each genre's structure, with the shipped example that demonstrates it:

| Genre | Structure | Example |
|---|---|---|
| Dashboard | KPI row · chart card · diagram card | `dashboard-quarterly-spend.html` |
| Report | TL;DR hero · metrics strip · findings · appendix | `report-sprint-42.html` |
| Tech spec | Spec header · overview · goals · architecture (figure) · data model · rollout · interface changes (diff) | `tech-spec-importer-service.html` |
| Product spec | Spec header · problem · users · solution · UX flow (`handDrawn`) · success metrics (chart) · rollout | `product-spec-onboarding.html` |
| Manual | Audience · prerequisites · steps · verification · troubleshooting · glossary | `manual-importer-runbook.html` |
| Decision | Spec header · context · options with pros/cons · comparison matrix · decision · consequences · revisit conditions | `decision-queue-vendor.html` |
| Roadmap | Header meta · timeline (gantt) · milestone rail · dependencies & risks · roadmap changelog | `roadmap-platform-2027h1.html` |
| Release notes | Summary · Added/Changed/Fixed/Removed rail · upgrade steps · notable diff | `release-notes-importer-0.3.0.html` |

Open `examples/index.html` to browse them all with live palette/mode controls.

---

## 4. Maintaining

| Task | Command / action |
|---|---|
| Run the test suite | `npm test` |
| Type-check the tests and scripts / lint the scripts | `npm run typecheck` / `npm run lint` |
| (Re)install the agent + canonical template | `npm run install:agent` |
| Check whether the installed agent + template still match the package — run it after every package update (`pi install`, `git pull`); read-only, `ok` / `stale` / `missing` per installed file, exit `0` when both copies are current | `npm run install:agent -- --check` — a non-zero exit means `npm run install:agent` |
| Run the TypeScript type-check over the tests | `npm run typecheck` |
| Rebuild the template's Document Kit after editing its source (`resources/artifact-forger/_document-kit.html`) | `npm run build:template` — then regenerate `examples/`; `-- --check` reports stale without writing, exit 1 |
| Regenerate `examples/` from the template | `npm run make-examples` (`-- --with-geo` to refresh the embedded map); `-- --check` compares without writing, exit 1 when stale |
| Verify the committed template and examples are current | `npm run build:template -- --check && node scripts/make-examples.mjs --with-geo --check` |
| Check artifact structure (envelope, balance, markers, identity, footer, figures, escapes, CDN pins, inline JS) | `node scripts/forge.mjs check artifacts/*.html [--json]` |
| Print the component cheat sheet (`COMPONENTS.md`: selector / purpose / required children) | `node scripts/forge.mjs components` |
| Regenerate the three reference PDFs in `examples/pdf/` | `PYTHON_BIN=<python with Playwright> npm run make:pdf` |
| Export any artifact to PDF | `python3 scripts/export_pdf.py <artifact.html> [--out-dir DIR]` or `/export-pdf` in a session |
| Verify an artifact renders (headless Chrome/Chromium) | `node scripts/check-render.mjs artifacts/<name>.html` (`--json`, `--viewport N`) |
| Open an artifact in the default browser (Linux, macOS, Windows) — the agent's own open step | `node scripts/open-artifact.mjs artifacts/<name>.html`; `--dry-run` prints the opener and launches nothing |
| Upgrade a project's design contract | Delete `artifacts/_template.html` and generate an artifact — the next `forge build` re-bootstraps the canonical |

Where things live after `npm run install:agent`:

- Agent: `~/.pi/agent/agents/artifact-forger.md`
- Canonical template: `~/.pi/agent/artifact-forger/_template.html`
- Everything else stays in the package (skill ships with pi packages; examples
  and design docs live in the repository).

After a package update (a fresh `pi install` or a `git pull`), run `npm run install:agent -- --check` from where the package lives: it renders what the installer would write, compares it with each of these two files and prints one line per file — `ok`, `stale` or `missing` — with the installed path. It changes nothing. Exit code `0` means both copies are current; a non-zero exit means running `npm run install:agent`.

### Verifying an artifact

`node scripts/check-render.mjs artifacts/<name>.html` opens the artifact headless in a Chrome or Chromium that is already on the machine and prints one compact block with what a reader would see (here for `examples/roadmap-platform-2027h1.html`):

```text
render check  examples/roadmap-platform-2027h1.html
browser       Google Chrome 158.0.8127.36 · viewport 1280×800 · 1.0 s
console       0 errors · 0 warnings
diagrams      1
  gantt   rendered · viewBox 702×196 · applied 566×158 · fit 0.81 · text 10.5 px
charts        n/a (no Chart.js)
doc           TOC 8 entries · scrollspy ok · Ctrl+K palette ok
identity      title "Platform Roadmap — H1 2027" · stamp "2026-11-24" · footer "Source: docs/roadmap-h1-2027.md"
print         data-print-ready true · light clones 1/1
OK
```

- `--json` prints the same facts as one JSON object; `--viewport N` renders at another width (default `1280`, the height is fixed at 800).
- What is checked: console errors and warnings (only the Tailwind Play CDN production notice is filtered), every Mermaid holder — rendered or not, SVG viewBox against the applied size, the fit and the estimated text size (warnings below fit 0.6 or 9 px text, and for an SVG stuck at the browser's 300 px default) —, Chart.js canvases (instance mounted, container height), and for document genres the TOC entry count, the scrollspy and the `Ctrl+K` palette; then the print identity on `<html>` and the light clones a print job would use.
- Exit codes: `0` ok or skipped, `1` failures (a console error or uncaught exception, an unrendered diagram, a boot that did not complete, a needed library that did not load, an unresponsive page), `2` usage.
- The browser is detected — `$PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, then `google-chrome` / `chromium` / `chromium-browser` / `chrome` on `PATH`, then Playwright's cached Chromium; the next one is tried when one fails to start — and never installed. Without one the check skips with a notice.
- The artifact needs network for its pinned CDNs: when they are unreachable the check skips with a notice (`render check skipped: CDN unreachable (…)`) instead of reporting every diagram as unrendered.
- The artifact file is never modified: the browser opens it over `file://` with a fresh profile in a temp directory that is removed afterwards.
