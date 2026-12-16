#!/usr/bin/env node
// Installs the artifact-forger agent and canonical template into the user's
// Pi agent directory (~/.pi/agent). Idempotent; safe to re-run after editing
// the package sources. With --check it only reports whether the installed
// copies match the package (ok, stale or missing per file) and writes nothing.
//
// The agent definition may contain the placeholders __DIAGRAM_SKILL_DIR__ and
// __PACKAGE_DIR__; the installed copy gets absolute paths that differ per
// install mode (npm, git, local path): the bundled diagram-design skill and
// the package root (scripts/export_pdf.py lives there).
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileAtomic } from "./lib/atomic.mjs";

export const SKILL_DIR_TOKEN = "__DIAGRAM_SKILL_DIR__";
export const PACKAGE_DIR_TOKEN = "__PACKAGE_DIR__";

/** Resolve the diagram-design skill directory inside the package root. */
export function diagramSkillDir(pkgRoot) {
  return join(pkgRoot, "skills", "diagram-design");
}

/** Render the agent definition for installation: every token becomes its absolute path. */
export function renderAgent(source, pkgRoot) {
  return source.split(SKILL_DIR_TOKEN).join(diagramSkillDir(pkgRoot)).split(PACKAGE_DIR_TOKEN).join(resolve(pkgRoot));
}

/**
 * The two files the installer maintains, in the order it handles them: each
 * has a source in the package, a destination under the agent directory, the
 * exact bytes the install writes (`reference`) and the write itself.
 */
function targets(pkgRoot, agentDir) {
  const agentSrc = join(pkgRoot, "agents", "artifact-forger.md");
  const agentDest = join(agentDir, "agents", "artifact-forger.md");
  const templateSrc = join(pkgRoot, "resources", "artifact-forger", "_template.html");
  const templateDest = join(agentDir, "artifact-forger", "_template.html");
  return [
    {
      src: agentSrc,
      dest: agentDest,
      label: "agent definition",
      // the installed copy never equals the raw source (its tokens are rendered
      // to absolute paths): the reference is the text `write` puts there, as UTF-8
      reference: () => Buffer.from(renderAgent(readFileSync(agentSrc, "utf8"), pkgRoot), "utf8"),
      write: () => {
        mkdirSync(dirname(agentDest), { recursive: true });
        writeFileAtomic(agentDest, renderAgent(readFileSync(agentSrc, "utf8"), pkgRoot), "utf8");
      },
    },
    {
      src: templateSrc,
      dest: templateDest,
      label: "canonical template",
      reference: () => readFileSync(templateSrc),
      write: () => {
        mkdirSync(dirname(templateDest), { recursive: true });
        writeFileAtomic(templateDest, readFileSync(templateSrc));
      },
    },
  ];
}

export function install(pkgRoot, agentDir = join(homedir(), ".pi", "agent")) {
  const files = targets(pkgRoot, agentDir);
  const agentDest = files[0].dest; // the sanity check below reads the installed agent

  // Legacy names from the pre-package setup (pi-elephant-goldfish, 2026-11-20).
  const legacy = [join(agentDir, "agents", "artifact-forge.md"), join(agentDir, "artifact-forge")];

  let failed = false;
  for (const { src, dest, label, write } of files) {
    if (!existsSync(src)) {
      console.error(`missing package ${label}: ${src}`);
      failed = true;
      continue;
    }
    let link = false;
    try {
      link = lstatSync(dest).isSymbolicLink();
    } catch {
      /* nothing there yet */
    }
    if (link) {
      // never follow a symlink: writing through one could overwrite its target outside the agent dir
      console.error(`refusing to write through symlink: ${dest}`);
      failed = true;
      continue;
    }
    write();
    console.log(`installed ${label} -> ${dest}`);
  }

  for (const path of legacy) {
    if (!existsSync(path)) continue;
    let link = false;
    try {
      link = lstatSync(path).isSymbolicLink();
    } catch {
      /* raced away */
    }
    if (link) unlinkSync(path);
    else rmSync(path, { recursive: true, force: true });
    console.log(`removed legacy ${path}`);
  }

  // Sanity: the installed agent must reference the canonical template path and
  // must not carry an unresolved skill-directory or package-directory token.
  if (existsSync(agentDest)) {
    const installed = readFileSync(agentDest, "utf8");
    if (installed.includes("artifact-forge/_template.html")) {
      console.error("installed agent still references the legacy template path");
      failed = true;
    }
    for (const token of [SKILL_DIR_TOKEN, PACKAGE_DIR_TOKEN]) {
      if (installed.includes(token)) {
        console.error(`installed agent still contains ${token}`);
        failed = true;
      }
    }
  }
  return !failed;
}

/**
 * Read-only counterpart of install(): each installed file is compared byte
 * for byte with what the install would write now. Prints one line per target,
 * `<status> <label>: <dest>` — ok, stale (something is there and differs) or
 * missing — and returns true only when both are ok. Creates, modifies and
 * deletes nothing.
 */
export function check(pkgRoot, agentDir = join(homedir(), ".pi", "agent")) {
  let current = true;
  for (const { src, dest, label, reference } of targets(pkgRoot, agentDir)) {
    if (!existsSync(src)) {
      console.error(`missing package ${label}: ${src}`);
      current = false;
      continue;
    }
    let status = "missing";
    if (existsSync(dest)) {
      // something is at the path: ok only when it reads as a file holding the
      // install's exact bytes — a directory in its place reads stale
      let bytes;
      try {
        bytes = readFileSync(dest);
      } catch {
        // a directory, or a file that will not read: not the install's bytes
      }
      status = bytes?.equals(reference()) ? "ok" : "stale";
    }
    console.log(`${status} ${label}: ${dest}`);
    if (status !== "ok") current = false;
  }
  return current;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const ok = process.argv.includes("--check") ? check(pkgRoot) : install(pkgRoot);
  if (!ok) process.exitCode = 1;
}
