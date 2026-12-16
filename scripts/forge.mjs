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
// The assembler pieces are shared with scripts/make-examples.mjs, which
// imports them; importing this module does no I/O, and the commands run only
// when the file is executed directly (same split as scripts/install-agent.mjs).
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/* ------------------------------------------------------------------ */
/* Shared assembler (also used by scripts/make-examples.mjs)           */
/* ------------------------------------------------------------------ */

export const CHART_TAG =
  '  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js" integrity="sha384-vsrfeLOOY6KuIYKDlmVH5UiBmgIdB1oEf7p01YgWHuqmOHfZr374+odEv96n9tNC" crossorigin="anonymous"></script>\n';
export const MERMAID_TAG =
  '  <script src="https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js" integrity="sha384-rbtjAdnIQE/aQJGEgXrVUlMibdfTSa4PQju4HDhN3sR2PmaKFzhEafuePsl9H/9I" crossorigin="anonymous"></script>\n';
export const START = "<!-- GENRE:DASHBOARD STARTER -->";
export const END = "<!-- /GENRE:DASHBOARD STARTER -->";
export const KIT_START = "<!-- GENRE:DOCUMENT KIT -->";
export const KIT_END = "<!-- /GENRE:DOCUMENT KIT -->";

const HEADER_TITLE = "<title>Artifact Template</title>";
const HEADER_H1 = "Artifact Title";
const HEADER_BADGE = />\s*Template\s*</;
const HEADER_SUBTITLE = "Concise subtitle, scope, or date";
const IDENTITY_PLACEHOLDER =
  '  <meta name="artifact-version" content="" />\n' +
  '  <meta name="artifact-date" content="" />\n' +
  '  <meta name="artifact-status" content="" />\n' +
  '  <meta name="artifact-source" content="" />';
const HTML_OPEN = '<html lang="en"';

const named = (label) => (label ? label + ": " : "");

// Spec values are data, never markup: a title, badge, subtitle or identity value
// that holds `<`, `>`, `&` or a quote must not become markup or break out of an
// attribute when it is spliced into the artifact.
export const escapeText = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const escapeAttr = (value) => escapeText(value).replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Every value these functions insert goes in through a function replacer, so
// it stays literal: `$&`, `$'`, `$1` in a title or a diagram source are never
// read as a replacement pattern.

export function setHeader(out, { title, badge, subtitle }) {
  // <title> is the running print title and the PDF Title — set it with the h1
  for (const [pattern, region] of [
    [HEADER_TITLE, "<title>"],
    [HEADER_H1, "the <h1> title"],
    [HEADER_BADGE, "the badge"],
    [HEADER_SUBTITLE, "the subtitle"],
  ]) {
    if (!(typeof pattern === "string" ? out.includes(pattern) : pattern.test(out))) throw new Error("header placeholder not found: " + region);
  }
  return out
    .replace(HEADER_TITLE, () => "<title>" + escapeText(title) + "</title>")
    .replace(HEADER_H1, () => escapeText(title))
    .replace(HEADER_BADGE, () => ">" + escapeText(badge) + "<")
    .replace(HEADER_SUBTITLE, () => escapeText(subtitle));
}

// A diagram id becomes a key of the MERMAID_DIAGRAMS object literal, so it must be a
// JS identifier; setDiagrams quotes any other id (direct callers) so the literal still parses
const JS_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function setDiagrams(out, diagrams) {
  const dedent = (src) => {
    const lines = src.replace(/^\n+/, "").replace(/\s+$/, "").split("\n");
    const base = lines[0].match(/^ */)[0].length;
    return lines.map((l) => l.slice(base)).join("\n");
  };
  const re = /const MERMAID_DIAGRAMS = \{[\s\S]*?\n    \};/;
  const entries = Object.entries(diagrams)
    .map(([id, src]) => "      " + (JS_IDENTIFIER.test(id) ? id : JSON.stringify(id)) + ": `\n" + dedent(src) + "\n      `")
    .join(",\n");
  if (!re.test(out)) throw new Error("MERMAID_DIAGRAMS block not found");
  return out.replace(re, () => "const MERMAID_DIAGRAMS = {\n" + entries + "\n    };");
}

export function replaceChart(out, { type, labels, datasets }) {
  const re = /type: 'bar',\n(\s*)data: \{\n\s*labels: \[[^\]]*\],\n\s*datasets: \[[\s\S]*?\]\n\s*\},/;
  if (!re.test(out)) throw new Error("initCharts data block not found");
  const replacement =
    "type: '" + type + "',\n" +
    "$1data: {\n" +
    "$1  labels: [" + labels.join(", ") + "],\n" +
    "$1  datasets: [\n" +
    datasets.map((d) => "$1    { " + d + " }").join(",\n") + "\n" +
    "$1  ]\n" +
    "$1},";
  return out.replace(re, replacement);
}

