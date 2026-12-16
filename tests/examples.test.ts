import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXAMPLES = resolve(ROOT, "examples");
const files = readdirSync(EXAMPLES).filter((f) => f.endsWith(".html") && f !== "index.html").sort();

const EXPECTED = [
  "dashboard-quarterly-spend.html",
  "dataset-explorer-spend.html",
  "decision-queue-vendor.html",
  "design-slider-onboarding.html",
  "graph-service-topology.html",
  "manual-importer-runbook.html",
  "playground-string-utils.html",
  "product-spec-onboarding.html",
  "release-notes-importer-0.3.0.html",
  "report-sprint-42.html",
  "report-world-presence.html",
  "roadmap-platform-2027h1.html",
  "simulation-orbital-poc.html",
  "tech-spec-importer-service.html",
  "tech-spec-protocol-states.html",
];

describe("examples", () => {
  it("ships one example per use case", () => {
    expect(files).toEqual(EXPECTED);
  });

  it("each example is a self-contained, honest html document", () => {
    for (const f of files) {
      const html = readFileSync(resolve(EXAMPLES, f), "utf8");
      expect(html.trimStart().startsWith("<!DOCTYPE html>"), f).toBe(true);
      expect(html.trimEnd().endsWith("</html>"), f).toBe(true);
      // honesty: invented content is badged
      expect(html.includes("Sample Data") || html.includes("sample"), f).toBe(true);
      // pinned CDNs only, never @latest
      expect(html).not.toMatch(/@latest/);
      // dashboard keeps the starter; doc genres replace it with the kit layout
      if (f === "dashboard-quarterly-spend.html") {
        expect(html).toContain("GENRE:DASHBOARD STARTER");
      } else {
        expect(html).not.toContain("GENRE:DASHBOARD STARTER");
        expect(html).toContain('class="doc"');
        expect(html).toContain("doc-toc");
        expect(html).toContain("Markdown remains the source of truth");
      }
    }
  });

  it("strips unused CDNs per use case", () => {
    const needs = {
      "dashboard-quarterly-spend.html": ["chart.js@4.4.7", "mermaid@11.4.1"],
      "product-spec-onboarding.html": ["chart.js@4.4.7", "mermaid@11.4.1"],
      "roadmap-platform-2027h1.html": ["mermaid@11.4.1"],
      "manual-importer-runbook.html": [],
      "decision-queue-vendor.html": [],
      "release-notes-importer-0.3.0.html": [],
    };
    for (const [f, libs] of Object.entries(needs)) {
      const html = readFileSync(resolve(EXAMPLES, f), "utf8");
      for (const lib of ["chart.js@4.4.7", "mermaid@11.4.1"]) {
        if (libs.includes(lib)) expect(html).toContain(lib);
        else expect(html, f + " should not load " + lib).not.toContain(lib);
      }
    }
  });

  it("matches the canonical template version marker", () => {
    const template = readFileSync(resolve(ROOT, "resources/artifact-forger/_template.html"), "utf8");
    const version = /contract:artifact-forger v\d+/.exec(template)?.[0];
    expect(version).toBeTruthy();
    for (const f of files) {
      expect(readFileSync(resolve(EXAMPLES, f), "utf8")).toContain(version);
    }
  });

  it("carries version identity (PRINT-MODE v4) and covers only where the generator declares them", () => {
    const covered = new Set([
      "report-sprint-42.html",
      "report-world-presence.html",
      "tech-spec-importer-service.html",
      "tech-spec-protocol-states.html",
      "product-spec-onboarding.html",
      "manual-importer-runbook.html",
      "release-notes-importer-0.3.0.html",
    ]);
    for (const f of files) {
      const html = readFileSync(resolve(EXAMPLES, f), "utf8");
      expect(html, f).toMatch(/<meta name="artifact-date" content="\d{4}-\d{2}-\d{2}" \/>/);
      expect(html, f).not.toContain('content="" />'); // no identity placeholders left
      expect(/<title>(.+)<\/title>/.exec(html)![1], f).not.toBe("Artifact Template");
      expect(html.includes('class="doc-cover"'), f).toBe(covered.has(f));
      if (html.includes('name="artifact-version"')) expect(html, f).toMatch(/<meta name="artifact-version" content="[\d.]+" \/>/);
    }
    // identity agrees with the spec header it mirrors (the kit warns otherwise)
    const spec = readFileSync(resolve(EXAMPLES, "tech-spec-importer-service.html"), "utf8");
    expect(spec).toMatch(/<meta name="artifact-version" content="0\.3\.0" \/>/);
    expect(spec).toMatch(/<dt>Version<\/dt><dd>0\.3\.0<\/dd>/);
    // presets: landscape dashboard, chapter breaks on the manual and the spec, one landscape table
    expect(readFileSync(resolve(EXAMPLES, "dashboard-quarterly-spend.html"), "utf8")).toContain('data-page="a4-landscape"');
    expect(readFileSync(resolve(EXAMPLES, "manual-importer-runbook.html"), "utf8")).toContain('data-breaks="h2"');
    expect(readFileSync(resolve(EXAMPLES, "dataset-explorer-spend.html"), "utf8")).toContain('class="doc-landscape"');
  });

  it("ships the three reference PDFs and links them from the index", () => {
    const names = ["report-sprint-42.pdf", "tech-spec-importer-service-v0.3.0.pdf", "manual-importer-runbook.pdf"];
    for (const name of names) {
      const pdf = readFileSync(resolve(EXAMPLES, "pdf", name));
      expect(pdf.subarray(0, 5).toString(), name).toBe("%PDF-");
      expect(pdf.length, name).toBeLessThan(1_500_000);
    }
    const index = readFileSync(resolve(EXAMPLES, "index.html"), "utf8");
    for (const name of names) expect(index, name).toContain(`href="pdf/${name}"`);
    expect(index).toContain("npm run make:pdf");
  });

  it("ships a navigable index linking every example", () => {
    const index = readFileSync(resolve(EXAMPLES, "index.html"), "utf8");
    expect(index.trimStart().startsWith("<!DOCTYPE html>")).toBe(true);
    for (const f of EXPECTED) {
      expect(index, "index must link " + f).toContain('href="' + f + '"');
    }
    expect(index).toContain("npm run make-examples");
    // the index is navigation, not a plan: no source-of-truth footer required,
    // but it must not carry the dashboard starter either
    expect(index).not.toContain("GENRE:DASHBOARD STARTER");
  });
});

