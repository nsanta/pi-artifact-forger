# Plan — Bring diagram-design into pi-artifact-forger (diagram view v2)

**Status:** proposal, decisions §4 settled 2026-11-29; ready to execute.
**Target release:** 0.4.0 (template contract `v4` — the marker was introduced by PRINT-MODE v4, see `plan-print-pdf.md`; diagram view v2 extends the same contract and adds its `.svg-stage` / plate print rules inside that block). Motion + onboarding deferred to 0.5.

**Source:** `../diagram-design` @ `795eec4` (plugin 2.6.181), MIT, © Cathryn Lavery.
**Destination:** this package (Apache-2.0).

---

## 1. Goal

Move *all* the functionality of `diagram-design` into `pi-artifact-forger`, and use the
merge to rebuild the **diagram view**: today a Mermaid-only card with zoom/copy/SVG
buttons; after this, one themed, verified, exportable stage for three diagram engines,
with publication-quality editorial diagrams as a first-class citizen.

Success criteria:

1. Every capability in §7 ("what moves") works from a pi session with only this package installed.
2. Diagrams inside artifacts re-theme live with the palette/mode pickers — Mermaid, editorial SVG, and chart-type diagrams alike — using the artifact's own fonts (Inter + JetBrains Mono).
3. `npm test` stays green; new behavior ships with tests (vitest + the Python verifier harness).
4. No behavior change for existing artifacts until they are regenerated.
5. The npm package stays lean: no upstream example corpus; ~20 new token-based examples replace it.

---

## 2. Where we are

| | pi-artifact-forger 0.3.1 | diagram-design 2.6.181 |
|---|---|---|
| Unit of output | One HTML **artifact** (dashboard / report / spec / manual / decision / roadmap / simulation) | One HTML **diagram** (minimal light, minimal dark, full editorial) |
| Diagram engine | Mermaid 11 (auto-layout) + `graph-stage` (cytoscape) + `webgl-stage` + `sm-sim` + `geo-stage` | Hand-authored **inline SVG** placed by the agent on a 4px grid |
| Look | 5 palettes × light/dark, live re-theme; Inter + JetBrains Mono; Tailwind | One skinnable editorial skin (`paper/ink/muted/soft/accent/link`), light/dark inversion; Instrument Serif + Geist + Geist Mono |
| Types | Anything Mermaid can draw | 52 visual types, each with a layout-grammar reference (upstream ships 3 example variants per type) |
| Quality gates | Figure numbering validated at runtime | `self_check.py` (accessible SVG, single-file, text fit) + `verify_geometry.py` (6 connector rules) + render-and-look PNG review |
| Import | — | draw.io, Mermaid, Excalidraw, PlantUML → extract IR → redraw, with 4 dials + fidelity ledger |
| Export | SVG (natural size) | SVG (stdlib), PNG + PDF (Playwright), registry JSON |
| Branding | 5 fixed palettes | URL/skill/folder onboarding, named client profiles, project marker, system-font mode |
| Motion | `sm-sim` (buttons), WebGL | Static-first `reveal/step/loop` controller with reduced-motion/print contract |
| Packaging | pi package (`skills/*`), agent copied by `install-agent.mjs` | Multi-host plugin (Claude/Codex/Factory/Qoder/Agents) + Pi `prompts/` |

The two systems are **complementary**: diagram-design supplies taste, layout grammar,
verification, import and export; artifact-forger supplies the artifact shell,
five-palette live theming, charts, document genres and interactive stages. The merge
makes editorial diagrams theme-aware (upstream has one skin + inversion) and gives
artifacts a publication-quality diagram path.

Friction points reconciled by the decisions in §4: upstream's fonts (Geist family +
Instrument Serif) are **replaced** by the artifact's Inter + JetBrains Mono; its 245
example HTMLs are **replaced** by ~20 new token-based examples; its "never JetBrains
Mono" rule becomes "mono only for technical content" (what we already do).

---

## 3. Target architecture

### 3.1 One package, two skills, one agent

