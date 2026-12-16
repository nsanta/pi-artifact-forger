// One JS/CSS lexer shared by the template stripper (scripts/build-template.mjs)
// and the artifact checker (scripts/lib/check.mjs). The literal scanners below
// are the single place that knows where a string, template literal, regex or
// comment ends; both callers walk the same boundaries.

export const WHITESPACE = /[ \t\n\r\f\v]/;
// a `/` after one of these starts a regex; `this`, `super`, `null`, `true` and `false` end an expression, so it divides
export const KEYWORDS = new Set(
  "await break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return static switch throw try typeof var void while with yield".split(" ")
);
export const HEADER_KEYWORDS = new Set(["if", "while", "for", "with"]);
export const ID_START = /[\p{ID_Start}$_]/u;
export const ID_CONTINUE = /[\p{ID_Continue}$\u200C\u200D]/u;
export const NUMBER = /^(?:0[xXoObB][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)n?/;

/**
 * A `/` starts a regex at the start of the body, after a punctuator other than
 * `)`, `]`, `++`, `--`, or after a keyword — except after `this`, `super` and
 * the literal keywords, which end an expression. `prev` is the previous
 * significant token ({ kind: "value" | "keyword" | "punct" | "close" }).
 */
export const regexAllowedAfterToken = (prev) => {
  if (!prev) return true;
  if (prev.kind === "value") return false;
  if (prev.kind === "close") return prev.header === true;
  return true;
};

// A `/` in code that opens neither comment is a regex literal, not a division, when nothing
// significant precedes it, when the last significant character before it is one of
// REGEX_PRECEDERS, or when that character ends one of REGEX_KEYWORDS (`return /re/`). A `)`,
// `]`, a closing quote, a backtick and an identifier are not in the set: `(a + b) / 2` and
// `count++ / 2` are divisions, and a division read as a regex would blank the rest of its line.
const REGEX_PRECEDERS = "([{},;:=!&|?>";
const REGEX_KEYWORDS = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

/** Whether the `/` that follows `code` (the body read so far, comments blanked) opens a regex literal. */
export const regexAllowedAfterCode = (code) => {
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
 * Scans a quoted string starting at `i` (a `'` or `"`). A backslash makes the
 * next character part of the literal; a raw newline ends it unterminated.
 * Returns { end, closed }: `end` is the index just past the closing quote
 * (or the newline/EOF where scanning stopped).
 */
export function scanQuoted(body, i) {
  const quote = body[i];
  let j = i + 1;
  while (j < body.length && body[j] !== quote) {
    if (body[j] === "\\") j += 2;
    else if (body[j] === "\n") return { end: j, closed: false };
    else j++;
  }
  if (j >= body.length) return { end: body.length, closed: false };
  return { end: j + 1, closed: true };
}

/**
 * Scans a template literal starting at `i` (a backtick) to the next unescaped
 * backtick. `${ … }` interiors are not parsed: the caller that needs them
 * (blankComments) handles them itself. Returns { end, closed } where `end` is
 * the index just past the closing backtick, or `body.length`/beyond when
 * unterminated.
 */
export function scanTemplate(body, i) {
  let j = i + 1;
  while (j < body.length && body[j] !== "`") j += body[j] === "\\" ? 2 : 1;
  if (j >= body.length) return { end: body.length, closed: false };
  return { end: j + 1, closed: true };
}

/**
 * Scans a regex literal starting at `i` (a `/`): to the next unescaped `/`
 * outside a `[…]` class, never past a newline; then its flags. Returns
 * { end, closed }: the index just past the literal (with flags), or the
 * newline/EOF where scanning stopped when unterminated.
 */
export function scanRegex(body, i) {
  let j = i + 1;
  let inClass = false;
  while (j < body.length) {
    const c = body[j];
    if (c === "\n") return { end: j, closed: false };
    if (c === "\\") {
      j += 2;
      continue;
    }
    if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) {
      j++;
      while (j < body.length && ID_CONTINUE.test(body[j])) j++;
      return { end: j, closed: true };
    }
    j++;
  }
  return { end: body.length, closed: false };
}

/** Index of the newline that ends a `//` comment, or -1 when the file ends first (the newline itself is kept). */
export function lineCommentEnd(body, i) {
  return body.indexOf("\n", i);
}

/** Index just past the close of a block comment, or -1 when it is never closed. */
export function blockCommentEnd(body, i) {
  const end = body.indexOf("*/", i + 2);
  return end < 0 ? -1 : end + 2;
}

/**
 * Replaces the JS comments of an inline script body with spaces, in place: the
 * result has the body's length and a newline wherever the body has one, so
 * every rule still reports the line the code sits on. One left-to-right pass
 * reads `'…'`, `"…"` and template literals (a `${ … }` interior as code, back
 * in the template at its `}`) and regex literals as what they are, so a `//`
 * in a URL or a slash-star in a Mermaid source is never taken for a comment. Only
 * comments are blanked: string contents stay, so a call inside one is still
 * reported.
 */
export function blankComments(body) {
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
      const end = lineCommentEnd(body, i); // to the end of its line; the newline stays
      const stop = end < 0 ? body.length : end;
      out += blanked(body.slice(i, stop));
      i = stop;
    } else if (ch === "/" && body[i + 1] === "*") {
      const close = blockCommentEnd(body, i); // never closed: to the end of the body
      const stop = close < 0 ? body.length : close;
      out += blanked(body.slice(i, stop));
      i = stop;
    } else if (ch === "/" && regexAllowedAfterCode(out)) {
      const { end } = scanRegex(body, i);
      out += body.slice(i, end);
      i = end;
    } else if (ch === "'" || ch === '"') {
      const { end } = scanQuoted(body, i);
      out += body.slice(i, end);
      i = end;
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
