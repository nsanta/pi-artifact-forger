// Tests for scripts/check-render.mjs. The unit coverage — usage exits, the console
// filter, the diagram thresholds, the result builder, the forced no-browser skip
// and the cleanup — needs neither a browser nor the network. The end-to-end block is
// skipped unless a browser is detected and the pinned CDNs are reachable, because
// the artifacts are CDN-dependent by contract (pattern of tests/export.test.ts).
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { UsageError, assessDiagram, buildResult, filterConsole, findBrowser, renderCheck } from "../scripts/check-render.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = resolve(ROOT, "scripts", "check-render.mjs");
const TEST_TIMEOUT = 60_000; // vitest's default is 5 s; the boot wait alone is 10 s
const CDN = "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js";
const EXPORTS = ["renderCheck", "findBrowser", "UsageError", "filterConsole", "assessDiagram", "buildResult"];

const scratch = mkdtempSync(join(tmpdir(), "artifact-forger-render-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// Every spawned run gets a private temp dir, so the leftover check below only ever
// sees this file's own profiles, whoever else is rendering on the machine. (Chrome
// drops its own scratch files — shared-memory snapshots, download staging — there too;
// only the script's profiles are its responsibility.)
const TMP = join(scratch, "tmp");
mkdirSync(TMP);
const ENV: Record<string, string> = { ...process.env, TMPDIR: TMP };
const run = (args: string[], env: Record<string, string | undefined> = {}) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8", timeout: TEST_TIMEOUT, env: { ...ENV, ...env } });
const profiles = () => readdirSync(TMP).filter((name) => name.startsWith("artifact-forger-check-"));

// No browser anywhere: no PATH, an empty Playwright cache, the env var unset.
const NO_BROWSER: Record<string, string | undefined> = { PATH: "", PLAYWRIGHT_BROWSERS_PATH: join(scratch, "no-cache"), PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: undefined };

// A fake browser on the DevTools pipe transport (its file is the env-var candidate, so
// the tests need no real browser). "straggler": answers Browser.getVersion, exits on
// Browser.close, rejects every other command — and leaves a helper behind that keeps
// writing into its profile dir, as a straggler Chrome helper would. "navigate-error":
// plays the page target, the domain enables and the viewport, then answers
// Page.navigate with an errorText, as Chrome does for a file it cannot show.
// "unresponsive": the same, but Page.navigate succeeds, no load event ever follows and
// Runtime.evaluate is never answered — a page whose main thread is blocked.
const fakeBrowser = (mode: "straggler" | "navigate-error" | "unresponsive") => `#!${process.execPath}
import { spawn } from "node:child_process";
import { readSync, writeSync } from "node:fs";
const mode = ${JSON.stringify(mode)};
const profile = process.argv.find((a) => a.startsWith("--user-data-dir=")).slice("--user-data-dir=".length);
if (mode === "straggler") {
  spawn(process.execPath, ["-e", \`
  const fs = require("node:fs");
  setInterval(() => { try { fs.mkdirSync(process.argv[1] + "/Default", { recursive: true }); fs.writeFileSync(process.argv[1] + "/Default/late", "late writer"); } catch {} }, 20);
  setTimeout(() => process.exit(0), 8000);
\`, profile], { stdio: "ignore" });
}
const results = {
  "Target.getTargets": { targetInfos: [{ targetId: "page-1", type: "page" }] },
  "Target.attachToTarget": { sessionId: "session-1" },
  "Page.navigate": mode === "unresponsive" ? { frameId: "frame-1" } : { errorText: "net::ERR_ABORTED" },
};
let buffered = Buffer.alloc(0);
const chunk = Buffer.alloc(65536);
for (;;) {
  let n;
  try { n = readSync(3, chunk, 0, chunk.length); } catch { break; }
  if (n === 0) break;
  buffered = Buffer.concat([buffered, chunk.subarray(0, n)]);
  let index;
  while ((index = buffered.indexOf(0)) !== -1) {
    const raw = buffered.subarray(0, index).toString();
    buffered = buffered.subarray(index + 1);
    let message;
    try { message = JSON.parse(raw); } catch { continue; }
    // the blocked page never answers an evaluate (and never fires a load event)
    if (mode === "unresponsive" && message.method === "Runtime.evaluate") continue;
    const plays = mode !== "straggler" && (message.method in results || message.method.endsWith(".enable") || message.method.startsWith("Emulation."));
    const reply =
      message.method === "Browser.getVersion"
        ? { id: message.id, result: { product: "Chrome/0.0.0.0" } }
        : plays
          ? { id: message.id, result: results[message.method] ?? {} }
          : { id: message.id, error: { code: -32601, message: message.method + " is not implemented by the fake browser" } };
    writeSync(4, JSON.stringify(reply) + "\\0");
    if (message.method === "Browser.close") process.exit(0);
  }
}
`;

describe("scripts/check-render.mjs — usage", () => {
  it("exits 2 with error: and a usage line on stderr, and nothing on stdout — with or without --json", () => {
    const cases: string[][] = [
      [],
      ["examples/nope.html"],
      ["examples/report-sprint-42.html", "--bogus"],
      ["examples/report-sprint-42.html", "--json", "--viewport", "abc"],
      ["examples/report-sprint-42.html", "--viewport", "0"],
      ["examples/report-sprint-42.html", "--json", "--viewport"],
      ["examples/report-sprint-42.html", "examples/decision-queue-vendor.html"],
    ];
    for (const args of cases) {
      const r = run(args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.stdout, args.join(" ")).toBe("");
      expect(r.stderr, args.join(" ")).toMatch(/^error: .+$/m);
      expect(r.stderr, args.join(" ")).toMatch(/^usage: node scripts\/check-render\.mjs <artifact\.html> \[--viewport N\] \[--json\]$/m);
    }
  });

  it("exits 2 naming the path when PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH is not a file", () => {
    const r = run(["examples/report-sprint-42.html", "--json"], { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: "/nonexistent/chrome" });
    expect(r.status).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/^error: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH is not a file: \/nonexistent\/chrome$/m);
  });

  it("renderCheck and findBrowser throw UsageError for the same cases", async () => {
    await expect(renderCheck("examples/nope.html")).rejects.toBeInstanceOf(UsageError);
    await expect(renderCheck("")).rejects.toMatchObject({ name: "UsageError" });
    await expect(renderCheck("examples/report-sprint-42.html", { viewport: 0 })).rejects.toBeInstanceOf(UsageError);
    await expect(renderCheck("examples/report-sprint-42.html", { viewport: 12.5 })).rejects.toBeInstanceOf(UsageError);
    expect(() => findBrowser({ ...process.env, PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: "/nonexistent/chrome" })).toThrow(UsageError);
    expect(() => findBrowser({ ...process.env, PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: "/nonexistent/chrome" })).toThrow(/\/nonexistent\/chrome/);
  });

  it("findBrowser: the env var is the sole candidate; nothing found is an empty list", () => {
    expect(findBrowser({ ...NO_BROWSER, PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: process.execPath })).toEqual([{ executable: process.execPath, name: "Chromium" }]);
    expect(findBrowser(NO_BROWSER)).toEqual([]);
  });
});

describe("scripts/check-render.mjs — console filter", () => {
  it("drops the Tailwind Play CDN notice and nothing else (template warnings are kept)", () => {
    const kept = [
      { level: "warning", text: "artifact-date meta is empty — set it so the print/PDF stamp carries a date" },
      { level: "warning", text: 'mermaid print clone "gantt" failed: Parse error on line 3' },
      { level: "warning", text: 'doc-figure 1: caption must start with "Fig. N" (static agent-authored numbering)' },
      { level: "warning", text: 'doc-cover version ("0.3.0") disagrees with .spec-meta ("0.2.0") — update the cover' },
      { level: "error", text: "Failed to load resource: the server responded with a status of 404" },
    ];
    const entries = [{ level: "warning", text: "cdn.tailwindcss.com should not be used in production. To use Tailwind CSS in production, install it as a PostCSS plugin" }, ...kept];
    expect(filterConsole(entries)).toEqual(kept);
    expect(filterConsole([])).toEqual([]);
  });
});

describe("scripts/check-render.mjs — diagram thresholds", () => {
  const rendered = { rendered: true, viewBoxWidth: 1000, viewBoxHeight: 200, appliedWidth: 700, appliedHeight: 140, fontSize: 13, rectWidth: 700, inlineSize: true };

  it("fit = applied width ÷ viewBox width, textPx = font-size × fit; no warning above both thresholds", () => {
    const a = assessDiagram(rendered);
    expect(a.fit).toBeCloseTo(0.7, 10);
    expect(a.textPx).toBeCloseTo(9.1, 10);
    expect(a.warnings).toEqual([]);
  });

  it("flags text < 9 px, fit < 0.6, a 300 px default SVG without inline size, and a missing viewBox", () => {
    expect(assessDiagram({ ...rendered, fontSize: 12 }).warnings).toEqual(["text < 9 px"]);
    expect(assessDiagram({ ...rendered, appliedWidth: 500, appliedHeight: 100, fontSize: 20 }).warnings).toEqual(["fit < 0.6"]);
    const both = assessDiagram({ ...rendered, appliedWidth: 590, appliedHeight: 118 });
    expect(both.fit).toBeCloseTo(0.59, 10);
    expect(both.warnings).toEqual(["fit < 0.6", "text < 9 px"]);
    expect(assessDiagram({ ...rendered, inlineSize: false, appliedWidth: 300, appliedHeight: 60, rectWidth: 300 }).warnings).toEqual([
      "fit < 0.6",
      "text < 9 px",
      "fit not applied (SVG at the 300 px default)",
    ]);
    expect(assessDiagram({ ...rendered, viewBoxWidth: null, viewBoxHeight: null })).toEqual({ fit: null, textPx: null, warnings: ["no viewBox"] });
    expect(assessDiagram({ ...rendered, viewBoxWidth: 0 })).toMatchObject({ fit: null, warnings: ["no viewBox"] });
  });

  it("an unrendered diagram has no flags — NOT RENDERED is the failure", () => {
    expect(assessDiagram({ ...rendered, rendered: false })).toEqual({ fit: null, textPx: null, warnings: [] });
  });
});

describe("scripts/check-render.mjs — buildResult", () => {
  const okFacts = {
    file: "examples/roadmap-platform-2027h1.html",
    browser: { name: "Google Chrome", version: "158.0.8127.36", executable: "/usr/bin/google-chrome" },
    viewport: { width: 1280, height: 800 },
    durationMs: 2008,
    skipped: [],
    runFailures: [],
    boot: { ready: "true", contract: 4 },
    console: { errors: [], warnings: [] },
    measured: true,
    diagrams: [
      {
        id: "gantt",
        rendered: true,
        viewBoxWidth: 1265,
        viewBoxHeight: 196,
        appliedWidth: 703,
        appliedHeight: 109,
        fontSize: 13,
        rectWidth: 703,
        inlineSize: true,
      },
    ],
    stagesWithoutHolder: [],
    chartjs: false,
    charts: [],
    otherCanvases: 0,
    doc: { tocEntries: 8, scrollspy: "ok", palette: "ok" },
    identity: { title: '"Platform Roadmap — H1 2027"', stamp: '"2026-11-24"', footer: '"Source: docs/roadmap-h1-2027.md"' },
    print: { readyAfterBeforeprint: true, clones: 1, stages: 1 },
  };
  const facts = (patch: Record<string, unknown>) => ({ ...okFacts, ...patch });

  it("ok facts: the report block and the JSON object", () => {
    const r = buildResult(okFacts);
    expect(r.status).toBe("ok");
    expect(r.lines.join("\n")).toBe(
      [
        "render check  examples/roadmap-platform-2027h1.html",
        "browser       Google Chrome 158.0.8127.36 · viewport 1280×800 · 2.0 s",
        "console       0 errors · 0 warnings",
        "diagrams      1",
        "  gantt   rendered · viewBox 1265×196 · applied 703×109 · fit 0.56 · text 7.2 px · WARN fit < 0.6 · WARN text < 9 px",
        "charts        n/a (no Chart.js)",
        "doc           TOC 8 entries · scrollspy ok · Ctrl+K palette ok",
        'identity      title "Platform Roadmap — H1 2027" · stamp "2026-11-24" · footer "Source: docs/roadmap-h1-2027.md"',
        "print         data-print-ready true · light clones 1/1",
        "OK",
      ].join("\n")
    );
    expect(r.json).toEqual({
      file: "examples/roadmap-platform-2027h1.html",
      browser: { name: "Google Chrome", version: "158.0.8127.36", executable: "/usr/bin/google-chrome" },
      viewport: { width: 1280, height: 800 },
      durationMs: 2008,
      status: "ok",
      reasons: [],
      console: { errors: [], warnings: [] },
      diagrams: [
        {
          id: "gantt",
          rendered: true,
          viewBox: { width: 1265, height: 196 },
          applied: { width: 703, height: 109 },
          fit: 0.56,
          textPx: 7.2,
          warnings: ["fit < 0.6", "text < 9 px"],
        },
      ],
      charts: null,
      otherCanvases: 0,
      doc: { tocEntries: 8, scrollspy: "ok", palette: "ok" },
      identity: { title: "Platform Roadmap — H1 2027", stamp: "2026-11-24", footer: "Source: docs/roadmap-h1-2027.md" },
      print: { readyAfterBeforeprint: true, clones: 1, stages: 1 },
      failures: [],
    });
  });

  it("every failure class of the exit-1 list fails the run and is named", () => {
    expect(buildResult(facts({ boot: { ready: "false", contract: 4 } }))).toMatchObject({ status: "failed", failures: ["boot did not complete (data-print-ready=false)"] });
    expect(buildResult(facts({ boot: { ready: null, contract: 4 } }))).toMatchObject({
      status: "failed",
      failures: ["data-print-ready never set (boot did not reach the diagram render)"],
    });
    expect(buildResult(facts({ boot: { ready: null, contract: 4 } })).lines).not.toContain("  WARN no data-print-ready flag (pre-v4 contract)");
    const library = buildResult(
      facts({
        boot: { ready: null, contract: null },
        runFailures: ["library did not load: Mermaid (HTTP 404 — https://cdn.example/mermaid.min.js)", "library missing from the artifact: Lucide (needed by 3 icons)"],
      })
    );
    expect(library.status).toBe("failed");
    expect(library.failures.slice(0, 2)).toEqual([
      "library did not load: Mermaid (HTTP 404 — https://cdn.example/mermaid.min.js)",
      "library missing from the artifact: Lucide (needed by 3 icons)",
    ]);
    const diagram = buildResult(facts({ diagrams: [{ ...okFacts.diagrams[0], rendered: false }] }));
    expect(diagram).toMatchObject({ status: "failed", failures: ["diagram gantt NOT RENDERED (no svg in #mermaid-gantt)"] });
    expect(diagram.lines).toContain("  gantt   NOT RENDERED (no svg in #mermaid-gantt)");
    expect(diagram.json.diagrams[0]).toEqual({ id: "gantt", rendered: false, viewBox: null, applied: null, fit: null, textPx: null, warnings: [] });
    const console_ = buildResult(
      facts({ console: { errors: [{ uncaught: false, text: "boom" }, { uncaught: true, text: "Error: Parse error" }], warnings: ["careful"] } })
    );
    expect(console_).toMatchObject({ status: "failed", failures: ["console error: boom", "uncaught exception: Error: Parse error"] });
    expect(console_.lines.slice(2, 6)).toEqual(["console       2 errors · 1 warning", "  error boom", "  uncaught Error: Parse error", "  warn careful"]);
    for (const runFailure of ["page is unresponsive (main thread blocked)", "browser exited early (Google Chrome, exit code 1)", "render check timed out after 60 s", "render check aborted"]) {
      expect(buildResult(facts({ runFailures: [runFailure] })), runFailure).toMatchObject({ status: "failed", failures: [runFailure] });
    }
  });

  it("a never-set flag without a v4+ marker is a warning, not a failure", () => {
    const r = buildResult(facts({ boot: { ready: null, contract: null }, print: { readyAfterBeforeprint: null, clones: 0, stages: 1 } }));
    expect(r.status).toBe("ok");
    expect(r.failures).toEqual([]);
    expect(r.lines).toContain("print         data-print-ready n/a · light clones 0/1");
    expect(r.lines).toContain("  WARN no data-print-ready flag (pre-v4 contract)");
    expect(r.lines.at(-1)).toBe("OK");
  });

  it("the verdict lists boot, library, diagrams, console, then the remaining run failures — long ones truncated", () => {
    const long = `x${"y".repeat(300)}`;
    const r = buildResult(
      facts({
        boot: { ready: "false", contract: 4 },
        runFailures: ["page is unresponsive (main thread blocked)", "library did not load: Mermaid (loaded, global undefined — https://cdn.example/mermaid.min.js)"],
        console: { errors: [{ uncaught: true, text: long }], warnings: [] },
        diagrams: [{ ...okFacts.diagrams[0], rendered: false }, { ...okFacts.diagrams[0], id: "flow", rendered: false }],
        stagesWithoutHolder: [2],
      })
    );
    expect(r.status).toBe("failed");
    expect(r.failures).toEqual([
      "boot did not complete (data-print-ready=false)",
      "library did not load: Mermaid (loaded, global undefined — https://cdn.example/mermaid.min.js)",
      "diagram gantt NOT RENDERED (no svg in #mermaid-gantt)",
      "diagram flow NOT RENDERED (no svg in #mermaid-flow)",
      `uncaught exception: ${long}`,
      "page is unresponsive (main thread blocked)",
    ]);
    const verdict = r.lines.slice(r.lines.indexOf("FAIL"));
    expect(verdict).toHaveLength(7);
    expect(verdict[5]).toBe(`  - ${`uncaught exception: ${long}`.slice(0, 200)}`);
    expect(verdict[5]).toHaveLength(204);
    expect(r.json.failures).toBe(r.failures);
    expect(r.json.console.errors[0].text).toBe(long);
  });

  it("sections: console entries, diagram order with stage-less stages, charts, doc and identity variants", () => {
    const r = buildResult(
      facts({
        console: { errors: [{ uncaught: false, text: "Failed to load resource: 404" }], warnings: ["artifact-date meta is empty"] },
        diagrams: [
          { ...okFacts.diagrams[0], id: "gantt", viewBoxWidth: null, viewBoxHeight: null, appliedWidth: 300, appliedHeight: 59, inlineSize: false, rectWidth: 300 },
          { ...okFacts.diagrams[0], id: "outside" },
        ],
        stagesWithoutHolder: [2, 3],
        chartjs: true,
        charts: [
          { id: "sample-chart", mounted: true, height: 288 },
          { id: null, mounted: false, height: 0 },
        ],
        otherCanvases: 1,
        doc: { tocEntries: 3, scrollspy: "unverified", palette: "not opened" },
        identity: { title: '""', stamp: '""', footer: '"Source: x.md"' },
      })
    );
    expect(r.lines).toEqual([
      "render check  examples/roadmap-platform-2027h1.html",
      "browser       Google Chrome 158.0.8127.36 · viewport 1280×800 · 2.0 s",
      "console       1 error · 1 warning",
      "  error Failed to load resource: 404",
      "  warn artifact-date meta is empty",
      "diagrams      4",
      "  gantt   rendered · viewBox n/a×n/a · applied 300×59 · fit n/a · text n/a px · WARN fit not applied (SVG at the 300 px default) · WARN no viewBox",
      "  outside  rendered · viewBox 1265×196 · applied 703×109 · fit 0.56 · text 7.2 px · WARN fit < 0.6 · WARN text < 9 px",
      "  (stage 2)  no diagram holder",
      "  (stage 3)  no diagram holder",
      "charts        2 · 1 canvas in webgl/graph stages counted only",
      "  sample-chart  mounted · container 288 px",
      "  (canvas 2)  not mounted · container 0 px · WARN not mounted · WARN container height 0",
      "doc           TOC 3 entries · scrollspy unverified · Ctrl+K palette not opened",
      'identity      title "" · stamp "" · footer "Source: x.md"',
      "  WARN print stamp is empty",
      "print         data-print-ready true · light clones 1/1",
      "FAIL",
      "  - console error: Failed to load resource: 404",
    ]);
    expect(r.json.charts).toEqual([
      { id: "sample-chart", mounted: true, height: 288 },
      { id: null, mounted: false, height: 0 },
    ]);
    expect(r.json.otherCanvases).toBe(1);
    expect(r.json.identity).toEqual({ title: "", stamp: "", footer: "Source: x.md" });
  });

  it("drops control characters from artifact-controlled text in the report; --json keeps them under JSON escaping", () => {
    const esc = "\u001b]8;;http://example.invalid\u001b\\link\u001b]8;;\u0007\b";
    const r = buildResult(
      facts({
        console: { errors: [{ uncaught: false, text: `boom ${esc}` }], warnings: [] },
        diagrams: [{ ...okFacts.diagrams[0], id: "a\u001b[31m", rendered: false }],
        identity: { title: '"T\\u001b[2J"', stamp: '""', footer: '""' },
      })
    );
    expect(r.lines.some((line) => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(line))).toBe(false);
    expect(r.lines).toContain("  error boom ]8;;http://example.invalid\\link]8;;");
    expect(r.lines).toContain("  a[31m   NOT RENDERED (no svg in #mermaid-a[31m)");
    expect(r.lines).toContain('identity      title "T[2J" · stamp "" · footer ""');
    expect(r.json.console.errors[0].text).toBe(`boom ${esc}`);
    expect(r.json.identity.title).toBe("T\u001b[2J");
  });

  it("n/a sections: no diagrams, no .doc, no print identity, and nothing measured", () => {
    const bare = buildResult(facts({ diagrams: [], doc: null, identity: null, print: { readyAfterBeforeprint: true, clones: 0, stages: 0 } }));
    expect(bare.lines).toContain("diagrams      n/a (no diagrams)");
    expect(bare.lines).toContain("doc           n/a (no .doc)");
    expect(bare.lines).toContain("identity      n/a (no print identity)");
    expect(bare.json.doc).toBeNull();
    expect(bare.json.identity).toBeNull();
    const early = buildResult(facts({ measured: false, viewport: null, runFailures: ["browser exited early (Google Chrome, exit code 1)"] }));
    expect(early.status).toBe("failed");
    expect(early.lines.filter((l) => l.endsWith("n/a (not measured)"))).toHaveLength(5);
    expect(early.lines[1]).toBe("browser       Google Chrome 158.0.8127.36 · viewport n/a · 2.0 s");
    for (const key of ["diagrams", "charts", "otherCanvases", "doc", "identity", "print", "viewport"]) expect(early.json[key], key).toBeNull();
    expect(early.json.console).toEqual({ errors: [], warnings: [] });
  });

  it("skipped facts: reasons carried, sections null, no report lines", () => {
    const reason = "no browser found (looked for $PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, google-chrome on PATH)";
    const r = buildResult(facts({ skipped: [reason], browser: null, measured: false }));
    expect(r.status).toBe("skipped");
    expect(r.lines).toEqual([]);
    expect(r.reasons).toEqual([reason]);
    expect(r.failures).toEqual([]);
    expect(r.json).toMatchObject({ status: "skipped", reasons: [reason], failures: [], browser: null, viewport: null });
    for (const key of ["console", "diagrams", "charts", "otherCanvases", "doc", "identity", "print"]) expect(r.json[key], key).toBeNull();
    expect(r.reasons).toBe(r.json.reasons);
    expect(r.failures).toBe(r.json.failures);
    const withBrowser = buildResult(facts({ skipped: ["CDN unreachable (Mermaid, Chart.js)"], measured: false }));
    expect(withBrowser.json.browser).toEqual(okFacts.browser);
    expect(withBrowser.json.reasons).toEqual(["CDN unreachable (Mermaid, Chart.js)"]);
  });
});

describe("scripts/check-render.mjs — without a browser", () => {
  it("skips with a notice and exit 0; stdout stays empty, --json reports skipped with the reason", () => {
    const text = run(["examples/report-sprint-42.html"], NO_BROWSER);
    expect(text.status, text.stderr).toBe(0);
    expect(text.stdout).toBe("");
    expect(text.stderr.trim().split("\n")).toEqual([
      "render check skipped: no browser found (looked for $PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, google-chrome, chromium, chromium-browser, chrome on PATH, Playwright Chromium under " +
        join(scratch, "no-cache") +
        ")",
    ]);
    const json = run(["examples/report-sprint-42.html", "--json"], NO_BROWSER);
    expect(json.status, json.stderr).toBe(0);
    expect(json.stderr).toMatch(/^render check skipped: no browser found/m);
    const parsed = JSON.parse(json.stdout);
    expect(parsed).toMatchObject({ file: "examples/report-sprint-42.html", status: "skipped", browser: null, failures: [] });
    expect(parsed.reasons).toEqual([expect.stringMatching(/^no browser found \(looked for .*Playwright Chromium under/)]);
    for (const key of ["console", "diagrams", "charts", "doc", "identity", "print"]) expect(parsed[key], key).toBeNull();
  });

  it("importing the module launches nothing and writes nothing", () => {
    const before = profiles();
    const script =
      "import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module';" +
      "cp.spawn = () => { throw new Error('spawned'); }; syncBuiltinESMExports();" +
      "const m = await import('./scripts/check-render.mjs');" +
      `console.log(${JSON.stringify(EXPORTS)}.every((k) => k in m), m.findBrowser().length === 0, typeof m.renderCheck);`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: ROOT, encoding: "utf8", timeout: 10_000, env: { ...ENV, ...NO_BROWSER } });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("true true function");
    expect(profiles()).toEqual(before);
  });
});

