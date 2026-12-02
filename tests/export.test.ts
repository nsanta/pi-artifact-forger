// Integration test for scripts/export_pdf.py. Skipped unless Python Playwright
// is importable (PYTHON_BIN overrides the interpreter) and the pinned CDNs are
// reachable — the artifacts are CDN-dependent by contract.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = resolve(ROOT, "scripts", "export_pdf.py");
const PYTHON = process.env.PYTHON_BIN || "python3";

const run = (args: string[]) =>
  spawnSync(PYTHON, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8", timeout: 240_000 });
const has = (bin: string) => spawnSync(bin, ["-v"], { encoding: "utf8" }).status === 0;
const hasPlaywright = spawnSync(PYTHON, ["-c", "import playwright"], { encoding: "utf8" }).status === 0;
const hasNetwork =
  spawnSync(
    PYTHON,
    ["-c", "import urllib.request; urllib.request.urlopen('https://cdn.jsdelivr.net/npm/chart.js@4.4.7/package.json', timeout=8)"],
    { encoding: "utf8" }
  ).status === 0;

/** Mean luminance (0–1) of a PDF's first page, rendered gray by pdftoppm to stdout (PGM: "P5 w h max" + raw bytes). */
function luminance(pdf: string): number {
  const pgm = spawnSync("pdftoppm", ["-gray", "-r", "20", "-f", "1", "-l", "1", pdf], {
    encoding: "buffer",
    maxBuffer: 16 * 1024 * 1024,
  }).stdout;
  const header = /^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(pgm.toString("latin1"));
  if (!header) throw new Error("pdftoppm did not return a PGM");
  const width = Number(header[1]);
  const height = Number(header[2]);
  const max = Number(header[3]);
  const pixels = pgm.subarray(header[0].length, header[0].length + width * height);
  let sum = 0;
  for (const byte of pixels) sum += byte;
  return sum / pixels.length / max;
}

describe.skipIf(!hasPlaywright || !hasNetwork)("scripts/export_pdf.py (needs Python Playwright + network)", () => {
  const out = mkdtempSync(join(tmpdir(), "artifact-forger-pdf-"));

  it("exports a versioned PDF from the identity meta: A4 sheets, bookmarks, tags, TOC page numbers", () => {
    const r = run(["examples/tech-spec-importer-service.html", "--out-dir", out, "--json"]);
    expect(r.stderr, r.stderr).not.toMatch(/^error:/m);
    expect(r.status).toBe(0);
    const [result] = JSON.parse(r.stdout);
    expect(result.out).toBe(join(out, "tech-spec-importer-service-v0.3.0.pdf"));
    expect(result.version).toBe("0.3.0");
    expect(result.date).toBe("2026-11-24");
    expect(result.sheet).toBe("a4");
    expect(result.pages).toBeGreaterThanOrEqual(6);
    expect(result.toc_numbers).toBeGreaterThanOrEqual(5);
    const pdf = readFileSync(result.out);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.includes(Buffer.from("/Outlines")), "bookmarks from headings").toBe(true);
    expect(pdf.includes(Buffer.from("/StructTreeRoot")), "tagged PDF").toBe(true);
    if (has("pdfinfo")) {
      const info = spawnSync("pdfinfo", [result.out], { encoding: "utf8" }).stdout;
      expect(info).toMatch(/Page size:\s+594\.96 x 841\.92 pts \(A4\)/);
      expect(Number(/Pages:\s+(\d+)/.exec(info)![1])).toBe(result.pages);
      if (result.metadata === "written") {
        expect(info).toMatch(/^Title:\s+Importer Service — Tech Spec$/m);
        expect(info).toMatch(/^Subject:\s+Review · 2026-11-24$/m);
      }
    }
  });

  it("fails cleanly on usage errors (missing source, --out with several inputs)", () => {
    const missing = run(["examples/does-not-exist.html", "--out-dir", out]);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toMatch(/source file not found/);
    const two = run(["examples/report-sprint-42.html", "examples/decision-queue-vendor.html", "--out", join(out, "two.pdf")]);
    expect(two.status).toBe(2);
    expect(two.stderr).toMatch(/--out accepts a single input/);
  });

  it.skipIf(!has("pdftoppm"))("prints a dark-mode session identically light; --as-is keeps it dark", () => {
    const light = run(["examples/report-sprint-42.html", "--out", join(out, "light.pdf"), "--json", "--no-toc-pages", "--no-meta"]);
    expect(light.status, light.stderr).toBe(0);
    const dark = run(["examples/report-sprint-42.html", "--out", join(out, "dark.pdf"), "--json", "--no-toc-pages", "--no-meta", "--mode", "dark"]);
    expect(dark.status, dark.stderr).toBe(0);
    const [lightResult] = JSON.parse(light.stdout);
    const [darkResult] = JSON.parse(dark.stdout);
    expect(darkResult.pages).toBe(lightResult.pages);
    const lLight = luminance(lightResult.out);
    const lDark = luminance(darkResult.out);
    expect(lLight).toBeGreaterThan(0.85);
    expect(Math.abs(lLight - lDark)).toBeLessThan(0.03);
    const asIs = run(["examples/report-sprint-42.html", "--out", join(out, "as-is.pdf"), "--json", "--no-toc-pages", "--no-meta", "--mode", "dark", "--as-is"]);
    expect(asIs.status, asIs.stderr).toBe(0);
    expect(luminance(JSON.parse(asIs.stdout)[0].out)).toBeLessThan(0.4);
  }, 240_000);
});
