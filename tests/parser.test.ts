// @vitest-environment happy-dom
// Robustness and differential tests for the hand-rolled parsers and the
// shared JS lexer, plus the atomic-write and CDN tag-policy helpers.
import { describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "../scripts/forge.mjs";
import { parseHtml } from "../scripts/lib/html.mjs";
import { blankComments } from "../scripts/lib/js-lexer.mjs";
import { writeFileAtomic } from "../scripts/lib/atomic.mjs";
import { scriptTagProblems } from "../scripts/lib/cdn.mjs";

/** Small deterministic PRNG so a fuzz failure is always reproducible from its seed. */
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length)];

describe("check() fuzz", () => {
  it("never throws on tag soup and always returns well-formed failures", () => {
    const random = rng(20261216);
    const pieces = [
      "<div>", "</div>", "<p>", "</p>", "<script>", "</script>", "<style>", "</style>",
      "<!-- contract:artifact-forger v7 -->", "<!-- contract:artifact-forger v6 -->", "<!--", "-->",
      "<img src=x onerror=alert(1)>", '<a href="//evil.example">', "<iframe src=https://x>",
      "<", ">", "/>", '"', "'", "\n", "text", "/*", "//", "`", "${", "}", "<form>", "</form>",
      "<meta http-equiv=refresh content=0;url=https://x>", "<svg><use href=#a /></svg>",
    ];
    for (let round = 0; round < 250; round++) {
      let html = "";
      const n = 1 + Math.floor(random() * 25);
      for (let i = 0; i < n; i++) html += pick(random, pieces);
      const lines = html.split("\n").length;
      let result;
      expect(() => (result = check(html)), "seed round " + round).not.toThrow();
      expect(result!.contract === null || /^v\d+$/.test(result!.contract)).toBe(true);
      expect(Array.isArray(result!.failures)).toBe(true);
      for (const failure of result!.failures) {
        expect(failure.line === null || (Number.isInteger(failure.line) && failure.line >= 1 && failure.line <= lines)).toBe(true);
        expect(typeof failure.message).toBe("string");
        expect(failure.message.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("parseHtml() differential against happy-dom", () => {
  const TAGS = ["div", "p", "span", "section", "article", "b", "em", "ul", "li", "a"] as const;
  const WORDS = ["hello", "a b", "x,y", "42", "report", "alpha beta gamma"] as const;

  function fragment(random: () => number, depth: number): string {
    const tag = pick(random, TAGS);
    const attrs = random() < 0.5 ? ` class="${random() < 0.5 ? "a b" : "n"}"` : "";
    const href = tag === "a" ? ' href="#top"' : "";
    if (depth <= 0 || random() < 0.35) return `<${tag}${attrs}${href}>${pick(random, WORDS)}</${tag}>`;
    let inner = "";
    const children = 1 + Math.floor(random() * 3);
    for (let i = 0; i < children; i++) inner += fragment(random, depth - 1);
    return `<${tag}${attrs}${href}>${inner}</${tag}>`;
  }

  it("reads the same element order and class tokens as happy-dom for well-formed fragments", () => {
    const random = rng(7);
    const container = document.createElement("div");
    for (let round = 0; round < 120; round++) {
      const html = fragment(random, 2);
      container.innerHTML = html;
      const browser = [...container.querySelectorAll("*")].map((el) => ({
        tag: el.tagName.toLowerCase(),
        classes: (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).sort(),
      }));
      const parsed = parseHtml(html).elements;
      const ours = parsed.map((el) => ({
        tag: el.tag,
        classes: String(el.attrs.class ?? "").split(/\s+/).filter(Boolean).sort(),
      }));
      expect(ours, "round " + round + ": " + html).toEqual(browser);
      expect(parseHtml(html).orphanEnds).toEqual([]);
    }
  });

  it("keeps raw-text elements verbatim: markup inside <script>/<style> is text, not elements", () => {
    const html = '<div id="a"><script>if (a < b) { console.log("</div>"); }</script><style>.x::after { content: "</p>"; }</style></div>';
    const doc = parseHtml(html);
    const tags = doc.elements.map((el) => el.tag);
    expect(tags).toEqual(["div", "script", "style"]);
    expect(doc.elements[1].body).toContain("if (a < b)");
    expect(doc.elements[1].body).toContain("</div>");
    expect(doc.elements[2].body).toContain("</p>");
  });
});

describe("JS lexer fuzz", () => {
  it("blankComments preserves offsets and newlines, is idempotent and never throws", () => {
    const random = rng(99);
    const pieces = [
      "//", "/*", "*/", "\n", "\"", "'", "`", "${", "}", "/", "\\", "x", "1", " ", "\t",
      "/re/g", "return /a\\/b/i;", "http://example.test/a", "/* nested /*", "a++", "=>",
    ];
    for (let round = 0; round < 300; round++) {
      let source = "";
      const n = 1 + Math.floor(random() * 30);
      for (let i = 0; i < n; i++) source += pick(random, pieces);
      let out = "";
      expect(() => (out = blankComments(source)), "round " + round).not.toThrow();
      expect(out.length, "round " + round).toBe(source.length);
      expect(out.split("\n").length, "round " + round).toBe(source.split("\n").length);
      expect(blankComments(out), "round " + round).toBe(out);
    }
  });

  it("blanks real comments while keeping comment-like text in strings, templates and regexes", () => {
    const source = 'const url = "http://x"; // trailing\nconst r = /\\/\\/not-a-comment/g; /* block\nstill block */ const t = `/* ${x} */`;';
    const out = blankComments(source);
    expect(out.length).toBe(source.length);
    expect(out).toContain('"http://x"');
    expect(out).toContain("/\\/\\/not-a-comment/g");
    expect(out).toContain("`/* ${x} */`");
    expect(out).not.toContain("trailing");
    expect(out).not.toContain("block");
    expect(out).not.toContain("still block");
  });
});

describe("writeFileAtomic()", () => {
  it("replaces content, keeps the previous mode, leaves no temporary files and cleans up on failure", () => {
    const dir = mkdtempSync(join(tmpdir(), "atomic-"));
    try {
      const file = join(dir, "artifact.html");
      writeFileAtomic(file, "one", "utf8");
      expect(readFileSync(file, "utf8")).toBe("one");
      chmodSync(file, 0o640);
      writeFileAtomic(file, Buffer.from("two\n", "utf8"));
      expect(readFileSync(file, "utf8")).toBe("two\n");
      expect(statSync(file).mode & 0o777).toBe(0o640);
      expect(readdirSync(dir)).toEqual(["artifact.html"]);

      const missing = join(dir, "no-such-dir", "x.html");
      expect(() => writeFileAtomic(missing, "x", "utf8")).toThrow();
      expect(readdirSync(dir)).toEqual(["artifact.html"]);

      // a file written over a symlink replaces the link itself, never the target
      const target = join(dir, "target.txt");
      writeFileSync(target, "outside");
      const link = join(dir, "link.html");
      symlinkSync(target, link);
      writeFileAtomic(link, "new", "utf8");
      expect(readFileSync(link, "utf8")).toBe("new");
      expect(readFileSync(target, "utf8")).toBe("outside");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("scriptTagProblems()", () => {
  it("accepts a pinned jsDelivr tag with SRI + anonymous CORS and a pinned Tailwind Play tag without SRI", () => {
    expect(
      scriptTagProblems({
        src: "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js",
        integrity: "sha384-abcdefABCDEF0123456789+/abcdefABCDEF0123456789+/ab",
        crossorigin: "anonymous",
      }),
    ).toEqual([]);
    expect(scriptTagProblems({ src: "https://cdn.tailwindcss.com/3.4.17" })).toEqual([]);
  });

  it("rejects unpinned versions, missing SRI, bad crossorigin, other hosts and non-https URLs", () => {
    expect(scriptTagProblems({ src: "https://cdn.jsdelivr.net/npm/chart.js@latest/dist/chart.umd.js" }).join("|")).toMatch(/pin|version/);
    expect(scriptTagProblems({ src: "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.js" }).join("|")).toMatch(/integrity/);
    expect(
      scriptTagProblems({
        src: "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.js",
        integrity: "sha384-abcdefABCDEF0123456789+/abcdefABCDEF0123456789+/ab",
        crossorigin: "use-credentials",
      }).join("|"),
    ).toMatch(/crossorigin/);
    expect(scriptTagProblems({ src: "https://evil.example/lib@1.0.0/x.js" }).join("|")).toMatch(/host|origin|allowed/i);
    expect(scriptTagProblems({ src: "http://cdn.jsdelivr.net/npm/chart.js@4.4.7/x.js" }).join("|")).toMatch(/https/);
    expect(scriptTagProblems({ src: "" }).join("|")).toMatch(/src/);
    expect(scriptTagProblems({ src: "https://cdn.tailwindcss.com/3.4.17", integrity: "sha384-x" }).join("|")).toMatch(/tailwind|integrity/i);
  });
});