function locateStarter(out) {
  const start = out.indexOf(START);
  const end = out.indexOf(END);
  if (start < 0) throw new Error("starter marker not found: " + START);
  if (end < start) throw new Error("starter marker not found: " + END);
  return { start, end };
}

/** Replaces the whole starter region (both markers removed) with the trimmed body. */
export function docRegion(out, body) {
  const { start, end } = locateStarter(out);
  return out.slice(0, start) + body.trim() + "\n" + out.slice(end + END.length);
}

/** Keeps the starter markers and swaps their content for the trimmed body (the dashboard layout). */
function starterRegion(out, body) {
  const { start, end } = locateStarter(out);
  return out.slice(0, start + START.length) + "\n" + body.trim() + "\n  " + out.slice(end);
}

export function injectExtraScripts(out, tags, label) {
  if (!out.includes("</head>")) throw new Error(named(label) + "</head> not found (extra scripts go right before it)");
  return out.replace("</head>", () => tags.join("\n") + "\n</head>");
}

export function injectAuthoringJs(out, js, label) {
  if (!out.includes(KIT_START)) throw new Error(named(label) + KIT_START + " marker not found (authoring JS goes right before it)");
  return out.replace(KIT_START, () => "<script>\n" + js.trim() + "\n</script>\n  " + KIT_START);
}

/**
 * Fills the identity meta placeholders and the <html> print presets from `id`
 * ({ version, date, status, source, page, breaks, print, printMode }) and,
 * when `cover` is given, inserts it as the first child of `.doc`. The
 * placeholders and the <html> target are metadata regions: with a `warn`
 * callback (build on a stale base) a missing one is reported and skipped,
 * otherwise it throws.
 */
