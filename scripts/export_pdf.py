#!/usr/bin/env python3
"""Export artifact-forger HTML artifacts to versioned PDF files.

Renders each artifact exactly as the browser's Print dialog would (PRINT-MODE
v4: ``@page`` sheets, running header/footer, cover, light Mermaid clones), then
adds what the dialog cannot: bookmarks from headings, a versioned file name and
— when ``pypdf`` is importable — TOC page numbers and PDF metadata.

Playwright for Python is required and never auto-installed. The artifact itself
needs network access for its pinned CDNs unless ``--allow-offline``.

Usage::

  python3 scripts/export_pdf.py <artifact.html> [more.html ...]
      [--out FILE | --out-dir DIR]        # default: next to the artifact
      [--page a4|letter|a3|a4-landscape|a3-landscape]
      [--preset brand|economy] [--as-is] [--mode light|dark] [--breaks auto|h2] [--no-cover]
      [--date-stamp] [--no-toc-pages] [--no-meta] [--no-overwrite]
      [--allow-offline] [--timeout-ms N] [--json]

Options are applied to the DOM at render time only — the artifact file is never
modified. Exit codes: 0 ok, 1 export failure, 2 usage / precondition.
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import sys
from dataclasses import dataclass, field

NETWORK_IDLE_TIMEOUT_MS = 15_000
READY_TIMEOUT_MS = 10_000
PAGES = ("a4", "letter", "a3", "a4-landscape", "a3-landscape")
PLAYWRIGHT_FORMAT = {"a4": "A4", "letter": "Letter", "a3": "A3", "a4-landscape": "A4", "a3-landscape": "A3"}
# sheet size in CSS px (96 dpi) — used to lay the page out before printing
SHEET_PX = {"a4": (794, 1123), "letter": (816, 1056), "a3": (1191, 1684),
            "a4-landscape": (1123, 794), "a3-landscape": (1684, 1191)}

INSTALL_HINT = """\
Playwright for Python is required (never auto-installed):
  python3 -m pip install playwright
  python3 -m playwright install chromium      # or keep an installed Google Chrome / Edge (detected automatically)
