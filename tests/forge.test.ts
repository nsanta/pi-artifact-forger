// scripts/forge.mjs: the artifact assembler (`build`), the structural
// validator (`check`) and the cheat-sheet printer (`components`). Behaviour is exercised through the exported entry
// points where that is enough and through the CLI (spawnSync, as
// tests/export.test.ts does) for what only the CLI shows: exit codes, the
// stdout report, bootstrap, refusals. Importing the module in this same
// process is the import-purity test: it must write and print nothing.
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CHART_TAG, END, KIT_END, KIT_START, MERMAID_TAG, START, build, check, setDiagrams, setIdentity } from "../scripts/forge.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FORGE = resolve(ROOT, "scripts/forge.mjs");
const TEMPLATE_PATH = resolve(ROOT, "resources/artifact-forger/_template.html");
const TEMPLATE = readFileSync(TEMPLATE_PATH, "utf8");
const SHEET_PATH = resolve(ROOT, "resources/artifact-forger/COMPONENTS.md");
const FIXTURES = resolve(ROOT, "tests/fixtures");
const read = (path: string) => readFileSync(path, "utf8");

type Failure = { line: number | null; message: string };
interface Project {
  dir: string;
  spec: string;
  body?: string;
  authoring?: string;
}

// the canonical marker is read from the template at run time (as the examples tests do), so the stale cases hold after the next bump
const CANONICAL_VERSION = Number(/contract:artifact-forger v(\d+)/.exec(TEMPLATE)![1]);
const STALE_NOTICE = "stale template v3 (canonical v" + CANONICAL_VERSION + ") · prints with the old print mode";
const BASE_SPEC = {
  genre: "report",
  title: "Tiny Report",
  badge: "Report",
  subtitle: "Platform team · 2026-11-25 · sample data",
  identity: { date: "2026-11-25" },
};
const TINY_BODY = `
  <div class="doc">
    <article class="doc-body">
      <p>Body.</p>
      <div class="doc-footer">Markdown remains the source of truth — this artifact is a projection for review.</div>
    </article>
  </div>`;
/** A document-layout body around `inner` that satisfies `forge check` (`.doc-footer` present). */
const docWrap = (inner = "") =>
  '\n  <div class="doc"><article class="doc-body">' +
  inner +
  '</article><div class="doc-footer">Markdown remains the source of truth — this artifact is a projection for review.</div></div>';
const KIT_BLOCK = TEMPLATE.slice(TEMPLATE.indexOf(KIT_START), TEMPLATE.indexOf(KIT_END) + KIT_END.length);
/** The canonical template minus its kit block: the copy a kit-less project (v1, or a stripped kit) carries. */
const NO_KIT = TEMPLATE.slice(0, TEMPLATE.indexOf(KIT_START)) + TEMPLATE.slice(TEMPLATE.indexOf(KIT_END) + KIT_END.length);
const STARTER = TEMPLATE.slice(TEMPLATE.indexOf(START), TEMPLATE.indexOf(END) + END.length);
const IDENTITY_PLACEHOLDER =
  '  <meta name="artifact-version" content="" />\n' +
  '  <meta name="artifact-date" content="" />\n' +
  '  <meta name="artifact-status" content="" />\n' +
  '  <meta name="artifact-source" content="" />';

const dirs: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const run = (args: string[], cwd = ROOT) => spawnSync("node", [FORGE, ...args], { cwd, encoding: "utf8" });
const count = (html: string, needle: string) => html.split(needle).length - 1;
const messages = (html: string) => check(html).failures.map((failure: Failure) => failure.message);
/** The build report as whole lines: a stale line matches as a line, never as the prefix of a longer one. */
const reportLines = (stdout: string) => stdout.trim().split("\n");
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A temp directory holding spec.json, body.html and (optionally) authoring.js for one build. */
function project(spec: object, body?: string, authoring?: string): Project {
  const dir = tmp();
  const paths: Project = { dir, spec: join(dir, "spec.json") };
  writeFileSync(paths.spec, JSON.stringify(spec));
  if (body !== undefined) {
    paths.body = join(dir, "body.html");
    writeFileSync(paths.body, body);
  }
  if (authoring !== undefined) {
    paths.authoring = join(dir, "authoring.js");
    writeFileSync(paths.authoring, authoring);
  }
  return paths;
}

/** CLI build of `p` on `projectDir` (its own template copy); returns the result and the artifact text when written. */
function buildIn(projectDir: string, p: Project, out = join(p.dir, "out.html")) {
  const args = ["build", "--project", projectDir, "--spec", p.spec];
  if (p.body) args.push("--body", p.body);
  if (p.authoring) args.push("--authoring", p.authoring);
  args.push("--out", out);
  const result = run(args);
  return { result, out, html: existsSync(out) ? read(out) : null };
}

/** `template` with its canonical marker lowered to `version`: the copy a project on an older contract carries. */
function lowered(template: string, version: number) {
  return template.replace("contract:artifact-forger v" + CANONICAL_VERSION, "contract:artifact-forger v" + version);
}

/** A project directory whose template copy is `template` with its marker lowered to `version`. */
function staleProject(template: string, version: number) {
  const dir = tmp();
  mkdirSync(join(dir, "artifacts"));
  writeFileSync(join(dir, "artifacts", "_template.html"), lowered(template, version));
  return dir;
}

