// Structural validation of one artifact, as a registry of small rules. A rule
// receives the parsed document and the failure sink and may declare
// `minVersion` so contract changes stay backward-tolerant: older artifacts
// keep passing the rules they were written for while new artifacts must meet
// the newer contract.
import { parseHtml, inside, textOf, descendants, snippet } from "./html.mjs";
import { blankComments } from "./js-lexer.mjs";
import { scriptTagProblems, isRemoteUrl, httpsUrl, LINK_HOSTS } from "./cdn.mjs";

// written split so this file never carries a call-looking literal
const FETCH_CALL = "fetch" + "(";
const DYNAMIC_IMPORT = "import" + "(";
const START = "<!-- GENRE:DASHBOARD STARTER -->";
const END = "<!-- /GENRE:DASHBOARD STARTER -->";
const KIT_START = "<!-- GENRE:DOCUMENT KIT -->";
const KIT_END = "<!-- /GENRE:DOCUMENT KIT -->";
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
/** @type {[RegExp, string][]} */
const NETWORK_MESSAGES = [
  [/\bXMLHttpRequest\b/g, "XMLHttpRequest is not allowed in inline JS — artifacts work over file:// and never call the network"],
  [/\bWebSocket\b/g, "WebSocket is not allowed in inline JS — artifacts work over file:// and never call the network"],
  [/\bEventSource\b/g, "EventSource is not allowed in inline JS — artifacts work over file:// and never call the network"],
  [/\bsendBeacon\s*\(/g, "sendBeacon( is not allowed in inline JS — artifacts work over file:// and never call the network"],
];

// Contract v7: the CSP the template ships and check enforces. Every listed
// directive must be present and may only carry the sources listed here.
/** @type {[string, string[]][]} */
const CSP_POLICY = [
  ["default-src", ["'none'"]],
  ["base-uri", ["'none'"]],
  ["form-action", ["'none'"]],
  ["img-src", ["'self'", "data:", "blob:"]],
  ["media-src", ["'self'", "data:", "blob:"]],
  ["style-src", ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"]],
  ["font-src", ["https://fonts.gstatic.com"]],
  ["script-src", ["'self'", "'unsafe-inline'", "'unsafe-eval'", "blob:", "https://cdn.jsdelivr.net", "https://cdn.tailwindcss.com"]],
  ["worker-src", ["blob:"]],
  ["connect-src", ["'none'"]],
  ["frame-src", ["'none'"]],
  ["object-src", ["'none'"]],
];
const EMBEDDED_TAGS = new Set(["iframe", "frame", "frameset", "object", "embed", "applet", "portal"]);
const MEDIA_TAGS = new Set(["img", "video", "audio", "source", "track", "input"]);
const SVG_REF_TAGS = new Set(["image", "use", "feimage"]);
const REMOTE_CSS = [
  /@import\s+(?:url\(\s*)?["']?\s*(?:https?:)?\/\/[^\s"')]+/i,
  /url\(\s*["']?\s*(?:https?:)?\/\/[^\s"')]+/i,
];

function parseCsp(content) {
  const directives = new Map();
  for (const part of String(content ?? "").split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const name = tokens[0].toLowerCase();
    if (!directives.has(name)) directives.set(name, tokens.slice(1));
  }
  return directives;
}

function remoteCssMatch(css) {
  for (const re of REMOTE_CSS) {
    const found = re.exec(css);
    if (found) return { index: found.index, text: found[0] };
  }
  return null;
}

const remoteSrcset = (value) => /(?:^|,)\s*(?:https?:)?\/\//i.test(String(value ?? ""));

/** Every rule, in report order. `minVersion` gates a rule to artifacts carrying that contract or later. */
export const RULES = [
  {
    name: "envelope",
    run({ html, fail }) {
      const trimmed = html.trim();
      if (!/^<!doctype html>/i.test(trimmed)) fail(null, "missing <!DOCTYPE html> at the start of the file");
      if (!/<\/html>$/i.test(trimmed)) fail(null, "missing </html> at the end of the file");
    },
  },
  {
    name: "balance",
    run({ doc, fail }) {
      for (const element of doc.elements) {
        if ((element.tag === "script" || element.tag === "style") && element.unclosed) {
          fail(element.line, "unbalanced <" + element.tag + ">: opened here and never closed");
        }
      }
      for (const orphan of doc.orphanEnds) fail(orphan.line, "unbalanced </" + orphan.tag + ">: no <" + orphan.tag + "> element is open");
    },
  },
  {
    name: "contract-marker",
    run({ metadata, fail }) {
      if (!metadata.marker) fail(null, "contract:artifact-forger marker missing (expected <!-- contract:artifact-forger vN -->)");
    },
  },
  {
    name: "genre-markers",
    run({ html, doc, fail }) {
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
    },
  },
  {
    name: "identity-date",
    run({ doc, fail }) {
      /* identity: a dated artifact-date meta */
      const dates = doc.elements.filter((element) => element.tag === "meta" && element.attrs.name === "artifact-date");
      if (!dates.length) fail(null, 'artifact-date meta missing: add <meta name="artifact-date" content="YYYY-MM-DD" />');
      for (const meta of dates) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.attrs.content ?? "")) {
          fail(meta.line, "artifact-date must be YYYY-MM-DD (got content=" + JSON.stringify(meta.attrs.content ?? "") + ")");
        }
      }
    },
  },
  {
    name: "doc-footer",
    run({ doc, fail }) {
      /* document footer: a .doc layout needs a .doc-footer element (the sentence alone is not evidence) */
      const layout = doc.elements.find((element) => element.classes.includes("doc"));
      if (layout && !doc.elements.some((element) => element.classes.includes("doc-footer"))) {
        fail(layout.line, "doc-footer missing: a document layout (.doc) needs the source-of-truth footer element (.doc-footer)");
      }
    },
  },
  {
    name: "figures",
    run({ doc, fail }) {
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
    },
  },
  {
    name: "escape-leftovers",
    run({ doc, fail }) {
      /* escape leftovers: markdown prose, not the escaped spec text of <title> and the header chrome */
      for (const text of doc.texts) {
        if (inside(text.el, ["pre", "code", "title", "header"])) continue;
        const found = /&lt;/i.exec(text.text);
        if (found) fail(doc.lineAt(text.start + found.index), "&lt; escape leftover in text (double-escaped markup)");
      }
    },
  },
  {
    name: "line-lints",
    run({ html, fail }) {
      /* escape leftovers and CDN pins: line-based, anywhere in the file */
      for (const [index, text] of html.split("\n").entries()) {
        if (text.includes("\\_")) fail(index + 1, "\\_ escape leftover");
        if (/@latest/i.test(text)) fail(index + 1, "@latest is not a pinned build — pin a version");
      }
    },
  },
  {
    name: "inline-js",
    run({ doc, fail }) {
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
        /** @type {[RegExp, string][]} */
        const patterns = [
          [/\bfetch\(/g, ESM_MESSAGE.fetch],
          [/\bimport\(/g, ESM_MESSAGE.dynamicImport],
          ...NETWORK_MESSAGES,
        ];
        for (const [re, message] of patterns) {
          for (const found of body.matchAll(re)) fail(doc.lineAt(script.bodyStart + found.index), message);
        }
        let offset = 0;
        for (const text of body.split("\n")) {
          const statement = /^\s*(import|export)(?![\w$])/.exec(text);
          if (statement) fail(doc.lineAt(script.bodyStart + offset), statement[1] + " statement at the start of a line is ESM — not allowed in inline JS");
          offset += text.length + 1;
        }
      }
    },
  },
  {
    name: "csp",
    minVersion: 7,
    run({ doc, fail }) {
      const metas = doc.elements.filter(
        (element) => element.tag === "meta" && (element.attrs["http-equiv"] ?? "").trim().toLowerCase() === "content-security-policy"
      );
      if (!metas.length) {
        fail(null, "csp meta missing: a contract v7 artifact needs the Content-Security-Policy meta from the template");
        return;
      }
      if (metas.length > 1) fail(metas[1].line, "csp meta: more than one Content-Security-Policy meta");
      const meta = metas[0];
      const directives = parseCsp(meta.attrs.content);
      for (const [name, allowed] of CSP_POLICY) {
        const sources = directives.get(name);
        if (!sources) {
          fail(meta.line, "csp meta: missing directive " + name);
          continue;
        }
        if (!sources.length) {
          fail(meta.line, "csp meta: " + name + " has no source list");
          continue;
        }
        for (const source of sources) {
          if (!allowed.includes(source)) {
            fail(meta.line, "csp meta: " + name + " allows " + JSON.stringify(source) + " — allowed: " + allowed.join(" "));
          }
        }
      }
    },
  },
  {
    name: "remote-subresources",
    minVersion: 7,
    run({ doc, fail }) {
      for (const element of doc.elements) {
        const { tag, attrs, line } = element;
        if (EMBEDDED_TAGS.has(tag)) {
          fail(line, "embedded content <" + tag + "> is not allowed in a single-file artifact");
          continue;
        }
        if (tag === "base") fail(line, "base element is not allowed (base-uri 'none')");
        if (tag === "form") fail(line, "<form> is not allowed in a contract v7 artifact (form-action 'none')");
        if (attrs.formaction !== undefined) fail(line, "formaction is not allowed (form-action 'none')");
        if (tag === "meta" && (attrs["http-equiv"] ?? "").trim().toLowerCase() === "refresh") {
          fail(line, "meta refresh is not allowed: an artifact never navigates itself away");
        }
        if (attrs.background !== undefined && isRemoteUrl(attrs.background)) {
          fail(line, "remote <" + tag + "> background URL is not allowed: " + attrs.background);
        }
        if (MEDIA_TAGS.has(tag)) {
          for (const attr of ["src", "poster"]) {
            if (attrs[attr] !== undefined && isRemoteUrl(attrs[attr])) {
              fail(line, "remote <" + tag + "> " + attr + " URL is not allowed: " + attrs[attr]);
            }
          }
          if (attrs.srcset !== undefined && remoteSrcset(attrs.srcset)) {
            fail(line, "remote <" + tag + "> srcset URL is not allowed: " + attrs.srcset);
          }
        }
        if (SVG_REF_TAGS.has(tag)) {
          const href = attrs.href ?? attrs["xlink:href"];
          if (href !== undefined && isRemoteUrl(href)) fail(line, "remote SVG <" + tag + "> reference is not allowed: " + href);
        }
        if (tag === "link" && attrs.href !== undefined && isRemoteUrl(attrs.href)) {
          const url = httpsUrl(attrs.href);
          if (!url || !LINK_HOSTS.includes(url.hostname.toLowerCase())) {
            fail(line, "remote <link> is not allowed: " + attrs.href);
          }
        }
        if (tag === "style") {
          const found = remoteCssMatch(element.body ?? "");
          if (found) fail(doc.lineAt(element.bodyStart + found.index), "remote CSS URL is not allowed: " + found.text);
        }
        if (attrs.style !== undefined) {
          const found = remoteCssMatch(attrs.style);
          if (found) fail(line, "remote CSS URL is not allowed: " + found.text);
        }
        if (tag === "script" && attrs.src !== undefined && attrs.src.trim() !== "") {
          for (const problem of scriptTagProblems({ src: attrs.src, integrity: attrs.integrity, crossorigin: attrs.crossorigin })) {
            fail(line, "script tag: " + problem + " — " + attrs.src);
          }
        }
      }
    },
  },
];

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
  const marker = doc.comments.find((comment) => /contract:artifact-forger v(\d+)/.test(comment.raw));
  const version = marker ? Number(/contract:artifact-forger v(\d+)/.exec(marker.raw)[1]) : null;
  const metadata = { marker: marker ?? null, version };
  const context = { html, doc, metadata, version, contract: version === null ? null : "v" + version, fail };
  for (const rule of RULES) {
    if (rule.minVersion !== undefined && (version === null || version < rule.minVersion)) continue;
    rule.run(context);
  }
  return { contract: context.contract, failures };
}
