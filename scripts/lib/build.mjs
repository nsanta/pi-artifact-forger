// The build orchestrator: validate the spec, bootstrap/staleness-check the
// project template, assemble the artifact and gate the write on `check`.
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { writeFileAtomic } from "./atomic.mjs";
import { check } from "./check.mjs";
import {
  CHART_TAG,
  MERMAID_TAG,
  START,
  END,
  KIT_START,
  KIT_END,
  setHeader,
  docRegion,
  starterRegion,
  setDiagrams,
  injectExtraScripts,
  injectAuthoringJs,
  insertBeforeLast,
  setIdentity,
} from "./assemble.mjs";
import { CANONICAL_TEMPLATE, validateSpec, checkExtraScript, PRINT_MODE_SINCE } from "./spec.mjs";
import { named, count, kebabCase, contractVersion, pin, readContent, readJson, readText, rejectClosingTag, usageError } from "./util.mjs";

/** True when `out` is `template`: the same path, the same file through a symlink or link, or a symlink aimed at it. */
function sameFile(out, template) {
  if (out === template) return true;
  const stat = (path) => {
    try {
      return statSync(path);
    } catch {
      return null;
    }
  };
  const outStat = stat(out);
  const templateStat = stat(template);
  if (outStat && templateStat) return outStat.dev === templateStat.dev && outStat.ino === templateStat.ino;
  try {
    // a symlink to a template that does not exist yet cannot be resolved: read the link itself
    if (lstatSync(out).isSymbolicLink()) return resolve(dirname(out), readlinkSync(out)) === template;
  } catch {
    /* not a symlink: not the template */
  }
  return false;
}

/** The canonical kit block: from `<!-- GENRE:DOCUMENT KIT -->` through the end of its closing marker. */
function kitBlock(html) {
  const start = html.indexOf(KIT_START);
  const end = html.indexOf(KIT_END);
  if (start < 0 || end < start) throw new Error("canonical template: kit markers not found (" + KIT_START + " / " + KIT_END + ")");
  return html.slice(start, end + KIT_END.length);
}

/** Makes a stale document base carry exactly one kit block, the canonical one (the base file itself is never touched). */
function withCanonicalKit(base, canonical) {
  const kit = kitBlock(canonical);
  const start = base.indexOf(KIT_START);
  const end = base.indexOf(KIT_END);
  if (start >= 0 && end > start) {
    if (count(base, KIT_START) !== 1 || count(base, KIT_END) !== 1) throw new Error("project template: kit markers appear more than once");
    return base.slice(0, start) + kit + base.slice(end + KIT_END.length);
  }
  if (start >= 0 || end >= 0) throw new Error("project template: kit markers unpaired (" + KIT_START + " / " + KIT_END + ")");
  const body = base.lastIndexOf("</body>");
  if (body < 0) throw new Error("</body> not found (canonical kit insertion)");
  return base.slice(0, body) + "\n" + kit + "\n" + base.slice(body);
}

/**
 * Builds one artifact from the CLI's inputs: `project` only locates
 * <project>/artifacts/_template.html (bootstrapped when missing) and the
 * default output directory; `spec`, `body`, `authoring` and `out` are paths
 * resolved against the current directory. Returns { out, lines }: the written
 * path and the report lines (plain text, never HTML). Throws on any invalid
 * input, before anything is written.
 * @param {{ project?: string, spec?: string, body?: string, authoring?: string, out?: string }} [options]
 */