describe("forge build", () => {
  it("leaves every shared template region byte-identical, in order, around the replaced ones", () => {
    const p = project(BASE_SPEC, TINY_BODY);
    const { out } = build({ project: join(p.dir, "proj"), spec: p.spec, body: p.body });
    const html = read(out);

    // the shared script block and the kit are the template's own slices
    expect(html).toContain(TEMPLATE.slice(TEMPLATE.indexOf(END) + END.length, TEMPLATE.indexOf(KIT_START)));
    expect(html).toContain(KIT_BLOCK);

    // every template line outside the replaced regions appears in the output, in order
    const lines = TEMPLATE.split("\n");
    const skip = new Set<number>();
    const placeholders = /<title>Artifact Template|Artifact Title|Concise subtitle|artifact-(version|date|status|source)" content=""|^\s*Template$/;
    lines.forEach((line, i) => {
      if (placeholders.test(line) || line === CHART_TAG.trimEnd() || line === MERMAID_TAG.trimEnd()) skip.add(i);
    });
    for (let i = lines.findIndex((l) => l.includes(START)); i <= lines.findIndex((l) => l.includes(END)); i++) skip.add(i);
    const badgeSpan = lines.findIndex((l) => l.includes("px-2 py-0.5 rounded-full"));
    skip.add(badgeSpan); // the badge span collapses onto one line …
    skip.add(badgeSpan + 2); // … and its closing tag is consumed with it
    const output = html.split("\n");
    let cursor = 0;
    for (const [i, line] of lines.entries()) {
      if (skip.has(i)) continue;
      while (cursor < output.length && output[cursor] !== line) cursor++;
      expect(cursor < output.length, "template line missing or out of order: " + line.trim()).toBe(true);
      cursor++;
    }
    // the replaced regions carry the spec's values
    expect(html).toContain("<title>Tiny Report</title>");
    expect(html).toContain('<h1 class="text-base font-semibold tracking-tight truncate">Tiny Report</h1>');
    expect(html).toContain('<span class="text-[11px] font-medium px-2 py-0.5 rounded-full" style="background: var(--surface-muted); color: var(--text-muted); border: 1px solid var(--border);">Report</span>');
    expect(html).toContain('<p class="text-xs truncate" style="color: var(--text-muted);">Platform team · 2026-11-25 · sample data</p>');
    expect(html).toContain('<meta name="artifact-date" content="2026-11-25" />');
    expect(html).not.toContain('content=""');
    expect(html).not.toContain(START);
    expect(html).toContain(TINY_BODY.trim() + "\n\n\n  <script>");
  });

  it("reproduces examples/dataset-explorer-spend.html byte for byte through the CLI (strip by auto-detect)", () => {
    const dir = tmp();
    const out = join(dir, "out.html");
    const result = run([
      "build",
      "--project",
      join(dir, "proj"),
      "--spec",
      join(FIXTURES, "dataset-explorer-spend.spec.json"),
      "--body",
      join(FIXTURES, "dataset-explorer-spend.body.html"),
      "--out",
      out,
    ]);
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(out).equals(readFileSync(resolve(ROOT, "examples/dataset-explorer-spend.html")))).toBe(true);
    expect(result.stdout).toContain("wrote " + out + " (95645 bytes)");
    expect(result.stdout).toContain("contract:artifact-forger v7");
    expect(result.stdout).toContain("chart.js@4.4.7 stripped · mermaid@11.4.1 stripped · lucide@0.460.0 kept");
    expect(result.stdout).toContain("bootstrapped");
  });

  it("detects the CDN tags the content needs and lets strip overrides flip the decision", () => {
    const cases: [string, object, string | undefined, boolean, boolean][] = [
      ["<canvas> keeps Chart.js, strips Mermaid", {}, docWrap('<canvas id="c"></canvas>'), true, false],
      ["a .diagram-stage keeps Mermaid, strips Chart.js", {}, docWrap('<div class="diagram-stage"></div>'), false, true],
      ["a diagrams entry keeps Mermaid, strips Chart.js", { diagrams: { flow: "flowchart LR\n  A --> B" } }, docWrap("<p>Body.</p>"), false, true],
      ["a plain body strips both", {}, TINY_BODY, false, false],
      ["strip.chart keeps what the body does not use", { strip: { chart: true } }, TINY_BODY, true, false],
      ["strip.mermaid strips what the body uses", { strip: { mermaid: false } }, docWrap('<div class="diagram-stage"></div>'), false, false],
      ["strip flips both", { strip: { chart: true, mermaid: false } }, docWrap('<div class="diagram-stage"></div><canvas></canvas>'), true, false],
    ];
    for (const [name, overrides, body, chart, mermaid] of cases) {
      const { html, result } = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, ...overrides }, body));
      expect(result.status, name + ": " + result.stderr).toBe(0);
      expect(html!.includes(CHART_TAG), name).toBe(chart);
      expect(html!.includes(MERMAID_TAG), name).toBe(mermaid);
      expect(result.stdout, name).toContain("lucide@0.460.0 kept");
    }
    // a dashboard without a body keeps the starter, so it keeps both
    const dashboard = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, genre: "dashboard" }));
    expect(dashboard.result.status, dashboard.result.stderr).toBe(0);
    expect(dashboard.html).toContain(CHART_TAG);
    expect(dashboard.html).toContain(MERMAID_TAG);
  });

  it("rejects strip.lucide with the reason spelled out", () => {
    const { result, out } = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, strip: { lucide: true } }, TINY_BODY));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("lucide.createIcons()");
    expect(existsSync(out)).toBe(false);
  });

  it("bootstraps a missing project template, never modifies an existing one, and refuses --out on it", () => {
    const p = project(BASE_SPEC, TINY_BODY);
    const projectDir = join(p.dir, "proj");
    const projectTemplate = join(projectDir, "artifacts", "_template.html");

    // missing copy: created byte-equal to the canonical template and reported on stdout
    const first = buildIn(projectDir, p);
    expect(first.result.status, first.result.stderr).toBe(0);
    expect(readFileSync(projectTemplate).equals(readFileSync(TEMPLATE_PATH))).toBe(true);
    expect(first.result.stdout).toContain("bootstrapped");

    // an existing copy with a sentinel comment stays byte-identical, and the artifact carries the sentinel
    const withSentinel = TEMPLATE.replace("<!DOCTYPE html>", "<!DOCTYPE html>\n<!-- sentinel -->");
    writeFileSync(projectTemplate, withSentinel);
    const again = buildIn(projectDir, p, join(p.dir, "out2.html"));
    expect(again.result.status, again.result.stderr).toBe(0);
    expect(again.result.stdout).not.toContain("bootstrapped");
    expect(read(projectTemplate)).toBe(withSentinel);
    expect(again.html!.startsWith("<!DOCTYPE html>\n<!-- sentinel -->")).toBe(true);

    // --out aimed at the project template: refused, directly and through a symlink
    const listing = readdirSync(join(projectDir, "artifacts")).sort();
    const direct = buildIn(projectDir, p, projectTemplate);
    expect(direct.result.status).toBe(1);
    expect(direct.result.stderr).toContain("--out would overwrite the project template");
    const alias = join(p.dir, "alias.html");
    symlinkSync(projectTemplate, alias);
    const viaLink = buildIn(projectDir, p, alias);
    expect(viaLink.result.status).toBe(1);
    expect(viaLink.result.stderr).toContain("--out would overwrite the project template");
    expect(read(projectTemplate)).toBe(withSentinel);
    expect(readdirSync(join(projectDir, "artifacts")).sort()).toEqual(listing);

    // this repo's own project template is a symlink to the canonical one: the current, plain build path
    const repo = project({ ...BASE_SPEC, title: "Repo Build" }, TINY_BODY);
    const inRepo = build({ project: ROOT, spec: repo.spec, body: repo.body, out: join(repo.dir, "repo.html") });
    expect(inRepo.lines.join("\n")).not.toContain("bootstrapped");
    expect(inRepo.lines.join("\n")).not.toContain("stale");
    expect(read(inRepo.out)).toContain("<title>Repo Build</title>");
  });

  it("builds a stale document on its own copy with exactly one canonical kit, and prints the notice", () => {
    const p = project(BASE_SPEC, TINY_BODY, "\n    console.log('authoring');\n  ");

    // kit absent from the project copy: the canonical kit is appended before </body>
    const staleDir = staleProject(NO_KIT, 3);
    const out = join(p.dir, "stale-out.html");
    const built = buildIn(staleDir, p, out);
    expect(built.result.status, built.result.stderr).toBe(0);
    expect(reportLines(built.result.stdout)).toContain(STALE_NOTICE);
    expect(count(built.html!, KIT_START)).toBe(1);
    expect(count(built.html!, KIT_END)).toBe(1);
    expect(built.html!.slice(built.html!.indexOf(KIT_START), built.html!.indexOf(KIT_END) + KIT_END.length)).toBe(KIT_BLOCK);
    expect(built.html).toContain("<script>\nconsole.log('authoring');\n</script>\n  " + KIT_START);
    expect(built.html).toContain("contract:artifact-forger v3");
    expect(read(join(staleDir, "artifacts", "_template.html"))).toBe(lowered(NO_KIT, 3));

    // kit kept but modified: a sentinel inside it is swapped for the canonical block
    const sentinelKit = TEMPLATE.replace(KIT_START, KIT_START + "\n  <!-- sentinel -->");
    const second = buildIn(staleProject(sentinelKit, 3), p, join(p.dir, "stale-out2.html"));
    expect(second.result.status, second.result.stderr).toBe(0);
    expect(reportLines(second.result.stdout)).toContain(STALE_NOTICE);
    expect(second.html).not.toContain("<!-- sentinel -->");
    expect(second.html!.slice(second.html!.indexOf(KIT_START), second.html!.indexOf(KIT_END) + KIT_END.length)).toBe(KIT_BLOCK);
    expect(count(second.html!, KIT_START)).toBe(1);

    // a dashboard on a stale base gets the notice and no kit action
    const dashboard = project({ ...BASE_SPEC, genre: "dashboard" });
    const dash = buildIn(staleProject(NO_KIT, 3), dashboard, join(dashboard.dir, "dash.html"));
    expect(dash.result.status, dash.result.stderr).toBe(0);
    expect(reportLines(dash.result.stdout)).toContain(STALE_NOTICE);
    expect(dash.html).not.toContain(KIT_START);

    // without its starter markers the stale copy lacks a content region: error, nothing written
    const noStarter = NO_KIT.replace(START, "").replace(END, "");
    const failed = buildIn(staleProject(noStarter, 3), p, join(p.dir, "never.html"));
    expect(failed.result.status).toBe(1);
    expect(failed.result.stderr).toContain("starter marker not found: " + START);
    expect(existsSync(failed.out)).toBe(false);
  });

  it("prints the stale line bare for every marker from v4 up to the canonical one — print mode arrived with v4", () => {
    const dashboard = project({ ...BASE_SPEC, genre: "dashboard" });
    for (let v = 4; v < CANONICAL_VERSION; v++) {
      const bare = "stale template v" + v + " (canonical v" + CANONICAL_VERSION + ")";
      // a document on the kit-less copy: the canonical kit is still spliced in, once and byte-equal
      const p = project(BASE_SPEC, TINY_BODY);
      const built = buildIn(staleProject(NO_KIT, v), p, join(p.dir, "stale-v" + v + ".html"));
      expect(built.result.status, built.result.stderr).toBe(0);
      expect(reportLines(built.result.stdout)).toContain(bare);
      expect(built.result.stdout).not.toContain("old print mode");
      expect(count(built.html!, KIT_START)).toBe(1);
      expect(count(built.html!, KIT_END)).toBe(1);
      expect(built.html!.slice(built.html!.indexOf(KIT_START), built.html!.indexOf(KIT_END) + KIT_END.length)).toBe(KIT_BLOCK);
      // a dashboard on the same copy: the same bare line, and no kit action
      const dash = buildIn(staleProject(NO_KIT, v), dashboard, join(dashboard.dir, "dash-v" + v + ".html"));
      expect(dash.result.status, dash.result.stderr).toBe(0);
      expect(reportLines(dash.result.stdout)).toContain(bare);
      expect(dash.result.stdout).not.toContain("old print mode");
      expect(dash.html).not.toContain(KIT_START);
    }
  });

  it("tolerates missing metadata regions on a stale base with a warning, but the check gate refuses the meta-less artifact", () => {
    const preV4 = TEMPLATE.replace(IDENTITY_PLACEHOLDER + "\n", "").replace('<html lang="en"', "<html>");
    const p = project({ ...BASE_SPEC, html: { page: "a4-landscape" } }, TINY_BODY);
    const staleDir = staleProject(preV4, 3);
    const out = join(p.dir, "warned.html");
    // setIdentity tolerates the gap with a warning for a direct caller
    const warnings: string[] = [];
    const tolerant = setIdentity(preV4, { date: "2026-11-25", page: "a4-landscape" }, { label: "spec.identity", warn: (message: string) => warnings.push(message) });
    expect(warnings).toEqual([
      "identity meta placeholders not found — identity metas skipped",
      '<html lang="en" not found — print presets skipped',
    ]);
    expect(tolerant).not.toContain('name="artifact-date"');
    // through the CLI the artifact has no artifact-date meta, so the check gate refuses to write it
    const stale = buildIn(staleDir, p, out);
    expect(stale.result.status).toBe(1);
    expect(stale.result.stdout).toBe("");
    expect(stale.result.stderr).toContain("built artifact fails forge check");
    expect(stale.result.stderr).toContain("artifact-date meta missing");
    expect(existsSync(out)).toBe(false);
    expect(read(join(staleDir, "artifacts", "_template.html"))).toBe(lowered(preV4, 3));

    // the same gaps on a current base are errors
    const currentDir = tmp();
    mkdirSync(join(currentDir, "artifacts"));
    writeFileSync(join(currentDir, "artifacts", "_template.html"), preV4);
    const strict = buildIn(currentDir, p, join(p.dir, "strict.html"));
    expect(strict.result.status).toBe(1);
    expect(strict.result.stderr).toContain("identity meta placeholders not found");
    expect(existsSync(strict.out)).toBe(false);

    // diagrams requested on a copy without the MERMAID_DIAGRAMS block: fails naming the region, stale or current
    const noDiagrams = TEMPLATE.replace(/const MERMAID_DIAGRAMS = \{[\s\S]*?\n    \};/, "");
    const withDiagram = project({ ...BASE_SPEC, diagrams: { flow: "flowchart LR\n  A --> B" } }, TINY_BODY);
    const noDiagramDir = tmp();
    mkdirSync(join(noDiagramDir, "artifacts"));
    writeFileSync(join(noDiagramDir, "artifacts", "_template.html"), noDiagrams);
    for (const dir of [noDiagramDir, staleProject(noDiagrams, 3)]) {
      const missing = buildIn(dir, withDiagram, join(withDiagram.dir, "never.html"));
      expect(missing.result.status).toBe(1);
      expect(missing.result.stderr).toContain("MERMAID_DIAGRAMS block not found");
      expect(existsSync(missing.out)).toBe(false);
    }
  });

  it("inserts every value literally — `$&`, `$'` and `$1` never act as replacement patterns", () => {
    const title = "Cost $1M — $& check $' now $$";
    // text splices are HTML-escaped: `&` becomes `&amp;` in the markup and reads back as `&`
    const escaped = "Cost $1M — $&amp; check $' now $$";
    const p = project({ ...BASE_SPEC, title, diagrams: { flow: "flowchart LR\n  A[$& cost $1] --> B[x]" } }, TINY_BODY);
    const { html, result } = buildIn(join(p.dir, "proj"), p);
    expect(result.status, result.stderr).toBe(0);
    expect(html).toContain("<title>" + escaped + "</title>");
    expect(html).toContain('<h1 class="text-base font-semibold tracking-tight truncate">' + escaped + "</h1>");
    expect(html).toContain("      flow: `\nflowchart LR\n  A[$& cost $1] --> B[x]\n      `");
    // the default output name follows the title's kebab case, inside the project's artifacts/
    const defaulted = build({ project: p.dir, spec: p.spec, body: p.body });
    expect(defaulted.out).toBe(join(p.dir, "artifacts", "cost-1m-check-now.html"));
    expect(read(defaulted.out)).toContain("<title>" + escaped + "</title>");
  });

  it("escapes spec text and attribute values — fields are data, never markup", () => {
    const p = project(
      {
        ...BASE_SPEC,
        title: 'Report </title><script>alert(1)</script> & "quoted" < 5',
        badge: 'Badge </span><img src=x onerror=alert(1)>',
        subtitle: "Team <b>bold</b> & 100%",
        identity: { date: "2026-11-25", version: 'v1"><script>alert(2)</script>', status: "<i>draft</i>", source: 'a&b "q" <tag>' },
      },
      TINY_BODY
    );
    const { html, result } = buildIn(join(p.dir, "proj"), p);
    expect(result.status, result.stderr).toBe(0);
    expect(html).toContain('<title>Report &lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt; &amp; "quoted" &lt; 5</title>');
    expect(html).toContain('>Badge &lt;/span&gt;&lt;img src=x onerror=alert(1)&gt;<');
    expect(html).toContain('>Team &lt;b&gt;bold&lt;/b&gt; &amp; 100%</p>');
    expect(html).toContain('<meta name="artifact-version" content="v1&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt;" />');
    expect(html).toContain('<meta name="artifact-status" content="&lt;i&gt;draft&lt;/i&gt;" />');
    expect(html).toContain('<meta name="artifact-source" content="a&amp;b &quot;q&quot; &lt;tag&gt;" />');
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x onerror");
    expect(html).not.toContain("<b>bold</b>");
    expect(html).not.toContain("<i>draft</i>");
    // the escaped artifact passes forge check: the &lt; texts sit in <title>/<header>, never prose
    expect(check(html).failures).toEqual([]);
  });

  it("refuses to write an artifact forge check rejects, naming the failures", () => {
    const cases: [string, object, string, RegExp][] = [
      ["a document without .doc-footer", {}, '<div class="doc"><article class="doc-body"><p>Body.</p></article></div>', /doc-footer missing/],
      ["an inline script calling fetch(", {}, TINY_BODY.replace("</article>", "<script>fetch('/x')</script></article>"), /fetch\(/],
      ["a figure caption with the wrong number", {}, docWrap('<figure class="doc-figure"><figcaption>Fig. 2 — wrong</figcaption></figure>'), /Fig\. 1 expected/],
      ["an @latest CDN pin in the body", { extraScripts: ['<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js" integrity="sha384-vV17nr/rMaJqmeZkFUzXLpHdQ+ME5QHKdydaqqN+3Ga39RJlNrTatJxHwGV4ml2C" crossorigin="anonymous"></script>'] }, TINY_BODY.replace("<p>Body.</p>", "<p>v three@latest</p>"), /@latest/],
      ["a remote image", {}, TINY_BODY.replace("<p>Body.</p>", '<p>Body.</p><img src="https://example.com/x.png" />'), /remote <img> src URL is not allowed/],
      ["an iframe", {}, TINY_BODY.replace("<p>Body.</p>", '<p>Body.</p><iframe src="https://example.com"></iframe>'), /embedded content <iframe> is not allowed/],
      ["a form", {}, TINY_BODY.replace("<p>Body.</p>", '<p>Body.</p><form action="#"></form>'), /<form> is not allowed/],
    ];
    for (const [name, overrides, body, expected] of cases) {
      const never = join(tmp(), "never.html");
      const { result, out } = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, ...overrides }, body), never);
      expect(result.status, name).toBe(1);
      expect(result.stderr, name).toContain("built artifact fails forge check");
      expect(result.stderr, name).toMatch(expected);
      expect(existsSync(out), name).toBe(false);
    }
  });

  it("accepts the pinned Tailwind Play CDN without SRI (it sends no CORS header) and rejects an SRI hash there", () => {
    const pinned = '<script src="https://cdn.tailwindcss.com/3.4.17"></script>';
    const built = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, extraScripts: [pinned] }, TINY_BODY));
    expect(built.result.status, built.result.stderr).toBe(0);
    expect(built.html).toContain(pinned);
    const withSri = '<script src="https://cdn.tailwindcss.com/3.4.17" integrity="sha384-abc=" crossorigin="anonymous"></script>';
    const never = join(tmp(), "never.html");
    const refused = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, extraScripts: [withSri] }, TINY_BODY), never);
    expect(refused.result.status).toBe(1);
    expect(refused.result.stderr).toContain("sends no CORS header");
    expect(existsSync(never)).toBe(false);
  });

  it("rejects extraScripts from hosts other than the pinned CDNs, and jsDelivr tags without SRI", () => {
    const cases: [string, string, RegExp][] = [
      ["cdnjs", '<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/0.147.0/three.min.js" integrity="sha384-abc=" crossorigin="anonymous"></script>', /script host "cdnjs\.cloudflare\.com" is not allowed/],
      ["jsdelivr without SRI", '<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js"></script>', /missing an integrity SRI hash/],
      ["unpinned tailwind", '<script src="https://cdn.tailwindcss.com"></script>', /Tailwind Play CDN must be pinned/],
      ["unpinned jsdelivr path", '<script src="https://cdn.jsdelivr.net/npm/three/build/three.min.js" integrity="sha384-abc=" crossorigin="anonymous"></script>', /unversioned URL/],
    ];
    for (const [name, tag, expected] of cases) {
      const never = join(tmp(), "never.html");
      const { result, out } = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, extraScripts: [tag] }, TINY_BODY), never);
      expect(result.status, name).toBe(1);
      expect(result.stderr, name).toContain("extraScripts[0]: ");
      expect(result.stderr, name).toMatch(expected);
      expect(existsSync(out), name).toBe(false);
    }
  });

  it("accepts SRI attributes on extraScripts and rejects a malformed hash or a non-CORS pairing", () => {
    const sri =
      '<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js" integrity="sha384-vV17nr/rMaJqmeZkFUzXLpHdQ+ME5QHKdydaqqN+3Ga39RJlNrTatJxHwGV4ml2C" crossorigin="anonymous"></script>';
    const built = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, extraScripts: [sri] }, TINY_BODY));
    expect(built.result.status, built.result.stderr).toBe(0);
    expect(built.html).toContain(sri);
    const cases: [string, string, RegExp][] = [
      ["a malformed hash", sri.replace(/sha384-[^"]+/, "sha384-not base64!"), /integrity must be an SRI hash/],
      ["integrity without crossorigin", sri.replace(' crossorigin="anonymous"', ""), /integrity requires crossorigin="anonymous"/],
      ["use-credentials", sri.replace('crossorigin="anonymous"', 'crossorigin="use-credentials"'), /crossorigin must be "anonymous"/],
      ["an unknown attribute", sri.replace('crossorigin="anonymous"', 'crossorigin="anonymous" defer'), /unexpected attributes/],
    ];
    for (const [name, tag, expected] of cases) {
      const never = join(tmp(), "never.html");
      const { result, out } = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, extraScripts: [tag] }, TINY_BODY), never);
      expect(result.status, name).toBe(1);
      expect(result.stderr, name).toContain("extraScripts[0]: ");
      expect(result.stderr, name).toMatch(expected);
      expect(existsSync(out), name).toBe(false);
    }
  });

  it("requires a diagram id to be a JS identifier — an unquoted `review-process` key was a SyntaxError that killed the shared script while check printed ok", () => {
    const flow = "flowchart LR\n  A --> B";
    // the CLI rejects the id by name before anything is written (not even the bootstrap): a hyphen, and a leading digit; the camelCase form builds
    const dir = tmp();
    const never = join(dir, "never.html");
    for (const id of ["review-process", "1flow"]) {
      const bad = join(dir, "spec-" + id + ".json");
      writeFileSync(bad, JSON.stringify({ ...BASE_SPEC, diagrams: { [id]: flow } }));
      const rejected = run(["build", "--project", dir, "--spec", bad, "--body", join(FIXTURES, "dataset-explorer-spend.body.html"), "--out", never]);
      expect(rejected.status, id).toBe(1);
      expect(rejected.stderr, id).toContain("spec.diagrams." + id + ": the id must be a JS identifier (letters, digits, _, starting with a letter or _)");
      expect(existsSync(never), id).toBe(false);
      expect(existsSync(join(dir, "artifacts")), id).toBe(false);
    }
    const good = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, diagrams: { reviewProcess: flow } }, TINY_BODY));
    expect(good.result.status, good.result.stderr).toBe(0);
    expect(good.html).toContain("      reviewProcess: `\n" + flow + "\n      `");
    // a direct caller of setDiagrams still gets a literal that parses: the id becomes a quoted key
    const block = /const MERMAID_DIAGRAMS = \{[\s\S]*?\n    \};/.exec(setDiagrams(TEMPLATE, { "review-process": flow, flow }))![0];
    expect(block).toContain('      "review-process": `\n' + flow + "\n      `");
    expect(block).toContain("      flow: `\n" + flow + "\n      `");
    expect(new Function(block + "\nreturn Object.keys(MERMAID_DIAGRAMS);")()).toEqual(["review-process", "flow"]);
  });

  it("places a dashboard body between the starter markers and keeps the starter verbatim without one", () => {
    const withBody = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, genre: "dashboard" }, '<main class="x">hi</main>'));
    expect(withBody.result.status, withBody.result.stderr).toBe(0);
    expect(withBody.html).toContain(START + '\n<main class="x">hi</main>\n  ' + END);
    expect(count(withBody.html!, START)).toBe(1);
    const starter = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, genre: "dashboard" }));
    expect(starter.html!.slice(starter.html!.indexOf(START), starter.html!.indexOf(END) + END.length)).toBe(STARTER);
    // replaceStarter: true on a dashboard behaves like a document
    const replaced = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, genre: "dashboard", replaceStarter: true }, '<main class="x">hi</main>'));
    expect(replaced.html).not.toContain(START);
    expect(replaced.html).toContain('<main class="x">hi</main>\n\n\n  <script>');
  });

  it("rejects content that would break the inline script, naming the problem and writing nothing", () => {
    const three = '<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js" integrity="sha384-vV17nr/rMaJqmeZkFUzXLpHdQ+ME5QHKdydaqqN+3Ga39RJlNrTatJxHwGV4ml2C" crossorigin="anonymous"></script>';
    const cases: [string, object, string | undefined, string][] = [
      ["</script in the authoring JS", {}, "console.log('</script>');", '</script" would end the inline script early'],
      ["</SCRIPT in a diagram source", { diagrams: { flow: "A --> B\n  </SCRIPT>" } }, undefined, "diagrams.flow: "],
      ["a backtick in a diagram source", { diagrams: { flow: "A --> `B`" } }, undefined, "backtick"],
      ["${ in a diagram source", { diagrams: { flow: "A --> ${B}" } }, undefined, "backtick"],
      ["@latest", { extraScripts: [three.replace("@0.147.0", "@latest")] }, undefined, "@latest"],
      ["an unversioned URL", { extraScripts: ['<script src="https://cdn.tailwindcss.com"></script>'] }, undefined, "unversioned"],
      ["http://", { extraScripts: [three.replace("https://", "http://")] }, undefined, "http://"],
      ["extra attributes", { extraScripts: [three.replace("></script>", ' onload="init()"></script>')] }, undefined, "attributes"],
      ["a tag with a body", { extraScripts: [three.replace("></script>", ">init()</script>")] }, undefined, "body"],
      ["not a script tag", { extraScripts: [three.replace("<script", "<link").replace("src=", "href=")] }, undefined, "not a <script"],
    ];
    for (const [name, overrides, authoring, expected] of cases) {
      const { result, out } = buildIn(join(tmp(), "proj"), project({ ...BASE_SPEC, ...overrides }, TINY_BODY, authoring), join(tmp(), "never.html"));
      expect(result.status, name).toBe(1);
      expect(result.stderr, name).toContain(expected);
      expect(existsSync(out), name).toBe(false);
    }
    // every registry tag is accepted, and backticks stay legal in authoring JS
    const registry = [
      three,
      '<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/controls/OrbitControls.js" integrity="sha384-I0DMsfimAPIqWT8lF+oA997gRgdUi3jhidoTq3fN0zmn35smXZukD01FLnsPRU9i" crossorigin="anonymous"></script>',
      '<script src="https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.9.0/highlight.min.js" integrity="sha384-F/bZzf7p3Joyp5psL90p/p89AZJsndkSoGwRpXcZhleCWhd8SnRuoYo4d0yirjJp" crossorigin="anonymous"></script>',
      '<script src="https://cdn.jsdelivr.net/npm/cytoscape@3.28.0/dist/cytoscape.min.js" integrity="sha384-X7WMDD1lV+pn8w6J5+gz+4oe1KOb37V6QOOAFoNZHLuFqGfN3gKWUT5N7eiZewEo" crossorigin="anonymous"></script>',
      '<script src="https://cdn.jsdelivr.net/npm/d3-array@3.2.4/dist/d3-array.min.js" integrity="sha384-VpKMdU+TlpggHFip46tJ/xkFUs8NFBwLqUMo3+3uiu411lU6eUQYsHVU+JFpA5ja" crossorigin="anonymous"></script>',
      '<script src="https://cdn.jsdelivr.net/npm/d3-geo@3.1.1/dist/d3-geo.min.js" integrity="sha384-VNiKRUXp0MmglFfqDwkfuk+Y78C3WTJShdKSaFwOacLR3UmamxHIJLBTD3BadIXD" crossorigin="anonymous"></script>',
      '<script src="https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/dist/topojson-client.min.js" integrity="sha384-Ukv1p/xTma6P4/2bY5KzWBw+ydSpXmhCMtyciIQVDJ1RmOxtCYNMF1uXT9T63H67" crossorigin="anonymous"></script>',
    ];
    const ok = buildIn(
      join(tmp(), "proj"),
      project({ ...BASE_SPEC, extraScripts: registry, html: { page: "a3", printMode: "as-is" } }, TINY_BODY, "const label = `ok ${1}`;")
    );
    expect(ok.result.status, ok.result.stderr).toBe(0);
    for (const tag of registry) expect(ok.html).toContain(tag);
    expect(ok.html).toMatch(/<html lang="en" data-page="a3" data-print-mode="as-is" data-theme="light">/);
    expect(ok.html).toContain(registry.join("\n") + "\n</head>");
    expect(ok.html).toContain("<script>\nconst label = `ok ${1}`;\n</script>\n  " + KIT_START);
  });

  it("fails on an invalid spec or input, naming the field or the file, before writing anything", () => {
    const cases: [string, string, string][] = [
      ["unknown genre", JSON.stringify({ ...BASE_SPEC, genre: "essay" }), 'spec.genre: unknown genre "essay"'],
      ["missing title", JSON.stringify({ ...BASE_SPEC, title: undefined }), "spec.title: required"],
      ["empty subtitle", JSON.stringify({ ...BASE_SPEC, subtitle: " " }), "spec.subtitle: required"],
      ["bad date", JSON.stringify({ ...BASE_SPEC, identity: { date: "Nov 25" } }), "spec.identity.date: required as YYYY-MM-DD"],
      ["unknown html preset", JSON.stringify({ ...BASE_SPEC, html: { page: "a5" } }), "spec.html.page: unknown value"],
      ["unknown strip key", JSON.stringify({ ...BASE_SPEC, strip: { tailwind: true } }), "spec.strip.tailwind: unknown key"],
      ["not an object", JSON.stringify([]), "spec: must be a JSON object"],
      ["unparsable", "{ genre:", "spec.json: invalid JSON"],
    ];
    const body = join(FIXTURES, "dataset-explorer-spend.body.html");
    for (const [name, spec, expected] of cases) {
      const dir = tmp();
      writeFileSync(join(dir, "spec.json"), spec);
      const out = join(dir, "never.html");
      const result = run(["build", "--project", dir, "--spec", "spec.json", "--body", body, "--out", out], dir);
      expect(result.status, name).toBe(1);
      expect(result.stderr, name).toContain(expected);
      expect(existsSync(out), name).toBe(false);
      expect(existsSync(join(dir, "artifacts")), name).toBe(false);
    }
    // a body is required whenever the starter is replaced; usage errors print the usage line
    const p = project(BASE_SPEC);
    const never = join(p.dir, "never.html");
    const noBody = run(["build", "--project", p.dir, "--spec", p.spec, "--out", never]);
    expect(noBody.status).toBe(2);
    expect(noBody.stderr).toContain("--body is required");
    expect(noBody.stderr).toContain("usage:");
    expect(existsSync(never)).toBe(false);
    expect(run(["build", "--project", p.dir, "--out", "x.html"]).stderr).toContain("--spec is required");
    expect(run(["bogus"]).status).toBe(2);
    expect(run(["bogus"]).stderr).toContain("usage:");
    expect(run([]).status).toBe(2);
    expect(run([]).stderr).toContain("usage:");
    // unreadable inputs are named
    const missingBody = run(["build", "--project", p.dir, "--spec", p.spec, "--body", join(p.dir, "nope.html"), "--out", never]);
    expect(missingBody.status).toBe(1);
    expect(missingBody.stderr).toContain("cannot read " + join(p.dir, "nope.html"));
    // a project template without a contract marker is refused before anything is written
    const odd = tmp();
    mkdirSync(join(odd, "artifacts"));
    writeFileSync(join(odd, "artifacts", "_template.html"), "<!DOCTYPE html><html><body>x</body></html>");
    const noMarker = run(["build", "--project", odd, "--spec", p.spec, "--body", body, "--out", never]);
    expect(noMarker.status).toBe(1);
    expect(noMarker.stderr).toContain("project template has no contract:artifact-forger marker");
    expect(existsSync(never)).toBe(false);
  });

  it("rejects an empty --body or --authoring file by name — never a silent keep of the starter", () => {
    const spec = join(FIXTURES, "dataset-explorer-spend.spec.json");
    for (const [name, content] of [
      ["zero-byte", ""],
      ["whitespace-only", " \n\t\n"],
    ]) {
      // a report whose --body file is empty: the starter must not survive, so the build refuses the input
      const dir = tmp();
      const body = join(dir, "body.html");
      writeFileSync(body, content);
      const out = join(dir, "never.html");
      const result = run(["build", "--project", join(dir, "proj"), "--spec", spec, "--body", body, "--out", out]);
      expect(result.status, name).toBe(1);
      expect(result.stderr, name).toContain(body + ": empty body");
      expect(existsSync(out), name).toBe(false);
      expect(existsSync(join(dir, "proj")), name).toBe(false); // refused before the bootstrap
      // the same file as a dashboard body, and as the authoring JS of a valid build
      writeFileSync(join(dir, "spec.json"), JSON.stringify({ ...BASE_SPEC, genre: "dashboard" }));
      const dash = run(["build", "--project", join(dir, "proj"), "--spec", join(dir, "spec.json"), "--body", body, "--out", out]);
      expect(dash.status, name).toBe(1);
      expect(dash.stderr, name).toContain(body + ": empty body");
      const authored = run([
        "build",
        "--project",
        join(dir, "proj"),
        "--spec",
        spec,
        "--body",
        join(FIXTURES, "dataset-explorer-spend.body.html"),
        "--authoring",
        body,
        "--out",
        out,
      ]);
      expect(authored.status, name).toBe(1);
      expect(authored.stderr, name).toContain(body + ": empty authoring JS");
      expect(existsSync(join(dir, "proj")), name).toBe(false);
    }
  });
});

