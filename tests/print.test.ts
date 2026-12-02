// @vitest-environment happy-dom
// PRINT-MODE v4 — shared-region behaviors: print handlers (synchronous chart
// re-theme, no mode flip), identity composition, and Mermaid light clones.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const template = readFileSync(resolve(ROOT, "resources/artifact-forger/_template.html"), "utf8");
const printScript = template.slice(
  template.indexOf("/* PRINT-MODE:BEGIN"),
  template.indexOf("/* PRINT-MODE:END */")
);
const mermaidSource = template.slice(
  template.indexOf("function mermaidConfig(t)"),
  template.indexOf("function measureDiagram(id)")
);

const light = {
  bg: "#f8f8f6", surface: "#ffffff", surfaceMuted: "#f0efe9", border: "#e2e0d8",
  text: "#18181b", textMuted: "#57534e", accent: "#003f5c", gridLine: "rgba(120,113,108,0.18)",
  mermaidFill: "#eef4f7", mermaidSecondary: "#f6f3f9",
  series: ["#003f5c", "#58508d", "#bc5090", "#ff6361", "#ffa600"]
};
const dark = { ...light, bg: "#18181a", text: "#f4f4f5" };

const g = globalThis as Record<string, unknown>;

function loadPrintScript() {
  (0, eval)(printScript);
}

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  for (const attr of ["style", "data-cover", "data-print-mode", "data-print-ready"]) {
    document.documentElement.removeAttribute(attr);
  }
  delete g.state;
  delete g.THEMES;
  delete g.getActiveTheme;
  delete g.updateChartsTheme;
  delete g.MERMAID_DIAGRAMS;
  delete g.mermaid;
  vi.restoreAllMocks();
});

