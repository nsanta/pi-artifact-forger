import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function frontmatter(path: string): Record<string, string> {
  const raw = readFileSync(path, "utf8");
  const match = /^---\n([\s\S]*?)\n---/.exec(raw);
  expect(match, `frontmatter block in ${path}`).toBeTruthy();
  const out: Record<string, string> = {};
  // the key of a `key: >-` folded scalar whose indented continuation lines are being collected
  let folded: string | undefined;
  for (const line of match![1].split("\n")) {
    if (folded !== undefined && /^\s/.test(line)) {
      // folded the way pi's yaml parse reads it: joined by single spaces, never a key of its own
      out[folded] = out[folded] ? `${out[folded]} ${line.trim()}` : line.trim();
      continue;
    }
    folded = undefined;
    const idx = line.indexOf(":");
    if (idx > 0) {
      const key = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).trim();
      // the `>-` indicator is dropped; the indented lines below carry the value
      if (value === ">-") {
        folded = key;
        out[key] = "";
      } else {
        out[key] = value;
      }
    }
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

  // §1 "Design contract": the text between the `## 1.` and `## 2.` headings
  const section1 = () => body.slice(body.indexOf("## 1."), body.indexOf("## 2."));
  // §2 "Deriving an artifact from the template": the text between the `## 2.` and `## 3.` headings
  const section2 = () => body.slice(body.indexOf("## 2."), body.indexOf("## 3."));

  it("names both template copies in §1's no-read rule: the installed canonical path closes the `cat ~/.pi/agent/…` loophole, and the legacy path stays absent", () => {
    const s1 = section1();
    // no range and no pattern either: the ≤ 50-line lookup ceiling let one smoke run make 13 bounded lookups on the canonical copy
    expect(s1).toContain("**Never `read` or `grep` either copy of the template**");
    expect(s1).toContain("no range, no pattern");
    expect(s1).not.toContain("50 lines");
    expect(s1).toContain("artifacts/_template.html");
    expect(s1).toContain("~/.pi/agent/artifact-forger/_template.html");
    // the reason sits in the same rule: forge copies the shared regions byte for byte, a wholesale read costs ~25K tokens
    expect(s1).toContain("byte for byte");
    expect(s1).toContain("tokens");
    // a name the sheet lacks is reported to the delegator, never looked up
    expect(s1).toContain("A name the cheat sheet lacks is reported, not looked up");
    // the replacement: the cheat sheet the command prints
    expect(s1).toContain("forge.mjs components");
    expect(s1).toContain("COMPONENTS.md");
    expect(body).toContain("any name the cheat sheet lacked");
    expect(body).not.toContain("artifact-forge/_template.html");
  });

  it("writes down what an override needs, so no lookup is left to make: the palette and mode names, and a diagram id is a JS identifier", () => {
    // the agent cannot grep THEMES for the names any more (§1), and a diagram id becomes a key of MERMAID_DIAGRAMS:
    // an unquoted `review-process` was a SyntaxError that killed the shared script while `forge check` printed ok
    for (const name of ["`dusk`, `editorial`, `nordic`, `okabe`, `botanical`", "modes `light`, `dark`"]) expect(body).toContain(name);
    expect(body).toContain("A diagram id is a JS identifier");
    expect(body).toContain("`forge build` rejects any other id by name");
  });

  it("§1 no longer instructs reading the template — the old-mechanism sentences are gone (negative pin)", () => {
    expect(section1()).not.toContain("Read the target project's");
    expect(section1()).not.toContain("write it verbatim");
    // replaced, not deleted: the keep-by-region and inline-append pins moved to the forge-command and relay tests below
    expect(body).not.toContain("inline-append");
    expect(body).not.toContain("entire shared script block");
  });

  it("§2 edits an existing artifact in place — the rule's three sentences, each pinned whole from §2", () => {
    const s2 = section2();
    // part 1: before an artifact exists there is nothing to edit, so a rejected build still goes back to the inputs
    expect(s2, "part 1: a rejected build is fixed in the inputs").toContain("Before an artifact exists, a rejected build (the `</script` / backtick / `${` / unpinned-`extraScripts` cases, named by the report) is fixed in the inputs and rebuilt");
    // part 2: the scratch inputs are not kept, so the artifact is the only copy of its content — a requested adjustment is an edit, never a rebuild
    expect(s2, "part 2: a requested adjustment is edited in place").toContain("Once the artifact exists it is the thing to change: a requested adjustment (content, charts, diagrams, wording) is edited in place, never rebuilt from the scratch inputs, which are not kept");
    // part 3: the edit leaves the template-copied regions alone, and the diagram sources are named as the artifact's own because the build writes them inside the shared script
    expect(s2, "part 3: the edit leaves the template-copied regions alone").toContain("An in-place edit leaves alone the regions the build copied from the template: the sticky header's own markup around its title, badge and subtitle (the build wrote those three from `spec.json`; they are the artifact's), the shared script around `MERMAID_DIAGRAMS` (the diagram sources are the artifact's own) and the Document Kit");
  });

  it("§2 no longer forbids editing a built artifact — the never-hand-edited rule and its failed-check clause are gone (negative pin)", () => {
    // exact strings: §4 step 2 keeps "never a hand edit" until #22 removes the check step, so a broader `hand edit` pin would fail there
    expect(body).not.toContain("never hand-edited");
    expect(body).not.toContain("failed check");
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

  it("relays the build report's bootstrap and staleness lines instead of inspecting or patching the template itself", () => {
    expect(agentBody).toMatch(/contract:artifact-forger v\d+/);
    // forge bootstraps and compares markers; the agent is the report's only reader, so each line must be passed on as written
    expect(agentBody).toContain("bootstrapped");
    expect(agentBody).toContain("stale template vN (canonical vM)");
    expect(agentBody).toContain("warning:");
    expect(agentBody).toContain("NEVER overwrite");
    // print mode arrived with v4: the `· prints with the old print mode` clause and the print/PDF disclosure belong to a pre-v4
    // copy alone, so every sentence naming the old print mode carries the pre-v4 condition
    const mentions = agentBody.split(/[.!?]\s+/).filter((sentence) => sentence.includes("old print mode"));
    expect(mentions.length).toBeGreaterThan(0);
    for (const sentence of mentions) expect(sentence).toMatch(/pre-v4/i);
  });

  it("keeps figure numbering static and checklists persistence-free", () => {
    expect(agentBody).toContain("static numbering");
    expect(agentBody).toContain("no persistence");
  });

  it("routes decision/roadmap with precedence, and pins the two forge commands through the package token", () => {
    expect(agentBody).toContain("decision");
    expect(agentBody).toContain("roadmap");
    expect(agentBody).toContain("as the deliverable");
    expect(agentBody).toContain("rollout *section*");
    expect(agentBody.toLowerCase()).toContain("release notes");
    expect(agentBody).toContain("migration guide");
    // the hand assembly ("entire shared script block") is forge's job now: build assembles, components prints the sheet — both via the installer-resolved token
    // the `check` pin is removed, with its reason: it existed because the agent ran `forge check`; by the operator's decision (#22) it no longer does — a person or CI runs it
    for (const command of ["build", "components"]) {
      expect(agentBody, command).toContain("__PACKAGE_DIR__/scripts/forge.mjs " + command);
    }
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
    // the inline fallback's staleness trigger compares the two copies' markers — no fixed `vN` floor (it named `contract:artifact-forger v4`)
    expect(skillBody).toContain("`contract:artifact-forger` marker older than the canonical copy's");
    expect(skillBody).not.toMatch(/contract:artifact-forger v\d/);
  });

  it("carries the PRINT-MODE v4 rules: identity, cover, presets, PDF export via the package script", () => {
    for (const marker of [
      "contract:artifact-forger v6",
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
    // the stale-template fallback reads the marker generically; the old-print-mode clause and its print/PDF disclosure are a pre-v4 copy's alone
    expect(agentBody).toContain("the stale line ends `· prints with the old print mode` only for a pre-v4 copy");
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
    // a stale inline build leaves the project template alone: the canonical kit exactly once (replaced or added), the staleness reported
    expect(skillBody).toContain("canonical kit block exactly once");
    expect(skillBody).toContain("never edit the project's template");
  });
});

describe("agent flow: build, open for the user, return — no forge check, no tool self-verification", () => {
  const agentBody = readFileSync(resolve(ROOT, "agents/artifact-forger.md"), "utf8");
  const skillBody = readFileSync(resolve(ROOT, "skills/artifact-forger/SKILL.md"), "utf8");
  // §4 "Finish": the text from the `## 4.` heading to the end of the file
  const section4 = () => agentBody.slice(agentBody.indexOf("## 4."));
  // the inline fallback's rule 8, on one line like rules 0-9
  const rule8 = () => skillBody.split("\n").find((line) => line.startsWith("8. ")) ?? "";

  it("opens §4 with the rule: no tool verifies the artifact, a person does, and two boundaries keep it literal-safe", () => {
    const s4 = section4();
    // an unnumbered paragraph between the heading and step 1: a rule that governs the steps reads before them
    expect(s4.slice(s4.indexOf("\n") + 1).trimStart().startsWith("**The forger verifies nothing with a tool.**")).toBe(true);
    for (const fragment of [
      "verifies nothing with a tool",
      "--dump-dom",
      "screenshots",
      "Playwright",
      "scripts/check-render.mjs",
      "re-reading or grepping the artifact to check it",
      "A person reviews the open artifact and asks for adjustments",
      // boundary 1: forge's own build-time rejections are generation (fix the inputs and rebuild), never a check to work around
      "rejections are part of generation",
      // boundary 2: a requested PDF is printed through Playwright — a deliverable the rule must not read as refusing
      "a deliverable, not a check",
    ]) {
      expect(s4, fragment).toContain(fragment);
    }
  });

  it("keeps the open step as §4 step 1 with one command — the open-artifact script — and the return step as step 2; there is no step 3", () => {
    const s4 = section4();
    for (const fragment of ["never opens the file to check it", "skipped when there is no display", "never a failure to work around"]) {
      expect(s4, fragment).toContain(fragment);
    }
    // #22 pinned the two guarded shell lines verbatim (`command -v xdg-open …`, `command -v open …`); by #24 they are
    // gone — one script opens the artifact now, on Linux, macOS and Windows — so the pin is on its command instead
    expect(s4).toContain("`node __PACKAGE_DIR__/scripts/open-artifact.mjs <artifact>`");
    // the script's one line is relayed, never debugged — a `skipped:` line included
    expect(s4).toContain("as written");
    expect(s4).toContain("`skipped:`");
    // the numbered steps are exactly these two, in this order: open for the user, then return
    expect(s4.match(/^\d+\. /gm)).toEqual(["1. ", "2. "]);
    expect(s4).toMatch(/^1\. Open /m);
    expect(s4).toMatch(/^2\. \*\*Return only\*\*:/m);
  });

  it("leaves no check in the agent's flow (negative pins on the whole file)", () => {
    expect(agentBody).not.toMatch(/forge(\.mjs)? check/i);
    // `xdg-open` and `command -v`: the shell conditional the script replaces (#24) tested that a command exists, not the OS
    for (const gone of ["Check what forge wrote", "without failing headless", "failed check", "one check", "xdg-open", "command -v"]) {
      expect(agentBody, gone).not.toContain(gone);
    }
  });

  it("skill rule 8 opens through the script — by a path that resolves from the skill's directory — and carries the open step's wording; no headless-safe, no xdg-open", () => {
    const rule = rule8();
    for (const fragment of [
      "open it for the user",
      // pinned long: the issue's `../scripts/open-artifact.mjs` is contained in this string and would pass on a path that
      // does not resolve (the skill sits two levels below the package root); the next assertion resolves the rule's own path
      "../../scripts/open-artifact.mjs",
      "skipped when there is no display",
      "never opened to check it",
      // kept from the old rule 8
      "artifacts/<kebab-case>.html",
      "never paste the HTML into chat",
    ]) {
      expect(rule, fragment).toContain(fragment);
    }
    // the check that would have caught an off-by-one `../`: the rule's path, resolved from the skill's directory, is the script
    const command = /`node (\S+) <artifact>`/.exec(rule)?.[1] ?? "";
    expect(command).toBe("../../scripts/open-artifact.mjs");
    expect(existsSync(resolve(ROOT, "skills/artifact-forger", command))).toBe(true);
    expect(skillBody).not.toContain("headless-safe");
    expect(skillBody).not.toContain("xdg-open");
  });
});

describe("package surface", () => {
  it("ships the artifact-forger skill with frontmatter", () => {
    const fm = frontmatter(resolve(ROOT, "skills/artifact-forger/SKILL.md"));
    expect(fm.name).toBe("artifact-forger");
    expect(fm.description).toBeTruthy();
  });

  it("scopes the skill's description to delivery and keeps everything it named, within pi's 1024-character limit", () => {
    const description = frontmatter(resolve(ROOT, "skills/artifact-forger/SKILL.md")).description;
    expect(description.length).toBeLessThanOrEqual(1024);
    // the when-clause: the positive condition, the finished plan that still loads the skill, and the requests that do not
    for (const clause of [
      "Load this skill only when any research, data collection or analysis is finished and an HTML or PDF deliverable is asked for",
      "rendering a finished plan, roadmap or spec as an artifact counts",
      "Do not load it for research, data collection, analysis or planning",
    ]) {
      expect(description, clause).toContain(clause);
    }
    // every input, kind, feature and request the description named before the when-clause
    for (const term of [
      "plans, reports, and data",
      "dashboards, diagrams, visual explainers",
      "five palettes",
      "light/dark modes",
      "Chart.js",
      "Mermaid theming",
      "print stylesheet",
      "A4/Letter",
      "running header/footer",
      "cover pages",
      "PDF export script",
      "artifact-forger subagent",
      "inline generation",
      '"PDF"',
      '"print version"',
      '"handout"',
      '"export as PDF"',
      "existing artifacts",
    ]) {
      expect(description, term).toContain(term);
    }
  });

  it("declares pi skills and the installer script", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
    expect(pkg.pi.skills).toEqual(["skills/*"]);
    expect(pkg.scripts["install:agent"]).toBe("node scripts/install-agent.mjs");
  });
});