```
pi-artifact-forger/
├── agents/artifact-forger.md          # learns diagram routing + editorial figures
├── prompts/                           # NEW — pi prompt templates (slash commands)
│   ├── doctor.md  export-diagram.md  import-drawio.md
│   ├── import-excalidraw.md  import-mermaid.md  import-plantuml.md  profile.md
├── resources/artifact-forger/_template.html   # contract v4 (diagram view v2)
├── skills/
│   ├── artifact-forger/SKILL.md       # routing summary + delegation
│   └── diagram-design/                # vendored skill, then adapted (D1: name kept)
│       ├── SKILL.md  references/  scripts/
│       ├── assets/icons.html          # icon browser (kept)
│       ├── assets/examples/*.svg      # NEW — ~20 token-based figure sources
│       ├── LICENSE  ORIGIN.md
├── scripts/
│   ├── install-agent.mjs              # + writes resolved skill path into the agent
│   └── make-examples.mjs              # + diagram gallery + genre artifacts with figures
├── examples/
│   ├── *.html                         # existing 15 + 7 genre artifacts embedding figures
│   └── diagrams/                      # NEW — one plate per figure + index.html
├── tests/                             # vitest (+ python harness bridge)
├── docs/
│   ├── user-guide.md                  # Diagrams section rewritten
│   ├── diagram-design/                # ADRs + cookbook (provenance, not shipped)
│   └── plan-diagram-design-integration.md
└── THIRD_PARTY_LICENSES.md            # NEW
```