Optional niceties (TOC page numbers, PDF metadata) need:  python3 -m pip install pypdf"""


def fail(message: str, code: int = 2) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(code)


def warn(message: str) -> str:
    print(f"warning: {message}", file=sys.stderr)
    return message


# --------------------------------------------------------------------------- #
# Result record
# --------------------------------------------------------------------------- #

@dataclass
class Export:
    source: pathlib.Path
    out: pathlib.Path | None = None
    pages: int = 0
    sheet: str = "a4"  # html[data-page] of the artifact, or --page
    title: str = ""
    version: str = ""
    date: str = ""
    status: str = ""
    source_note: str = ""
    toc_numbers: int = 0
    metadata: str = "skipped"
    warnings: list[str] = field(default_factory=list)

    def summary(self) -> str:
        parts = [f"{self.pages} page{'s' if self.pages != 1 else ''}", self.sheet]
        if self.version or self.date:
            parts.append(" · ".join(p for p in (f"v{self.version}" if self.version else "", self.date) if p))
        if self.toc_numbers:
            parts.append(f"toc page numbers: {self.toc_numbers}")
        parts.append(f"metadata: {self.metadata}")
        return f"wrote {self.out} — " + " · ".join(parts)


# --------------------------------------------------------------------------- #
# Playwright bootstrap
# --------------------------------------------------------------------------- #

def launch_browser(playwright):
    """Find a Chromium without ever downloading anything.

    Order: $PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH → Playwright's own build (only
    if present on disk) → installed Google Chrome → installed Edge.
    """
    from playwright.sync_api import Error as PlaywrightError

    env_path = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
    if env_path:
        if not pathlib.Path(env_path).is_file():
            fail(f"PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH does not exist: {env_path}")
        return playwright.chromium.launch(executable_path=env_path)
    try:
        if playwright.chromium.executable_path and pathlib.Path(playwright.chromium.executable_path).is_file():
            return playwright.chromium.launch()
    except PlaywrightError as err:  # pragma: no cover - depends on local install
        warn(f"bundled Chromium failed to start ({err.__class__.__name__}); trying installed browsers")
    for channel in ("chrome", "msedge"):
        try:
            return playwright.chromium.launch(channel=channel)
        except PlaywrightError:
            continue
    fail("no Chromium available.\n" + INSTALL_HINT)


def require_playwright() -> None:
    try:
        import playwright  # noqa: F401
    except ImportError:
        fail("Python Playwright is not installed.\n" + INSTALL_HINT)


def has_pypdf() -> bool:
    try:
        import pypdf  # noqa: F401
        return True
    except ImportError:
        return False


# --------------------------------------------------------------------------- #
# Page helpers
# --------------------------------------------------------------------------- #

IDENTITY_JS = """() => {
  const meta = (n) => { const el = document.querySelector('meta[name="' + n + '"]'); return el ? (el.getAttribute('content') || '').trim() : ''; };
  const needsMermaid = !!document.querySelector('[id^="mermaid-"]');
  return {
    title: document.title || '',
    version: meta('artifact-version'), date: meta('artifact-date'),
    status: meta('artifact-status'), source: meta('artifact-source'),
    printModeV4: document.documentElement.hasAttribute('data-print-ready'),
    page: document.documentElement.getAttribute('data-page') || '',
    needsMermaid, mermaidLoaded: typeof mermaid !== 'undefined',
    needsChart: !!document.getElementById('sample-chart'), chartLoaded: typeof Chart !== 'undefined',
    hasToc: !!document.querySelector('.doc-toc a[href^="#"]'),
    hasCover: !!document.querySelector('.doc-cover'),
  };
}"""


def load_artifact(page, src: pathlib.Path, timeout_ms: int, allow_offline: bool, mode: str = "") -> dict:
    from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

    if mode:
        # the artifact restores its mode from localStorage: set it before any script runs
        page.add_init_script(f"try {{ localStorage.setItem('artifact-mode', {json.dumps(mode)}); }} catch (e) {{}}")
    page.goto(src.as_uri(), wait_until="domcontentloaded")
    try:
        page.wait_for_load_state("networkidle", timeout=timeout_ms)
    except PlaywrightTimeoutError:
        # Proxied networks can stall webfont subrequests past any deadline:
        # cancel what is left and go on with fallback typography.
        page.evaluate("window.stop()")
        warn(f"{src.name}: network idle not reached in {timeout_ms} ms — continuing with whatever loaded")
    page.evaluate("document.fonts.ready.then(() => true)")
    info = page.evaluate(IDENTITY_JS)
    if info["title"] in ("", "Artifact Template"):
        warn(f"{src.name}: <title> is the template default — the running header and PDF Title will read '{info['title']}'")
    missing = []
    if info["needsMermaid"] and not info["mermaidLoaded"]:
        missing.append("Mermaid")
    if info["needsChart"] and not info["chartLoaded"]:
        missing.append("Chart.js")
    if missing and not allow_offline:
        fail(f"{src.name}: pinned CDNs did not load ({', '.join(missing)}) — the artifact needs network; "
             "use --allow-offline to print without them (diagrams/charts will be missing)")
    if missing:
        warn(f"{src.name}: printing without {', '.join(missing)} (--allow-offline)")
    return info


def apply_options(page, opts, info: dict) -> None:
    """Presets go to the DOM at render time, never to the file (P8)."""
    attrs = {}
    if opts.page:
        attrs["data-page"] = opts.page
    if opts.preset != "brand":
        attrs["data-print"] = opts.preset
    if opts.as_is:
        attrs["data-print-mode"] = "as-is"
    if opts.breaks != "auto":
        attrs["data-breaks"] = opts.breaks
    if attrs:
        page.evaluate("(a) => { for (const [k, v] of Object.entries(a)) document.documentElement.setAttribute(k, v); }", attrs)
    if opts.no_cover and info["hasCover"]:
        page.evaluate("""() => {
          document.querySelector('style[data-print-cover]')?.remove();
          document.documentElement.removeAttribute('data-cover');
          document.querySelector('.doc-cover')?.remove();
        }""")


def wait_print_ready(page, src: pathlib.Path, info: dict) -> None:
    from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

    if not info["printModeV4"]:
        warn(f"{src.name}: template without PRINT-MODE v4 (no data-print-ready flag) — printing as-is")
        return
    try:
        page.wait_for_selector("html[data-print-ready='true']", state="attached", timeout=READY_TIMEOUT_MS)
    except PlaywrightTimeoutError:
        warn(f"{src.name}: print-ready flag not set within {READY_TIMEOUT_MS} ms — printing anyway")


def render_pdf(page, out: pathlib.Path, sheet: str) -> None:
    """Lay the document out at the sheet's CSS-pixel size *before* printing.

    Chromium reflows to the page width inside page.pdf(), but responsive
    charts (Chart.js) pick that width up asynchronously — a PDF taken during
    the reflow can paginate differently from the next one. Sizing the viewport
    to the sheet and resizing the chart registry synchronously makes every
    pass identical (the TOC two-pass relies on that).
    """
    width, height = SHEET_PX.get(sheet, SHEET_PX["a4"])
    page.set_viewport_size({"width": width, "height": height})
    page.emulate_media(media="print")
    page.evaluate("() => { (typeof charts !== 'undefined' && charts ? charts : []).forEach(c => { try { c.resize(); } catch (e) {} }); }")
    page.wait_for_timeout(150)
    kwargs = dict(path=str(out), format=PLAYWRIGHT_FORMAT.get(sheet, "A4"), print_background=True,
                  prefer_css_page_size=True)
    try:
        page.pdf(outline=True, tagged=True, **kwargs)  # Playwright >= 1.42
    except TypeError:
        page.pdf(**kwargs)


# --------------------------------------------------------------------------- #
# TOC page numbers (two-pass) and metadata — both need pypdf
# --------------------------------------------------------------------------- #

def page_texts(pdf: pathlib.Path) -> list[str]:
    from pypdf import PdfReader

    reader = PdfReader(str(pdf))
    return [(page.extract_text() or "") for page in reader.pages]


def normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def add_toc_page_numbers(page, pdf: pathlib.Path, info: dict, render, label: str) -> int:
    """Locate every TOC heading in the rendered PDF and print its page number.

    Chromium has no ``target-counter()``, so this is a second pass. Only a TOC
    with its own page (``data-toc-print="on"``, set by the kit when a covered
    document has four or more headings) is numbered: an inline TOC shares its
    page with the first headings, so numbers would add nothing. The TOC page is
    the one carrying the TOC title; headings are then located in document order
    from the page after it. Pagination is stable because the TOC length does
    not change; if the page count moves, one more pass is taken.
    """
    toc = page.evaluate("""() => ({
      own: document.querySelector('.doc-toc')?.getAttribute('data-toc-print') === 'on',
      title: (document.querySelector('.doc-toc .toc-title')?.textContent || 'Contents').trim(),
      headings: [...document.querySelectorAll('.doc-toc a[href^="#"]')].map(a => a.textContent.trim()),
    })""")
    headings = toc["headings"]
    if not toc["own"] or len(headings) < 2:
        return 0
    pages = page_texts(pdf)
    if len(pages) < 2:
        return 0
    norm = [normalize(t) for t in pages]
    marker = normalize(toc["title"]).lower()
    toc_pages = [
        i for i, t in enumerate(norm)
        if marker and marker in t.lower() and sum(1 for h in headings if normalize(h).lower() in t.lower()) >= max(2, len(headings) // 2)
    ]
    start = (max(toc_pages) + 1) if toc_pages else 0
    numbers: dict[str, str] = {}
    cursor = start
    for h in headings:
        key = normalize(h).lower()
        if not key:
            continue
        found = next((i for i in range(cursor, len(norm)) if key in norm[i].lower()), None)
        if found is None and cursor > start:  # TOC order and body order disagree: look back once
            found = next((i for i in range(start, cursor) if key in norm[i].lower()), None)
        if found is not None:
            numbers[h] = str(found + 1)
            cursor = found
    if not numbers:
        warn(f"{label}: TOC page numbers: no heading located in the PDF text — leaving the TOC unnumbered")
        return 0
    page.evaluate("""(m) => {
      for (const a of document.querySelectorAll('.doc-toc a[href^="#"]')) {
        const n = m[a.textContent.trim()];
        if (n) a.setAttribute('data-print-page', n); else a.removeAttribute('data-print-page');
      }
    }""", numbers)
    before = len(pages)
    render()
    after = len(page_texts(pdf))
    if after != before:
        warn(f"{label}: TOC page numbers: page count moved ({before} → {after}); one more pass")
        return add_toc_page_numbers(page, pdf, info, render, label)
    return len(numbers)


def write_metadata(pdf: pathlib.Path, exp: Export) -> None:
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import NameObject, TextStringObject

    reader = PdfReader(str(pdf))
    count = len(reader.pages)
    writer = PdfWriter(clone_from=reader)  # clones pages, outline, tags and the Info dict
    metadata = writer.metadata
    if metadata is None:
        from pypdf.generic import DictionaryObject
        metadata = DictionaryObject()
    metadata[NameObject("/Title")] = TextStringObject(exp.title or exp.source.stem)
    if exp.status:
        metadata[NameObject("/Subject")] = TextStringObject(f"{exp.status} · {exp.date}" if exp.date else exp.status)
    if exp.source_note:
        metadata[NameObject("/Keywords")] = TextStringObject(exp.source_note)
    metadata[NameObject("/Creator")] = TextStringObject("pi-artifact-forger")
    writer.metadata = metadata
    tmp = pdf.with_suffix(".meta.pdf")
    with open(tmp, "wb") as fh:
        writer.write(fh)
    os.replace(tmp, pdf)
    exp.metadata = "written"
    if len(PdfReader(str(pdf)).pages) != count:
        warn("metadata pass changed the page count — check the output")


# --------------------------------------------------------------------------- #
# Output naming
# --------------------------------------------------------------------------- #

def output_path(src: pathlib.Path, info: dict, opts, out_dir: pathlib.Path | None) -> pathlib.Path:
    """<stem>[-v<version>][-YYYY-MM-DD].pdf — versions never share a file."""
    stem = src.stem
    if info["version"] and not stem.endswith(info["version"]):
        stem += f"-v{info['version']}"
    if opts.date_stamp and re.fullmatch(r"\d{4}-\d{2}-\d{2}", info["date"] or ""):
        stem += f"-{info['date']}"
    target = (out_dir or src.parent) / f"{stem}.pdf"
    if opts.no_overwrite and target.exists():
        fail(f"refusing to overwrite {target} (use a different --out-dir or remove the file)")
    return target


def export_one(browser, src: pathlib.Path, opts) -> Export:
    from playwright.sync_api import Error as PlaywrightError

    page = browser.new_page()
    try:
        info = load_artifact(page, src, opts.timeout_ms, opts.allow_offline, opts.mode)
        exp = Export(source=src, sheet=opts.page or (info["page"] if info["page"] in PAGES else "a4"))
        apply_options(page, opts, info)
        wait_print_ready(page, src, info)
        exp.title, exp.version, exp.date = info["title"], info["version"], info["date"]
        exp.status, exp.source_note = info["status"], info["source"]

        target = output_path(src, info, opts, opts.out_dir)
        if opts.out and len(opts.inputs) == 1:
            target = opts.out
        target.parent.mkdir(parents=True, exist_ok=True)

        def render() -> None:
            render_pdf(page, target, exp.sheet)

        render()
        if info["hasToc"] and not opts.no_toc_pages:
            if has_pypdf():
                exp.toc_numbers = add_toc_page_numbers(page, target, info, render, src.name)
            else:
                warn(f"{src.name}: TOC page numbers skipped (pypdf not installed)")
        if not opts.no_meta:
            if has_pypdf():
                write_metadata(target, exp)
            else:
                warn(f"{src.name}: PDF metadata skipped (pypdf not installed; Title comes from <title>)")
        exp.out = target
    finally:
        page.close()

    from pypdf import PdfReader  # optional; pdfinfo-free page count fallback below

    try:
        exp.pages = len(PdfReader(str(exp.out)).pages)
    except ImportError:
        exp.pages = page_count_bytes(exp.out)
    return exp


def page_count_bytes(pdf: pathlib.Path) -> int:
    data = pdf.read_bytes()
    return len(re.findall(rb"/Type\s*/Page[^s]", data))


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #

def parse_args(argv: list[str]) -> argparse.Namespace:
    ap = argparse.ArgumentParser(prog="export_pdf.py", description="Export artifact-forger artifacts to versioned PDFs.")
    ap.add_argument("inputs", nargs="+", type=pathlib.Path, help="artifact .html file(s)")
    ap.add_argument("--out", type=pathlib.Path, help="output file (single input only)")
    ap.add_argument("--out-dir", type=pathlib.Path, help="output directory (default: next to the artifact)")
    ap.add_argument("--page", choices=PAGES, help="sheet (default: the artifact's html[data-page], else a4)")
    ap.add_argument("--preset", choices=("brand", "economy"), default="brand", help="brand = palette colors, economy = toner-saving draft")
    ap.add_argument("--as-is", action="store_true", help="print as displayed (keep dark mode) instead of forced light")
    ap.add_argument("--mode", choices=("light", "dark"), default="", help="session mode to load before printing (irrelevant unless --as-is)")
    ap.add_argument("--breaks", choices=("auto", "h2"), default="auto", help="h2 = every h2 starts a page")
    ap.add_argument("--no-cover", action="store_true", help="drop the cover page and print the running header on page 1")
    ap.add_argument("--date-stamp", action="store_true", help="append the artifact date to the file name")
    ap.add_argument("--no-toc-pages", action="store_true", help="skip TOC page numbers")
    ap.add_argument("--no-meta", action="store_true", help="skip PDF metadata")
    ap.add_argument("--no-overwrite", action="store_true", help="fail instead of overwriting an existing output")
    ap.add_argument("--allow-offline", action="store_true", help="print even if the pinned CDNs did not load")
    ap.add_argument("--timeout-ms", type=int, default=NETWORK_IDLE_TIMEOUT_MS, help="network idle timeout (default 15000)")
    ap.add_argument("--json", action="store_true", help="machine-readable summary on stdout")
    return ap.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    opts = parse_args(argv or sys.argv[1:])
    for src in opts.inputs:
        if not src.is_file():
            fail(f"source file not found: {src}")
    if opts.out and len(opts.inputs) != 1:
        fail("--out accepts a single input; use --out-dir for several")
    if opts.out and opts.out_dir:
        fail("--out and --out-dir are mutually exclusive")
    require_playwright()

    from playwright.sync_api import sync_playwright

    results: list[Export] = []
    with sync_playwright() as playwright:
        browser = launch_browser(playwright)
        try:
            for src in opts.inputs:
                results.append(export_one(browser, src.resolve(), opts))
        finally:
            browser.close()

    if opts.json:
        print(json.dumps([r.__dict__ | {"source": str(r.source), "out": str(r.out) if r.out else None} for r in results], indent=2))
    else:
        for r in results:
            print(r.summary())
    return 0 if results else 1


if __name__ == "__main__":
    sys.exit(main())