// the fake is a #! script run through the env var, and the process-group clear is POSIX-only
const fakeOk = process.platform !== "win32" && !process.execPath.includes(" ");
const writeFake = (mode: "straggler" | "navigate-error" | "unresponsive") => {
  const fake = join(scratch, `fake-chrome-${mode}.mjs`);
  writeFileSync(fake, fakeBrowser(mode));
  chmodSync(fake, 0o755);
  return fake;
};

describe("scripts/check-render.mjs — cleanup", () => {

  it.skipIf(!fakeOk)("removes the temp profile, and a helper that outlives the browser cannot bring it back", async () => {
    const r = run(["examples/report-sprint-42.html"], { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: writeFake("straggler") });
    expect(r.status, r.stderr).toBe(1);
    expect(r.stdout).toContain("browser       Chromium 0.0.0.0");
    expect(r.stdout).toContain("  - render check error: Target.getTargets: Target.getTargets is not implemented by the fake browser");
    expect(profiles()).toEqual([]);
    // the helper wrote into its profile every 20 ms while it lived
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(profiles()).toEqual([]);
  }, TEST_TIMEOUT);

  it.skipIf(!fakeOk)("a navigation that fails outright is a failed outcome with cleanup, never an unhandled rejection", () => {
    const r = run(["examples/report-sprint-42.html"], { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: writeFake("navigate-error") });
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toBe("");
    expect(r.stdout).toContain("FAIL\n  - probe failed: navigation failed: net::ERR_ABORTED\n");
    expect(r.stdout).not.toMatch(/BrowserClosed|\n\s+at /);
    expect(profiles()).toEqual([]);
  }, TEST_TIMEOUT);

  it("an unusable temp dir is a skipped outcome, not a stack trace", () => {
    const env = { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: process.execPath, TMPDIR: join(scratch, "no-tmpdir") };
    const text = run(["examples/report-sprint-42.html"], env);
    expect(text.status, text.stderr).toBe(0);
    expect(text.stdout).toBe("");
    expect(text.stderr.trim()).toMatch(
      /^render check skipped: no browser could start \(Chromium \([^\n]+\): ENOENT: [^\n]*mkdtemp '[^\n]*no-tmpdir[\\/]artifact-forger-check-X+'\)$/
    );
    const json = run(["examples/report-sprint-42.html", "--json"], env);
    expect(json.status, json.stderr).toBe(0);
    const parsed = JSON.parse(json.stdout);
    expect(parsed).toMatchObject({ status: "skipped", browser: null, failures: [] });
    expect(parsed.reasons).toEqual([expect.stringMatching(/^no browser could start \(Chromium \([^\n]+ENOENT/)]);
    expect(parsed.diagrams).toBeNull();
  });
});

const browser = (() => {
  try {
    return findBrowser().length > 0;
  } catch {
    return false;
  }
})();
const network =
  browser &&
  (await fetch(CDN, { method: "HEAD", signal: AbortSignal.timeout(8_000) })
    .then((response) => response.ok)
    .catch(() => false));

describe.skipIf(!browser || !network)("scripts/check-render.mjs (needs a browser + network)", () => {
  it("roadmap example: exit 0, OK, gantt rendered, TOC entries, scrollspy and palette ok, one light clone", () => {
    const r = run(["examples/roadmap-platform-2027h1.html"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toBe("");
    const lines = r.stdout.trimEnd().split("\n");
    expect(lines[0]).toBe("render check  examples/roadmap-platform-2027h1.html");
    expect(lines.at(-1)).toBe("OK");
    expect(lines).toContain("console       0 errors · 0 warnings");
    expect(lines).toContain("charts        n/a (no Chart.js)");
    expect(lines).toContain("print         data-print-ready true · light clones 1/1");
    expect(r.stdout).toMatch(/^  gantt\s+rendered · viewBox \d+×\d+ · applied \d+×\d+ · fit \d+\.\d\d · text \d+\.\d px/m);
    expect(r.stdout).toMatch(/^doc\s+TOC [1-9]\d* entries · scrollspy ok · Ctrl\+K palette ok$/m);
    expect(r.stdout).toMatch(/^identity\s+title "Platform Roadmap — H1 2027" · stamp "2026-11-24" · footer "Source: docs\/roadmap-h1-2027\.md"$/m);
    expect(profiles()).toEqual([]);
  }, TEST_TIMEOUT);

  it("--json: one object on stdout, the same facts", () => {
    const r = run(["examples/roadmap-platform-2027h1.html", "--json"]);
    expect(r.status, r.stderr).toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j).toMatchObject({
      file: "examples/roadmap-platform-2027h1.html",
      status: "ok",
      reasons: [],
      failures: [],
      viewport: { width: 1280, height: 800 },
      doc: { tocEntries: 8, scrollspy: "ok", palette: "ok" },
      print: { readyAfterBeforeprint: true, clones: 1, stages: 1 },
      charts: null,
    });
    expect(typeof j.browser.version).toBe("string");
    expect(j.browser.version).toMatch(/^\d+\./);
    expect(j.durationMs).toBeGreaterThan(0);
    expect(j.diagrams).toHaveLength(1);
    expect(j.diagrams[0].id).toBe("gantt");
    expect(j.diagrams[0].rendered).toBe(true);
    // whether the shipped example trips the fit / text thresholds is the template's business
    // (the v4 roadmap did, the v5 one does not): only the shape is asserted here
    expect(j.diagrams[0].warnings).toEqual(expect.any(Array));
  }, TEST_TIMEOUT);

  it("a copy whose gantt definition no longer parses: exit 1 naming gantt, the boot failure and the parse error", () => {
    const broken = join(scratch, "broken.html");
    const source = readFileSync(resolve(ROOT, "examples/roadmap-platform-2027h1.html"), "utf8");
    expect(source).toContain("  title H1 2027\n");
    writeFileSync(broken, source.replace("  title H1 2027\n", "  title H1 2027\n  this is not gantt syntax (((\n"));
    const r = run([broken]);
    expect(r.status, r.stderr).toBe(1);
    const lines = r.stdout.trimEnd().split("\n");
    expect(lines.at(-1)).toMatch(/^  - uncaught exception: .*Parse error/);
    expect(lines).toContain("FAIL");
    expect(lines).toContain("  - boot did not complete (data-print-ready=false)");
    expect(lines).toContain("  - diagram gantt NOT RENDERED (no svg in #mermaid-gantt)");
    expect(lines).toContain("  gantt   NOT RENDERED (no svg in #mermaid-gantt)");
    expect(lines).toContain("print         data-print-ready false · light clones 0/1");
    expect(lines).toContain("console       1 error · 1 warning");
    expect(lines.some((line) => /^  warn mermaid print clone "gantt" failed: Parse error/.test(line))).toBe(true);
    const json = run([broken, "--json"]);
    expect(json.status, json.stderr).toBe(1);
    const j = JSON.parse(json.stdout);
    expect(j.status).toBe("failed");
    expect(j.failures.length).toBeGreaterThanOrEqual(3);
    expect(j.print.clones).toBe(0);
    expect(j.console.errors).toEqual([expect.objectContaining({ uncaught: true, text: expect.stringContaining("Parse error") })]);
    expect(profiles()).toEqual([]);
  }, TEST_TIMEOUT);

  it("dashboard example: sample-chart mounted with a container height, main rendered, no doc section", () => {
    const r = run(["examples/dashboard-quarterly-spend.html", "--viewport", "1280"]);
    expect(r.status, r.stderr).toBe(0);
    const lines = r.stdout.trimEnd().split("\n");
    expect(lines.at(-1)).toBe("OK");
    expect(lines).toContain("charts        1");
    expect(r.stdout).toMatch(/^  sample-chart  mounted · container [1-9]\d* px$/m);
    expect(r.stdout).toMatch(/^  main\s+rendered · viewBox \d+×\d+/m);
    expect(lines).toContain("doc           n/a (no .doc)");
    expect(lines).toContain("identity      title \"Q3 FY26 Cloud Spend\" · stamp \"2026-11-24 · Sample Data\" · footer \"\"");
    expect(lines).toContain("print         data-print-ready true · light clones 1/1");
  }, TEST_TIMEOUT);
});

// 15 s (load) + 10 s (probe) of real waiting by design (spec req 10 / 13): the test needs
// neither a browser nor the network, but it rides with the slow block so the suite stays
// fast where that block is skipped.
describe.skipIf(!browser || !network || !fakeOk)("scripts/check-render.mjs — unresponsive page (25 s of waits; rides with the browser + network block)", () => {
  it("a page that never finishes loading and never answers is `page is unresponsive (main thread blocked)`, reported as not measured", () => {
    const r = run(["examples/report-sprint-42.html"], { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: writeFake("unresponsive") });
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toBe("");
    const lines = r.stdout.trimEnd().split("\n");
    expect(lines[0]).toBe("render check  examples/report-sprint-42.html");
    expect(lines[1]).toMatch(/^browser\s+Chromium 0\.0\.0\.0 · viewport n\/a · 2[5-9]\.\d s$/);
    expect(lines.filter((line) => line.endsWith("n/a (not measured)"))).toEqual([
      "diagrams      n/a (not measured)",
      "charts        n/a (not measured)",
      "doc           n/a (not measured)",
      "identity      n/a (not measured)",
      "print         n/a (not measured)",
    ]);
    expect(lines.some((line) => line.includes("WARN"))).toBe(false);
    expect(lines.slice(-2)).toEqual(["FAIL", "  - page is unresponsive (main thread blocked)"]);
    expect(profiles()).toEqual([]);
  }, TEST_TIMEOUT);
});

describe("scripts/check-render.mjs — artifact hygiene", () => {
  it("leaves the artifact untouched (the browser opens it; Node never reads or writes it)", () => {
    const copy = join(scratch, "copy.html");
    copyFileSync(resolve(ROOT, "examples/report-sprint-42.html"), copy);
    const before = readFileSync(copy);
    const r = run([copy], browser ? {} : NO_BROWSER);
    expect([0, 1]).toContain(r.status);
    expect(readFileSync(copy).equals(before)).toBe(true);
  });
});
