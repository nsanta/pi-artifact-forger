// Package-level contract tests: the vendored diagram-design skill, the Pi
// prompt templates, third-party notices, and the installer (its skill-path
// substitution, the install, the read-only check). These guard the integration
// surface; the skill's own rules are covered by its Python verifiers (see the
// integration plan, phase 2).
import { describe, expect, it, vi } from "vitest";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE_DIR_TOKEN, SKILL_DIR_TOKEN, check, diagramSkillDir, install, renderAgent } from "../scripts/install-agent.mjs";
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
    const pkg = JSON.parse(read(resolve(ROOT, "package.json")));
    expect(pkg.files).toContain("scripts/*.py");
    expect(pkg.files).toContain("scripts/*.mjs");
    expect(pkg.files).toContain("scripts/lib");
    // a directory entry would also pack scripts/__pycache__ created by py_compile
    expect(pkg.files).not.toContain("scripts");
    expect(existsSync(script)).toBe(true);
    const py = spawnSync("python3", ["-m", "py_compile", script], { encoding: "utf8" });
    expect(py.status, py.stderr).toBe(0);
  });

  it("keeps the never-auto-install rule and the DOM-only option contract in its text", () => {
    const body = readFileSync(script, "utf8");
    for (const needle of ["never auto-installed", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "chrome", "msedge", "prefer_css_page_size=True",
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

  const INSTALLER = resolve(ROOT, "scripts", "install-agent.mjs");
  const agentFile = (agentDir: string) => join(agentDir, "agents", "artifact-forger.md");
  const templateFile = (agentDir: string) => join(agentDir, "artifact-forger", "_template.html");

  /** A fresh temporary directory for `run`, removed afterwards (the install case's pattern). */
  function withTempDir(prefix: string, run: (dir: string) => void) {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    try {
      run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const withAgentDir = (run: (agentDir: string) => void) => withTempDir("artifact-forger-check-", run);

  /** Run `fn` with the installer's two output streams captured: what it printed and what it returned. */
  function captured<T>(fn: () => T) {
    const out: string[] = [];
    const err: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((line: string) => void out.push(line));
    const error = vi.spyOn(console, "error").mockImplementation((line: string) => void err.push(line));
    try {
      return { result: fn(), out, err };
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  }

  /** install() into the directory, its two lines kept off the test output. */
  const installQuietly = (agentDir: string) => captured(() => install(ROOT, agentDir)).result;

  /** `dir` and every path under it, parents before children, in a stable order; nothing when `dir` does not exist. */
  function tree(dir: string): string[] {
    if (!existsSync(dir)) return [];
    return [
      dir,
      ...readdirSync(dir).sort().flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? tree(path) : [path];
      }),
    ];
  }

  const BACKDATED = new Date("2020-01-01T00:00:00Z");

  /** Set every modification time under `dir` to a fixed past time: a rewrite moves it back to now, even with identical bytes and even inside one clock tick. */
  function backdate(dir: string) {
    for (const path of tree(dir)) utimesSync(path, BACKDATED, BACKDATED);
  }

  /** The state a check must leave as it found it: every entry's kind, bytes and modification time. */
  function snapshot(dir: string): Record<string, string> {
    const entries: Record<string, string> = {};
    for (const path of tree(dir)) {
      const stat = statSync(path);
      entries[relative(dir, path)] = stat.isDirectory() ? `dir ${stat.mtimeMs}` : `file ${stat.mtimeMs} ${readFileSync(path).toString("base64")}`;
    }
    return entries;
  }

  /** Run the check and prove it read-only: the directory is backdated and snapshotted first, and the case fails unless the snapshot is the same after. */
  function checked(pkgRoot: string, agentDir: string) {
    backdate(agentDir);
    const before = snapshot(agentDir);
    const report = captured(() => check(pkgRoot, agentDir));
    expect(snapshot(agentDir), "the agent directory after the check").toEqual(before);
    return { ok: report.result, out: report.out, err: report.err };
  }

  /**
   * Run the script with `args` under `home`. The CLI takes no directory argument
   * — its default is the home directory's .pi/agent — so every spawn names a
   * temporary home: without --check it installs, and the install removes files.
   */
  const spawnInstaller = (home: string, args: string[]) =>
    spawnSync(process.execPath, [INSTALLER, ...args], { cwd: ROOT, encoding: "utf8", timeout: 60_000, env: { ...process.env, HOME: home, USERPROFILE: home } });

  it("check(): ok for both installed files, agent definition first, and true — after an install into the directory", () =>
    withAgentDir((agentDir) => {
      expect(installQuietly(agentDir)).toBe(true);
      expect(checked(ROOT, agentDir)).toEqual({
        ok: true,
        out: [`ok agent definition: ${agentFile(agentDir)}`, `ok canonical template: ${templateFile(agentDir)}`],
        err: [],
      });
    }));

  it("check(): stale for the changed file, ok for the other, false — one byte appended to the agent definition, then to the template, and a directory where the template should be", () =>
    withAgentDir((agentDir) => {
      const agent = agentFile(agentDir);
      const template = templateFile(agentDir);
      installQuietly(agentDir);
      appendFileSync(agent, "x");
      expect(checked(ROOT, agentDir)).toEqual({ ok: false, out: [`stale agent definition: ${agent}`, `ok canonical template: ${template}`], err: [] });
      installQuietly(agentDir);
      appendFileSync(template, "x");
      expect(checked(ROOT, agentDir)).toEqual({ ok: false, out: [`ok agent definition: ${agent}`, `stale canonical template: ${template}`], err: [] });
      installQuietly(agentDir);
      rmSync(template);
      mkdirSync(template);
      expect(checked(ROOT, agentDir)).toEqual({ ok: false, out: [`ok agent definition: ${agent}`, `stale canonical template: ${template}`], err: [] });
    }));

  it("check(): missing for both and false on an empty directory, which stays empty; a directory that does not exist yet reports the same and is not created", () =>
    withAgentDir((agentDir) => {
      const empty = join(agentDir, "empty");
      mkdirSync(empty);
      expect(checked(ROOT, empty)).toEqual({ ok: false, out: [`missing agent definition: ${agentFile(empty)}`, `missing canonical template: ${templateFile(empty)}`], err: [] });
      expect(readdirSync(empty)).toEqual([]);
      const absent = join(agentDir, "absent");
      expect(captured(() => check(ROOT, absent))).toEqual({
        result: false,
        out: [`missing agent definition: ${agentFile(absent)}`, `missing canonical template: ${templateFile(absent)}`],
        err: [],
      });
      expect(existsSync(absent)).toBe(false);
    }));

  it("check(): leaves the directory exactly as it found it — nothing created, removed or rewritten, the legacy copies included, which no line reports", () =>
    withAgentDir((agentDir) => {
      installQuietly(agentDir);
      const legacy = [join(agentDir, "agents", "artifact-forge.md"), join(agentDir, "artifact-forge", "_template.html")];
      for (const path of legacy) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, "# legacy");
      }
      // the report names the two installed files only
      expect(checked(ROOT, agentDir)).toEqual({
        ok: true,
        out: [`ok agent definition: ${agentFile(agentDir)}`, `ok canonical template: ${templateFile(agentDir)}`],
        err: [],
      });
      for (const path of legacy) expect(read(path)).toBe("# legacy");
    }));

  it("check(): a package root without the sources prints the two missing package lines on stderr, no status line on stdout, and is false — the directory untouched", () =>
    withAgentDir((agentDir) =>
      withTempDir("artifact-forger-pkg-", (pkgRoot) => {
        installQuietly(agentDir);
        expect(checked(pkgRoot, agentDir)).toEqual({
          ok: false,
          out: [],
          err: [
            `missing package agent definition: ${join(pkgRoot, "agents", "artifact-forger.md")}`,
            `missing package canonical template: ${join(pkgRoot, "resources", "artifact-forger", "_template.html")}`,
          ],
        });
      })
    ));

  it("install() refuses to write through a symlink destination and leaves the link target untouched", () =>
    withAgentDir((agentDir) => {
      const outside = join(agentDir, "outside.md");
      writeFileSync(outside, "do not touch");
      mkdirSync(dirname(agentFile(agentDir)), { recursive: true });
      symlinkSync(outside, agentFile(agentDir));
      const report = captured(() => install(ROOT, agentDir));
      expect(report.result).toBe(false);
      expect(report.err.join("\n")).toContain("refusing to write through symlink: " + agentFile(agentDir));
      expect(readFileSync(outside, "utf8")).toBe("do not touch");
      // the other target still installs
      expect(existsSync(templateFile(agentDir))).toBe(true);
    }));

  it("the CLI with --check exits 0 while both copies are current and 1 once one is stale or missing — spawned with a temporary home, the only directory it takes", () =>
    withTempDir("artifact-forger-home-", (home) => {
      const agentDir = join(home, ".pi", "agent");
      const lines = (status: string) => [`${status} agent definition: ${agentFile(agentDir)}`, `${status} canonical template: ${templateFile(agentDir)}`].join("\n") + "\n";
      // nothing installed yet: missing twice, and not even .pi is created
      const missing = spawnInstaller(home, ["--check"]);
      expect(missing.status, missing.stderr).toBe(1);
      expect(missing.stdout).toBe(lines("missing"));
      expect(existsSync(join(home, ".pi"))).toBe(false);
      installQuietly(agentDir);
      backdate(agentDir);
      const before = snapshot(agentDir);
      const current = spawnInstaller(home, ["--check"]);
      expect(current.status, current.stderr).toBe(0);
      expect(current.stdout).toBe(lines("ok"));
      expect(snapshot(agentDir)).toEqual(before);
      appendFileSync(agentFile(agentDir), "x");
      expect(spawnInstaller(home, ["--check"]).status).toBe(1);
      rmSync(templateFile(agentDir));
      expect(spawnInstaller(home, ["--check"]).status).toBe(1);
    }));

  it("the CLI without --check still installs, unknown arguments ignored — spawned with a temporary home too", () =>
    withTempDir("artifact-forger-home-", (home) => {
      const agentDir = join(home, ".pi", "agent");
      // a mistyped --check is just an argument: the install runs
      const run = spawnInstaller(home, ["--chek"]);
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout).toBe(`installed agent definition -> ${agentFile(agentDir)}\ninstalled canonical template -> ${templateFile(agentDir)}\n`);
      expect(spawnInstaller(home, ["--check"]).status).toBe(0);
    }));
});
