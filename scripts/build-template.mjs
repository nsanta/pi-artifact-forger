#!/usr/bin/env node
// Builds the Document Kit span of resources/artifact-forger/_template.html from
// its readable source, resources/artifact-forger/_document-kit.html:
//
//   node scripts/build-template.mjs            (npm run build:template)
//
// The source holds exactly the lines that sit between the two kit markers
// (KIT_START / KIT_END in scripts/forge.mjs): the descriptive comment, then
// the kit's style element, then its script element. The build copies everything
// before the start-marker line's newline and everything from the end-marker
// line's indentation byte for byte, and rewrites only the span between them
// with the source — the descriptive comment and the tag lines as they are,
// the two bodies stripped. The stripper tokenizes the whole body: it removes
// comments, indentation, trailing whitespace and blank lines, never joins
// lines, never changes spacing inside a line and copies string, template and
// regex literals byte for byte, so the kit's behaviour and the test pins on
// its exact strings survive. Before writing, the stripped script is compiled
// (node:vm, never run) and the stylesheet's braces are counted outside
// strings; any failure exits 1 and writes nothing. A template that is already
// the build's output is left as it is. examples/ are never touched
// (regenerate them with npm run make-examples). Node built-ins only, no
// network.
//
// Importing this module does no I/O; the command runs only when the file is
// executed directly (same split as scripts/forge.mjs).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { KIT_END, KIT_START } from "./forge.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = resolve(HERE, "..", "resources/artifact-forger/_template.html");
const KIT_SOURCE_PATH = resolve(HERE, "..", "resources/artifact-forger/_document-kit.html");

/* ------------------------------------------------------------------ */
/* Stripper                                                            */
/* ------------------------------------------------------------------ */

