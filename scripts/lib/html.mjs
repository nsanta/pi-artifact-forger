// A small HTML tokenizer/tree builder that reads a document the way a browser
// does: comments, raw-text elements, elements with attributes, classes and
// nesting, and text nodes. It is deliberately not a full DOM: `check` only
// needs element structure, classes, attributes and text offsets.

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
/**
 * @typedef {{ tag: string, attrs: Record<string, string>, classes?: string[], children: any[], parent?: any, line?: number,
 *   body?: string, bodyStart?: number, unclosed?: boolean, text?: string, start?: number }} HtmlNode
 */
export function parseHtml(html) {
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

  /** @type {HtmlNode} */
  const root = { tag: "#root", attrs: {}, children: [], parent: null };
  /** @type {HtmlNode[]} */
  const stack = [root];
  /** @type {HtmlNode[]} */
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
    /** @type {Record<string, string>} */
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

export const inside = (element, tags) => {
  for (let node = element; node; node = node.parent) if (tags.includes(node.tag)) return true;
  return false;
};

export const textOf = (node) => node.children.map((child) => (child.tag ? textOf(child) : child.text)).join("");

export const descendants = (node, tag, found = []) => {
  for (const child of node.children) {
    if (!child.tag) continue;
    if (child.tag === tag) found.push(child);
    descendants(child, tag, found);
  }
  return found;
};

export const snippet = (html, offset) => {
  const to = html.indexOf("\n", offset);
  const line = html.slice(html.lastIndexOf("\n", offset) + 1, to < 0 ? html.length : to).trim();
  return line.length > 100 ? line.slice(0, 97) + "…" : line;
};
