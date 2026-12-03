# AGENTS.md

pi-artifact-forger: a pi package that turns plans, reports and data into
single-file, `file://`-safe HTML artifacts on a versioned design contract
(`resources/artifact-forger/_template.html`). Role notes for factory agents live
in `factory/project.md`; the user guide is `docs/user-guide.md`.

## Setup

```sh
npm ci            # or npm install — dev deps only (vitest, happy-dom, typescript)
```

Optional tooling, never auto-installed: Python Playwright for the PDF exporter
(`python3 -m pip install playwright && python3 -m playwright install chromium`)
and `pypdf` for PDF metadata. A `.venv/` with them is gitignored.

There is no dev server. Artifacts are static HTML opened over `file://`;
`examples/index.html` is the gallery of one sample per genre.

## Validation

```sh
npm test                              # vitest run — the whole suite
npm run install:agent                 # refresh ~/.pi/agent copies after editing agents/ or resources/
npm run build:template                # rebuild the kit block of _template.html from resources/artifact-forger/_document-kit.html (after editing the kit)
npm run make-examples                 # regenerate examples/ after a template change (-- --with-geo for the map); built on scripts/forge.mjs
node scripts/forge.mjs check $(ls examples/*.html | grep -v index.html)   # structural validation (skip examples/index.html: empty identity by design)
```

`factory/checks.sh` runs `npm ci --prefer-offline && npm test`.

## Repo rules

- The template is a versioned contract (`<!-- contract:artifact-forger vN -->`).
  Behavior changes bump the marker and add a CHANGELOG entry under
  `[Unreleased]`; stay backward-tolerant (older artifacts embed older copies).
- The template's Document Kit block (between its `<!-- GENRE:DOCUMENT KIT -->`
  markers) is generated: edit the readable source
  `resources/artifact-forger/_document-kit.html`, never the block. Then
  `npm run build:template` (strips comments and indentation, literals kept),
  then regenerate examples.
- Pinned UMD CDN builds only, never `@latest`; no `fetch()`, ESM or relative
  imports in artifacts.
- `examples/` and `examples/pdf/` are generated: never hand-edit.
- `skills/diagram-design/` is a byte-identical upstream import (see its
  `ORIGIN.md`); change it only per `docs/plan-diagram-design-integration.md`.
- Edit the package source, then `npm run install:agent`; never edit the
  installed copies under `~/.pi/agent/` in place.
- `tests/agent.test.ts` and `tests/package.test.ts` pin wording in the agent,
  skill and package files: update the pins in the same change.

## Software factory

`/factory run` builds every open GitHub issue labeled `factory` through
intake → spec → build → gate → review → approve, one PR per issue. State is in
`factory/jobs/` (gitignored); `factory/bin/job` is its only writer. Checks:
`factory/checks.sh`. Project notes for the agents: `factory/project.md`.
Dashboard: `factory/bin/dashboard`, then open
http://127.0.0.1:8000/dashboard.html.

Each job works in its own git worktree, a full checkout of the repo at
`.worktrees/<job-id>` (gitignored). A tool run from the repo root that doesn't
read `.gitignore` sees those copies too; exclude `.worktrees/` in its config.

EGM artifact directory: factory/egm