const WHITESPACE = /[ \t\n\r\f\v]/;
// a `/` after one of these starts a regex; `this`, `super`, `null`, `true` and `false` end an expression, so it divides
const KEYWORDS = new Set(
  "await break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return static switch throw try typeof var void while with yield".split(" ")
);
const HEADER_KEYWORDS = new Set(["if", "while", "for", "with"]);
const ID_START = /[\p{ID_Start}$_]/u;
const ID_CONTINUE = /[\p{ID_Continue}$\u200C\u200D]/u;
const NUMBER = /^(?:0[xXoObB][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)n?/;

/** Collects the stripped lines: indentation and trailing whitespace go in code, never inside a literal; a line left empty is dropped. */
function lineWriter() {
  const lines = [];
  let line = "";
  let startsInLiteral = false;
  const flush = (endsInLiteral, terminator) => {
    let text = startsInLiteral ? line : line.replace(/^[ \t\r\f\v]+/, "");
    if (!endsInLiteral) text = text.replace(/[ \t\r\f\v]+$/, "");
    if (text !== "" || startsInLiteral) lines.push(text + terminator);
    line = "";
    startsInLiteral = endsInLiteral;
  };
  return {
    push(text, inLiteral) {
      for (const ch of text) {
        if (ch === "\n") flush(inLiteral, "\n");
        else line += ch;
      }
    },
    /** The last character written on the current line: undefined at a line start. */
    last() {
      return line[line.length - 1];
    },
    end() {
      flush(false, "");
      return lines.join("");
    },
  };
}

/** A `/` starts a regex at the start of the body, after a punctuator other than `)`, `]`, `++`, `--`, or after a keyword — except after `this`, `super` and the literal keywords, which end an expression. */
const regexAllowed = (prev) => {
  if (!prev) return true;
  if (prev.kind === "value") return false;
  if (prev.kind === "close") return prev.header === true;
  return true;
};

/**
 * Strips one kit body (`lang` is "js" or "css"): comments, indentation,
 * trailing whitespace and blank lines go; lines are never joined; string,
 * template and regex literals are copied byte for byte (nothing inside them
 * is tokenized, `${…}` parts included). A removed one-line comment leaves one
 * space only where two non-whitespace characters would otherwise touch; a
 * multi-line one keeps one line break per line terminator it contained.
 * Throws on an unterminated string, template, regex or comment.
 */
function strip(body, lang) {
  const out = lineWriter();
  const n = body.length;
  // the previous significant token: { kind: "value" } (identifier, number, literal), { kind: "keyword", text },
  // { kind: "punct", text }, or { kind: "close", header } for `)`, `]`, `++` and `--`
  let prev = null;
  const headers = []; // per open `(`: whether an if / while / for / with keyword precedes it
  let i = 0;
  const fail = (what) => {
    throw new Error("unterminated " + what + " at line " + body.slice(0, i).split("\n").length);
  };
  // copies the literal starting at `i` through the index `end` returns (its last character)
  const literal = (end, what) => {
    const close = end();
    if (close < 0 || close >= n) fail(what);
    out.push(body.slice(i, close + 1), true);
    prev = { kind: "value" };
    i = close + 1;
  };
  // a quoted string ends at the same quote; a backslash makes the next character part of the literal, a raw newline ends nothing
  const quoted = () => {
    let j = i + 1;
    while (j < n && body[j] !== body[i]) {
      if (body[j] === "\\") j++;
      else if (body[j] === "\n") return -1;
      j++;
    }
    return j;
  };
  const template = () => {
    let j = i + 1;
    while (j < n && body[j] !== "`") j += body[j] === "\\" ? 2 : 1;
    return j; // the closing backtick, or `n` when there is none
  };
  const regex = () => {
    let j = i + 1;
    let inClass = false;
    while (j < n) {
      const r = body[j];
      if (r === "\\") j += 2;
      else if (r === "\n") return -1;
      else if (!inClass && r === "/") break;
      else if (r === "[") {
        inClass = true;
        j++;
      } else if (r === "]") {
        inClass = false;
        j++;
      } else j++;
    }
    if (j >= n) return -1;
    j++; // the closing slash
    while (j < n && ID_CONTINUE.test(body[j])) j++; // the flags
    return j - 1;
  };

  while (i < n) {
    const c = body[i];
    if (WHITESPACE.test(c)) {
      out.push(c, false);
      i++;
    } else if (c === "/" && body[i + 1] === "/" && lang === "js") {
      // to the line terminator, which is kept; nothing follows the comment on its line
      i = body.indexOf("\n", i);
      if (i < 0) break;
    } else if (c === "/" && body[i + 1] === "*") {
      const end = body.indexOf("*/", i + 2);
      if (end < 0) fail("block comment");
      const breaks = body.slice(i, end).split("\n").length - 1;
      const before = out.last();
      const after = body[end + 2];
      if (breaks) out.push("\n".repeat(breaks), false);
      else if (before !== undefined && !WHITESPACE.test(before) && after !== undefined && !WHITESPACE.test(after)) out.push(" ", false);
      i = end + 2;
    } else if (c === "'" || c === '"') {
      literal(quoted, "string");
    } else if (c === "`" && lang === "js") {
      literal(template, "template literal");
    } else if (c === "/" && lang === "js" && regexAllowed(prev)) {
      literal(regex, "regex literal");
    } else if (c === "(") {
      headers.push(prev !== null && prev.kind === "keyword" && HEADER_KEYWORDS.has(prev.text));
      prev = { kind: "punct", text: c };
      out.push(c, false);
      i++;
    } else if (c === ")") {
      prev = { kind: "close", header: headers.pop() === true };
      out.push(c, false);
      i++;
    } else if ((c === "+" || c === "-") && body[i + 1] === c) {
      prev = { kind: "close" };
      out.push(c + c, false);
      i += 2;
    } else if (c === "]") {
      prev = { kind: "close" };
      out.push(c, false);
      i++;
    } else if (ID_START.test(c)) {
      let j = i + 1;
      while (j < n && ID_CONTINUE.test(body[j])) j++;
      const word = body.slice(i, j);
      prev = KEYWORDS.has(word) ? { kind: "keyword", text: word } : { kind: "value" };
      out.push(word, false);
      i = j;
    } else if (lang === "js" && /[0-9]/.test(c)) {
      const word = NUMBER.exec(body.slice(i))[0];
      prev = { kind: "value" };
      out.push(word, false);
      i += word.length;
    } else {
      prev = { kind: "punct", text: c };
      out.push(c, false);
      i++;
    }
  }
  return out.end();
}

/** Strips the kit's script body: JS line and block comments, indentation, trailing whitespace and blank lines. */
export const stripJs = (body) => strip(body, "js");

/** Strips the kit's stylesheet body: CSS comments, indentation, trailing whitespace and blank lines (`//` is never a comment in CSS). */
export const stripCss = (body) => strip(body, "css");

/* ------------------------------------------------------------------ */
/* Safety net                                                          */
/* ------------------------------------------------------------------ */

/** Counts `{` / `}` outside strings; throws when they do not balance (an unclosed rule, a stray closing brace). */
export function checkStyle(css) {
  let depth = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") {
      // same scan as the stripper: a backslash makes the next character part of the string
      let j = i + 1;
      while (j < css.length && css[j] !== c) j += css[j] === "\\" ? 2 : 1;
      if (j >= css.length) throw new Error("kit stylesheet: unterminated string at line " + css.slice(0, i).split("\n").length);
      i = j;
    } else if (c === "{") depth++;
    else if (c === "}" && --depth < 0) throw new Error("kit stylesheet: unbalanced braces (a closing brace with no rule open)");
  }
  if (depth !== 0) throw new Error("kit stylesheet: unbalanced braces (" + depth + " rule" + (depth === 1 ? "" : "s") + " left open)");
}

/** Compiles the kit's script with node:vm (compile only, never run); throws when it does not parse. */
export function checkScript(js) {
  try {
    new Script(js);
  } catch (error) {
    throw new Error("kit script does not parse: " + error.message);
  }
}

