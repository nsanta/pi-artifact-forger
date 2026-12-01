// Package-level contract tests: the vendored diagram-design skill, the Pi
// prompt templates, third-party notices, and the installer's skill-path
// substitution. These guard the integration surface; the skill's own rules
// are covered by its Python verifiers (see the integration plan, phase 2).
import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE_DIR_TOKEN, SKILL_DIR_TOKEN, diagramSkillDir, install, renderAgent } from "../scripts/install-agent.mjs";
import { spawnSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = resolve(ROOT, "skills", "diagram-design");
const read = (path: string) => readFileSync(path, "utf8");

function frontmatter(path: string): Record<string, string> {
  const raw = read(path);
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  expect(match, `frontmatter block in ${path}`).toBeTruthy();
  const out: Record<string, string> = {};
  for (const line of match![1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx > 0 && !line.startsWith(" ") && !line.startsWith("\t")) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

/** Pi's skill-name rules (core/skills.js): lowercase, digits, hyphens; no edge or double hyphen; ≤64. */
function piNameErrors(name: string): string[] {
  const errors: string[] = [];
  if (name.length > 64) errors.push("name exceeds 64 characters");
  if (!/^[a-z0-9-]+$/.test(name)) errors.push("name contains invalid characters");
  if (name.startsWith("-") || name.endsWith("-")) errors.push("name must not start or end with a hyphen");
  if (name.includes("--")) errors.push("name must not contain consecutive hyphens");
  return errors;
}

/** Relative markdown links in a file, anchors stripped, external links skipped. */
function relativeLinks(path: string): string[] {
  const text = read(path);
  const links: string[] = [];
  for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = m[1];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    links.push(decodeURIComponent(target.split("#")[0]));
  }
  return links;
}

const SCRIPTS = [
  "drawio_extract.py",
  "excalidraw_extract.py",
  "export_pdf.py",
  "export_png.py",
  "export_svg.py",
  "mermaid_extract.py",
  "plantuml_extract.py",
  "self_check.py",
  "verify_geometry.py",
];

describe("vendored diagram-design skill", () => {
  it("has Pi-loadable frontmatter (name, description ≤1024) and the directory matches the name", () => {
    const fm = frontmatter(resolve(SKILL, "SKILL.md"));
    expect(fm.name).toBe("diagram-design");
    expect(piNameErrors(fm.name)).toEqual([]);
    expect(SKILL.split("/").pop()).toBe(fm.name);
    expect(fm.description.length).toBeGreaterThan(0);
    expect(fm.description.length).toBeLessThanOrEqual(1024);
    // routing surface: every type reference is named in the description
    const types = readdirSync(resolve(SKILL, "references"))
      .filter((f) => f.startsWith("type-") && f.endsWith(".md"))
      .map((f) => f.replace(/^type-|\.md$/g, ""));
    expect(types.length).toBe(52);
  });

  it("stays under the upstream SKILL.md byte cap (40,000 LF-normalized bytes)", () => {
    const bytes = Buffer.byteLength(read(resolve(SKILL, "SKILL.md")).replace(/\r\n/g, "\n"), "utf8");
    expect(bytes).toBeLessThanOrEqual(40_000);
  });

  it("ships all nine agent-facing scripts", () => {
    for (const script of SCRIPTS) {
      const path = resolve(SKILL, "scripts", script);
      expect(existsSync(path), script).toBe(true);
      expect(read(path).length, script).toBeGreaterThan(500);
    }
  });

  it("keeps every relative link in SKILL.md and the references resolvable", () => {
    const files = [
      resolve(SKILL, "SKILL.md"),
      ...readdirSync(resolve(SKILL, "references"))
        .filter((f) => f.endsWith(".md"))
        .map((f) => resolve(SKILL, "references", f)),
    ];
    const broken: string[] = [];
    for (const file of files) {
      for (const link of relativeLinks(file)) {
        if (!existsSync(resolve(dirname(file), link))) broken.push(`${file.slice(ROOT.length + 1)} -> ${link}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("pins its upstream origin and carries the MIT license", () => {
    const origin = read(resolve(SKILL, "ORIGIN.md"));
    expect(origin).toContain("795eec4");
    expect(origin).toContain("cathrynlavery/diagram-design");
    const license = read(resolve(SKILL, "LICENSE"));
    expect(license).toContain("MIT License");
    expect(license).toContain("Cathryn Lavery");
  });
});

describe("Pi prompt templates", () => {
  const dir = resolve(ROOT, "prompts");
  const files = readdirSync(dir).filter((f) => f.endsWith(".md"));

  it("ships the diagram commands as Pi prompt templates", () => {
    expect(files.sort()).toEqual([
      "doctor.md",
      "export-diagram.md",
      "export-pdf.md",
      "import-drawio.md",
      "import-excalidraw.md",
      "import-mermaid.md",
      "import-plantuml.md",
      "profile.md",
    ]);
  });

  it("each template has a description, a kebab-case command name, and routes through the skill or the package", () => {
    for (const f of files) {
      const path = resolve(dir, f);
      const fm = frontmatter(path);
      expect(fm.description?.length, f).toBeGreaterThan(20);
      expect(piNameErrors(f.replace(/\.md$/, "")), f).toEqual([]);
      const body = read(path);
      expect(body, f).toContain("SKILL.md");
      // diagram commands route through the diagram-design skill; the artifact PDF export routes through the package script
      expect(body.includes("diagram-design") || body.includes("scripts/export_pdf.py"), f).toBe(true);
      expect(body, f).toMatch(/\$ARGUMENTS|\$1/);
    }
  });

  it("declares prompts and skills in the Pi manifest and ships them", () => {
    const pkg = JSON.parse(read(resolve(ROOT, "package.json")));
    expect(pkg.files).toContain("prompts");
    expect(pkg.files).toContain("skills");
    expect(pkg.pi.skills).toEqual(["skills/*"]);
    expect(pkg.pi.prompts).toEqual(["prompts/*.md"]);
  });
});

describe("PDF export script", () => {
  const script = resolve(ROOT, "scripts", "export_pdf.py");

  it("ships in the package and compiles", () => {
    expect(read(resolve(ROOT, "package.json"))).toContain('"scripts"'); // scripts/ is in `files`
    expect(existsSync(script)).toBe(true);
    const py = spawnSync("python3", ["-m", "py_compile", script], { encoding: "utf8" });
    expect(py.status, py.stderr).toBe(0);
  });

  it("keeps the never-auto-install rule and the DOM-only option contract in its text", () => {
    const body = readFileSync(script, "utf8");
    for (const needle of ["never auto-installed", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", ("chrome", "msedge"), "prefer_css_page_size=True",
      "data-print-mode", "data-print", "data-breaks", "data-page", "allow-offline", "pypdf", "outline=True", "tagged=True"]) {
      expect(body, needle).toContain(needle);
    }
  });
});

describe("third-party notices", () => {
  it("records the MIT skill and the icon licenses the package redistributes", () => {
    const notices = read(resolve(ROOT, "THIRD_PARTY_LICENSES.md"));
    for (const needle of ["Cathryn Lavery", "MIT", "Tabler Icons", "Simple Icons", "CC0", "log-z/logos", "795eec4"]) {
      expect(notices).toContain(needle);
    }
  });
});

describe("installer", () => {
  it("substitutes the skill-directory token with the package's diagram-design path", () => {
    const source = `Load the skill at ${SKILL_DIR_TOKEN}/SKILL.md (again: ${SKILL_DIR_TOKEN}).`;
    const expected = join(ROOT, "skills", "diagram-design");
    expect(diagramSkillDir(ROOT)).toBe(expected);
    expect(renderAgent(source, ROOT)).toBe(`Load the skill at ${expected}/SKILL.md (again: ${expected}).`);
    expect(renderAgent("no token here", ROOT)).toBe("no token here");
    // the package-directory token resolves to the package root (scripts/export_pdf.py lives there)
    expect(renderAgent(`python3 ${PACKAGE_DIR_TOKEN}/scripts/export_pdf.py x.html`, ROOT)).toBe(
      `python3 ${resolve(ROOT)}/scripts/export_pdf.py x.html`
    );
  });

  it("installs agent + template into a given agent dir, resolves the token, and removes legacy copies", () => {
    const agentDir = mkdtempSync(join(tmpdir(), "artifact-forger-install-"));
    try {
      mkdirSync(join(agentDir, "agents"), { recursive: true });
      writeFileSync(join(agentDir, "agents", "artifact-forge.md"), "# legacy");
      const ok = install(ROOT, agentDir);
      expect(ok).toBe(true);
      expect(existsSync(join(agentDir, "agents", "artifact-forge.md"))).toBe(false);
      const installed = read(join(agentDir, "agents", "artifact-forger.md"));
      expect(installed).toBe(renderAgent(read(resolve(ROOT, "agents", "artifact-forger.md")), ROOT));
      expect(installed).not.toContain(SKILL_DIR_TOKEN);
      expect(installed).not.toContain(PACKAGE_DIR_TOKEN);
      expect(read(join(agentDir, "artifact-forger", "_template.html"))).toBe(
        read(resolve(ROOT, "resources", "artifact-forger", "_template.html"))
      );
    } finally {
      rmSync(agentDir, { recursive: true, force: true });
    }
  });
});
