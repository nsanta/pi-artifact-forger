#!/usr/bin/env node
// Forges artifacts from content + the design contract, without anyone reading
// or reproducing the template by hand:
//
//   node scripts/forge.mjs build --project <dir> --spec spec.json --body body.html [--authoring a.js] [--out <path>]
//   node scripts/forge.mjs check <artifact.html>... [--json]
//   node scripts/forge.mjs components
//
// `build` assembles one artifact on the project's artifacts/_template.html
// (bootstrapped from the canonical template when missing, never modified) by
// replacing its content regions with the spec's values; the shared regions are
// copied byte for byte. `check` validates an artifact's structure the way a
// browser parses it. `components` prints the component cheat sheet
// (resources/artifact-forger/COMPONENTS.md) byte for byte. Node built-ins
// only, no network.
//
// The assembler and checker live in scripts/lib/*.mjs and are shared with
// scripts/make-examples.mjs and scripts/build-template.mjs; this file is the
// public facade (the named exports below keep their historical names) and the
// command line. Importing it does no I/O, and the commands run only when the
// file is executed directly.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readText, usageError } from "./lib/util.mjs";
import { COMPONENTS_SHEET } from "./lib/spec.mjs";
import { build } from "./lib/build.mjs";
import { check } from "./lib/check.mjs";

export {
  CHART_TAG,
  MERMAID_TAG,
  START,
  END,
  KIT_START,
  KIT_END,
  escapeText,
  escapeAttr,
  setHeader,
  setDiagrams,
  replaceChart,
  docRegion,
  injectExtraScripts,
  injectAuthoringJs,
  setIdentity,
} from "./lib/assemble.mjs";
export { build } from "./lib/build.mjs";
export { check } from "./lib/check.mjs";

const USAGE = [
  "usage: node scripts/forge.mjs build --project <dir> --spec spec.json --body body.html [--authoring a.js] [--out <path>]",
  "       node scripts/forge.mjs check <artifact.html>... [--json]",
  "       node scripts/forge.mjs components",
].join("\n");

/** @param {string[]} args @param {string[]} allowed @returns {Record<string, string>} */
function parseFlags(args, allowed) {
  /** @type {Record<string, string>} */
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const match = /^--([a-z]+)$/.exec(args[i]);
    if (!match || !allowed.includes(match[1])) throw usageError("unknown argument " + args[i]);
    if (i + 1 >= args.length) throw usageError(match[0] + " needs a value");
    flags[match[1]] = args[++i];
  }
  return flags;
}

function runCheck(args) {
  const unknown = args.find((arg) => arg.startsWith("--") && arg !== "--json");
  if (unknown) throw usageError("unknown argument " + unknown);
  const files = args.filter((arg) => arg !== "--json");
  if (!files.length) throw usageError("check needs at least one artifact path");
  // failures print as `<file>:<line>: <message>` (no line when the rule has none); the rule's key term is always in the message
  const results = files.map((file) => {
    let html;
    try {
      html = readFileSync(file, "utf8");
    } catch {
      throw new Error("cannot read " + file);
    }
    const { contract, failures } = check(html);
    return { file, passed: failures.length === 0, contract, failures };
  });
  if (args.includes("--json")) {
    console.log(
      JSON.stringify(
        results.map((result) => ({
          ...result,
          failures: result.failures.map((failure) => (failure.line === null ? failure.message : failure.line + ": " + failure.message)),
        })),
        null,
        2
      )
    );
  } else {
    for (const result of results) {
      if (result.passed) console.log(result.file + ": ok (contract " + result.contract + ")");
      else for (const failure of result.failures) console.log(result.file + (failure.line === null ? ": " : ":" + failure.line + ": ") + failure.message);
    }
  }
  if (results.some((result) => !result.passed)) process.exitCode = 1;
}

function main(argv) {
  const [command, ...args] = argv;
  if (command === "build") {
    console.log(build(parseFlags(args, ["project", "spec", "body", "authoring", "out"])).lines.join("\n"));
  } else if (command === "check") {
    runCheck(args);
  } else if (command === "components") {
    if (args.length) throw usageError("components takes no arguments");
    // written as read (no trailing newline added): stdout is the file, byte for byte
    process.stdout.write(readText(COMPONENTS_SHEET));
  } else {
    throw usageError(command ? "unknown command " + command : "missing command");
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (error && error.usage) {
      console.error("forge: " + error.message + "\n" + USAGE);
      process.exitCode = 2;
    } else {
      console.error("error: " + (error && error.message ? error.message : error));
      process.exitCode = 1;
    }
  }
}
