// resources/artifact-forger/COMPONENTS.md is what the agent reads instead of
// the template (agents/artifact-forger.md §1), so it cannot be checked by
// reading it against the template in a review: these tests hold it there. The
// sheet stays under its byte cap, names only selectors the template's own
// CSS/JS recognises in its first column, covers the vocabulary the agent file
// relies on, carries signatures only — and the shared script still declares
// the names the agent file tells the agent to use, so a rename there fails
// `npm test` instead of breaking every override and dashboard chart.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { END, KIT_START } from "../scripts/forge.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHEET = readFileSync(resolve(ROOT, "resources/artifact-forger/COMPONENTS.md"));
const TEXT = SHEET.toString("utf8");
const TEMPLATE = readFileSync(resolve(ROOT, "resources/artifact-forger/_template.html"), "utf8");
const AGENT = readFileSync(resolve(ROOT, "agents/artifact-forger.md"), "utf8");
const CAP_BYTES = 3072;

/** Every name the agent file relies on the sheet for (the vocabulary list of the spec). */
const VOCABULARY = [
  ".callout", ".callout-label", ".doc-table", "pre.doc-code", "data-playground", "figure.doc-figure", ".spec-meta", "ol.steps", "ul.checklist",
  ".prereq", ".pros-cons", ".milestone", ".ms-meta", ".diff-pair", ".changelog-list", "header.doc-cover", ".doc-landscape", ".doc-footer",
  ".card", ".btn", "max-w-7xl mx-auto p-6 space-y-6",
  ".diagram-stage", "#mermaid-<", "spec.diagrams",
  "webgl-stage", "WEBGL_SCENES", "graph-stage", "GRAPHS", "sm-sim", "SM_SIMS", ".param-panel", "onParams", "data-param",
  "geo-stage", "data-embed", "data-values", "data-points", "REGION_VALUES", "MAP_POINTS",
];

/** Rules a table cannot carry: they stay in the agent file, never in the sheet. */
const BEHAVIOURAL_RULES = [
  "startOnLoad", "theme: 'base'", "look:", "hardcode", "pure computation", "no DOM", "static numbering", "no persistence", "<del>", "<ins>", "lat/lon",
];

/** The table's rows as [selector, purpose, required children or attributes], header and separator excluded. */
function rows(): string[][] {
  return TEXT.split("\n")
    .filter((line) => line.startsWith("|") && !line.startsWith("| selector ") && !/^\|\s*-{3,}/.test(line))
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
}
const backticks = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rowOf = (selector: string) => rows().find((cells) => backticks(cells[0]).includes(selector))!;

describe("COMPONENTS.md cheat sheet", () => {
  it("stays within the 3 KB cap as one three-column table under a heading", () => {
    expect(Buffer.byteLength(SHEET, "utf8")).toBeLessThanOrEqual(CAP_BYTES);
    expect(TEXT.startsWith("# ")).toBe(true);
    expect(TEXT.split("\n").find((line) => line.startsWith("|"))).toBe("| selector | purpose | required children or attributes |");
    expect(rows().length).toBeGreaterThan(0);
    for (const cells of rows()) expect(cells, cells.join(" | ")).toHaveLength(3);
  });

  it("names only selectors the template's own CSS/JS recognises in its first column — a kit class renamed in the template fails here, not in an artifact", () => {
    const selectors = rows().flatMap((cells) => backticks(cells[0]));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      // as a whole token: `.doc` is not satisfied by `.doc-footer`, `GRAPHS` not by `SM_GRAPHS`
      expect(new RegExp(escapeRegExp(selector) + "(?![\\w-])").test(TEMPLATE), selector).toBe(true);
    }
  });

  it("keeps conventions and composite strings out of the first column: they are the examples' or the agent's, not the template's", () => {
    const firstColumn = rows().map((cells) => cells[0]).join("\n");
    for (const name of ["REGION_VALUES", "MAP_POINTS", "#mermaid-<", "<main"]) expect(firstColumn, name).not.toContain(name);
  });

  it("covers every vocabulary name the agent file relies on", () => {
    for (const name of VOCABULARY) expect(TEXT, name).toContain(name);
  });

  it("writes down the two lookups that fail silently: the Mermaid holder and the geo registries' declaration form", () => {
    const diagram = rowOf(".diagram-stage")[2];
    expect(diagram).toContain("#mermaid-<");
    expect(diagram).toContain("spec.diagrams");
    const geo = rowOf("geo-stage")[2];
    // a global assignment (`const`/`let` would be invisible to the kit's window[name] lookup)
    expect(geo).toMatch(/REGION_VALUES = \{…\}/);
    expect(geo).toMatch(/window\.REGION_VALUES = …/);
    expect(geo).toMatch(/never `const`\/`let`/);
    expect(geo).toContain("window[name]");
  });

  it("carries signatures only — the behavioural rules stay in the agent file", () => {
    for (const rule of BEHAVIOURAL_RULES) expect(TEXT, rule).not.toContain(rule);
  });

  it("holds while the shared script still declares what the agent file tells the agent to use", () => {
    const shared = TEMPLATE.slice(TEMPLATE.indexOf(END) + END.length, TEMPLATE.indexOf(KIT_START));
    expect(shared.length).toBeGreaterThan(0);
    for (const declaration of ["const state", "const charts", "function getActiveTheme", "sample-chart", "function zoomDiagram", "function copyMermaid", "function downloadSvg"]) {
      // as a whole name: a renamed `zoomDiagramX` must not satisfy `function zoomDiagram`
      expect(new RegExp(escapeRegExp(declaration) + "(?![\\w$])").test(shared), declaration).toBe(true);
    }
    // the usages those declarations back: a palette/mode override, dashboard charts, series colours, the forbidden sample canvas, the diagram controls a body writes itself
    for (const usage of ["state.palette", "state.mode", "charts.push", "getActiveTheme().series", "sample-chart", "zoomDiagram('<id>'", "copyMermaid('<id>'", "downloadSvg('<id>'"]) expect(AGENT, usage).toContain(usage);
  });

  it("holds the palette and mode names the agent file lists for an override against the template's registry — the agent cannot grep THEMES any more", () => {
    const shared = TEMPLATE.slice(TEMPLATE.indexOf(END) + END.length, TEMPLATE.indexOf(KIT_START));
    // the names come from the agent file's override bullet, so a palette it invents (`neon`) fails here, not as a silent fall-back to dusk
    const override = /- Palette\/mode override[^\n]*/.exec(AGENT)![0];
    const palettes = backticks(/palettes ([^;]+);/.exec(override)![1]);
    const modes = backticks(/modes ([^;]+);/.exec(override)![1]);
    expect(palettes.length).toBeGreaterThan(1);
    expect(modes.length).toBeGreaterThan(1);
    const registry = /const THEMES = \{([\s\S]*?)\n    \};/.exec(shared)![1];
    expect([...registry.matchAll(/^ {6}(\w+): \{/gm)].map((match) => match[1])).toEqual(palettes);
    for (const mode of modes) expect(shared, mode).toContain(mode + ": {");
  });
});