/* ------------------------------------------------------------------ */
/* Template assembly                                                   */
/* ------------------------------------------------------------------ */

/** The template's fixed parts: everything through the start-marker line's newline, and from the end-marker line's indentation on. */
function locate(template) {
  const count = (needle) => template.split(needle).length - 1;
  const start = template.indexOf(KIT_START);
  const end = template.indexOf(KIT_END);
  if (count(KIT_START) !== 1) throw new Error("kit start marker not found exactly once in the template: " + KIT_START);
  if (count(KIT_END) !== 1) throw new Error("kit end marker not found exactly once in the template: " + KIT_END);
  if (end < start) throw new Error("kit end marker precedes the start marker");
  const prefixEnd = template.indexOf("\n", start + KIT_START.length);
  const suffixStart = template.lastIndexOf("\n", end) + 1;
  if (prefixEnd < 0 || suffixStart <= prefixEnd) throw new Error("kit markers must each sit on their own line, the start marker first");
  return { prefix: template.slice(0, prefixEnd + 1), suffix: template.slice(suffixStart) };
}

const TAG_LINE = /^[ \t]*<\/?(style|script)>[ \t]*$/gm;

/** Splits the kit source into its descriptive comment, the four tag lines and the two bodies between them. */
function splitSource(source) {
  const tags = [...source.matchAll(TAG_LINE)];
  const fail = () => {
    throw new Error("kit source " + KIT_SOURCE_PATH + ": expected the descriptive comment, then one style element and one script element, each tag alone on its line");
  };
  if (tags.map((tag) => tag[0].trim()).join(" ") !== "<style> </style> <script> </script>") fail();
  const [styleOpen, styleClose, scriptOpen, scriptClose] = tags.map((tag) => ({ start: tag.index, end: tag.index + tag[0].length }));
  // the opening lines and the style element's closing line each end with a newline; the elements are adjacent
  const lineEnd = (tag) => (source[tag.end] === "\n" ? tag.end + 1 : -1);
  const styleStart = lineEnd(styleOpen);
  const scriptStart = lineEnd(styleClose);
  const scriptBodyStart = lineEnd(scriptOpen);
  if (styleStart < 0 || scriptStart !== scriptOpen.start || scriptBodyStart < 0) fail();
  // nothing follows the closing script tag but an optional final newline (the build writes the tag with its own)
  const tail = source.slice(scriptClose.end);
  if (tail !== "" && tail !== "\n") fail();
  return {
    head: source.slice(0, styleOpen.start),
    styleOpen: styleOpen,
    styleClose: styleClose,
    scriptOpen: scriptOpen,
    scriptClose: scriptClose,
    style: source.slice(styleStart, styleClose.start),
    script: source.slice(scriptBodyStart, scriptClose.start),
  };
}

/**
 * The template the build would write: `template` with the span between its
 * kit marker lines replaced by `source`, the two bodies stripped and
 * checked. Returns { text, sizes }: the byte sizes of each body as written
 * in the source and stripped, and of the template before and after. Never
 * touches the filesystem.
 */
export function buildTemplate(template, source) {
  const { prefix, suffix } = locate(template);
  const kit = splitSource(source);
  const style = stripCss(kit.style);
  const script = stripJs(kit.script);
  checkStyle(style);
  checkScript(script);
  // every tag line is written with its newline, so each closing tag keeps its own line whatever the source's last line
  const line = (tag) => source.slice(tag.start, tag.end) + "\n";
  const text =
    prefix + kit.head + line(kit.styleOpen) + style + line(kit.styleClose) + line(kit.scriptOpen) + script + line(kit.scriptClose) + suffix;
  const bytes = (s) => Buffer.byteLength(s, "utf8");
  return {
    text,
    sizes: {
      style: { readable: bytes(kit.style), stripped: bytes(style) },
      script: { readable: bytes(kit.script), stripped: bytes(script) },
      template: { before: bytes(template), after: bytes(text) },
    },
  };
}

/* ------------------------------------------------------------------ */
/* command line                                                        */
/* ------------------------------------------------------------------ */

function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new Error("cannot read " + path);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const template = readText(TEMPLATE_PATH);
    const { text, sizes } = buildTemplate(template, readText(KIT_SOURCE_PATH));
    for (const [label, body] of [
      ["<style>", sizes.style],
      ["<script>", sizes.script],
    ]) {
      console.log(label + ": " + body.readable + " bytes readable → " + body.stripped + " bytes stripped");
    }
    console.log("template: " + sizes.template.before + " bytes → " + sizes.template.after + " bytes");
    if (text === template) {
      console.log("up to date: " + TEMPLATE_PATH);
    } else {
      writeFileSync(TEMPLATE_PATH, text, "utf8");
      console.log("wrote " + TEMPLATE_PATH);
    }
  } catch (error) {
    console.error("build-template: " + (error && error.message ? error.message : error));
    process.exitCode = 1;
  }
}