export function setIdentity(out, id, { label, cover, warn } = {}) {
  if (!id) return out;
  const metas = [
    id.version ? '<meta name="artifact-version" content="' + escapeAttr(id.version) + '" />' : '',
    '<meta name="artifact-date" content="' + escapeAttr(id.date) + '" />',
    id.status ? '<meta name="artifact-status" content="' + escapeAttr(id.status) + '" />' : '',
    id.source ? '<meta name="artifact-source" content="' + escapeAttr(id.source) + '" />' : '',
  ].filter(Boolean).join("\n  ");
  if (!out.includes(IDENTITY_PLACEHOLDER)) {
    if (!warn) throw new Error(named(label) + "identity meta placeholders not found");
    warn("identity meta placeholders not found — identity metas skipped");
  } else {
    out = out.replace(IDENTITY_PLACEHOLDER, () => "  " + metas);
  }
  let htmlAttrs = "";
  if (id.page) htmlAttrs += ' data-page="' + escapeAttr(id.page) + '"';
  if (id.breaks) htmlAttrs += ' data-breaks="' + escapeAttr(id.breaks) + '"';
  if (id.print) htmlAttrs += ' data-print="' + escapeAttr(id.print) + '"';
  if (id.printMode) htmlAttrs += ' data-print-mode="' + escapeAttr(id.printMode) + '"';
  if (htmlAttrs) {
    if (!out.includes(HTML_OPEN)) {
      if (!warn) throw new Error(named(label) + '<html lang="en" not found (print presets)');
      warn('<html lang="en" not found — print presets skipped');
    } else {
      out = out.replace(HTML_OPEN, () => HTML_OPEN + htmlAttrs);
    }
  }
  if (cover) {
    // the cover is markup by contract (the caller's HTML), unlike the spec's text fields
    if (!out.includes('<div class="doc">')) throw new Error(named(label) + "no .doc container for the cover");
    out = out.replace('<div class="doc">', () => '<div class="doc">\n' + cover);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* build                                                               */
/* ------------------------------------------------------------------ */

const CANONICAL_TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "resources/artifact-forger/_template.html");
const COMPONENTS_SHEET = resolve(dirname(fileURLToPath(import.meta.url)), "..", "resources/artifact-forger/COMPONENTS.md");
const GENRES = ["dashboard", "report", "tech-spec", "product-spec", "manual", "decision", "roadmap", "simulation"];
const HTML_PRESETS = {
  page: ["letter", "a3", "a4-landscape", "a3-landscape"],
  breaks: ["h2"],
  print: ["brand", "economy"],
  printMode: ["as-is"],
};
const STRIP_KEYS = ["chart", "mermaid"];
// PRINT-MODE arrived with contract v4: a stale copy from before it prints the old way, a later one as a document
const PRINT_MODE_SINCE = 4;
const LUCIDE_REASON =
  "strip.lucide is rejected: the template's applyTheme() calls lucide.createIcons() unguarded " +
  "and the sticky header uses Lucide icons, so stripping Lucide breaks boot";

const kebabCase = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const contractVersion = (html) => {
  const version = /contract:artifact-forger v(\d+)/.exec(html);
  return version ? Number(version[1]) : null;
};
const count = (html, needle) => html.split(needle).length - 1;
const pin = (tag) => /npm\/[^"]*?([\w.-]+@\d[\w.]*)\//.exec(tag)[1];

function validateSpec(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) throw new Error("spec: must be a JSON object");
  for (const key of ["genre", "title", "badge", "subtitle"]) {
    if (typeof spec[key] !== "string" || !spec[key].trim()) throw new Error("spec." + key + ": required, a non-empty string");
  }
  if (!GENRES.includes(spec.genre)) throw new Error('spec.genre: unknown genre "' + spec.genre + '" — allowed: ' + GENRES.join(", "));
  const id = spec.identity;
  if (!id || typeof id !== "object" || Array.isArray(id)) throw new Error("spec.identity: required, an object with date");
  if (typeof id.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(id.date)) throw new Error('spec.identity.date: required as YYYY-MM-DD (got ' + JSON.stringify(id.date) + ')');
  for (const key of ["version", "status", "source"]) {
    if (id[key] !== undefined && (typeof id[key] !== "string" || !id[key])) throw new Error("spec.identity." + key + ": optional, a non-empty string");
  }
  const html = spec.html ?? {};
  if (typeof html !== "object" || Array.isArray(html)) throw new Error("spec.html: must be an object");
  for (const key of Object.keys(HTML_PRESETS)) {
    if (html[key] === undefined) continue;
    if (!HTML_PRESETS[key].includes(html[key])) {
      throw new Error("spec.html." + key + ": unknown value " + JSON.stringify(html[key]) + " — allowed: " + HTML_PRESETS[key].join(", "));
    }
  }
  const strip = spec.strip ?? {};
  if (typeof strip !== "object" || Array.isArray(strip)) throw new Error("spec.strip: must be an object");
  for (const [key, value] of Object.entries(strip)) {
    if (key === "lucide") throw new Error("spec." + LUCIDE_REASON);
    if (!STRIP_KEYS.includes(key)) throw new Error("spec.strip." + key + ": unknown key — allowed: " + STRIP_KEYS.join(", "));
    if (typeof value !== "boolean") throw new Error("spec.strip." + key + ": must be a boolean");
  }
  if (spec.replaceStarter !== undefined && typeof spec.replaceStarter !== "boolean") throw new Error("spec.replaceStarter: must be a boolean");
  const diagrams = spec.diagrams ?? {};
  if (typeof diagrams !== "object" || Array.isArray(diagrams)) throw new Error("spec.diagrams: must be an object of {id: mermaid source}");
  for (const [key, value] of Object.entries(diagrams)) {
    // an unquoted key such as `review-process:` is a syntax error that kills the whole shared script, and check does not parse JS
    if (!JS_IDENTIFIER.test(key)) throw new Error("spec.diagrams." + key + ": the id must be a JS identifier (letters, digits, _, starting with a letter or _), it becomes a key of MERMAID_DIAGRAMS — e.g. reviewProcess");
    if (typeof value !== "string" || !value.trim()) throw new Error("spec.diagrams." + key + ": a non-empty mermaid source");
  }
  if (spec.extraScripts !== undefined && (!Array.isArray(spec.extraScripts) || spec.extraScripts.some((t) => typeof t !== "string"))) {
    throw new Error('spec.extraScripts: must be an array of <script src="https://…"></script> tags');
  }
  return spec;
}

function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new Error("cannot read " + path);
  }
}

/** A file whose content becomes part of the artifact (body, authoring JS): readable and not empty. */
function readContent(path, what) {
  const text = readText(path);
  if (!text.trim()) throw new Error(path + ": empty " + what);
  return text;
}

function readJson(path) {
  const text = readText(path);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(path + ": invalid JSON (" + error.message + ")");
  }
}

function rejectClosingTag(text, label) {
  if (/<\/script/i.test(text)) throw new Error(label + ': "</script" would end the inline script early');
}

const EXTRA_SCRIPT_ATTRS = new Set(["src", "integrity", "crossorigin"]);
const SRI_HASH = /^sha(?:256|384|512)-[A-Za-z0-9+/]+=*$/;