- Pi advertises both skills (`pi.skills: ["skills/*"]` already matches). The
  `diagram-design` description is 971 chars — pi's cap is 1024, so rewrites must not
  grow it (upstream's own cap is on SKILL.md bytes: 40,000; it is 33,377 today).
- The **artifact-forger agent** authors editorial figures itself, loading the
  diagram-design skill progressively (SKILL.md → one `type-*.md` →
  `primitives-core.md` only when exact markup is needed), exactly as upstream does.
  No second agent: chaining subagents is awkward, and the agent already has
  read/write/bash for the Python verifiers.
- `install-agent.mjs` replaces a `__DIAGRAM_SKILL_DIR__` placeholder in the agent
  with the resolved package path, so the installed agent can always find the skill.

### 3.2 What a diagram becomes — routing

The agent picks **one engine per figure** (the "would a table do?" gate from upstream
still applies before any diagram):

| Need | Engine | Output |
|---|---|---|
| Diffable doc figure that changes every sprint; quick sequence/gantt | **Mermaid** (unchanged) | `MERMAID_DIAGRAMS` + `.diagram-stage[data-stage=mermaid]` |
| Publication-quality, branded, ≤9 nodes; a diagram *as the deliverable*; slides/social cards | **Editorial SVG** (diagram-design) | `figure.doc-figure.svg-figure` + `.diagram-stage[data-stage=svg]` |
| Interactive exploration of node-link data | `graph-stage` (unchanged) | cytoscape |
| 3D / physics / POC | `webgl-stage` (unchanged) | three.js |
| Geographic | `geo-stage` (unchanged) | d3-geo |
| Existing `.drawio` / `.mmd` / `.excalidraw` / `.puml` / Mermaid figure "made presentable" | **Import pipeline** → editorial SVG | extract IR → 4 dials → redraw → fidelity ledger |

A standalone diagram is a **single-diagram artifact** (the "plate" layout, §3.3). The
three upstream variants collapse into one file: light/dark is the mode toggle, "full
editorial" is the report genre's cards/callouts around the figure. Chart-type diagrams
(bar, line, scatter, gantt…) obey the artifact-forger honesty rule: invented data is
badged `Sample Data`.

### 3.3 Diagram view v2 (user-facing)

Every `.diagram-stage`, Mermaid or editorial, gets the same control bar and gestures:

- **Controls:** zoom out · **Fit** (100% = fit-to-container, today's semantics) · zoom in ·
  **1:1** (natural size) · **Fullscreen** (figure-level, Esc to exit) · **Copy source**
  (Mermaid) · **SVG** · **PNG** (2×, in-browser).
- **Gestures:** drag to pan (drag-to-scroll on the overflow container), wheel to zoom
  (Ctrl/⌘-wheel or pinch; plain wheel scrolls the page), double-click resets to Fit,
  `+` / `-` / `0` when the stage has focus.
- **Mobile:** editorial SVG keeps `min-width = viewBox width` inside a local
  `overflow-x: auto` wrapper (upstream rule); print releases both so the figure scales
  to the sheet whole.
- **Print:** controls hidden (already), figures not split (already), editorial SVG
  prints with the palette's light tokens (CSS vars follow `--print-*` twins).
- **Accessibility:** editorial SVG carries `role="img"`, `aria-labelledby`, first-child
  `<title>` and `<desc>` with slug-prefixed ids; the kit validates this at runtime with
  `console.warn` (same pattern as figure numbering).
- **Container:** clean by default (hairline border, surface background). The dotted
  paper becomes an opt-in modifier (`.diagram-stage--dots`), kept on the dashboard
  starter for continuity.

Why this is better than today: pan/fullscreen/PNG are new; editorial figures no longer
need the dotted "canvas" look; both engines share one mental model; and all of it is
generated by the kit from one `buildStageControls()` — authors write one `<div>` per
figure instead of five buttons.

### 3.4 Template changes (contract `v4`)

Shared script (works on dashboards too):

1. **Diagram role tokens** set by `applyTheme()` alongside the existing vars, derived
   from each palette with per-palette overrides where needed:

   | Token | Derived from | Notes |
   |---|---|---|
   | `--dg-paper`, `--dg-paper-2` | `bg`, `surfaceMuted` | page / container / zone fill |
   | `--dg-ink`, `--dg-muted` | `text`, `textMuted` | strokes, default arrows |
   | `--dg-soft` | `textMuted` (or per-palette) | sublabels |
   | `--dg-rule`, `--dg-rule-solid` | `border` | hairlines |
   | `--dg-accent`, `--dg-accent-tint` | `accent`, 8% mix | 1–2 focal elements |
   | `--dg-link` | a blue-ish `series[i]` per palette | HTTP/API arrows |
   | `--dg-series-1..5` | `series[0..4]` | multi-series diagram types |
   | `--dg-font-name`, `--dg-font-mono` | `'Inter', system-ui, sans-serif` / `'JetBrains Mono', ui-monospace, monospace` (D2) |

   A vitest **contrast gate** (port of upstream `verify-contrast.py`) asserts ≥4.5:1
   for text roles and ≥3:1 for strokes across all 5 palettes × 2 modes.
2. **Authoring syntax for editorial SVG** = valid CSS, so no-JS, print and palette
   switching work with zero runtime painting: `fill="var(--dg-ink)"`,
   `fill="color-mix(in srgb, var(--dg-ink) 40%, transparent)"` for upstream's
   `{ink @ 0.40}`, `font-family="var(--dg-font-name)"`. Upstream's placeholder
   notation maps 1:1; the references change "resolve against style-guide.md" to
   "emit the token". *Spike in phase 1:* confirm `color-mix()` in SVG presentation
   attributes in Chromium/Firefox/WebKit; fallback is a kit pass that rewrites
   `color-mix()` to `rgba()`.
3. **Re-skin resolver** (small compat layer): on boot and on `theme:change`, walk
   `.svg-stage svg` and rewrite `fill`/`stroke` attributes that equal a default-skin
   color (`#2d3142`, `rgba(45,49,66,x)` and the paper/muted/soft/accent/link forms) to
   the matching token expression. With the upstream examples gone this is no longer
   load-bearing — it is a safety net for hex that agents emit from memory or that users
   paste from upstream output. `self_check.py` also rejects default-skin hex in artifacts.
4. **Unified stage controller:** `buildStageControls(stage)`; drag-to-scroll; wheel
   zoom; dblclick/`0` reset; `1:1`; Fullscreen API on the figure with a fixed-overlay
   fallback; keyboard handlers scoped to the focused stage.
5. **Export:**
   - `downloadSvg(id)` — clone, inline resolved `--dg-*` values on the root `<svg>`,
     convert `color-mix()` → `rgba()` for Illustrator/Inkscape/PowerPoint, set
     width/height from the viewBox, optional `--dg-paper` background rect for Mermaid.
   - `downloadPng(id, scale = 2)` — same clone → serialize → `Image` → canvas →
     `toBlob`. Fonts embedded as data URIs: fetch the template's Google Fonts
     stylesheet (Inter + JetBrains Mono only), keep the families/weights the SVG
     uses, inline the woff2 slices, cache per page. If the fetch fails (offline),
     export with fallback fonts and say so in the button label. No Playwright needed
     for PNG anymore.
6. **Standalone plate layout** (`.doc.doc--plate`): no TOC, centered
   `max-width: var(--plate-w, 960px)`, header title/badge/subtitle from the template,
   one full-width figure. Size presets set `--plate-w` and the viewBox
   (`doc-inline` 960, `doc-wide`/`slide-16x9` 1280, `social-og` 1200, …); export
   sizes come from the viewBox × scale as upstream.
7. **Kit additions:** `.svg-stage` CSS (clean container, local scroller, print
   release), accessible-SVG validator (warn), re-skin hook on `theme:change`.
8. Marker bump `contract:artifact-forger v4`; `agent.md` staleness paragraph still
   says `v2` — fix to read the marker generically while touching it.

### 3.5 Skill changes (`skills/diagram-design/`)

Phase 0 vendors the skill **byte-identical** (one auditable import commit = upstream
`795eec4`). Phase 2 adapts it to this package:

| File | Change |
|---|---|
| **Fonts** — `SKILL.md` §4 anti-pattern row, §5 typography, `style-guide.md` Typography / Font source / Korean / Chinese / Cyrillic sections, `output-spec.md` type ramp, `primitive-terminal.md`, `primitive-annotation.md` | Roles map to the artifact fonts: `{node-name}` → Inter 600, `{sublabel}` / `{eyebrow}` / `{arrow-label}` → JetBrains Mono, `{callout}` → Inter italic 14px, `title` → the artifact heading (no serif). "Never JetBrains Mono as a blanket font" → "mono only for technical content; names in Inter 600". Instrument Serif and the "serif is load-bearing" rule are dropped for this package (recorded in `style-guide.md`). The non-Latin fallback stacks keep their Noto additions after Inter / JetBrains Mono. |
| **Label-width budget** — `style-guide.md`, `self_check.py`, `verify_*.py` constants | Measure Inter and JetBrains Mono advances in the phase 1 spike; JetBrains Mono is exactly 0.60em/char, so the 0.60/0.62 budgets are expected to hold — adjust only if measurement says so, and record the numbers. |
| `SKILL.md` §0 | First-run style gate → only when the request is about brand; otherwise the artifact palette is the skin. Keep the gate text, add one line: "inside artifacts the palette selector is the skin". |
| `SKILL.md` §10 | "Templates & variants" → "Start from the canonical artifact template; light/dark = mode toggle; full editorial = report genre; copy a figure from `assets/examples/*.svg` if one fits". `assets/template*.html` removed (`template-motion.html` re-vendored in 0.5). |
| `SKILL.md` §11 | Deliver step writes an artifact (plate or figure) via the artifact-forger rules; fidelity ledger unchanged. |
| `SKILL.md` §12 | Output = artifact; accessible-SVG contract unchanged; export via kit buttons or the Python helpers. |
| `references/style-guide.md` | New section **"Role → artifact token"** (the table in §3.4); inversion rule → mode toggle; `{role @ op}` → `color-mix()`. Default-skin hex tables stay as the *fallback vocabulary* the resolver recognizes. |
| `references/output-spec.md` | Addendum: preset → `--plate-w` / viewBox; container rules describe `.svg-stage`; the "Registered legacy sizes" table (bound to upstream example files) is removed. |
| `references/export.md` | Target selection in artifacts (`[data-diagram]` id, never "first SVG" — Lucide icons are SVGs); PNG without Playwright via the kit; PDF still Playwright. |
| `references/import-*.md` (4) | "Deliver" step → artifact. |
| `references/animation.md` | Unchanged in 0.4 (kit-hosted controller is 0.5). |
| `references/primitive-icons.md`, `-annotation`, `-sketchy`, `-terminal`; 52 × `type-*.md` | Hex → tokens (161 literals in 19 reference files; icons already use `currentColor`). **Examples sections:** the 20 selected types link to `assets/examples/<type>.svg`; the other 32 types get a one-line pointer to the upstream gallery at the pinned commit (illustration only, needs network). Layout grammar untouched. |
| `assets/` | **Prune** in phase 2: 245 `example-*.html`, `index.html`, 5 `template*.html` (git history keeps the import commit). Keep `icons.html`. Add `assets/examples/*.svg` (phase 3). |

Everything else (philosophy, selection guide, anti-patterns, connector rules, budgets,
taste gate, semantic patterns) ships as-is.

### 3.6 Agent and artifact-forger skill

`agents/artifact-forger.md` gains a **Diagrams** section:

- Routing table (§3.2) + "would a table do?" gate + complexity budget pointer.
- Editorial figure contract (markup, tokens, `[data-diagram]`, figcaption numbering).
- "Load the `diagram-design` skill at `__DIAGRAM_SKILL_DIR__`: SKILL.md, then the
  chosen `type-*.md`; `primitives-core.md` for exact markup; `assets/examples/<type>.svg`
  to copy" — progressive, never the whole corpus.
- Verification step: `python3 <skill>/scripts/self_check.py <artifact>` and
  `verify_geometry.py` on the artifact; render-and-look via the Playwright MCP
  browser when available, else `export_png.py`, else disclose "not visually reviewed".
- Honesty: chart-type diagrams with invented data get `Sample Data`; imports never
  invent or silently drop components (fidelity ledger in the return summary).

`skills/artifact-forger/SKILL.md` adds the routing phrases ("editorial", "branded",
"publication-quality", "redraw this .drawio/.mmd/.excalidraw/.puml", "diagram as the
deliverable") and points at the second skill for inline fallback.

- Follow-up for phase 2 ("Skill and agent integration"): once it lands, delegations
  that route through the `diagram-design` skill keep `high` for the `artifact-forger`
  subagent — layout work benefits from it. Keyed on that routing, not on a genre;
  every other delegation keeps the `:medium` thinking level the skill prescribes.

### 3.7 Prompts, packaging, installer

- `package.json`: `files` += `prompts`; `pi.prompts: ["prompts/*.md"]` (explicit
  manifest is already present, so do not rely on conventional-directory discovery);
  `keywords` += `diagrams`, `svg`.
- Ship upstream's 6 Pi prompts plus a new `/import-drawio` that mirrors the upstream
  command (they locate the skill by its advertised path, so
  they work unchanged): `/doctor`, `/export-diagram`, `/import-drawio`,
  `/import-excalidraw`, `/import-mermaid`, `/import-plantuml`, `/profile`.
- Drop `commands/` (Claude/Codex slash commands) and the five host manifests — not
  functionality for a pi package.
- `install-agent.mjs`: copy agent + template as today; substitute
  `__DIAGRAM_SKILL_DIR__` with the resolved package skill directory.

### 3.8 Scripts and verification

Shipped Python (all stdlib except PNG/PDF): move as-is, then adapt minimally in
phase 2/3:

| Script | Adaptation |
|---|---|
| `self_check.py` | Accept the artifact shell (figure wrapper, pinned CDN allow-list, template font link); resolve `var(--dg-*)`/`color-mix()` to the default skin for text-fit and mask checks; reject default-skin hex literals; `--offline` → "no font families beyond the template's". |
| `verify_geometry.py` | Same token resolution for "paper-coloured mask" checks; geometry logic unchanged. |
| `export_svg.py` | Explicit target (`[data-diagram]`), resolve CSS vars to hex in the standalone output. |
| `export_png.py`, `export_pdf.py` | Explicit target; Playwright stays optional (`/doctor` reports it). |
| `*_extract.py` (4) | Unchanged. |

Test harness: `npm run test:python` runs upstream's `test-self-check.py`,
`test-verify-geometry.py`, `test-export-*.py`, `test-verify-*-import.py` (+ fixtures)
when `python3` exists, skipped otherwise; vitest spawns it so `npm test` is one
command. `npm run check:diagram <file>` runs both verifiers for authors.

### 3.9 Examples — ~20 new figures instead of the upstream corpus (D3)

New examples are authored for this package: token-based (`var(--dg-*)`), Inter +
JetBrains Mono, the importer/payment-platform domain the existing examples already
use, `Sample Data` badged, each ≤9 nodes and passing both verifiers + render-and-look.

- **Sources:** `skills/diagram-design/assets/examples/<figure>.svg` — shipped with the
  skill so the type references can point at them and the agent can copy them (small,
  ~250 KB for all 20).
- **Plates:** `examples/diagrams/<figure>.html` + a tabbed `examples/diagrams/index.html`
  (modeled on upstream's gallery), generated by `make-examples.mjs`.
- **Genre artifacts:** 7 new files in `examples/` that embed 12 of the figures next to
  Mermaid figures, proving both engines under one palette.

| # | Figure (type ref) | Plate | Embedded in |
|---|---|---|---|
| 1 | `architecture` — importer platform in production | ✓ | `tech-spec-ingest-api` |
| 2 | `sequence` — OAuth device-code handshake | ✓ | `tech-spec-ingest-api` |
| 3 | `er` — ingest API data model | ✓ | `tech-spec-ingest-api` (+ Mermaid state figure) |
| 4 | `state` — import job lifecycle | ✓ | — |
| 5 | `dependency` — service dependency map with one cycle | ✓ | — |
| 6 | `deployment` — zones, hosts, replicas | ✓ | — |
| 7 | `data-flow` — role-scoped ingest pipeline | ✓ | — |
| 8 | `layers` — platform layer stack | ✓ | — |
| 9 | `quadrant` — vendor shortlist 2×2 | ✓ | `decision-delivery-model` |
| 10 | `loop` — onboarding flywheel | ✓ | — |
| 11 | `org-chart` — support & escalation ownership | ✓ | — |
| 12 | `gantt` — 2027 H1 platform plan (compare Mermaid gantt) | ✓ | — |
| 13 | `timeline` — incident minute-by-minute | ✓ | `report-incident-payments` |
| 14 | `fishbone` — payment retries root cause | ✓ | `report-incident-payments` |
| 15 | `journey` — self-serve onboarding | ✓ | `product-spec-self-serve` (+ Mermaid `handDrawn` flow) |
| 16 | `service-blueprint` — self-serve support | ✓ | `product-spec-self-serve` |
| 17 | `swimlane` — support escalation handoffs | ✓ | `manual-support-escalation` |
| 18 | `steps` — escalation runbook stages | ✓ | `manual-support-escalation` |
| 19 | `architecture-delta` — ingest v0 → v1 topology change | ✓ | `manual-migration-ingest-v1` |
| 20 | `git-graph` — release & hotfix flow | ✓ | `release-notes-importer-1.0` |

Covers 20 of the 52 types; the other 32 keep their layout-grammar references with an
upstream-gallery pointer. If the set needs trimming, drop from the bottom of the
"Embedded in — " rows first (4, 5, 7, 8, 10, 11 are the most generic).

### 3.10 Docs and licensing

- `THIRD_PARTY_LICENSES.md`: MIT notice for diagram-design (© Cathryn Lavery), Tabler
  (MIT), Simple Icons (CC0), log-z/logos (MIT), Devicon (MIT — only under
  `scripts/vendor`, which is not shipped); trademark note. MIT code may be merged into
  an Apache-2.0 project provided these notices travel with it.
- `skills/diagram-design/ORIGIN.md`: upstream URL, commit, version, date, local
  modifications list (fonts, examples pruned, token syntax, artifact output).
- `docs/diagram-design/`: the 21 ADRs + cookbook (provenance; not in `files`).
- `docs/user-guide.md`: "Diagrams" section rewritten (engines, controls, keyboard,
  import, export); README feature matrix + attribution paragraph; `CHANGELOG.md` 0.4.0.

---

## 4. Decisions (settled 2026-11-29 unless noted)

| # | Decision | Rationale |
|---|---|---|
| D1 | **Keep the skill name `diagram-design`** (operator) | Pi advertises it by name; references, prompts and users' muscle memory depend on it. If an upstream install is also present, pi keeps the first discovered skill and warns. |
| D2 | **Inter + JetBrains Mono only; no new fonts** (operator) | One type voice for the whole artifact; no extra font weight. Consequences: font rules rewritten in the skill (§3.5), label budgets re-measured, serif title/callouts dropped. |
| D3 | **Do not ship the 245 upstream examples; author ~20 new token-based figures** (operator) | Package stays ~1.8 MB instead of ~6.7 MB; examples match the artifact shell, fonts and palettes; the upstream corpus survives only in the phase-0 import commit and at the pinned upstream commit. Consequence: 231 reference links rewritten (§3.5). |
| D4 | Scope: **phases 0–3 in 0.4.0; motion + onboarding + profiles → 0.5** (operator) | Diagram view and editorial figures first; motion and brand onboarding are additive and can follow. |
| D5 | Standalone diagram = single themed artifact; variants collapse | One file instead of three; light/dark already exists as a toggle; "full editorial" is the report genre |
| D6 | Editorial SVG authored with CSS custom properties + `color-mix()` | No-JS complete, print-correct, live palette switching with zero painting; upstream `{role @ op}` maps 1:1. Runtime painting of role names was rejected: it breaks no-JS (masks would render black). |
| D7 | One stage controller for Mermaid and SVG; PNG export in-browser | One mental model; no Playwright for the common case |
| D8 | Python scripts ship as-is with minimal adapters; tests bridged into vitest | They are stdlib, battle-tested, and the references cite them by name |
| D9 | MIT notices preserved in `THIRD_PARTY_LICENSES.md` + per-skill `LICENSE` | License compliance |
| D10 | Mermaid stays; routing decides | Diffable docs still want Mermaid (upstream says so too); import pipeline can upgrade an existing Mermaid figure on request |
| D11 | Release 0.4.0, contract `v4` | Additive, backward-compatible for existing artifacts until regenerated |
| D12 | Phase 0 commits the full verbatim import (6.4 MB) before pruning | One auditable commit equal to upstream `795eec4`; future syncs diff against it; the tarball published at 0.4.0 never contains the corpus |

---

## 5. Phases

Each phase ends with `npm test` green, examples regenerated, CHANGELOG entry.

### Phase 0 — Import and wire (no behavior change)

- Copy `skills/diagram-design/` verbatim from the clone; add `LICENSE`, `ORIGIN.md`.
  One commit: "vendor diagram-design @ 795eec4".
- Add `THIRD_PARTY_LICENSES.md`; copy `docs/adr/` + `docs/cookbook.md` to `docs/diagram-design/`.
- `package.json`: `files` += `prompts`; `pi.prompts`; copy the prompts (6 upstream + new
  `/import-drawio`); keywords.
- `install-agent.mjs`: `__DIAGRAM_SKILL_DIR__` substitution in `agents/artifact-forger.md`.
- Tests: `tests/package.test.ts` — skill present, frontmatter valid (name, description
  ≤1024), SKILL.md ≤40,000 bytes, every relative link in SKILL.md + references
  resolves, all 9 scripts present; `prompts/*.md` frontmatter valid.
- Manual check: `pi` lists both skills; `/doctor` runs.
- **Value:** the full upstream feature set is usable from pi immediately (standalone diagrams), unchanged.

### Phase 1 — Diagram view v2 in the template (contract v4)

- Spike: `color-mix()` in SVG attributes across engines; drag-to-scroll + wheel-zoom
  feel; Fullscreen API on `<figure>`; measure Inter / JetBrains Mono advances.
- Shared script: role tokens (+ per-palette overrides), re-skin resolver, `buildStageControls`,
  pan/zoom/fullscreen, `downloadSvg` v2, `downloadPng` with font embedding.
- Kit: `.svg-stage`, `.doc--plate`, accessible-SVG validator, dotted modifier, print rules.
- Tests: template markers (`--dg-ink`, `data-stage`, `buildStageControls`, `downloadPng`, `v4`);
  kit behavior (resolver maps default-skin hex → tokens, idempotent; validator warns on
  missing `aria-labelledby`/`<title>`; controls built per stage; PNG path mocked);
  contrast gate over `THEMES`; existing fit tests unchanged.
- Examples: regenerate the 15 (dashboard keeps Mermaid + the dotted modifier); add the
  first plate (`diagram-architecture.html`) as the contract proof.
- Docs: user-guide Diagrams section; CHANGELOG.

### Phase 2 — Skill and agent integration

- Skill edits per §3.5: fonts → Inter/JetBrains, budgets, SKILL.md §0/§10/§11/§12,
  style-guide token table, output-spec addendum, export target selection, import
  deliver, hex → tokens in references, Examples sections rewritten (20 in-package,
  32 upstream pointers).
- **Prune `assets/`**: 245 examples, `index.html`, 5 templates (D12 keeps them in history).
- Agent "Diagrams" section; artifact-forger skill routing; staleness wording.
- Verifier adapters (`self_check.py`, `verify_geometry.py`: artifact shell + tokens + hex rejection).
- Tests: agent routing markers; `test:python` harness wired (`test-self-check.py`,
  `test-verify-geometry.py`, `test-export-*.py`, `test-verify-*-import.py` + fixtures);
  a vitest test that runs both verifiers over the new examples when python3 exists;
  link-resolution test re-run (now against the pruned tree).

### Phase 3 — Author the 20 figures, gallery, import deliverable, docs

- Author `assets/examples/*.svg` in priority order (rows 1–3, 9, 13–20 first — they
  carry the genre artifacts), each verified: `self_check.py` + `verify_geometry.py` +
  render-and-look.
- `make-examples.mjs`: plates → `examples/diagrams/` + tabbed index; 7 genre
  artifacts in `examples/`; `examples.test.ts` extended (every `.svg-stage svg` has
  role/aria/title/desc, token colors only, `Fig. N` sequential).
- Import commands end-to-end against `scripts/fixtures/*` → artifacts; `/export-diagram`
  prompt updated for artifacts.
- README feature matrix, attribution; `docs/diagram-design/cookbook.md` adapted to this
  package (`R9 Prompt pack` → `prompts/`); CHANGELOG 0.4.0; publish.

### Deferred to 0.5 (D4)

- Kit-hosted motion controller (verbatim logic, scoped per root), static-first,
  reduced-motion, print; `verify-motion.py` adapted; `template-motion.html` re-vendored.
- `ARTIFACT_PALETTES` hook merged into `THEMES` + select; onboarding (`onboarding.md`)
  and profiles (`profiles.md`) retargeted to palettes (`~/.pi/agent/artifact-forger/palettes/`,
  project marker `artifacts/.palette`); runtime contrast warnings.

---

## 6. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Package size (references 1.0 MB + scripts 0.4 MB + icons 0.1 MB + examples ~0.25 MB ≈ 1.8 MB) | Acceptable; measure install time at 0.4.0 |
| Vendored snapshot diverges from upstream (bumped daily) | `ORIGIN.md` pins `795eec4`; the import commit is the diff baseline |
| Agent context: 86 KB template + 33 KB SKILL.md + type reference | Progressive loading enforced by the agent text; zero-context subagent keeps it out of the main session; measure tokens on one real task in phase 2 |
| `color-mix()`/`var()` in SVG attributes differs across engines or export tools | Phase 1 spike; kit rewrite to `rgba()` for exports and as a fallback |
| Inter / JetBrains Mono metrics differ from Geist | Measure in the spike; budgets are conservative (JetBrains Mono is exactly 0.60em/char) |
| Font embedding for PNG fails offline or balloons size | Two families only; restrict to used weights/unicode slices; cache; disclose fallback in the button label |
| Python is a new optional runtime dependency | Core artifacts need none; editorial diagrams need python3 for verifiers/import/SVG export; `/doctor` diagnoses; in-browser PNG/SVG cover most exports |
| 20 authored figures is the largest work item; quality varies | Agent-authored under the type grammars + both verifiers + render-and-look; priority order defined; the set can shrink to 10 |
| Existing artifacts regress | Contract is additive; existing files are static; regenerate examples and diff them in CI |
| Mermaid output looks "AI" next to editorial figures | Routing guidance + the "would a table/Mermaid do?" gate; editorial figures for anything customer-facing |

---

## 7. What moves, what does not

**Moves:** SKILL.md, 75 references (fonts + examples sections adapted), 9 shipped
scripts, `icons.html` + 87-icon catalog, 7 Pi prompts (6 upstream + new `/import-drawio`), the 21 ADRs and the cookbook
(as docs), the third-party license inventory, the Python tests for shipped scripts +
fixtures, and — as *new* work replacing the example corpus — 20 token-based figures.

**Does not move:** `commands/` (Claude/Codex), the five host manifests
(`.claude-plugin`, `.codex-plugin`, `.factory-plugin`, `.qoder-plugin`, `.agents`),
`.github/` CI (docs-sync, screenshot freshness, skin/render lints — the contrast gate
and the self-check/geometry tests are the parts we keep), `CONTRIBUTING.md`,
`CODE_OF_CONDUCT.md`, `PRIVACY.md`, `SECURITY.md`, `FUNDING.yml`, `docs/hero`,
`docs/screenshots`, `assets/logo*` (upstream brand), `scripts/vendor` (build-time icon
sources), `.maintainer-policy.json`, `docs/superpowers`, and — after the phase-0 import
commit — the 245 upstream examples, the gallery `index.html` and the 5 templates (D3).

---

## 8. Next step

Phase 0 is mechanical and reversible: run it on approval, then take Phase 1 (contract
`v4`) through `/egm-brainstorm` → `/egm-draft`, since it changes the design contract.