describe("PRINT-MODE v4 shared handlers", () => {
  it("re-themes charts to the palette's light values on print without touching mode or storage", () => {
    g.state = { mode: "dark", palette: "dusk" };
    g.THEMES = { dusk: { light, dark } };
    g.getActiveTheme = () => dark;
    const calls: unknown[] = [];
    g.updateChartsTheme = (theme: unknown) => calls.push(theme);
    localStorage.setItem("artifact-mode", "dark");
    loadPrintScript();
    window.dispatchEvent(new Event("beforeprint"));
    // listeners from earlier evals of the script may linger in the window: assert
    // on the first and last calls, not on an exact list
    expect(calls[0]).toBe(light);
    expect((g.state as { mode: string }).mode).toBe("dark");
    expect(localStorage.getItem("artifact-mode")).toBe("dark");
    window.dispatchEvent(new Event("afterprint"));
    expect(calls.at(-1)).toBe(dark);
    expect(calls).not.toContain(undefined);
    localStorage.removeItem("artifact-mode");
  });

  it("keeps the displayed theme for charts when the artifact prints as displayed", () => {
    g.state = { mode: "dark", palette: "dusk" };
    g.THEMES = { dusk: { light, dark } };
    g.getActiveTheme = () => dark;
    const calls: unknown[] = [];
    g.updateChartsTheme = (theme: unknown) => calls.push(theme);
    loadPrintScript();
    document.documentElement.setAttribute("data-print-mode", "as-is");
    window.dispatchEvent(new Event("beforeprint"));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls).not.toContain(light);
    expect(calls.at(-1)).toBe(dark);
  });

  it("composes the running stamp from the identity meta and suppresses first-page boxes for a cover", () => {
    document.head.innerHTML =
      "<title>Importer Service — Tech Spec</title>" +
      '<meta name="artifact-version" content="0.3.0">' +
      '<meta name="artifact-date" content="2026-11-30">' +
      '<meta name="artifact-status" content="Review">' +
      '<meta name="artifact-source" content="docs/importer-spec.md">';
    document.body.innerHTML =
      '<div class="doc"><header class="doc-cover"><p class="cover-eyebrow">Tech spec</p></header>' +
      '<nav class="doc-toc"></nav><article class="doc-body"></article></div>';
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    loadPrintScript();
    (g.applyPrintIdentity as () => void)();
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--print-title")).toBe(JSON.stringify("Importer Service — Tech Spec"));
    expect(root.style.getPropertyValue("--print-stamp")).toBe(JSON.stringify("v0.3.0 · 2026-11-30 · Review"));
    expect(root.style.getPropertyValue("--print-footer")).toBe(JSON.stringify("Source: docs/importer-spec.md"));
    expect(root.hasAttribute("data-cover")).toBe(true);
    expect(document.head.querySelector("style")?.textContent).toContain("@page :first");
    expect(warn).not.toHaveBeenCalled();
  });

  it("stamps the date alone when no version is declared, and warns when the date is missing", () => {
    document.head.innerHTML = "<title>Spend Dashboard</title>" + '<meta name="artifact-date" content="2026-11-30">';
    document.body.innerHTML = "<main></main>";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    loadPrintScript();
    (g.applyPrintIdentity as () => void)();
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--print-stamp")).toBe(JSON.stringify("2026-11-30"));
    // not a document artifact and no source declared: honest empty footer
    expect(root.style.getPropertyValue("--print-footer")).toBe(JSON.stringify(""));
    expect(root.hasAttribute("data-cover")).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    document.head.innerHTML = "<title>Spend Dashboard</title>";
    (g.applyPrintIdentity as () => void)();
    expect(root.style.getPropertyValue("--print-stamp")).toBe(JSON.stringify(""));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("artifact-date"));
  });

  it("renders a light print clone beside every diagram before any print event", async () => {
    g.state = { palette: "dusk" };
    g.THEMES = { dusk: { light, dark } };
    g.getActiveTheme = () => dark;
    g.MERMAID_DIAGRAMS = { a: "flowchart LR\n  A --> B", b: "flowchart LR\n  C --> D", missing: "flowchart LR\n  X --> Y" };
    const inits: { themeVariables: { primaryTextColor: string } }[] = [];
    g.mermaid = {
      initialize: (config: { themeVariables: { primaryTextColor: string } }) => inits.push(config),
      // contract v5: each render asks mermaid for the diagram's type before its own initialize
      detectType: () => "flowchart-v2",
      render: async (id: string) => ({ svg: `<svg data-render="${id}"></svg>` })
    };
    (0, eval)(mermaidSource);
    document.body.innerHTML =
      '<figure class="doc-figure"><div class="diagram-stage"><div id="mermaid-a" class="m-auto"></div></div><figcaption>Fig. 1 — A</figcaption></figure>' +
      '<main><div id="mermaid-b"></div></main>';
    const render = g.renderAllMermaid as () => Promise<void>;
    expect(document.documentElement.getAttribute("data-print-ready")).toBeNull();
    const pending = render();
    // readiness drops while clones are (re)rendered, so the PDF pipeline waits
    expect(document.documentElement.getAttribute("data-print-ready")).toBe("false");
    await pending;

    const cloneA = document.querySelector('[data-print-of="a"]');
    expect(cloneA?.classList.contains("diagram-print")).toBe(true);
    expect(cloneA?.querySelector("svg")?.getAttribute("data-render")).toMatch(/^svg-print-a-/);
    expect(cloneA?.previousElementSibling?.classList.contains("diagram-stage")).toBe(true);
    expect(cloneA?.nextElementSibling?.tagName).toBe("FIGCAPTION");
    expect(document.querySelector(".diagram-stage")?.classList.contains("has-print-clone")).toBe(true);
    expect(document.querySelector("#mermaid-a svg")?.getAttribute("data-render")).toMatch(/^svg-a-/);

    // no stage wrapper: the clone follows the live element itself
    const cloneB = document.querySelector('[data-print-of="b"]');
    expect(cloneB?.previousElementSibling?.id).toBe("mermaid-b");
    expect(document.getElementById("mermaid-b")?.classList.contains("has-print-clone")).toBe(true);
    // diagrams without a host element are skipped entirely
    expect(document.querySelector('[data-print-of="missing"]')).toBeNull();

    // clones are configured with the light theme, the live SVG with the active one.
    // Contract v5 gives every render its own initialize (per-diagram config, so
    // gantt-only keys never reach another diagram's SVG), so an exact count is
    // no longer the contract: the first initialize of a cycle is the light
    // theme, the last the active one, and no light config follows a dark one.
    const textColors = inits.map((c) => c.themeVariables.primaryTextColor);
    expect(textColors[0]).toBe(light.text);
    expect(textColors.at(-1)).toBe(dark.text);
    expect(textColors.lastIndexOf(light.text)).toBeLessThan(textColors.indexOf(dark.text));
    const perCycle = inits.length;
    expect(document.documentElement.getAttribute("data-print-ready")).toBe("true");

    // a theme change re-renders into the same wrappers (no duplicate clones)
    await render();
    expect(document.querySelectorAll(".diagram-print")).toHaveLength(2);
    expect(inits).toHaveLength(perCycle * 2);
  });

  it("drops the clone when mermaid is unavailable but still reports print readiness", async () => {
    g.state = { palette: "dusk" };
    g.THEMES = { dusk: { light, dark } };
    g.mermaid = undefined;
    (0, eval)(mermaidSource);
    document.body.innerHTML = '<div class="diagram-stage"><div id="mermaid-a"></div></div>';
    await (g.renderAllMermaid as () => Promise<void>)();
    expect(document.querySelector(".diagram-print")).toBeNull();
    expect(document.documentElement.getAttribute("data-print-ready")).toBe("true");
  });
});
