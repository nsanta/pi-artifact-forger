// Pure template transforms shared by scripts/forge.mjs and
// scripts/make-examples.mjs: header, starter region, diagrams, chart data,
// extra scripts, authoring JS and identity/print presets.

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
  const re = /const MERMAID_DIAGRAMS = \{[\s\S]*?\n {4}\};/;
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
export function starterRegion(out, body) {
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

export function insertBeforeLast(out, needle, text, reason) {
  const at = out.lastIndexOf(needle);
  if (at < 0) throw new Error(needle + " not found (" + reason + ")");
  return out.slice(0, at) + text + out.slice(at);
}

/**
 * Fills the identity meta placeholders and the <html> print presets from `id`
 * ({ version, date, status, source, page, breaks, print, printMode }) and,
 * when `cover` is given, inserts it as the first child of `.doc`. The
 * placeholders and the <html> target are metadata regions: with a `warn`
 * callback (build on a stale base) a missing one is reported and skipped,
 * otherwise it throws.
 * @param {string} out
 * @param {any} id
 * @param {{ label?: string, cover?: string, warn?: (message: string) => void }} [options]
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