function checkExtraScript(entry, index) {
  const label = "extraScripts[" + index + "]";
  const reject = (reason) => {
    throw new Error(label + ": " + reason + " — " + entry);
  };
  if (/@latest/i.test(entry)) reject("@latest is not a pinned build");
  const tag = /^<script\b([^>]*)>([\s\S]*)<\/script>$/.exec(entry);
  if (!tag) reject('not a <script src="https://…"></script> tag');
  if (tag[2].trim()) reject("inline code is not allowed (tag with a body)");
  const attrs = tag[1].trim();
  if (!attrs) reject("missing src (no other attributes are allowed)");
  // only src, plus the optional SRI pair integrity + crossorigin, in any order
  const parsed = {};
  const rest = attrs.replace(/([a-z-]+)="([^"]*)"/g, (_, name, value) => {
    parsed[name] = value;
    return "";
  }).trim();
  if (rest) reject("unexpected attributes (only src, integrity and crossorigin are allowed): " + attrs);
  for (const name of Object.keys(parsed)) {
    if (!EXTRA_SCRIPT_ATTRS.has(name)) reject("unexpected attributes (only src, integrity and crossorigin are allowed): " + name);
  }
  const src = parsed.src;
  if (src === undefined) reject("missing src (no other attributes are allowed)");
  if (/^http:\/\//i.test(src)) reject("http:// is not allowed — use https");
  if (!/^https:\/\//.test(src)) reject("src must be an https:// URL with a pinned version");
  if (!/@\d/.test(src)) reject("unversioned URL — pin a version (@N.N.N)");
  if (parsed.integrity !== undefined && !SRI_HASH.test(parsed.integrity)) reject('integrity must be an SRI hash ("sha384-…")');
  if (parsed.crossorigin !== undefined && parsed.crossorigin !== "anonymous") reject('crossorigin must be "anonymous" (CDNs do not set credentials)');
  if (parsed.integrity !== undefined && parsed.crossorigin !== "anonymous") reject('integrity requires crossorigin="anonymous" (SRI needs a CORS response)');
}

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

const USAGE = [
  "usage: node scripts/forge.mjs build --project <dir> --spec spec.json --body body.html [--authoring a.js] [--out <path>]",
  "       node scripts/forge.mjs check <artifact.html>... [--json]",
  "       node scripts/forge.mjs components",
].join("\n");

const usageError = (reason) => Object.assign(new Error(reason), { usage: true });

/**
 * Builds one artifact from the CLI's inputs: `project` only locates
 * <project>/artifacts/_template.html (bootstrapped when missing) and the
 * default output directory; `spec`, `body`, `authoring` and `out` are paths
 * resolved against the current directory. Returns { out, lines }: the written
 * path and the report lines (plain text, never HTML). Throws on any invalid
 * input, before anything is written.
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
    writeFileSync(projectTemplate, readFileSync(CANONICAL_TEMPLATE));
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
  writeFileSync(out, html, "utf8");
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

function insertBeforeLast(out, needle, text, reason) {
  const at = out.lastIndexOf(needle);
  if (at < 0) throw new Error(needle + " not found (" + reason + ")");
  return out.slice(0, at) + text + out.slice(at);
}

/* ------------------------------------------------------------------ */
/* check                                                               */
/* ------------------------------------------------------------------ */

const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes"]);
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const HEADING = /^h[1-6]$/;
const TABLE_SECTIONS = ["tbody", "thead", "tfoot"];
// start tags that close an open <p>, and the scope boundaries used to find the
// element a start tag implicitly closes (HTML §13.2.6.4, "in body")
const CLOSES_P = new Set([
  "address", "article", "aside", "blockquote", "center", "details", "dialog", "dir", "div", "dl", "dt", "dd", "li", "fieldset", "figcaption",
  "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "listing", "main", "menu", "nav", "ol", "p",
  "plaintext", "pre", "section", "summary", "table", "ul", "xmp",
]);
const BUTTON_SCOPE = new Set(["applet", "caption", "html", "table", "td", "th", "marquee", "object", "template", "button", "select"]);
const LIST_SCOPE = new Set([...BUTTON_SCOPE, "ol", "ul"]);
const TABLE_SCOPE = new Set(["html", "table", "template"]);
const IMPLIED_END = new Set(["dd", "dt", "li", "optgroup", "option", "p", "rb", "rp", "rt", "rtc"]);

/**
 * Tokenizes HTML the way a browser does into a tree: comments; raw-text
 * elements (script/style bodies kept verbatim); elements with tag name, class
 * tokens, nesting and text nodes. Omitted end tags (`</p>`, `</li>`, `</td>`,
 * `</tr>`, …) are implied the way the HTML parser implies them, so they do
 * not change a verdict.
 */
function parseHtml(html) {
  const lineStarts = [0];
  for (let i = 0; i < html.length; i++) if (html[i] === "\n") lineStarts.push(i + 1);
  const lineAt = (offset) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const root = { tag: "#root", attrs: {}, children: [], parent: null };
  const stack = [root];
  const elements = [];
  const comments = [];
  const orphanEnds = [];
  const current = () => stack[stack.length - 1];
  const attach = (node) => {
    node.parent = current();
    current().children.push(node);
  };
  const popThrough = (element) => {
    while (stack.length > 1) {
      if (stack.pop() === element) return;
    }
  };
  const inScope = (names, boundary) => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (names.includes(stack[i].tag)) return stack[i];
      if (boundary.has(stack[i].tag)) return null;
    }
    return null;
  };
  // closes the elements whose end tags may be omitted, then `element` itself
  const closeImplied = (element) => {
    while (stack.length > 1 && IMPLIED_END.has(current().tag) && current() !== element) stack.pop();
    popThrough(element);
  };

  const TAG_NAME = /[a-zA-Z][^\s/>]*/y;
  const WS = /\s*/y;
  const ATTR_NAME = /[^\s=/>]+/y;
  const EQ = /\s*=\s*/y;
  const UNQUOTED = /[^\s>]*/y;
  const at = (re, index) => {
    re.lastIndex = index;
    return re.exec(html);
  };
  const skipPast = (from, needle) => {
    const found = html.indexOf(needle, from);
    return found < 0 ? html.length : found + needle.length;
  };
  const rawTextEnd = (tag, from) => {
    const re = new RegExp("</" + tag + "(?=[\\s/>])", "gi");
    re.lastIndex = from;
    return re.exec(html);
  };

  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      attach({ text: html.slice(i), start: i });
      break;
    }
    if (lt > i) attach({ text: html.slice(i, lt), start: i });
    const next = html[lt + 1];
    if (next === "!" || next === "?") {
      // comment (including the abruptly closed `<!-->` / `<!--->` forms), doctype or bogus comment: never text
      const end = !html.startsWith("<!--", lt)
        ? skipPast(lt, ">")
        : html[lt + 4] === ">"
          ? lt + 5
          : html.startsWith("->", lt + 4)
            ? lt + 6
            : skipPast(lt + 4, "-->");
      comments.push({ start: lt, end, line: lineAt(lt), raw: html.slice(lt, end) });
      i = end;
      continue;
    }
    const closing = next === "/";
    const name = at(TAG_NAME, lt + (closing ? 2 : 1));
    if (!name) {
      if (closing) {
        // "</" followed by anything but a letter is a bogus comment
        const end = skipPast(lt, ">");
        comments.push({ start: lt, end, line: lineAt(lt), raw: html.slice(lt, end) });
        i = end;
      } else {
        attach({ text: "<", start: lt });
        i = lt + 1;
      }
      continue;
    }
    const tag = name[0].toLowerCase();
    const line = lineAt(lt);
    let j = TAG_NAME.lastIndex;
    if (closing) {
      i = skipPast(j, ">");
      const open = stack.findLast((element) => element.tag === tag);
      if (open) popThrough(open);
      else if (tag === "script" || tag === "style") orphanEnds.push({ tag, line });
      continue;
    }
    const attrs = {};
    let slash = false;
    while (j < html.length) {
      j += at(WS, j)[0].length;
      const ch = html[j];
      if (ch === ">") {
        j++;
        break;
      }
      if (ch === "/") {
        if (html[j + 1] === ">") {
          slash = true;
          j += 2;
          break;
        }
        j++;
        continue;
      }
      const attr = at(ATTR_NAME, j);
      if (!attr) {
        j++;
        continue;
      }
      const attrName = attr[0].toLowerCase();
      j += attr[0].length;
      let value = "";
      const eq = at(EQ, j);
      if (eq) {
        j += eq[0].length;
        const quote = html[j];
        if (quote === '"' || quote === "'") {
          const end = html.indexOf(quote, j + 1);
          value = html.slice(j + 1, end < 0 ? html.length : end);
          j = end < 0 ? html.length : end + 1;
        } else {
          value = at(UNQUOTED, j)[0];
          j += value.length;
        }
      }
      if (!(attrName in attrs)) attrs[attrName] = value;
    }
    i = j;
    // `/>` self-closes only in foreign content (svg / math); on an HTML element a browser ignores the slash
    const selfClosing = slash && (tag === "svg" || tag === "math" || stack.some((element) => element.tag === "svg" || element.tag === "math"));
    const element = { tag, attrs, classes: (attrs.class ?? "").split(/\s+/).filter(Boolean), children: [], line };
    if (RAW_TEXT.has(tag)) {
      // the body runs verbatim to the first fitting end tag — or to EOF when the element is never closed
      const end = rawTextEnd(tag, j);
      attach(element);
      elements.push(element);
      element.body = html.slice(j, end ? end.index : html.length);
      element.bodyStart = j;
      element.unclosed = !end;
      i = end ? skipPast(end.index, ">") : html.length;
      continue;
    }
    if (VOID.has(tag) || selfClosing) {
      attach(element);
      elements.push(element);
      continue;
    }
    // omitted end tags are implied before the new element is placed, as the HTML parser does
    if (CLOSES_P.has(tag)) {
      const p = inScope(["p"], BUTTON_SCOPE);
      if (p) popThrough(p);
    }
    if (tag === "li" || tag === "dd" || tag === "dt") {
      const open = inScope([tag], tag === "li" ? LIST_SCOPE : BUTTON_SCOPE);
      if (open) closeImplied(open);
    } else if (tag === "td" || tag === "th") {
      const open = inScope(["td", "th"], TABLE_SCOPE);
      if (open) closeImplied(open);
    } else if (tag === "tr" || TABLE_SECTIONS.includes(tag)) {
      const open = inScope(tag === "tr" ? ["tr"] : TABLE_SECTIONS, TABLE_SCOPE);
      if (open) closeImplied(open);
    } else if (tag === "option") {
      if (current().tag === "option") stack.pop();
    } else if (tag === "optgroup") {
      while (stack.length > 1 && IMPLIED_END.has(current().tag) && current().tag !== "optgroup") stack.pop();
      if (current().tag === "option") stack.pop();
      if (current().tag === "optgroup") stack.pop();
    } else if (HEADING.test(tag)) {
      if (HEADING.test(current().tag)) stack.pop();
    } else if (tag === "button") {
      const open = inScope(["button"], BUTTON_SCOPE);
      if (open) closeImplied(open);
    }
    attach(element);
    elements.push(element);
    stack.push(element);
  }

  const texts = [];
  const walk = (node) => {
    for (const child of node.children) {
      if (child.tag) walk(child);
      else texts.push({ ...child, end: child.start + child.text.length, el: node });
    }
  };
  walk(root);
  return { elements, comments, texts, orphanEnds, lineAt };
}

