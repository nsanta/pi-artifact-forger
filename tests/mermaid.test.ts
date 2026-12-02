// @vitest-environment happy-dom
// Contract v5 — gantt theming in the shared Mermaid section: a per-diagram
// initialize, the stage-pinned gantt width and the palette's series delivered
// through Mermaid's own hooks (themeVariables, themeCSS), plus the agent's
// Mermaid 11.4.1 gotchas checklist. happy-dom cannot render Mermaid: `mermaid`
// is stubbed and the configs handed to it are what gets pinned (the same
// section is evaled for the print clones in tests/print.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const template = readFileSync(resolve(ROOT, "resources/artifact-forger/_template.html"), "utf8");
const themesSource = template.slice(template.indexOf("const THEMES = {"), template.indexOf("const state = {"));
const mermaidSource = template.slice(
  template.indexOf("function mermaidConfig(t)"),
  template.indexOf("function measureDiagram(id)")
);
const agent = readFileSync(resolve(ROOT, "agents/artifact-forger.md"), "utf8");

interface Theme {
  text: string;
  surface: string;
  series: string[];
  [key: string]: string | string[];
}
type PaletteTheme = Record<string, Theme>;
const THEMES: Record<string, PaletteTheme> = new Function(`${themesSource}\nreturn THEMES;`)();

interface Config {
  themeVariables: Record<string, string>;
  themeCSS?: string;
  gantt?: { useWidth?: number };
}
interface Rendered {
  id: string;
  source: string;
  config: Config; // the initialize immediately preceding this render
}

const GANTT =
  "---\nconfig:\n  gantt:\n    todayMarker: off\n---\ngantt\n  title H1 2027\n  section Foundations\n  Batch import API :done, m0, 2027-01-04, 2027-01-31\n";
const FLOW = "flowchart LR\n  A --> B";
const STAGE_WIDTH = 734; // → 702 px available, the fit's 32 px allowance

const g = globalThis as Record<string, unknown>;
let inits: Config[];
let renders: Rendered[];
let detections: string[];

function load(diagrams: Record<string, string>, detectType: (source: string) => string, active: Theme) {
  inits = [];
  renders = [];
  detections = [];
  g.state = { palette: "dusk", mode: "dark" };
  g.THEMES = THEMES;
  g.getActiveTheme = () => active;
  g.MERMAID_DIAGRAMS = diagrams;
  g.mermaid = {
    initialize: (config: Config) => inits.push(config),
    detectType: (source: string) => {
      detections.push(source);
      return detectType(source);
    },
    render: async (id: string, source: string) => {
      renders.push({ id, source, config: inits[inits.length - 1] });
      return { svg: `<svg data-render="${id}"></svg>` };
    }
  };
  (0, eval)(mermaidSource);
}

/* happy-dom does no layout (clientWidth stays 0): give a stage its width. */
function stageWidth(element: Element, width: number) {
  vi.spyOn(element, "clientWidth", "get").mockReturnValue(width);
}

const live = (id: string) => renders.find((r) => r.id.startsWith(`svg-${id}-`))!;
const clone = (id: string) => renders.find((r) => r.id.startsWith(`svg-print-${id}-`))!;