export function build({ project = process.cwd(), spec: specPath, body: bodyPath, authoring: authoringPath, out: outPath } = {}) {
  if (!specPath) throw usageError("--spec is required");
  const spec = validateSpec(readJson(specPath));
  const replaceStarter = spec.replaceStarter ?? spec.genre !== "dashboard";
  if (replaceStarter && !bodyPath) throw usageError("--body is required when the starter is replaced (replaceStarter)");
  const body = bodyPath ? readContent(bodyPath, "body") : null;
  const authoring = authoringPath ? readContent(authoringPath, "authoring JS") : null;
  const diagrams = spec.diagrams ?? {};
  const extraScripts = spec.extraScripts ?? [];

  /* build-time rejections — before anything is written */
  if (authoring !== null) rejectClosingTag(authoring, "authoring JS");
  for (const [id, source] of Object.entries(diagrams)) {
    rejectClosingTag(source, "diagrams." + id);
    if (/`/.test(source) || source.includes("${")) throw new Error('diagrams.' + id + ': a backtick or "${" would break the MERMAID_DIAGRAMS template literal');
  }
  extraScripts.forEach(checkExtraScript);

  /* output path: never the project template, nor the canonical one */
  const projectDir = resolve(project);
  const projectTemplate = join(projectDir, "artifacts", "_template.html");
  const out = resolve(outPath ?? join(projectDir, "artifacts", kebabCase(spec.title) + ".html"));
  if (sameFile(out, projectTemplate)) throw new Error("--out would overwrite the project template (" + projectTemplate + ")");
  if (sameFile(out, CANONICAL_TEMPLATE)) throw new Error("--out would overwrite the canonical template (" + CANONICAL_TEMPLATE + ")");

  /* template: bootstrap, then staleness */
  let bootstrapped = false;
  if (!existsSync(projectTemplate)) {
    mkdirSync(dirname(projectTemplate), { recursive: true });
    writeFileAtomic(projectTemplate, readFileSync(CANONICAL_TEMPLATE));
    bootstrapped = true;
  }
  let base = readText(projectTemplate);
  const version = contractVersion(base);
  if (version === null) throw new Error("project template has no contract:artifact-forger marker (" + projectTemplate + ")");
  const canonical = readText(CANONICAL_TEMPLATE);
  const canonicalVersion = contractVersion(canonical);
  const stale = version < canonicalVersion;
  const warnings = [];
  const warn = stale ? (message) => warnings.push(message) : undefined;

  /* assembly — same steps and order as make-examples.mjs, so the bytes stay compatible */
  if (stale && spec.genre !== "dashboard") base = withCanonicalKit(base, canonical);
  // CDN stripping is detected over the content that stays: the body, or the starter when it is kept
  const starterStart = base.indexOf(START);
  const starterEnd = base.indexOf(END);
  const kept = body ?? (starterStart >= 0 && starterEnd > starterStart ? base.slice(starterStart, starterEnd) : "");
  const uses = {
    chart: /<canvas/i.test(kept),
    mermaid: /\bdiagram-stage\b/.test(kept) || Object.keys(diagrams).length > 0,
  };
  const keep = { chart: spec.strip?.chart ?? uses.chart, mermaid: spec.strip?.mermaid ?? uses.mermaid };
  if (!keep.chart) base = base.replace(CHART_TAG, "");
  if (!keep.mermaid) base = base.replace(MERMAID_TAG, "");
  let html = setHeader(base, spec);
  // the content steps key on the input being given, never on its content being truthy
  if (body !== null) html = replaceStarter ? docRegion(html, body) : starterRegion(html, body);
  if (Object.keys(diagrams).length) html = setDiagrams(html, diagrams);
  if (extraScripts.length) html = injectExtraScripts(html, extraScripts);
  if (authoring !== null) {
    html = html.includes(KIT_START)
      ? injectAuthoringJs(html, authoring)
      : insertBeforeLast(html, "</body>", "<script>\n" + authoring.trim() + "\n</script>\n", "authoring JS goes right before it");
  }
  const presets = spec.html ?? {};
  const identity = { ...spec.identity, page: presets.page, breaks: presets.breaks, print: presets.print, printMode: presets.printMode };
  html = setIdentity(html, identity, { label: "spec.identity", warn });

  // the artifact must pass the same structural rules `forge check` applies, before anything is written
  const verdict = check(html);
  if (verdict.failures.length) {
    const detail = verdict.failures.map((failure) => (failure.line === null ? failure.message : failure.line + ": " + failure.message));
    const shown = detail.slice(0, 5).join("; ") + (detail.length > 5 ? "; …" : "");
    throw new Error("built artifact fails forge check (" + detail.length + " failure" + (detail.length === 1 ? "" : "s") + "): " + shown);
  }

  mkdirSync(dirname(out), { recursive: true });
  writeFileAtomic(out, html, "utf8");
  const lines = [
    "wrote " + out + " (" + Buffer.byteLength(html, "utf8") + " bytes)",
    "contract:artifact-forger v" + version,
    pin(CHART_TAG) + " " + (keep.chart ? "kept" : "stripped") + " · " + pin(MERMAID_TAG) + " " + (keep.mermaid ? "kept" : "stripped") +
      " · " + (/npm\/(lucide@\d[\w.]*)\//.exec(base)?.[1] ?? "lucide") + " kept",
  ];
  if (bootstrapped) lines.push("bootstrapped " + projectTemplate + " (contract:artifact-forger v" + canonicalVersion + ")");
  if (stale) {
    const notice = "stale template v" + version + " (canonical v" + canonicalVersion + ")";
    lines.push(version < PRINT_MODE_SINCE ? notice + " · prints with the old print mode" : notice);
  }
  for (const message of warnings) lines.push("warning: " + message);
  return { out, lines };
}

export { named };