const inside = (element, tags) => {
  for (let node = element; node; node = node.parent) if (tags.includes(node.tag)) return true;
  return false;
};
const textOf = (node) => node.children.map((child) => (child.tag ? textOf(child) : child.text)).join("");
const descendants = (node, tag, found = []) => {
  for (const child of node.children) {
    if (!child.tag) continue;
    if (child.tag === tag) found.push(child);
    descendants(child, tag, found);
  }
  return found;
};
const snippet = (html, offset) => {
  const to = html.indexOf("\n", offset);
  const line = html.slice(html.lastIndexOf("\n", offset) + 1, to < 0 ? html.length : to).trim();
  return line.length > 100 ? line.slice(0, 97) + "…" : line;
};

// written split so this file never carries a call-looking literal
const FETCH_CALL = "fetch" + "(";
const DYNAMIC_IMPORT = "import" + "(";
const MARKERS = new Map([
  [START, ["starter", START, END]],
  [END, ["starter", START, END]],
  [KIT_START, ["kit", KIT_START, KIT_END]],
  [KIT_END, ["kit", KIT_START, KIT_END]],
]);
const ESM_MESSAGE = {
  fetch: FETCH_CALL + " is not allowed in inline JS — artifacts work over file:// and never call the network",
  dynamicImport: DYNAMIC_IMPORT + " (dynamic import) is not allowed in inline JS — no ESM in artifacts",
  module: '<script type="module">: ESM import/export is not allowed in artifacts',
};