describe("make-examples generator", () => {
  it("--check is read-only and reports missing, stale and up to date; unknown flags are usage errors (offline, non-geo copy)", () => {
    const dir = mkdtempSync(join(tmpdir(), "examples-check-"));
    try {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      mkdirSync(join(dir, "resources", "artifact-forger"), { recursive: true });
      cpSync(resolve(ROOT, "scripts/lib"), join(dir, "scripts/lib"), { recursive: true });
      for (const file of ["make-examples.mjs", "forge.mjs"]) {
        cpSync(resolve(ROOT, "scripts", file), join(dir, "scripts", file));
      }
      cpSync(resolve(ROOT, "resources/artifact-forger/_template.html"), join(dir, "resources/artifact-forger/_template.html"));
      const script = join(dir, "scripts/make-examples.mjs");
      const run = (args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: "utf8", timeout: 60_000 });

      const bad = run(["--bogus"]);
      expect(bad.status).toBe(2);
      expect(bad.stderr).toContain("usage: node scripts/make-examples.mjs [--with-geo] [--check]");
      expect(bad.stdout).toBe("");

      // empty tree: --check reports every file missing, exits 1 and creates nothing
      const missing = run(["--check"]);
      expect(missing.status, missing.stderr).toBe(1);
      expect(missing.stdout).toContain("missing dashboard-quarterly-spend.html");
      expect(missing.stdout).toContain("example file(s) stale");
      expect(existsSync(join(dir, "examples"))).toBe(false);

      // write, then --check is up to date and leaves the files byte-identical
      const wrote = run([]);
      expect(wrote.status, wrote.stderr).toBe(0);
      expect(wrote.stdout).toContain("done:");
      const before = readFileSync(join(dir, "examples/report-sprint-42.html"), "utf8");
      const current = run(["--check"]);
      expect(current.status, current.stderr).toBe(0);
      expect(current.stdout).toContain("up to date:");

      // one edited file: --check names it stale, exits 1 and does not repair it
      const edited = join(dir, "examples/report-sprint-42.html");
      writeFileSync(edited, before + "<!-- stale -->");
      const stale = run(["--check"]);
      expect(stale.status).toBe(1);
      expect(stale.stdout).toContain("stale report-sprint-42.html");
      expect(readFileSync(edited, "utf8")).toBe(before + "<!-- stale -->");
      // an extra file that this run does not generate is stale too
      writeFileSync(edited, before);
      writeFileSync(join(dir, "examples/orphan.html"), "<!DOCTYPE html>");
      const orphan = run(["--check"]);
      expect(orphan.status).toBe(1);
      expect(orphan.stdout).toContain("stale orphan.html (not generated by this run)");

      // a poisoned geo cache is refused by its sha256 pin, and nothing is written
      rmSync(join(dir, "examples/orphan.html"));
      mkdirSync(join(dir, "examples", ".geo-cache"), { recursive: true });
      const cache = join(dir, "examples", ".geo-cache", "countries-110m.json");
      writeFileSync(cache, "{}");
      const badGeo = run(["--with-geo", "--check"]);
      expect(badGeo.status).toBe(1);
      expect(badGeo.stderr + badGeo.stdout).toContain("sha256 mismatch");
      expect(badGeo.stderr + badGeo.stdout).toContain("refusing unverified data");
      expect(readFileSync(cache, "utf8")).toBe("{}");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
