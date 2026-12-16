// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const template = readFileSync(resolve(ROOT, "resources/artifact-forger/_template.html"), "utf8");

const kitBlock = template.slice(
  template.indexOf("<!-- GENRE:DOCUMENT KIT -->"),
  template.indexOf("<!-- /GENRE:DOCUMENT KIT -->")
);
const kitScript = kitBlock.slice(
  kitBlock.indexOf("<script>") + "<script>".length,
  kitBlock.lastIndexOf("</script>")
);

function run() {
  (0, eval)(kitScript);
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("document kit behavior", () => {
  it("no-ops on dashboard markup (inertness contract F1)", () => {
    document.body.innerHTML = `
      <header><h1>Dashboard</h1></header>
      <main><nav class="doc-toc"></nav><div id="mermaid-main"></div></main>`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    run();
    expect(document.querySelector(".doc-toc")?.innerHTML).toBe("");
    expect(warn).not.toHaveBeenCalled();
  });

  it("builds the TOC from h2/h3 with slugified unique ids", () => {
    document.body.innerHTML = `
      <div class="doc">
        <nav class="doc-toc"></nav>
        <article class="doc-body">
          <h2>Overview</h2><p>intro</p>
          <h2>Architecture</h2>
          <h3>Data model</h3>
          <h3>Data model</h3>
        </article>
      </div>`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    run();
    const links = [...document.querySelectorAll(".doc-toc a")].map((a) => [
      a.getAttribute("href"),
      a.textContent,
    ]);
    expect(links).toEqual([
      ["#overview", "Overview"],
      ["#architecture", "Architecture"],
      ["#data-model", "Data model"],
      ["#data-model-2", "Data model"],
    ]);
    expect(document.getElementById("data-model")).toBeTruthy();
    expect(document.getElementById("data-model-2")).toBeTruthy();
    expect(warn).not.toHaveBeenCalled();
  });

  it("accepts sequential static figure numbers without warnings", () => {
    document.body.innerHTML = `
      <div class="doc"><nav class="doc-toc"></nav><article class="doc-body">
        <figure class="doc-figure"><figcaption>Fig. 1 — Architecture</figcaption></figure>
        <figure class="doc-figure"><figcaption>Fig. 2 — Data flow</figcaption></figure>
      </article></div>`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    run();
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns when static figure numbers skip (F8)", () => {
    document.body.innerHTML = `
      <div class="doc"><nav class="doc-toc"></nav><article class="doc-body">
        <figure class="doc-figure"><figcaption>Fig. 1 — Architecture</figcaption></figure>
        <figure class="doc-figure"><figcaption>Fig. 3 — Data flow</figcaption></figure>
      </article></div>`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    run();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("expected Fig. 2"));
  });

  it("warns when a figure caption lacks a static number", () => {
    document.body.innerHTML = `
      <div class="doc"><nav class="doc-toc"></nav><article class="doc-body">
        <figure class="doc-figure"><figcaption>pretty picture</figcaption></figure>
      </article></div>`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    run();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('must start with "Fig. N"'));
  });

  it("sorts tables on th click (numeric + toggle) and Enter on text columns", () => {
    document.body.innerHTML = `
      <div class="doc"><nav class="doc-toc"></nav><article class="doc-body">
        <table class="doc-table" id="t">
          <thead><tr><th id="name">Name</th><th id="size" class="num">Size</th></tr></thead>
          <tbody>
            <tr><td>alpha</td><td class="num">30</td></tr>
            <tr><td>beta</td><td class="num">10</td></tr>
            <tr><td>gamma</td><td class="num">20</td></tr>
          </tbody>
        </table>
      </article></div>`;
    run();
    const name = document.getElementById("name");
    const size = document.getElementById("size");
    size.click();
    let sizes = [...document.querySelectorAll("#t tbody tr")].map((tr) => tr.children[1].textContent.trim());
    expect(sizes).toEqual(["10", "20", "30"]);
    expect(size.getAttribute("aria-sort")).toBe("ascending");
    size.click();
    sizes = [...document.querySelectorAll("#t tbody tr")].map((tr) => tr.children[1].textContent.trim());
    expect(sizes).toEqual(["30", "20", "10"]);
    name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const names = [...document.querySelectorAll("#t tbody tr")].map((tr) => tr.children[0].textContent.trim());
    expect(names).toEqual(["alpha", "beta", "gamma"]);
    expect(name.getAttribute("aria-sort")).toBe("ascending");
  });

  it("injects a working filter input for data-filterable tables", () => {
    document.body.innerHTML = `
      <div class="doc"><nav class="doc-toc"></nav><article class="doc-body">
        <table class="doc-table" id="tf" data-filterable>
          <thead><tr><th>Name</th></tr></thead>
          <tbody><tr><td>alpha</td></tr><tr><td>beta</td></tr></tbody>
        </table>
      </article></div>`;
    run();
    const input = document.querySelector(".table-filter");
    expect(input).toBeTruthy();
    (input as HTMLInputElement).value = "beta";
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    const visible = [...document.querySelectorAll("#tf tbody tr")].filter((tr) => (tr as HTMLElement).style.display !== "none");
    expect(visible).toHaveLength(1);
    expect(visible[0].textContent).toContain("beta");
  });

  it("opens search via '/', lists matches, closes on Escape with focus restore", () => {
    document.body.innerHTML = `
      <div class="doc"><nav class="doc-toc"></nav><article class="doc-body">
        <button id="trigger">focus me</button>
        <h2>Overview</h2><p>ledger importer details</p>
        <h2>Architecture</h2><p>queue consumer</p>
      </article></div>`;
    run();
    const trigger = document.getElementById("trigger");
    trigger!.focus();
    // '/' shortcut (no modifier keys — happy-dom keydown does not deliver ctrlKey)
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
    const overlay = document.querySelector(".doc-search");
    expect(overlay).toBeTruthy();
    expect(overlay!.classList.contains("open")).toBe(true);
    const input = overlay!.querySelector(".search-input");
    expect(document.activeElement).toBe(input);
    (input as HTMLInputElement).value = "ledger";
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    const links = [...overlay!.querySelectorAll(".search-results a")];
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("#overview");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(overlay!.classList.contains("open")).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("gives a covered document's TOC of four or more entries its own print page (PRINT-MODE v4)", () => {
    document.body.innerHTML = `
      <div class="doc"><header class="doc-cover"><p class="cover-eyebrow">Spec</p></header><nav class="doc-toc"></nav><article class="doc-body">
        <h2>A</h2><h2>B</h2><h2>C</h2><h2>D</h2>
      </article></div>`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    run();
    expect(document.querySelector(".doc-toc")?.getAttribute("data-toc-print")).toBe("on");
    // no cover (short or interactive artifacts): the TOC stays inline above the body
    document.body.innerHTML = `
      <div class="doc"><nav class="doc-toc"></nav><article class="doc-body"><h2>A</h2><h2>B</h2><h2>C</h2><h2>D</h2></article></div>`;
    run();
    expect(document.querySelector(".doc-toc")?.getAttribute("data-toc-print")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns when the cover meta disagrees with the spec header (PRINT-MODE v4)", () => {
    document.body.innerHTML = `
      <div class="doc">
        <header class="doc-cover">
          <p class="cover-eyebrow">Tech spec</p><div class="cover-title">Importer</div>
          <dl class="cover-meta"><div><dt>Version</dt><dd>1.1</dd></div><div><dt>Date</dt><dd>2026-11-30</dd></div></dl>
        </header>
        <nav class="doc-toc"></nav>
        <article class="doc-body">
          <dl class="spec-meta"><div><dt>Version</dt><dd>1.2</dd></div><div><dt>Date</dt><dd>2026-11-30</dd></div></dl>
          <h2>Scope</h2><p>x</p>
        </article>
      </div>`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    run();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('doc-cover version ("1.1") disagrees with .spec-meta ("1.2")'));
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("document kit rendering safety (v7)", () => {
  it("builds every dynamic UI region with DOM text nodes, never innerHTML", () => {
    const source = readFileSync(resolve(ROOT, "resources/artifact-forger/_document-kit.html"), "utf8");
    expect(source).not.toMatch(/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(/);
  });

  it("renders heading, code name and table header text literally — markup stays text", () => {
    document.body.innerHTML = `
      <div class="doc">
        <nav class="doc-toc"></nav>
        <article class="doc-body">
          <h2 id="h">Title &lt;img src="x" onerror="window.pwned=1"&gt;</h2>
          <p>Section text</p>
          <pre class="doc-code" data-name="x &lt;img src=y onerror=1&gt;"><code>const a = 1;</code></pre>
          <table class="doc-table" data-dataset>
            <thead><tr><th>Col &lt;img src=z onerror=1&gt;</th><th class="num">N</th></tr></thead>
            <tbody><tr><td>a</td><td>1</td></tr></tbody>
          </table>
        </article>
        <div class="doc-footer">footer</div>
      </div>`;
    run();
    expect(document.querySelectorAll(".doc-toc img, .code-bar img, .col-menu img, .doc-body img").length).toBe(0);
    expect(document.querySelector(".doc-toc a")!.textContent).toContain('<img src="x"');
    expect(document.querySelector(".code-name")!.textContent).toContain("<img src=y");
    const label = document.querySelector(".col-menu label")!;
    expect(label.textContent).toContain("Col <img src=z");
    expect(label.querySelectorAll("img").length).toBe(0);
  });
});