// A `/` in code that opens neither comment is a regex literal, not a division, when nothing
// significant precedes it, when the last significant character before it is one of
// REGEX_PRECEDERS, or when that character ends one of REGEX_KEYWORDS (`return /re/`). A `)`,
// `]`, a closing quote, a backtick and an identifier are not in the set: `(a + b) / 2` and
// `count++ / 2` are divisions, and a division read as a regex would blank the rest of its line.
const REGEX_PRECEDERS = "([{},;:=!&|?>";
const REGEX_KEYWORDS = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

/** Whether the `/` that follows `code` (the body read so far, comments blanked) opens a regex literal. */
const regexLiteral = (code) => {
  let j = code.length - 1;
  // whitespace, a blanked comment and a line break do not count, as JS reads them
  while (j >= 0 && /\s/.test(code[j])) j--;
  if (j < 0 || REGEX_PRECEDERS.includes(code[j])) return true;
  if (!/[\w$]/.test(code[j])) return false;
  let k = j;
  while (k >= 0 && /[\w$]/.test(code[k])) k--;
  return REGEX_KEYWORDS.has(code.slice(k + 1, j + 1));
};

/**
 * Replaces the JS comments of an inline script body with spaces, in place: the
 * result has the body's length and a newline wherever the body has one, so
 * every rule still reports the line the code sits on. One left-to-right pass
 * reads `'…'`, `"…"` and template literals (a `${ … }` interior as code, back
 * in the template at its `}`) and regex literals as what they are, so a `//`
 * in a URL or a `/*` in a Mermaid source is never taken for a comment. Only
 * comments are blanked: string contents stay, so a call inside one is still
 * reported.
 */
