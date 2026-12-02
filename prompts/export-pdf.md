---
description: Export an artifact-forger HTML artifact to a versioned PDF (print stylesheet, bookmarks, TOC page numbers, metadata)
argument-hint: "<artifact.html> [more.html ...] [--out FILE | --out-dir DIR] [--page a4|letter|a3|a4-landscape|a3-landscape] [--preset brand|economy] [--as-is] [--breaks auto|h2] [--no-cover] [--date-stamp] [--no-toc-pages] [--allow-offline] [--json]"
---

Export the artifact HTML file(s) at `$ARGUMENTS` to PDF with the package's `scripts/export_pdf.py`. The PDF is the artifact printed through its own PRINT-MODE v4 stylesheet: `@page` sheet, running header/footer with page numbers, cover, light Mermaid clones — plus bookmarks from headings, a versioned file name and (when `pypdf` is installed) TOC page numbers and PDF metadata.

Full argument string: `$ARGUMENTS`

## Required behavior

1. Locate the package. The installed agent definition (`~/.pi/agent/agents/artifact-forger.md`) has `__PACKAGE_DIR__` replaced with the absolute package path; the script is `<package dir>/scripts/export_pdf.py`. If the agent file is not at hand, locate the package through the `artifact-forger` skill path Pi advertises for `skills/artifact-forger/SKILL.md` (the package root is its grandparent). Do not assume the package lives under the current working directory.
2. Precondition, read-only: `python3 -c "import playwright"`. If it fails, show this line verbatim and stop — never install anything:
   `python3 -m pip install playwright && python3 -m playwright install chromium` (an installed Google Chrome or Edge is used instead when present).
3. Run `python3 <package dir>/scripts/export_pdf.py $ARGUMENTS`. If no output option is given the PDF lands next to the artifact as `<name>[-v<version>].pdf` (the version comes from the artifact's `artifact-version` meta tag). Never drive the Playwright MCP for PDFs (it has no PDF tool) and never open a browser print dialog on the user's behalf.
4. Pass every `warning:` line through to the user (offline CDNs, missing pypdf niceties, page-count moves). Report the written path(s), page count and sheet. With `--json`, summarize the JSON instead of dumping it.

## Flags

- `--out FILE` (single input) / `--out-dir DIR` — where to write; default next to the artifact.
- `--page a4|letter|a3|a4-landscape|a3-landscape` — sheet; default is the artifact's own `html[data-page]`, else A4.
- `--preset brand|economy` — `economy` prints a toner-saving draft (white surfaces, hairline borders).
- `--as-is` — print as displayed (keeps dark mode) instead of the forced light palette.
- `--breaks auto|h2` — `h2` starts every `h2` on a new page (manuals, specs).
- `--no-cover` — drop the cover page and print the running header on page 1.
- `--date-stamp` — append the artifact date to the file name.
- `--no-toc-pages` / `--no-meta` — skip the TOC page numbers / PDF metadata passes.
- `--allow-offline` — print even if the artifact's pinned CDNs did not load (diagrams/charts will be missing; the summary says so).
- `--json` — machine-readable summary.

Flags are applied to the DOM at render time only; the artifact file is never modified.

Report only verified results from this run.
