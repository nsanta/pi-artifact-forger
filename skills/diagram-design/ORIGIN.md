# Origin

Vendored from [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design) — MIT, © Cathryn Lavery (see `LICENSE`).

| | |
| --- | --- |
| Upstream commit | `795eec4` — `chore(release): bump plugin manifests to 2.6.181` |
| Upstream version | 2.6.181 (SKILL.md `metadata.version` 2.6) |
| Imported | 2026-11-29, byte-identical to `skills/diagram-design/` at that commit, plus this file and `LICENSE` |
| Integration plan | `docs/plan-diagram-design-integration.md` in the package repository |

## Local modifications

None in the import commit. Planned per the integration plan:

- Fonts: Geist / Geist Mono / Instrument Serif → the artifact fonts (Inter + JetBrains Mono).
- Authoring syntax: role placeholders (`{ink}`, `{ink @ 0.40}`) emitted as CSS tokens (`var(--dg-ink)`, `color-mix(...)`).
- Output: diagrams are artifacts built from the canonical `_template.html`; the three upstream variants collapse into one themed file.
- Examples: the upstream `assets/example-*.html` corpus is replaced by token-based figures under `assets/examples/*.svg`.
- Pi prompt templates from upstream `prompts/` ship at the package root (`prompts/`).

## Syncing with upstream

Never re-vendor wholesale. Fetch the upstream commit and diff against this directory — the
path is identical in both repositories, so the import commit is the baseline:

```sh
git fetch https://github.com/cathrynlavery/diagram-design.git <upstream-sha>
git diff <import-commit> FETCH_HEAD -- skills/diagram-design   # what changed upstream
git diff <import-commit> HEAD -- skills/diagram-design         # what we changed locally
```