function blankComments(body) {
  // the template literals still open, innermost last, as the brace depth of each `${ … }`
  // interior: 0 while a template's own text is read, 1 or more inside the interior
  const templates = [];
  const blanked = (text) => text.replace(/[^\n]/g, " ");
  let out = "";
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (templates.length && !templates[templates.length - 1]) {
      // a template's own text stays as is: a backslash escapes the next character
      if (ch === "\\") {
        out += body.slice(i, i + 2);
        i += 2;
      } else if (ch === "`") {
        templates.pop();
        out += ch;
        i++;
      } else if (ch === "$" && body[i + 1] === "{") {
        templates.push(1);
        out += "${";
        i += 2;
      } else {
        out += ch;
        i++;
      }
    } else if (ch === "/" && body[i + 1] === "/") {
      const end = body.indexOf("\n", i); // to the end of its line; the newline stays
      const stop = end < 0 ? body.length : end;
      out += blanked(body.slice(i, stop));
      i = stop;
    } else if (ch === "/" && body[i + 1] === "*") {
      const end = body.indexOf("*/", i + 2); // never closed: to the end of the body
      const stop = end < 0 ? body.length : end + 2;
      out += blanked(body.slice(i, stop));
      i = stop;
    } else if (ch === "/" && regexLiteral(out)) {
      // to the next unescaped `/` outside a […] class, or to the end of its line; its flags go with it
      let j = i + 1;
      let inClass = false;
      while (j < body.length) {
        const c = body[j];
        if (c === "\n") break;
        j++;
        if (c === "\\") j++;
        else if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) break;
      }
      while (j < body.length && /[a-z]/i.test(body[j])) j++;
      out += body.slice(i, j);
      i = j;
    } else if (ch === "'" || ch === '"') {
      // to the closing quote: a backslash escapes the next character and a line break ends the string, as in JS
      let j = i + 1;
      while (j < body.length && body[j] !== ch && body[j] !== "\n") j += body[j] === "\\" ? 2 : 1;
      if (j < body.length && body[j] === ch) j++;
      out += body.slice(i, j);
      i = j;
    } else {
      if (ch === "`") {
        templates.push(0);
      } else if (templates.length) {
        // inside a `${ … }` interior the braces pair up, and the one that closes it returns to the template
        const depth = templates.length - 1;
        if (ch === "{") templates[depth]++;
        else if (ch === "}" && !--templates[depth]) templates.pop();
      }
      out += ch;
      i++;
    }
  }
  return out;
}

/**
 * Evaluates every structural rule against one artifact and returns
 * { contract, failures }: the contract version ("vN", null when the marker is
 * missing) and every failure as { line, message } — line null when the rule
 * has none. Never stops at the first failure.
 */
