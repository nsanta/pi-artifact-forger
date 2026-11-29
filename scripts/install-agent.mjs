#!/usr/bin/env node
// Installs the artifact-forger agent and canonical template into the user's
// Pi agent directory (~/.pi/agent). Idempotent; safe to re-run after editing
// the package sources.
//
// The agent definition may contain the placeholder __DIAGRAM_SKILL_DIR__; the
// installed copy gets the absolute path of the bundled diagram-design skill,
// which differs per install mode (npm, git, local path).
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SKILL_DIR_TOKEN = "__DIAGRAM_SKILL_DIR__";

/** Resolve the diagram-design skill directory inside the package root. */
export function diagramSkillDir(pkgRoot) {
  return join(pkgRoot, "skills", "diagram-design");
}

/** Render the agent definition for installation: every token becomes the skill path. */
export function renderAgent(source, pkgRoot) {
  return source.split(SKILL_DIR_TOKEN).join(diagramSkillDir(pkgRoot));
}

export function install(pkgRoot, agentDir = join(homedir(), ".pi", "agent")) {
  const agentSrc = join(pkgRoot, "agents", "artifact-forger.md");
  const agentDest = join(agentDir, "agents", "artifact-forger.md");
  const templateSrc = join(pkgRoot, "resources", "artifact-forger", "_template.html");
  const templateDest = join(agentDir, "artifact-forger", "_template.html");
  const targets = [
    {
      src: agentSrc,
      dest: agentDest,
      label: "agent definition",
      write: () => {
        mkdirSync(dirname(agentDest), { recursive: true });
        writeFileSync(agentDest, renderAgent(readFileSync(agentSrc, "utf8"), pkgRoot));
      },
    },
    {
      src: templateSrc,
      dest: templateDest,
      label: "canonical template",
      write: () => {
        mkdirSync(dirname(templateDest), { recursive: true });
        copyFileSync(templateSrc, templateDest);
      },
    },
  ];

  // Legacy names from the pre-package setup (pi-elephant-goldfish, 2026-11-20).
  const legacy = [join(agentDir, "agents", "artifact-forge.md"), join(agentDir, "artifact-forge")];

  let failed = false;
  for (const { src, dest, label, write } of targets) {
    if (!existsSync(src)) {
      console.error(`missing package ${label}: ${src}`);
      failed = true;
      continue;
    }
    write();
    console.log(`installed ${label} -> ${dest}`);
  }

  for (const path of legacy) {
    if (existsSync(path)) {
      rmSync(path, { recursive: true, force: true });
      console.log(`removed legacy ${path}`);
    }
  }

  // Sanity: the installed agent must reference the canonical template path and
  // must not carry an unresolved skill-directory token.
  if (existsSync(agentDest)) {
    const installed = readFileSync(agentDest, "utf8");
    if (installed.includes("artifact-forge/_template.html")) {
      console.error("installed agent still references the legacy template path");
      failed = true;
    }
    if (installed.includes(SKILL_DIR_TOKEN)) {
      console.error(`installed agent still contains ${SKILL_DIR_TOKEN}`);
      failed = true;
    }
  }
  return !failed;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  if (!install(pkgRoot)) process.exitCode = 1;
}
