import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function frontmatter(path: string): Record<string, string> {
  const raw = readFileSync(path, "utf8");
  const match = /^---\n([\s\S]*?)\n---/.exec(raw);
  expect(match, `frontmatter block in ${path}`).toBeTruthy();
  const out: Record<string, string> = {};
  for (const line of match![1].split("\n")) {
    const idx = line.indexOf(":");
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

describe("artifact-forger agent definition", () => {
  const agent = resolve(ROOT, "agents/artifact-forger.md");
  const fm = frontmatter(agent);
  const body = readFileSync(agent, "utf8");

  it("is named artifact-forger with a description", () => {
    expect(fm.name).toBe("artifact-forger");
    expect(fm.description?.length ?? 0).toBeGreaterThan(20);
  });

  it("allowlists only real built-in tools (glob is extension-provided and breaks foreground children)", () => {
    const tools = (fm.tools ?? "").split(",").map((t) => t.trim());
    for (const tool of ["read", "grep", "write", "edit", "bash"]) expect(tools).toContain(tool);
    expect(tools).not.toContain("glob");
  });

  it("references the installed canonical template path, not the legacy one", () => {
    expect(body).toContain("~/.pi/agent/artifact-forger/_template.html");
    expect(body).not.toContain("artifact-forge/_template.html");
  });

  it("protects project design contracts and defaults to dusk/light", () => {
    expect(body).toContain("NEVER overwrite");
    expect(body).toContain("Default palette `dusk`");
  });
});

describe("genre routing contract", () => {
  const agentBody = readFileSync(resolve(ROOT, "agents/artifact-forger.md"), "utf8");
  const skill = resolve(ROOT, "skills/artifact-forger/SKILL.md");
  const skillBody = readFileSync(skill, "utf8");

  it("routes all genres with override-wins, tie-break, and ambiguity rules", () => {
    for (const marker of ["dashboard", "report", "tech-spec", "product-spec", "manual"]) {
      expect(agentBody).toContain(marker);
    }
    expect(agentBody.toLowerCase()).toContain("override");
    expect(agentBody).toContain("outranks data presence");
    expect(agentBody).toContain("prose spine with any data");
  });

  it("defines the stale-template fallback without editing protected templates", () => {
    expect(agentBody).toMatch(/contract:artifact-forger v\d+/);
    expect(agentBody).toContain("inline-append");
    expect(agentBody).toContain("NEVER overwrite");
  });

  it("keeps figure numbering static and checklists persistence-free", () => {
    expect(agentBody).toContain("static numbering");
    expect(agentBody).toContain("no persistence");
  });

  it("routes decision/roadmap with precedence and shared-region keep-list", () => {
    expect(agentBody).toContain("decision");
    expect(agentBody).toContain("roadmap");
    expect(agentBody).toContain("as the deliverable");
    expect(agentBody).toContain("rollout *section*");
    expect(agentBody.toLowerCase()).toContain("release notes");
    expect(agentBody).toContain("migration guide");
    expect(agentBody).toContain("entire shared script block");
    expect(agentBody).toContain("one `<del>`/`<ins>` element per changed line");
    expect(agentBody).toContain("data-filterable");
    expect(agentBody).toContain("Ctrl+K");
  });

  it("ships the batch-2 interactive registry with verified pins", () => {
    for (const tag of [
      "https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js",
      "https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/controls/OrbitControls.js",
      "https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.9.0/highlight.min.js",
      "https://cdn.jsdelivr.net/npm/cytoscape@3.28.0/dist/cytoscape.min.js",
    ]) {
      expect(agentBody).toContain(tag);
    }
    expect(agentBody).toContain("simulation");
    expect(agentBody).toContain("WEBGL_SCENES");
    expect(agentBody).toContain("onParams(values, panel)");
    expect(agentBody).toContain("pure computation: no DOM, no network");
    expect(agentBody).toContain("prefer the lighter one");
  });

  it("skill mirrors the batch-1 additions compactly", () => {
    expect(skillBody).toContain("decision");
    expect(skillBody).toContain("roadmap");
    expect(skillBody).toContain("release notes");
    expect(skillBody).toContain("Ctrl+K");
    expect(skillBody).toMatch(/contract:artifact-forger v\d+/);
  });

  it("carries the PRINT-MODE v4 rules: identity, cover, presets, PDF export via the package script", () => {
    for (const marker of [
      "contract:artifact-forger v4",
      'meta name="artifact-version"',
      'meta name="artifact-date"',
      "never invent one",
      "<title>",
      "header class=\"doc-cover\"",
      "first child of `.doc`",
      "data-breaks=\"h2\"",
      "data-page=\"letter|a3|a4-landscape|a3-landscape\"",
      "data-print=\"economy\"",
      "data-print-mode=\"as-is\"",
      "doc-landscape",
      "__PACKAGE_DIR__/scripts/export_pdf.py",
      "import playwright",
      "Never drive the Playwright MCP for PDFs",
    ]) {
      expect(agentBody, marker).toContain(marker);
    }
    // the stale-template fallback now reads the marker generically and discloses the old print mode
    expect(agentBody).toMatch(/older marker/);
    expect(agentBody).not.toContain("contract:artifact-forger v2");
    expect(skillBody).toContain("export_pdf.py");
    expect(skillBody).toContain("artifact-date");
    expect(skillBody).toContain("doc-cover");
  });

  it("delegates with the parent's model at a :medium thinking level, and names the persistent override", () => {
    // the delegation section only: from its heading to the next `## ` heading
    const start = skillBody.indexOf("## Prefer delegation (when available)");
    expect(start, "delegation section in SKILL.md").toBeGreaterThan(-1);
    const end = skillBody.indexOf("\n## ", start + 1);
    const delegation = skillBody.slice(start, end === -1 ? skillBody.length : end);
    expect(delegation).toContain("<provider>/<model>:medium");
    expect(delegation).toContain("your current model");
    expect(delegation).toContain("subagents.agentOverrides.artifact-forger.model");
    expect(delegation).toContain(".pi/settings.json");
  });

  it("skill mirrors genres compactly and defers to the agent file", () => {
    for (const marker of ["dashboard", "tech-spec", "product-spec", "manual"]) {
      expect(skillBody).toContain(marker);
    }
    expect(skillBody).toContain("source of truth");
    expect(skillBody).toMatch(/contract:artifact-forger v\d+/);
  });
});

describe("package surface", () => {
  it("ships the artifact-forger skill with frontmatter", () => {
    const fm = frontmatter(resolve(ROOT, "skills/artifact-forger/SKILL.md"));
    expect(fm.name).toBe("artifact-forger");
    expect(fm.description).toBeTruthy();
  });

  it("declares pi skills and the installer script", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
    expect(pkg.pi.skills).toEqual(["skills/*"]);
    expect(pkg.scripts["install:agent"]).toBe("node scripts/install-agent.mjs");
  });
});