describe("forge components", () => {
  it("prints COMPONENTS.md byte for byte with exit 0 and nothing on stderr, from any cwd; an argument is a usage error", () => {
    // no `encoding`: stdout is compared as bytes, so a stray newline or a re-encoding would show
    for (const cwd of [ROOT, tmp()]) {
      const result = spawnSync("node", [FORGE, "components"], { cwd });
      expect(result.status, String(result.stderr)).toBe(0);
      expect(result.stderr.toString()).toBe("");
      expect(result.stdout.equals(readFileSync(SHEET_PATH))).toBe(true);
    }
    const withArg = run(["components", "extra"]);
    expect(withArg.status).toBe(2);
    expect(withArg.stderr).toContain("usage:");
    expect(withArg.stdout).toBe("");
  });

  it("lists build, check and components in the usage an unknown or missing command prints", () => {
    for (const args of [["bogus"], []]) {
      const result = run(args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("usage:");
      for (const command of ["build", "check", "components"]) expect(result.stderr, args.join(" ") || "(no command)").toContain("node scripts/forge.mjs " + command);
      expect(result.stdout).toBe("");
    }
  });
});

describe("forge check", () => {
  const examples = readdirSync(resolve(ROOT, "examples"))
    .filter((f) => f.endsWith(".html") && f !== "index.html")
    .sort()
    .map((f) => join("examples", f));

  /** A minimal well-formed document around `body`, for the inline-JS rules. */
  const doc = (body: string) =>
    [
      "<!DOCTYPE html>",
      '<html lang="en">',
      "<head>",
      "<!-- contract:artifact-forger v4 -->",
      '<meta name="artifact-date" content="2026-11-25" />',
      "</head>",
      "<body>",
      body,
      "</body>",
      "</html>",
    ].join("\n");

  it("passes on every example, reporting its contract version; the gallery fails on identity only", () => {
    const result = run(["check", ...examples]);
    expect(result.stderr).toBe("");
    expect(result.stdout.split("\n").filter(Boolean)).toEqual(examples.map((file) => file + ": ok (contract v7)"));
    expect(result.status).toBe(0);
    const gallery = run(["check", "examples/index.html"]);
    expect(gallery.status).toBe(1);
    expect(gallery.stdout).toMatch(/^examples\/index\.html:\d+: artifact-date must be YYYY-MM-DD/m);
    expect(gallery.stdout.trim().split("\n")).toHaveLength(1);
    // exit 1 as soon as one file fails
    expect(run(["check", ...examples, "examples/index.html"]).status).toBe(1);
  });

  it("names every failure on a mutated copy — rule term and line — in plain output and in --json", () => {
    const source = read(resolve(ROOT, "examples/report-sprint-42.html"));
    // [name, mutation, the rule's key term, unlined: the rule reports no line number (the envelope has none)]
    const cases: [string, (html: string) => string, RegExp, boolean?][] = [
      ["orphan kit marker", (h) => h.replace(KIT_END + "\n", ""), /unpaired <!-- GENRE:DOCUMENT KIT -->/],
      ["removed kit </script>", (h) => h.replace("\n  </script>\n  " + KIT_END, "\n  " + KIT_END), /unbalanced <script>/],
      ["emptied artifact-date", (h) => h.replace(/name="artifact-date" content="[^"]*"/, 'name="artifact-date" content=""'), /artifact-date must be/],
      ["lucide@latest", (h) => h.replace("lucide@0.460.0", "lucide@latest"), /@latest/],
      ["injected fetch", (h) => h.replace("<!-- Sticky Header -->", "<script>fetch('x')</script>\n  <!-- Sticky Header -->"), /fetch\(/],
      ["injected import statement", (h) => h.replace("    const DEFAULT_PALETTE", "    import x from './x.js'\n    const DEFAULT_PALETTE"), /\b\d+: import/],
      ["injected export statement", (h) => h.replace("    const DEFAULT_PALETTE", "    export const x = 1\n    const DEFAULT_PALETTE"), /\b\d+: export/],
      ["figure renumbered", (h) => h.replace("Fig. 1 — Sprint 42", "Fig. 2 — Sprint 42"), /Fig\. 1 expected, found Fig\. 2/],
      ["marker inside content", (h) => h.replace('<article class="doc-body">', '<article class="doc-body"><p>see GENRE:DOCUMENT KIT</p>'), /GENRE: marker inside content/],
      ["footer element removed", (h) => h.replace(/<div class="doc-footer">[^<]*<\/div>/, ""), /doc-footer missing/],
      ["missing doctype", (h) => h.replace("<!DOCTYPE html>", ""), /missing <!DOCTYPE html>/, true],
      ["escape leftovers", (h) => h.replace('<article class="doc-body">', '<article class="doc-body"><p>a &lt; b and a \\_ b</p>'), /&lt;/],
      ["module script", (h) => h.replace('<script src="https://cdn.tailwindcss.com/3.4.17"></script>', '<script type="module">export default 1</script>'), /import\/export/],
    ];
    for (const [name, mutate, term, unlined] of cases) {
      const file = join(tmp(), "copy.html");
      writeFileSync(file, mutate(source));
      const prefix = "^" + escapeRegExp(file) + (unlined ? ": " : ":\\d+: ");
      const plain = run(["check", file]);
      expect(plain.status, name).toBe(1);
      const lines = plain.stdout.trim().split("\n");
      expect(lines.length, name).toBeGreaterThan(0);
      for (const line of lines) expect(line, name).toMatch(new RegExp(prefix));
      expect(plain.stdout, name).toMatch(term);
      const json = run(["check", file, "--json"]);
      expect(json.status, name).toBe(plain.status);
      const entries = JSON.parse(json.stdout);
      expect(entries, name).toHaveLength(1);
      expect(entries[0].file, name).toBe(file);
      expect(entries[0].passed, name).toBe(false);
      expect(entries[0].failures.join("\n"), name).toMatch(term);
      expect(entries[0].failures.join("\n"), name).toMatch(unlined ? /^missing <!DOCTYPE html>/ : /^\d+: /m);
    }
    // several files keep their argument order; a passing one is reported as such
    const good = join(tmp(), "good.html");
    writeFileSync(good, source);
    const bad = join(tmp(), "bad.html");
    writeFileSync(bad, source.replace("lucide@0.460.0", "lucide@latest"));
    const mixed = JSON.parse(run(["check", bad, good, "--json"]).stdout);
    expect(mixed.map((entry: { file: string }) => entry.file)).toEqual([bad, good]);
    expect(mixed.map((entry: { passed: boolean }) => entry.passed)).toEqual([false, true]);
    expect(mixed[1].failures).toEqual([]);
    expect(mixed[1].contract).toBe("v7");
    expect(run(["check", bad, good]).stdout).toContain(good + ": ok (contract v7)");
  });

  it("gives an artifact with omitted end tags the same verdict as its well-formed twin", () => {
    const body =
      '<div class="doc"><article class="doc-body"><h2>Scope</h2><p>Prose with a leftover</p><ul><li>one</li><li>two</li></ul>' +
      '<figure class="doc-figure"><figcaption>Fig. 1 — the pipeline</figcaption></figure>' +
      '<pre class="doc-code"><code>a &lt; b</code></pre>' +
      '<div class="doc-footer">Markdown remains the source of truth — this artifact is a projection for review.</div></article></div>';
    const sloppy = body.replace("</p><ul>", "<ul>").replace("</li><li>", "<li>").replace("</li></ul>", "</ul>");
    expect(check(doc(body)).failures).toEqual([]);
    expect(check(doc(sloppy)).failures).toEqual([]);
    // the same through built artifacts: footer found, figure numbered, the <pre> accepted, omitted end tags tolerated
    const verdicts = [body, sloppy].map((content) => check(buildIn(join(tmp(), "proj"), project(BASE_SPEC, "\n  " + content + "\n")).html!).failures);
    expect(verdicts[0]).toEqual([]);
    expect(verdicts[1]).toEqual(verdicts[0]);
  });

  it("reads inline JS as JS: statements fail, the same words inside longer tokens or comments pass", () => {
    expect(messages(doc("<script>const importctl = 1; // import x from './x.js'\nconst s = \"Batch import behind flag\"; const exports_ = 2;</script>"))).toEqual([]);
    expect(messages(doc('<script type="application/json">{"a": "fetch(x) import(y)"}</script>'))).toEqual([]);
    expect(messages(doc("<script>\n  import x from './x.js'\n</script>"))[0]).toContain("import");
    expect(messages(doc("<script>import('./x.js')</script>"))[0]).toContain("import(");
    expect(messages(doc("<script>const f = fetch('/x')</script>"))[0]).toContain("fetch(");
    expect(messages(doc("<script>export default 1</script>"))[0]).toContain("export");
  });

  /** An inline `<script>` holding `js`, for the comment cases: JS line k is file line 8 + k. */
  const script = (js: string) => doc("<script>\n" + js + "\n</script>");
  const EXPORT = "export statement at the start of a line is ESM — not allowed in inline JS";
  const IMPORT = "import statement at the start of a line is ESM — not allowed in inline JS";
  const FETCH = "fetch( is not allowed in inline JS — artifacts work over file:// and never call the network";
  const DYNAMIC = "import( (dynamic import) is not allowed in inline JS — no ESM in artifacts";

  // a doc comment of the shared script (ganttConfig) has prose lines with no leading `*`: one that began
  // with `export` failed every example at once
  it("ignores comments: a prose line that begins with export or import inside a block comment", () => {
    expect(messages(script("/* Mermaid scopes it under the SVG id, so every copy (live, print clone, the\nexport) carries the colours and nothing is restyled after render(). */\nconst ganttConfig = 1;"))).toEqual([]);
    expect(messages(script("/* Mermaid scopes it under the SVG id, so every copy (live, print clone, the\nimport) is only a word in this prose\n*/\nconst ganttConfig = 1;"))).toEqual([]);
  });

  it("ignores comments holding the network call or a dynamic import — a // line and a /* */ block", () => {
    expect(messages(script("const a = 1;\n// fetch('x') is only prose\nconst b = 2;"))).toEqual([]);
    expect(messages(script("const a = 1;\n// import('./x.js') is only prose\nconst b = 2;"))).toEqual([]);
    expect(messages(script("/* fetch('x') and import('./x.js') are only prose */\nconst a = 1;"))).toEqual([]);
  });

  it("ignores comments after a regex literal: /['\"]/ and return /…/ are regexes, not divisions", () => {
    expect(messages(script("const re = /['\"]/; // fetch('x') is only prose"))).toEqual([]);
    expect(messages(script("function f(){ return /['\"]/; } // fetch('x') is only prose"))).toEqual([]);
    expect(messages(script("const re = /['\"]/; /* a block\nexport) inside the block\n*/"))).toEqual([]);
  });

  it("ignores comments after a division: the / after an identifier, ), a number or ++ divides", () => {
    for (const js of [
      "const n = items.length / 2; // fetch('x') is only prose",
      "const n = (a + b) / 2; // fetch('x') is only prose",
      "const half = total\n  / 2; // fetch('x') is only prose",
      "const n = count++ / 2; // fetch('x') is only prose",
    ]) {
      expect(messages(script(js)), js).toEqual([]);
    }
  });

  it("ignores comments inside a ${ … } interior; the } that closes it returns to the template", () => {
    expect(messages(script("const t = `a ${x /* export) inside */} b ${y // import('./x.js') is only prose\n} c`;"))).toEqual([]);
  });

  it("ignores comments after a string left open on its line: the line break ends the string, as in JS", () => {
    expect(messages(script("const s = 'oops ;\n/* a block\nexport) inside\n*/"))).toEqual([]);
  });

  it("still reports the real statement after a comment, on its own line and only there", () => {
    expect(check(script("/* prose\nexport) inside\n*/\nexport const x = 1;")).failures).toEqual([{ line: 12, message: EXPORT }]);
    expect(check(script("/* prose\nexport) inside\n*/\nimport x from './x.js';")).failures).toEqual([{ line: 12, message: IMPORT }]);
    expect(check(script("/* prose\nexport) inside\n*/\nconst f = fetch('/x');")).failures).toEqual([{ line: 12, message: FETCH }]);
    expect(check(script("// prose\nconst m = import('./x.js');")).failures).toEqual([{ line: 10, message: DYNAMIC }]);
    // a comment ends where its delimiter ends: the code that shares its line is still code
    expect(check(script("/*x*/fetch('/x')")).failures).toEqual([{ line: 9, message: FETCH }]);
  });

  it("a comment marker inside a string is not a comment: the statement after it keeps its failure", () => {
    expect(check(script("const u = 'http://cdn.example/x.js';\nexport const x = 1;")).failures).toEqual([{ line: 10, message: EXPORT }]);
    expect(check(script('const s = "/* not a comment";\nexport const x = 1;')).failures).toEqual([{ line: 10, message: EXPORT }]);
    expect(check(script("const s = '/* not a comment';\nconst f = fetch('/x');")).failures).toEqual([{ line: 10, message: FETCH }]);
  });

  it("a comment marker inside a template literal or a regex literal is not a comment", () => {
    // the shared script's Mermaid source: a /* inside a template literal
    expect(check(script("const t = `Save ./artifacts/*.html and http://x`;\nexport const x = 1;")).failures).toEqual([{ line: 10, message: EXPORT }]);
    expect(check(script("const t = `outer ${`inner /* not a comment`} tail`;\nexport const x = 1;")).failures).toEqual([{ line: 10, message: EXPORT }]);
    expect(check(script("const isUrl = (u) => /^https?:\\/\\//.test(u);\nexport const x = 1;")).failures).toEqual([{ line: 10, message: EXPORT }]);
  });

  it("a string's contents are not blanked: the call inside one is still reported, on its line", () => {
    expect(check(script('const s = "fetch(\'x\')";')).failures).toEqual([{ line: 9, message: FETCH }]);
  });

  it("reads structure, not substrings: script bodies, CSS selectors and comments are not markup", () => {
    expect(messages(doc("<script>// <style>/<script>) is parsed\nconst note = '.doc-footer { }';</script>"))).toEqual([]);
    expect(messages(doc("<style>.doc .doc-footer { } p > a { }</style>"))).toEqual([]);
    // the footer sentence alone is not evidence — not in prose, not in a comment
    expect(messages(doc('<div class="doc"></div><p>Markdown remains the source of truth — this artifact is a projection for review.</p>')).join("\n")).toMatch(/doc-footer missing/);
    expect(messages(doc("<!-- Markdown remains the source of truth — this artifact is a projection for review. --><div class=\"doc\"></div>")).join("\n")).toMatch(/doc-footer missing/);
    // a marker comment of another shape is not one of the four
    expect(messages(doc("<!-- GENRE:DOCUMENT KIT (old) --><div class=\"doc\"></div>")).join("\n")).toMatch(/GENRE: marker inside content/);
    expect(messages(doc("<!-- /GENRE:DOCUMENT KIT -->")).join("\n")).toMatch(/unpaired <!-- \/GENRE:DOCUMENT KIT -->/);
    expect(messages(doc("<p>GENRE·DOCUMENT KIT is the display variant</p>"))).toEqual([]);
    expect(messages(doc('<div class="doc document"></div><div class="doc-footer x"></div>'))).toEqual([]);
    // nesting follows the HTML parser: omitted end tags are implied, a figcaption outside its figure is not its caption
    expect(messages(doc('<figure class="doc-figure"><figcaption>Fig. 1 — inside</figcaption><p>a<p>b</figure><p>c &lt; d</p>'))).toEqual([
      "&lt; escape leftover in text (double-escaped markup)",
    ]);
    expect(messages(doc('<figure class="doc-figure"></figure><figcaption>Fig. 1 — outside</figcaption>'))).toEqual([
      "Fig. 1: figure.doc-figure has no figcaption",
    ]);
    // `/>` on an HTML element is ignored by browsers (only svg/math self-close): the caption is still inside the figure
    expect(messages(doc('<figure class="doc-figure"/><figcaption>Fig. 1 — inside</figcaption></figure><svg><path d="M0 0"/><rect width="1"/></svg>'))).toEqual([]);
    // GENRE: pairs are sequential — an opening is closed by its own closing before any other marker
    expect(messages(doc(START + END + KIT_START + KIT_END))).toEqual([]);
    const interleaved = messages(doc(START + KIT_START + KIT_END + END)).join("\n");
    expect(interleaved).toMatch(/unpaired <!-- GENRE:DOCUMENT KIT -->: <!-- GENRE:DASHBOARD STARTER --> is still open/);
    expect(interleaved).toMatch(/unpaired <!-- \/GENRE:DOCUMENT KIT -->: no <!-- GENRE:DOCUMENT KIT --> is open/);
    expect(messages(doc(KIT_START + KIT_END + KIT_START + KIT_END)).join("\n")).toMatch(/a second pair/);
  });

  it("enforces the v7 CSP and rejects remote subresources in v7 artifacts", () => {
    const source = read(resolve(ROOT, "examples/report-sprint-42.html"));
    const inject = (html: string, snippet: string) => html.replace('<article class="doc-body">', '<article class="doc-body">' + snippet);
    const cases: [string, (html: string) => string, RegExp][] = [
      ["missing csp meta", (h) => h.replace(/<meta http-equiv="Content-Security-Policy"[^>]*\/>\n/, ""), /csp meta missing/],
      ["removed directive", (h) => h.replace("default-src 'none'; ", ""), /csp meta: missing directive default-src/],
      ["widened connect-src", (h) => h.replace("connect-src 'none'", "connect-src *"), /csp meta: connect-src allows "\*"/],
      ["remote image", (h) => inject(h, '<img src="https://example.com/x.png" />'), /remote <img> src URL is not allowed/],
      ["remote srcset", (h) => inject(h, '<img src="data:image/gif;base64,R0lGOD" srcset="a.png 1x, https://example.com/x.png 2x" />'), /remote <img> srcset URL is not allowed/],
      ["iframe", (h) => inject(h, '<iframe src="https://example.com"></iframe>'), /embedded content <iframe> is not allowed/],
      ["remote stylesheet", (h) => h.replace("</head>", '<link rel="stylesheet" href="https://evil.example/x.css" />\n</head>'), /remote <link> is not allowed/],
      ["form", (h) => inject(h, '<form action="/x"></form>'), /<form> is not allowed/],
      ["meta refresh", (h) => inject(h, '<meta http-equiv="refresh" content="0;url=https://evil.example" />'), /meta refresh is not allowed/],
      ["remote css in style element", (h) => inject(h, '<style>.x { background: url(https://evil.example/x.png); }</style>'), /remote CSS URL is not allowed/],
      ["remote css in style attribute", (h) => inject(h, '<div style="background:url(\'https://evil.example/x.png\')"></div>'), /remote CSS URL is not allowed/],
      ["script from another host", (h) => inject(h, '<script src="https://evil.example/x.js"></script>'), /script host "evil\.example" is not allowed/],
      ["unpinned jsDelivr script", (h) => inject(h, '<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js"></script>'), /script tag: script tag is missing an integrity SRI hash/],
      ["meta refresh at line", (h) => inject(h, '<video poster="https://evil.example/p.png"></video>'), /remote <video> poster URL is not allowed/],
    ];
    expect(check(source).failures).toEqual([]);
    for (const [name, mutate, expected] of cases) {
      const verdict = check(mutate(source));
      expect(verdict.failures.map((failure: Failure) => failure.message).join("\n"), name).toMatch(expected);
    }
    // backward tolerance: a v6 artifact keeps the rules it was written for — no CSP, remote media not gated
    const v6 = source.replace("contract:artifact-forger v7", "contract:artifact-forger v6").replace(/<meta http-equiv="Content-Security-Policy"[^>]*\/>\n/, "");
    expect(check(inject(v6, '<img src="https://example.com/x.png" />')).failures).toEqual([]);
  });

  it("rejects inline JS network APIs beyond fetch — XMLHttpRequest, WebSocket, EventSource, sendBeacon — in every contract", () => {
    for (const [name, js, expected] of [
      ["XMLHttpRequest", "const x = new XMLHttpRequest();", /XMLHttpRequest is not allowed in inline JS/],
      ["WebSocket", "const s = new WebSocket('wss://example.com');", /WebSocket is not allowed in inline JS/],
      ["EventSource", "const es = new EventSource('/stream');", /EventSource is not allowed in inline JS/],
      ["sendBeacon", "navigator.sendBeacon('/log', 'x');", /sendBeacon\( is not allowed in inline JS/],
    ] as [string, string, RegExp][]) {
      expect(messages(script(js)).join("\n"), name).toMatch(expected);
    }
    // comments stay prose, and a string mentioning the API in conversation is still flagged like fetch(
    expect(messages(script("// new WebSocket(url) is prose\nconst a = 1;")).join("\n")).not.toMatch(/WebSocket/);
  });

  it("is inert on import: no output, no file; invocation errors go to stderr, rule failures to stdout", () => {
    const imported = spawnSync("node", ["--input-type=module", "-e", "await import('./scripts/forge.mjs')"], { cwd: ROOT, encoding: "utf8" });
    expect(imported.status, imported.stderr).toBe(0);
    expect(imported.stdout).toBe("");
    expect(imported.stderr).toBe("");
    // no process spawning, no network code in the module
    expect(spawnSync("grep", ["-nE", "child_process|spawn|\\bfetch\\(", "scripts/forge.mjs"], { cwd: ROOT }).status).toBe(1);

    const unreadable = run(["check", join(tmp(), "nope.html")]);
    expect(unreadable.status).toBe(1);
    expect(unreadable.stderr).toContain("cannot read ");
    expect(unreadable.stdout).toBe("");
    expect(run(["check"]).stderr).toContain("usage:");
    expect(run(["check", "x.html", "--bogus"]).stderr).toContain("usage:");
    const bad = join(tmp(), "bad.html");
    writeFileSync(bad, "<html></html>");
    const failing = run(["check", bad]);
    expect(failing.status).toBe(1);
    expect(failing.stderr).toBe("");
    expect(failing.stdout).toContain("contract:artifact-forger");
  });
});