export function check(html) {
  const doc = parseHtml(html);
  const failures = [];
  const fail = (line, message) => failures.push({ line, message });

  /* envelope */
  const trimmed = html.trim();
  if (!/^<!doctype html>/i.test(trimmed)) fail(null, "missing <!DOCTYPE html> at the start of the file");
  if (!/<\/html>$/i.test(trimmed)) fail(null, "missing </html> at the end of the file");

  /* balance: every <script>/<style> closed, no orphaned end tag */
  for (const element of doc.elements) {
    if ((element.tag === "script" || element.tag === "style") && element.unclosed) {
      fail(element.line, "unbalanced <" + element.tag + ">: opened here and never closed");
    }
  }
  for (const orphan of doc.orphanEnds) fail(orphan.line, "unbalanced </" + orphan.tag + ">: no <" + orphan.tag + "> element is open");

  /* contract marker */
  const marker = doc.comments.find((comment) => /contract:artifact-forger v(\d+)/.test(comment.raw));
  const contract = marker ? "v" + /contract:artifact-forger v(\d+)/.exec(marker.raw)[1] : null;
  if (!marker) fail(null, "contract:artifact-forger marker missing (expected <!-- contract:artifact-forger vN -->)");

  /* GENRE: markers — every occurrence is one of the four marker comments; an opening is closed by its own closing
     before any other GENRE: occurrence (so interleaved pairs do not count), and there is at most one pair of each */
  const done = { starter: false, kit: false };
  let open = null; // the opening marker waiting for its own closing: { kind, raw, closing, line }
  let at = -1;
  while ((at = html.indexOf("GENRE:", at + 1)) >= 0) {
    const line = doc.lineAt(at);
    const comment = doc.comments.find((c) => at >= c.start && at < c.end);
    const info = comment && MARKERS.get(comment.raw);
    if (!info) {
      fail(line, "GENRE: marker inside content — " + snippet(html, at) + " — only the four marker comments may carry it");
      continue;
    }
    const [kind, opening, closing] = info;
    if (comment.raw === opening) {
      if (open) fail(line, "unpaired " + opening + ": " + open.raw + " is still open since line " + open.line + ", close it with " + open.closing + " first");
      else if (done[kind]) fail(line, "unpaired " + opening + ": a second pair — one pair of each marker is allowed");
      else open = { kind, raw: opening, closing, line };
    } else if (!open || open.raw !== opening) {
      fail(line, "unpaired " + closing + ": no " + opening + " is open");
    } else {
      done[open.kind] = true;
      open = null;
    }
  }
  if (open) fail(open.line, "unpaired " + open.raw + ": never closed by " + open.closing);

  /* identity: a dated artifact-date meta */
  const dates = doc.elements.filter((element) => element.tag === "meta" && element.attrs.name === "artifact-date");
  if (!dates.length) fail(null, 'artifact-date meta missing: add <meta name="artifact-date" content="YYYY-MM-DD" />');
  for (const meta of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.attrs.content ?? "")) {
      fail(meta.line, "artifact-date must be YYYY-MM-DD (got content=" + JSON.stringify(meta.attrs.content ?? "") + ")");
    }
  }

  /* document footer: a .doc layout needs a .doc-footer element (the sentence alone is not evidence) */
  const layout = doc.elements.find((element) => element.classes.includes("doc"));
  if (layout && !doc.elements.some((element) => element.classes.includes("doc-footer"))) {
    fail(layout.line, "doc-footer missing: a document layout (.doc) needs the source-of-truth footer element (.doc-footer)");
  }

  /* figures: figure.doc-figure captions run Fig. 1, 2, 3, … in document order */
  doc.elements.filter((element) => element.tag === "figure" && element.classes.includes("doc-figure")).forEach((figure, index) => {
    const expected = "Fig. " + (index + 1);
    const caption = descendants(figure, "figcaption")[0];
    if (!caption) return fail(figure.line, expected + ": figure.doc-figure has no figcaption");
    const text = textOf(caption).trim();
    const found = /^Fig\.\s*(\d+)/.exec(text);
    if (!found) fail(caption.line, expected + ': figcaption must start with "Fig. N" (got ' + JSON.stringify(text.slice(0, 40)) + ")");
    else if (Number(found[1]) !== index + 1) fail(caption.line, expected + " expected, found Fig. " + found[1]);
  });

  /* escape leftovers: markdown prose, not the escaped spec text of <title> and the header chrome */
  for (const text of doc.texts) {
    if (inside(text.el, ["pre", "code", "title", "header"])) continue;
    const found = /&lt;/i.exec(text.text);
    if (found) fail(doc.lineAt(text.start + found.index), "&lt; escape leftover in text (double-escaped markup)");
  }
  /* escape leftovers and CDN pins: line-based, anywhere in the file */
  for (const [index, text] of html.split("\n").entries()) {
    if (text.includes("\\_")) fail(index + 1, "\\_ escape leftover");
    if (/@latest/i.test(text)) fail(index + 1, "@latest is not a pinned build — pin a version");
  }

  /* inline JS: every script except type="application/json" */
  for (const script of doc.elements) {
    if (script.tag !== "script") continue;
    const type = (script.attrs.type ?? "").trim().toLowerCase();
    if (type === "application/json") continue;
    if (type === "module") {
      fail(script.line, ESM_MESSAGE.module);
      continue;
    }
    // the comments are blanked first (same length, same lines), so prose that begins with import or export is
    // not a statement and a call inside a comment is not a call; strings are kept as they are
    const body = blankComments(script.body ?? "");
    for (const [re, message] of [
      [/\bfetch\(/g, ESM_MESSAGE.fetch],
      [/\bimport\(/g, ESM_MESSAGE.dynamicImport],
    ]) {
      for (const found of body.matchAll(re)) fail(doc.lineAt(script.bodyStart + found.index), message);
    }
    let offset = 0;
    for (const text of body.split("\n")) {
      const statement = /^\s*(import|export)(?![\w$])/.exec(text);
      if (statement) fail(doc.lineAt(script.bodyStart + offset), statement[1] + " statement at the start of a line is ESM — not allowed in inline JS");
      offset += text.length + 1;
    }
  }
  return { contract, failures };
}

/* ------------------------------------------------------------------ */
/* command line                                                        */
/* ------------------------------------------------------------------ */

function parseFlags(args, allowed) {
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
    if (error && error.usage) console.error("forge: " + error.message + "\n" + USAGE);
    else console.error("error: " + (error && error.message ? error.message : error));
    process.exitCode = 1;
  }
}