/* themeCSS as Mermaid scopes it: per-series rules → selector → declarations */
function rules(css = "") {
  const out: Record<string, Record<string, string>> = {};
  for (const [, selectors, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls: Record<string, string> = {};
    for (const d of declarations.split(";")) {
      const [property, value] = d.split(":");
      if (property && value) decls[property.trim()] = value.trim();
    }
    for (const selector of selectors.split(",")) {
      out[selector.trim()] = { ...out[selector.trim()], ...decls };
    }
  }
  return out;
}

/* WCAG contrast, independent of the template's implementation */
function luminance(hex: string) {
  const [r, g, b] = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((pair) => parseInt(pair, 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

afterEach(() => {
  document.body.innerHTML = "";
  for (const name of ["state", "THEMES", "getActiveTheme", "MERMAID_DIAGRAMS", "mermaid", "renderAllMermaid", "diagramConfig", "ganttConfig", "mermaidConfig", "luminance", "barLabel"]) {
    delete g[name];
  }
  vi.restoreAllMocks();
});

describe("per-diagram config (contract v5)", () => {
  it("renders a gantt under an initialize carrying its stage width, the series themeCSS and gantt themeVariables", async () => {
    const light = THEMES.dusk.light;
    const dark = THEMES.dusk.dark;
    load({ gantt: GANTT }, () => "gantt", dark);
    document.body.innerHTML =
      '<figure><div class="diagram-stage"><div id="mermaid-gantt" class="m-auto"></div></div><figcaption>Fig. 1</figcaption></figure>';
    stageWidth(document.querySelector(".diagram-stage")!, STAGE_WIDTH);
    await (g.renderAllMermaid as () => Promise<void>)();

    expect(renders).toHaveLength(2);
    for (const { config } of renders) {
      expect(config.gantt).toEqual({ useWidth: STAGE_WIDTH - 32 });
      expect(config.themeCSS).toContain(".task0,.active0,.crit0,.activeCrit0{fill:");
    }
    // the pass's theme: light for the clone, active for the live SVG
    const mermaidConfig = g.mermaidConfig as (t: Theme) => Config;
    for (const [rendered, t] of [[clone("gantt"), light], [live("gantt"), dark]] as const) {
      // the plain keys of the theme config are all still there
      expect(rendered.config.themeVariables).toMatchObject(mermaidConfig(t).themeVariables);
      expect(rendered.config.themeVariables).toMatchObject({
        taskTextOutsideColor: t.text,
        taskTextDarkColor: t.text,
        activeTaskBorderColor: t.surface
      });
      expect(rendered.config.themeCSS).toContain(`.task1,.active1,.crit1,.activeCrit1{fill:${t.series[1]}}`);
    }
  });

  it("keeps a non-gantt diagram on exactly the plain theme config, next to a gantt", async () => {
    const light = THEMES.dusk.light;
    const dark = THEMES.dusk.dark;
    load({ gantt: GANTT, flow: FLOW }, (source) => (source === FLOW ? "flowchart-v2" : "gantt"), dark);
    document.body.innerHTML =
      '<div class="diagram-stage"><div id="mermaid-gantt"></div></div><div class="diagram-stage"><div id="mermaid-flow"></div></div>';
    document.querySelectorAll(".diagram-stage").forEach((stage) => stageWidth(stage, STAGE_WIDTH));
    const mermaidConfig = g.mermaidConfig as (t: Theme) => Config;
    await (g.renderAllMermaid as () => Promise<void>)();

    expect(clone("flow").config).toEqual(mermaidConfig(light));
    expect(live("flow").config).toEqual(mermaidConfig(dark));
    for (const { config } of [clone("flow"), live("flow")]) {
      expect(config).not.toHaveProperty("gantt");
      expect(config).not.toHaveProperty("themeCSS");
      expect(Object.keys(config.themeVariables)).not.toContain("taskTextDarkColor");
    }
    // the gantt beside it still gets the gantt keys
    expect(live("gantt").config.gantt).toEqual({ useWidth: STAGE_WIDTH - 32 });
    expect(live("gantt").config.themeCSS).toContain(".task0");
  });

  it("configures the clone pass with the palette's light series and the live pass with the active theme's", async () => {
    const light = THEMES.dusk.light;
    const dark = THEMES.dusk.dark;
    load({ gantt: GANTT }, () => "gantt", dark);
    document.body.innerHTML = '<div class="diagram-stage"><div id="mermaid-gantt"></div></div>';
    stageWidth(document.querySelector(".diagram-stage")!, STAGE_WIDTH);
    await (g.renderAllMermaid as () => Promise<void>)();

    expect(renders[0].id).toMatch(/^svg-print-gantt-/);
    expect(renders[0].config.themeVariables.primaryTextColor).toBe(light.text);
    for (const s of light.series.slice(0, 4)) expect(renders[0].config.themeCSS).toContain(`fill:${s}`);
    expect(renders[0].config.themeCSS).not.toContain(dark.series[1]);
    expect(renders[0].config.themeVariables.activeTaskBorderColor).toBe(light.surface);

    expect(renders[1].id).toMatch(/^svg-gantt-/);
    expect(renders[1].config.themeVariables.primaryTextColor).toBe(dark.text);
    for (const s of dark.series.slice(0, 4)) expect(renders[1].config.themeCSS).toContain(`fill:${s}`);
    expect(renders[1].config.themeCSS).not.toContain(light.series[1]);
    expect(renders[1].config.themeVariables.activeTaskBorderColor).toBe(dark.surface);
  });

  it("gives a gantt without a stage ancestor, or with a zero-width stage, no useWidth", async () => {
    const dark = THEMES.dusk.dark;
    load({ bare: GANTT, empty: GANTT }, () => "gantt", dark);
    document.body.innerHTML = '<main><div id="mermaid-bare"></div></main><div class="diagram-stage"><div id="mermaid-empty"></div></div>';
    // happy-dom: the empty stage keeps clientWidth 0, the fit's allowance floors at 0
    await (g.renderAllMermaid as () => Promise<void>)();

    for (const id of ["bare", "empty"]) {
      for (const { config } of [clone(id), live(id)]) {
        expect(config, id).not.toHaveProperty("gantt");
        expect(config, id).toHaveProperty("themeCSS");
      }
    }
  });

  // Round 2 (review-ui #1): the floor keeps the time axis readable in a phone's
  // stage — Mermaid spaces ticks from the date range alone, so a 308 px layout
  // collided them by 18–21 px and left a third of the stage empty.
  it.each([
    [340, 500], // phone: a 390 px window
    [531, 500], // just below the floor's edge
    [532, 500], // the edge itself: 532 - 32 = 500
    [533, 501],
    [734, 702], // desktop: the fit's available width, unchanged by the floor
  ])("lays a gantt in a %i px stage out at %i SVG px", async (clientWidth, expected) => {
    load({ gantt: GANTT }, () => "gantt", THEMES.dusk.dark);
    document.body.innerHTML = '<div class="diagram-stage"><div id="mermaid-gantt"></div></div>';
    stageWidth(document.querySelector(".diagram-stage")!, clientWidth);
    await (g.renderAllMermaid as () => Promise<void>)();
    expect(renders).toHaveLength(2);
    for (const { config } of renders) expect(config.gantt).toEqual({ useWidth: expected });
  });

  it("hands the source to render() verbatim and detects the type through mermaid.detectType", async () => {
    const dark = THEMES.dusk.dark;
    load({ gantt: GANTT }, () => "gantt", dark);
    document.body.innerHTML = '<div class="diagram-stage"><div id="mermaid-gantt"></div></div>';
    await (g.renderAllMermaid as () => Promise<void>)();

    // trimmed, frontmatter intact — Copy still returns the author's text
    expect(renders.map((r) => r.source)).toEqual([GANTT.trim(), GANTT.trim()]);
    expect(GANTT.startsWith("---\nconfig:")).toBe(true);
    expect((g.MERMAID_DIAGRAMS as Record<string, string>).gantt).toBe(GANTT);
    expect(detections).toEqual([GANTT.trim(), GANTT.trim()]);
  });

  it("trusts mermaid.detectType over the source text", async () => {
    const dark = THEMES.dusk.dark;
    // mermaid says flowchart for a source that looks like a gantt: no gantt keys
    load({ gantt: GANTT }, () => "flowchart-v2", dark);
    document.body.innerHTML = '<div class="diagram-stage"><div id="mermaid-gantt"></div></div>';
    stageWidth(document.querySelector(".diagram-stage")!, STAGE_WIDTH);
    await (g.renderAllMermaid as () => Promise<void>)();

    for (const { config } of renders) {
      expect(config).not.toHaveProperty("gantt");
      expect(config).not.toHaveProperty("themeCSS");
    }
  });
});

describe("gantt colours through Mermaid's hooks (contract v5)", () => {
  beforeEach(() => load({ gantt: GANTT }, () => "gantt", THEMES.dusk.light));
  const ganttRules = (t: Theme) => rules((g.ganttConfig as (base: Config, t: Theme) => Config)((g.mermaidConfig as (t: Theme) => Config)(t), t).themeCSS);

  it("fills every bar state of section N with series N, strokes plain and done bars in it, fades done bars", () => {
    const css = ganttRules(THEMES.dusk.light);
    const series = THEMES.dusk.light.series;
    for (let n = 0; n < 4; n++) {
      for (const selector of [`.task${n}`, `.active${n}`, `.crit${n}`, `.activeCrit${n}`, `.done${n}`, `.doneCrit${n}`]) {
        expect(css[selector]?.fill, selector).toBe(series[n]);
      }
      expect(css[`.task${n}`]?.stroke).toBe(series[n]);
      expect(css[`.done${n}`]?.stroke).toBe(series[n]);
      expect(css[`.done${n}`]?.["fill-opacity"]).toBe("0.4");
      expect(css[`.doneCrit${n}`]?.["fill-opacity"]).toBe("0.4");
      // the active ring comes from themeVariables.activeTaskBorderColor; a crit
      // bar's outline is the dashed contrast pick (pinned by the crit-cue tests)
      expect(css[`.active${n}`], `.active${n}`).not.toHaveProperty("stroke");
      for (const selector of [`.task${n}`, `.active${n}`, `.done${n}`]) {
        expect(css[selector], selector).not.toHaveProperty("stroke-dasharray");
      }
      // the !important pick is scoped to labels inside their bar (.taskTextN):
      // Mermaid marks the active/done label rules !important, so a bare
      // .activeTextN rule would also recolour a label placed outside the bar
      expect(css[`.taskText${n}.activeText${n}`]?.fill).toBe(`${css[`.taskText${n}`]?.fill}!important`);
      expect(css[`.taskText${n}.activeCritText${n}`]?.fill).toBe(`${css[`.taskText${n}`]?.fill}!important`);
      expect(css[`.activeText${n}`]).toBeUndefined();
      expect(css[`.activeCritText${n}`]).toBeUndefined();
    }
    // nothing else in the gantt is restyled, no rule reaches an outside label,
    // and the fifth series is never used
    expect(Object.keys(css).length).toBe(4 * 9);
    expect(JSON.stringify(css)).not.toContain("taskTextOutside");
    expect(JSON.stringify(css)).not.toContain(series[4]);
    expect((g.ganttConfig as (base: Config, t: Theme) => Config)((g.mermaidConfig as (t: Theme) => Config)(THEMES.dusk.light), THEMES.dusk.light).themeVariables).not.toHaveProperty("critBorderColor");
  });

  it("picks the inside-label colour by contrast per series; faded and outside labels take the text colour", () => {
    const light = THEMES.dusk.light;
    const dark = THEMES.dusk.dark;
    // dusk light mixes dark and light hues: dark series → surface, light series → text
    const lightCss = ganttRules(light);
    expect(lightCss[".taskText0"]?.fill).toBe(light.surface); // #003f5c
    expect(lightCss[".taskText1"]?.fill).toBe(light.surface); // #58508d
    expect(lightCss[".taskText3"]?.fill).toBe(light.text); // #ff6361
    // dusk dark: the lighter Rollout series → surface, Foundations → text
    const darkCss = ganttRules(dark);
    expect(darkCss[".taskText0"]?.fill).toBe(dark.text); // #2c7da0
    expect(darkCss[".taskText1"]?.fill).toBe(dark.surface); // #847cc4
    expect(darkCss[".taskText1.activeText1"]?.fill).toBe(`${dark.surface}!important`);

    const vars = (g.ganttConfig as (base: Config, t: Theme) => Config)((g.mermaidConfig as (t: Theme) => Config)(light), light).themeVariables;
    expect(vars.taskTextDarkColor).toBe(light.text); // done labels (Mermaid's own !important rules)
    expect(vars.taskTextOutsideColor).toBe(light.text); // labels placed outside a bar
    expect(vars.activeTaskBorderColor).toBe(light.surface); // the active bar's ring
  });

  it("gives crit bars a dashed outline in the contrasting colour — a cue that does not lean on hue", () => {
    const light = THEMES.dusk.light;
    // dusk's fourth series is itself a red, so Mermaid's red crit stroke (≈ #ff8888,
    // 1.3:1 on it) vanished there: the outline is the per-series contrast pick instead
    expect(light.series[3]).toBe("#ff6361");
    const css = ganttRules(light);
    expect(css[".crit3"]?.stroke).toBe(light.text);
    expect(contrast(css[".crit3"]!.stroke!, light.series[3])).toBeGreaterThan(4);
    expect(css[".crit3"]?.["stroke-dasharray"]).toBe("4 2");
    for (let n = 0; n < 4; n++) {
      // full-colour crit bars: the same pick as the inside label, dashed
      expect(css[`.crit${n}`]?.stroke).toBe(css[`.taskText${n}`]?.fill);
      expect(css[`.activeCrit${n}`]?.stroke).toBe(css[`.taskText${n}`]?.fill);
      // a faded bar takes the text colour, as its label does
      expect(css[`.doneCrit${n}`]?.stroke).toBe(light.text);
      for (const selector of [`.crit${n}`, `.activeCrit${n}`, `.doneCrit${n}`]) {
        expect(css[selector]?.["stroke-dasharray"], selector).toBe("4 2");
      }
    }
  });

  it("keeps the crit cue readable on every series of every palette and mode", () => {
    const mermaidConfig = g.mermaidConfig as (t: Theme) => Config;
    const ganttConfig = g.ganttConfig as (base: Config, t: Theme) => Config;
    for (const palette of Object.values(THEMES)) {
      for (const t of [palette.light, palette.dark]) {
        const css = rules(ganttConfig(mermaidConfig(t), t).themeCSS);
        t.series.slice(0, 4).forEach((s, n) => {
          for (const selector of [`.crit${n}`, `.activeCrit${n}`]) {
            expect(contrast(css[selector]!.stroke!, s), `${selector} on ${s}`).toBeGreaterThanOrEqual(3.5);
          }
          expect(css[`.doneCrit${n}`]?.stroke).toBe(t.text);
        });
      }
    }
  });

  it("always labels a bar with the better-contrasting of text and surface, never below 3.5:1, in every palette and mode", () => {
    const mermaidConfig = g.mermaidConfig as (t: Theme) => Config;
    const ganttConfig = g.ganttConfig as (base: Config, t: Theme) => Config;
    for (const palette of Object.values(THEMES)) {
      for (const t of [palette.light, palette.dark]) {
        const css = rules(ganttConfig(mermaidConfig(t), t).themeCSS);
        t.series.slice(0, 4).forEach((s, n) => {
          const picked = css[`.taskText${n}`]?.fill;
          const better = contrast(t.text, s) >= contrast(t.surface, s) ? t.text : t.surface;
          expect(picked, `${s}`).toBe(better);
          // readability floor across the five palettes (worst case today: 4.0:1)
          expect(contrast(picked!, s), `${s}`).toBeGreaterThanOrEqual(3.5);
          expect(css[`.taskText${n}.activeText${n}`]?.fill).toBe(`${picked}!important`);
        });
      }
    }
  });
});

describe("agent Mermaid 11.4.1 gotchas checklist", () => {
  const lines = agent.split("\n");
  const heading = lines.findIndex((line) => line.includes("Mermaid 11.4.1 gotchas"));
  const next = lines.findIndex((line) => line.startsWith("- **Component selection rule**"));

  it("sits right after the Diagrams (Mermaid 11) bullet, in 12 lines or fewer", () => {
    expect(heading).toBeGreaterThan(0);
    expect(lines[heading - 1].startsWith("- Diagrams (Mermaid 11)")).toBe(true);
    expect(next).toBeGreaterThan(heading);
    expect(next - heading).toBeLessThanOrEqual(12);
    expect(next - heading).toBeGreaterThanOrEqual(2);
    // one entry per line, each rule → fix
    const entries = lines.slice(heading + 1, next);
    for (const entry of entries) expect(entry, entry).toContain("→");
  });

  it("carries the five rules, naming the contract version on the two the shared script handles", () => {
    const list = lines.slice(heading, next).join("\n");
    // `;` ends a statement in state diagrams even inside quoted text
    expect(list).toMatch(/;.*state/i);
    expect(list).toContain("health window; auto-revert");
    expect(list).toContain("—");
    // gantt bars and width are the shared script's job (contract v5)
    expect(list).toMatch(/Gantt bars are palette-coloured by the shared script.*contract `v5`.*no per-`\.taskN` CSS/);
    expect(list).toMatch(/Gantt natural width is pinned by the shared script.*contract `v5`.*no `useWidth`/);
    expect((list.match(/contract `v5`/g) ?? []).length).toBe(2);
    // rankSpacing through frontmatter config:flowchart, closing --- un-indented
    expect(list).toMatch(/`rankSpacing`.*`config:flowchart`.*`---`.*un-indented/);
    // todayMarker off is an inline statement; nested direction is unreliable
    expect(list).toMatch(/`todayMarker off`.*`config\.gantt` is ignored/);
    expect(list).toMatch(/`direction`.*do not rely on it/);
  });
});
