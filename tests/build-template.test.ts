// scripts/build-template.mjs: the Document Kit stripper (stripJs / stripCss),
// its safety net (checkScript / checkStyle), the template assembly
// (buildTemplate) and the CLI. The committed template is held equal to the
// build's output here, and every stripping rule is pinned on small inputs so
// a tokenizer regression shows up as a named case, not as a drifted template.
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { KIT_END, KIT_START } from "../scripts/forge.mjs";
import { buildTemplate, checkScript, checkStyle, stripCss, stripJs } from "../scripts/build-template.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = resolve(ROOT, "scripts/build-template.mjs");
const TEMPLATE_PATH = resolve(ROOT, "resources/artifact-forger/_template.html");
const SOURCE_PATH = resolve(ROOT, "resources/artifact-forger/_document-kit.html");
const TEMPLATE = readFileSync(TEMPLATE_PATH, "utf8");
const SOURCE = readFileSync(SOURCE_PATH, "utf8");
const build = buildTemplate(TEMPLATE, SOURCE);
const KIT_COMMENT = SOURCE.slice(0, SOURCE.indexOf("  <style>\n"));
const STYLE_ELEMENT = SOURCE.slice(SOURCE.indexOf("  <style>\n"), SOURCE.indexOf("  </style>\n") + "  </style>\n".length);
const SCRIPT_ELEMENT = SOURCE.slice(SOURCE.indexOf("  <script>\n"), SOURCE.indexOf("  </script>\n") + "  </script>\n".length);
const body = (element: string, tag: string) => element.slice(("  <" + tag + ">\n").length, element.lastIndexOf("  </" + tag + ">"));
const startOf = (needle: string) => TEMPLATE.indexOf(needle);

const dirs: string[] = [];
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), "build-template-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("stripper: JS comments", () => {
  it("drops full-line line and block comments, whatever their indentation", () => {
    expect(stripJs("  // a\n  b();\n\t/* c */\n\n")).toBe("b();\n");
  });

  it("keeps the code of a line that ends in a comment, without the trailing whitespace", () => {
    expect(stripJs("      if (!doc) return; /* dashboard artifact: kit stays inert */\n")).toBe("if (!doc) return;\n");
    expect(stripJs("a(); // done")).toBe("a();");
    expect(stripJs("a(); /* done */")).toBe("a();");
  });

  it("leaves one space between two tokens a comment separated, and never adds to or collapses the whitespace beside one", () => {
    expect(stripJs("a/* c */b;\n")).toBe("a b;\n");
    expect(stripJs("a /* c */b;\n")).toBe("a b;\n");
    expect(stripJs("a/* c */ b;\n")).toBe("a b;\n");
    expect(stripJs("a /* c */ b;\n")).toBe("a  b;\n");
    expect(stripJs("foo(/* c */x);\n")).toBe("foo( x);\n");
  });

  it("keeps one line break per line terminator of a multi-line comment", () => {
    expect(stripJs("return /* a\n   b */ x;\n")).toBe("return\nx;\n");
    expect(stripJs("a /*\n\n   still the comment\n*/ b;\n")).toBe("a\nb;\n");
    // at the start of the body nothing precedes the comment: no space
    expect(stripJs("/* head */ x;\n")).toBe("x;\n");
  });
});

describe("stripper: literals come out byte for byte", () => {
  it("keeps `//` and `/*` inside strings, and still strips the comment after them", () => {
    expect(stripJs("  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); // w3 ns\n")).toBe(
      "const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');\n"
    );
    expect(stripJs("  const s = '/* not a comment */' + \"// neither\"; /* but this is */\n")).toBe("const s = '/* not a comment */' + \"// neither\";\n");
  });

  it("keeps escape sequences: an escaped quote, a hex escape, a trailing backslash with its continuation line", () => {
    expect(stripJs("  const s = 'it\\'s // fine \\u2026';\n")).toBe("const s = 'it\\'s // fine \\u2026';\n");
    // the backslash-newline continuation makes the next line's leading whitespace string content
    expect(stripJs("  const s = 'a\\\n   b'; // c\n")).toBe("const s = 'a\\\n   b';\n");
  });

  it("keeps braces and quotes inside strings", () => {
    expect(stripJs("  x = '{' + \"}\" + '\"' + \"'\" + '{}';\n")).toBe("x = '{' + \"}\" + '\"' + \"'\" + '{}';\n");
  });

  it("keeps regex literals with escapes and character classes, and still strips what follows", () => {
    expect(stripJs("  const clean = parseFloat(v.replace(/[^0-9.\\-]/g, '')); // digits\n")).toBe("const clean = parseFloat(v.replace(/[^0-9.\\-]/g, ''));\n");
    expect(stripJs("  const r = /[\\/]*[\\/]/.source; // comment markers inside\n")).toBe("const r = /[\\/]*[\\/]/.source;\n");
    expect(stripJs("  const slash = /[/]/.test('/'); // slash inside the class\n")).toBe("const slash = /[/]/.test('/');\n");
  });

  it("copies multi-line template literals whole — `${}` parts included, so a comment written there survives — and keeps the whitespace of their lines", () => {
    expect(stripJs("  const tpl = `a // ${x /* y */}\n\n  b`;\n")).toBe("const tpl = `a // ${x /* y */}\n\n  b`;\n");
  });

  it("keeps non-ASCII text as the same bytes", () => {
    const out = stripJs("  out.textContent = '— Σ x̄ \\u2026 → ✓'; // — a comment\n");
    expect(out).toBe("out.textContent = '— Σ x̄ \\u2026 → ✓';\n");
    expect(Buffer.from(out, "utf8")).toEqual(Buffer.from("out.textContent = '— Σ x̄ \\u2026 → ✓';\n", "utf8"));
  });

  it("fails on an unterminated string, template, regex or comment, naming the line", () => {
    expect(() => stripJs("a;\nconst s = 'never\nclosed';")).toThrow("unterminated string at line 2");
    expect(() => stripJs("const t = `never\nclosed;")).toThrow("unterminated template literal at line 1");
    // a template literal may span lines: terminated is fine, and its lines stay as they are
    expect(stripJs("  const t = `never\n  closed`;\n")).toBe("const t = `never\n  closed`;\n");
    expect(() => stripJs("const r = /never\nclosed/;")).toThrow("unterminated regex literal at line 1");
    expect(() => stripJs("a;\n/* never closed")).toThrow("unterminated block comment at line 2");
  });
});

describe("stripper: regex or division", () => {
  it("keeps a `/` that divides as division — after an identifier, a number, a literal, `)`, `]`, `++`, `--`, `this`, `super`, `null` — so the comment behind it is still stripped", () => {
    const src =
      "  const aspect = w / h; // divides\n" +
      "  const dt = (now - lastTime) / 1000, k = arr[0] / 2, p = a++ / 2, q = b-- / 2; // divides\n" +
      "  const r = this.x / 2, s = super.x / 2, t = null / 2, u = true / 2, v = 10 / 2, w = '5' / 2, y = (a + b) / 2, z = f(x) / 2; // divides\n";
    expect(stripJs(src)).toBe(
      "const aspect = w / h;\n" +
        "const dt = (now - lastTime) / 1000, k = arr[0] / 2, p = a++ / 2, q = b-- / 2;\n" +
        "const r = this.x / 2, s = super.x / 2, t = null / 2, u = true / 2, v = 10 / 2, w = '5' / 2, y = (a + b) / 2, z = f(x) / 2;\n"
    );
    // a quote after a dividing slash is a string, not the end of a regex
    expect(stripJs("  const q = w / h, s = 'a';\n")).toBe("const q = w / h, s = 'a';\n");
  });

  it("keeps a regex after `return`, after an operator, after a punctuator and after a control-flow header — a quote in it is not a string", () => {
    // each regex holds a quote: read as division, the quote would open a string that never closes
    expect(stripJs("function f(x) {\n  return /['\"]/g.test(x); // tail\n}\n")).toBe("function f(x) {\nreturn /['\"]/g.test(x);\n}\n");
    expect(stripJs("  const isSlash = e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag); // guards\n")).toBe(
      "const isSlash = e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag);\n"
    );
    expect(stripJs("  const list = [/a/, /b/], o = { re: /c/ }, m = s.match(/d/), cut = s.split(/'/); // positions\n")).toBe(
      "const list = [/a/, /b/], o = { re: /c/ }, m = s.match(/d/), cut = s.split(/'/);\n"
    );
    expect(stripJs("if (c) /'/.test(x); // header\nwhile (a / b) /'/.test(x); // divides inside, regex after\nfor (i = 0; i < n / 2; i++) /'/.test(x);\n")).toBe(
      "if (c) /'/.test(x);\nwhile (a / b) /'/.test(x);\nfor (i = 0; i < n / 2; i++) /'/.test(x);\n"
    );
  });
});

describe("stripper: line structure", () => {
  it("removes indentation, trailing whitespace and blank lines, and never joins two lines", () => {
    expect(stripJs("\n  \n\t a = 1; \t\n\n\nb = 2;\n  \n")).toBe("a = 1;\nb = 2;\n");
    expect(stripJs("a;\nb;\n")).toBe("a;\nb;\n");
    const lines = (s: string) => s.split("\n").length - 1;
    const kitJs = body(SCRIPT_ELEMENT, "script");
    const stripped = stripJs(kitJs);
    expect(lines(stripped)).toBeLessThan(lines(kitJs));
    expect(stripped.endsWith("\n")).toBe(true);
  });

  it("keeps the line break automatic semicolon insertion depends on — bare, and across a multi-line comment", () => {
    expect(stripJs("function f() {\n  return\n    x;\n}\n")).toBe("function f() {\nreturn\nx;\n}\n");
    expect(stripJs("function f() {\n  return /* keep\n    the break */ x;\n}\n")).toBe("function f() {\nreturn\nx;\n}\n");
    // one line before, one line after
    expect(stripJs("function f() {\n  return /* one line */ x;\n}\n")).toBe("function f() {\nreturn  x;\n}\n");
    // the behaviour follows the bytes: a multi-line comment is a break, a one-line comment is not
    const run = (code: string) => new Function("x", stripJs(code))(7);
    expect(run("return\n x;")).toBeUndefined();
    expect(run("return /* keep\n the break */ x;")).toBeUndefined();
    expect(run("return /* one line */ x;")).toBe(7);
  });

  it("on the kit's own bodies it equals the naive strip (block comments cut, lines trimmed, blank lines dropped)", () => {
    // valid as a reference because the kit holds no `//` comment and no comment marker inside a string
    const naive = (text: string) =>
      text
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\n") + "\n";
    expect(naive(body(SCRIPT_ELEMENT, "script"))).toBe(stripJs(body(SCRIPT_ELEMENT, "script")));
    expect(naive(body(STYLE_ELEMENT, "style"))).toBe(stripCss(body(STYLE_ELEMENT, "style")));
  });

  it("is idempotent: stripping twice equals stripping once", () => {
    const samples: [string, (text: string) => string][] = [
      ["  a /* c */ b; // d\n\n\t/* e\n   f */ g;\n", stripJs],
      ["const s = 'a\\\n  b', t = `c\n  d`, r = /[/]; // h\n", stripJs],
      [body(SCRIPT_ELEMENT, "script"), stripJs],
      [body(STYLE_ELEMENT, "style"), stripCss],
      ["  a { /* c */ b: 1; }\n\n\t/* d\n   e */\n", stripCss],
    ];
    for (const [sample, strip] of samples) expect(strip(strip(sample))).toBe(strip(sample));
  });
});

describe("stripper: CSS", () => {
  it("strips comments in every position: whole line, inside a rule, at the end of a line, before a brace, across lines", () => {
    expect(
      stripCss(
        "    /* head */\n" +
          "    .a { /* in rule */ color: red; /* end */ }\n" +
          "\n" +
          "    /* between */\n" +
          "    .b /* before the brace */ { x: 1; }\n" +
          "    /* multi\n" +
          "       line */\n" +
          "    .c { y: 2 }\n"
      )
    ).toBe(".a {  color: red;  }\n.b  { x: 1; }\n.c { y: 2 }\n");
  });

  it("leaves strings alone: a comment marker, leading spaces, braces and `//` inside them are content", () => {
    expect(stripCss('    .a::before { content: "/* not a comment */"; }\n')).toBe('.a::before { content: "/* not a comment */"; }\n');
    expect(stripCss('    .b::after { content: " \\25B2"; }\n')).toBe('.b::after { content: " \\25B2"; }\n');
    expect(stripCss('    .c { font: \'a // b\'; content: "{"; content: \'}\'; }\n')).toBe(".c { font: 'a // b'; content: \"{\"; content: '}'; }\n");
    // `//` is never a comment in CSS
    expect(stripCss("    .d { background: url(https://x.test//y) } /* but this */\n")).toBe(".d { background: url(https://x.test//y) }\n");
    expect(() => stripCss(".e { font: 'never\nclosed'; }")).toThrow("unterminated string at line 1");
    expect(() => stripCss(".e { } /* never closed")).toThrow("unterminated block comment at line 1");
  });

  it("never joins lines, and drops blank lines", () => {
    expect(stripCss("  @media print {\n\n    .doc { display: block;\n      max-width: none; }\n  }\n")).toBe("@media print {\n.doc { display: block;\nmax-width: none; }\n}\n");
  });

  it("brace check ignores braces inside strings and rejects an unclosed rule or a stray closing brace", () => {
    expect(() => checkStyle('a { content: "{"; b: \'}\' }\n@media print { .doc { } }')).not.toThrow();
    expect(() => checkStyle('a { content: "\\"{"; }')).not.toThrow();
    expect(() => checkStyle("")).not.toThrow();
    expect(() => checkStyle('a { content: "an \\"unterminated; }')).toThrow("kit stylesheet: unterminated string at line 1");
    expect(() => checkStyle("a { b: 1;")).toThrow("kit stylesheet: unbalanced braces (1 rule left open)");
    expect(() => checkStyle("@media print { a { b: 1;")).toThrow("kit stylesheet: unbalanced braces (2 rules left open)");
    expect(() => checkStyle("a { } }")).toThrow("kit stylesheet: unbalanced braces (a closing brace with no rule open)");
    expect(() => checkStyle('a { content: "never closed; }')).toThrow("kit stylesheet: unterminated string at line 1");
  });

  it("script check compiles without running: a syntax error is reported, and code that would throw is never executed", () => {
    expect(() => checkScript("(function () { var x = ; })();")).toThrow("kit script does not parse:");
    expect(() => checkScript("globalThis.__buildTemplateRan = true; throw new Error('ran');")).not.toThrow();
    expect((globalThis as Record<string, unknown>).__buildTemplateRan).toBeUndefined();
  });
});

describe("build the template from the kit source", () => {
  it("the committed template is the build's output byte for byte, and rendering it again is a fixed point", () => {
    expect(build.text).toBe(TEMPLATE);
    expect(buildTemplate(build.text, SOURCE).text).toBe(TEMPLATE);
    expect(build.sizes.style.stripped).toBeLessThan(build.sizes.style.readable);
    expect(build.sizes.script.stripped).toBeLessThan(build.sizes.script.readable);
    // the descriptive comment and the tag lines pass through, each closing tag on its own line
    expect(TEMPLATE).toContain(KIT_COMMENT + "  <style>\n");
    expect(TEMPLATE).toContain("\n  </style>\n  <script>\n");
    expect(TEMPLATE).toContain("\n  </script>\n  " + KIT_END + "\n");
  });

  it("the generated note names the command and the source, and no tag, marker or contract string", () => {
    expect(KIT_COMMENT).toContain("npm run build:template");
    expect(KIT_COMMENT).toContain("resources/artifact-forger/_document-kit.html");
    expect(KIT_COMMENT).not.toMatch(/<\/?(style|script)>|GENRE:|contract:artifact-forger/);
  });

  it("copies everything before the start-marker line's newline and from the end-marker line's indentation byte for byte, and replaces only the span", () => {
    const startAt = TEMPLATE.indexOf(KIT_START);
    const endAt = TEMPLATE.indexOf(KIT_END);
    const marked =
      TEMPLATE.slice(0, startAt - 2) + "<!-- before -->\n  " + KIT_START + " <!-- on the start line -->" +
      TEMPLATE.slice(startAt + KIT_START.length, endAt - 2).replace("  <style>\n", "  <style>\n<!-- stale span -->\n") +
      "  " + KIT_END + " <!-- on the end line -->" + TEMPLATE.slice(endAt + KIT_END.length) + "<!-- after -->\n";
    const out = buildTemplate(marked, SOURCE).text;
    const prefix = out.slice(0, out.indexOf("<!-- on the start line -->\n") + "<!-- on the start line -->\n".length);
    const suffix = out.slice(out.indexOf("  " + KIT_END));
    expect(prefix).toBe(TEMPLATE.slice(0, startAt - 2) + "<!-- before -->\n  " + KIT_START + " <!-- on the start line -->\n");
    expect(suffix).toBe("  " + KIT_END + " <!-- on the end line -->" + TEMPLATE.slice(endAt + KIT_END.length) + "<!-- after -->\n");
    expect(out.slice(prefix.length, out.length - suffix.length)).toBe(TEMPLATE.slice(startAt + KIT_START.length + 1, endAt - 2));
    expect(out).not.toContain("<!-- stale span -->");
    // the output is its own output, whatever sits outside the span
    expect(buildTemplate(out, SOURCE).text).toBe(out);
  });

  it("a source that ends on its closing script tag without a final newline renders the same template: the end marker keeps its own line, and the output is a fixed point", () => {
    const noNewline = SOURCE.replace(/\n$/, "");
    const out = buildTemplate(TEMPLATE, noNewline).text;
    expect(out).toBe(TEMPLATE);
    expect(out).toContain("\n  </script>\n  " + KIT_END + "\n");
    // re-rendering the output neither appends another closing tag nor glues the end marker to it
    expect(buildTemplate(out, noNewline).text).toBe(out);
    expect(out.split("</script>").length - 1).toBe(TEMPLATE.split("</script>").length - 1);
  });

  it("reports each malformed template before anything is rendered", () => {
    const cases: [string, string, RegExp][] = [
      ["start marker missing", TEMPLATE.replace(KIT_START, "<!-- gone -->"), /kit start marker not found exactly once/],
      ["start marker twice", TEMPLATE.replace(KIT_END, KIT_END + "\n" + KIT_START), /kit start marker not found exactly once/],
      ["end marker missing", TEMPLATE.replace(KIT_END, "<!-- gone -->"), /kit end marker not found exactly once/],
      ["end marker before the start marker", TEMPLATE.replace(KIT_START, "@@").replace(KIT_END, KIT_START).replace("@@", KIT_END), /kit end marker precedes the start marker/],
      [
        "markers on one line",
        TEMPLATE.slice(0, startOf(KIT_START) + KIT_START.length) + TEMPLATE.slice(startOf(KIT_END)),
        /kit markers must each sit on their own line/,
      ],
    ];
    for (const [name, template, expected] of cases) {
      expect(() => buildTemplate(template, SOURCE), name).toThrow(expected);
    }
  });

  it("reports each malformed kit source before anything is rendered", () => {
    const cases: [string, string, RegExp][] = [
      ["a second style element", SOURCE + STYLE_ELEMENT, /kit source .*_document-kit\.html: expected the descriptive comment/],
      ["script before style", KIT_COMMENT + SCRIPT_ELEMENT + STYLE_ELEMENT, /expected the descriptive comment/],
      ["closing script tag missing", SOURCE.replace("  </script>\n", ""), /expected the descriptive comment/],
      ["a tag not alone on its line", SOURCE.replace("  <style>\n", "  <style> .doc {}\n"), /expected the descriptive comment/],
      ["a tag line that does not end", SOURCE.replace("  <script>\n", "  <script> "), /expected the descriptive comment/],
      ["lines between the two elements", SOURCE.replace("  </style>\n", "  </style>\n<!-- between -->\n"), /expected the descriptive comment/],
      ["lines after the script element", SOURCE + "<!-- after -->\n", /expected the descriptive comment/],
    ];
    for (const [name, source, expected] of cases) {
      expect(() => buildTemplate(TEMPLATE, source), name).toThrow(expected);
    }
  });

  it("package.json's build:template script targets the build, which imports only node built-ins and package files", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
    expect(pkg.scripts["build:template"]).toBe("node scripts/build-template.mjs");
    const script = readFileSync(SCRIPT, "utf8");
    for (const line of script.split("\n").filter((l) => l.startsWith("import "))) {
      expect(line).toMatch(/^import \{[^}]+\} from "(node:[a-z/]+|\.\/(?:lib\/)?[a-z-]+\.mjs)";$/);
    }
    // the kit boundary keeps one definition: the markers come from scripts/forge.mjs
    expect(script).not.toContain("GENRE:");
  });
});

describe("build-template CLI", () => {
  const run = (args: string[], cwd = ROOT) => spawnSync(args[0], args.slice(1), { cwd, encoding: "utf8" });

  it("is inert on import: no output, no file", () => {
    const before = readFileSync(TEMPLATE_PATH);
    const imported = run(["node", "--input-type=module", "-e", "await import('./scripts/build-template.mjs')"]);
    expect(imported.status, imported.stderr).toBe(0);
    expect(imported.stdout).toBe("");
    expect(imported.stderr).toBe("");
    expect(readFileSync(TEMPLATE_PATH).equals(before)).toBe(true);
    expect(run(["grep", "-nE", "child_process|spawn|\\bfetch\\(", "scripts/build-template.mjs"]).status).toBe(1);
  });

  it("on the repo: exits 0, reports up to date with the body and template sizes, and leaves the template as it is", () => {
    const before = readFileSync(TEMPLATE_PATH);
    const result = run(["npm", "run", "build:template", "--silent"]);
    expect(result.status, result.stderr).toBe(0);
    const { style, script, template } = build.sizes;
    expect(result.stdout).toContain("<style>: " + style.readable + " bytes readable → " + style.stripped + " bytes stripped");
    expect(result.stdout).toContain("<script>: " + script.readable + " bytes readable → " + script.stripped + " bytes stripped");
    expect(result.stdout).toContain("template: " + template.before + " bytes → " + template.after + " bytes");
    expect(result.stdout).toContain("up to date");
    expect(result.stdout).not.toContain("wrote");
    expect(readFileSync(TEMPLATE_PATH).equals(before)).toBe(true);
  });

  it("--check exits 0 when current, 1 when stale and writes nothing; an unknown argument exits 2 with the usage line", () => {
    const before = readFileSync(TEMPLATE_PATH);
    const ok = run(["node", SCRIPT, "--check"]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("up to date: " + TEMPLATE_PATH);
    expect(ok.stdout).not.toContain("wrote");
    expect(readFileSync(TEMPLATE_PATH).equals(before)).toBe(true);

    const dir = tmp();
    mkdirSync(join(dir, "scripts"));
    mkdirSync(join(dir, "resources", "artifact-forger"), { recursive: true });
    copyFileSync(SCRIPT, join(dir, "scripts/build-template.mjs"));
    copyFileSync(resolve(ROOT, "scripts/forge.mjs"), join(dir, "scripts/forge.mjs"));
    cpSync(resolve(ROOT, "scripts/lib"), join(dir, "scripts/lib"), { recursive: true });
    copyFileSync(TEMPLATE_PATH, join(dir, "resources/artifact-forger/_template.html"));
    const source = join(dir, "resources/artifact-forger/_document-kit.html");
    const template = join(dir, "resources/artifact-forger/_template.html");
    writeFileSync(source, SOURCE.replace("var usedIds = {};", "var usedIds = {}; var edited = true;"));
    const stale = run(["node", join(dir, "scripts/build-template.mjs"), "--check"]);
    expect(stale.status).toBe(1);
    expect(stale.stdout).toContain("stale: " + template);
    expect(stale.stdout).not.toContain("wrote");
    expect(readFileSync(template).equals(before)).toBe(true);

    const bad = run(["node", SCRIPT, "--bogus"]);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain("usage: node scripts/build-template.mjs [--check]");
    expect(bad.stdout).toBe("");
  });

  it("on a copy: a kit source that breaks the build exits 1 with a plain message and leaves the template copy untouched; a sound one is up to date, an edited one is written", () => {
    const dir = tmp();
    mkdirSync(join(dir, "scripts"));
    mkdirSync(join(dir, "resources", "artifact-forger"), { recursive: true });
    // the build imports the marker constants from scripts/forge.mjs, so the copy travels with it
    copyFileSync(SCRIPT, join(dir, "scripts/build-template.mjs"));
    copyFileSync(resolve(ROOT, "scripts/forge.mjs"), join(dir, "scripts/forge.mjs"));
    cpSync(resolve(ROOT, "scripts/lib"), join(dir, "scripts/lib"), { recursive: true });
    copyFileSync(TEMPLATE_PATH, join(dir, "resources/artifact-forger/_template.html"));
    const source = join(dir, "resources/artifact-forger/_document-kit.html");
    const template = join(dir, "resources/artifact-forger/_template.html");
    const before = readFileSync(template);

    writeFileSync(source, SOURCE);
    const sound = run(["node", join(dir, "scripts/build-template.mjs")]);
    expect(sound.status, sound.stderr).toBe(0);
    expect(sound.stdout).toContain("up to date");
    expect(readFileSync(template).equals(before)).toBe(true);

    // an edited source is written: the copy becomes the build's output, and the next run is up to date
    const edited = SOURCE.replace("var usedIds = {};", "var usedIds = {}; var edited = true;");
    writeFileSync(source, edited);
    const wrote = run(["node", join(dir, "scripts/build-template.mjs")]);
    expect(wrote.status, wrote.stderr).toBe(0);
    expect(wrote.stdout).toContain("wrote " + template);
    expect(wrote.stdout).not.toContain("up to date");
    expect(readFileSync(template, "utf8")).toBe(buildTemplate(before.toString("utf8"), edited).text);
    expect(run(["node", join(dir, "scripts/build-template.mjs")]).stdout).toContain("up to date");
    // the failure cases below compare against the untouched copy
    writeFileSync(template, before);

    const cases: [string, string, RegExp][] = [
      ["a script that does not parse", SOURCE.replace("document.querySelector('.doc');", "document.querySelector('.doc';"), /kit script does not parse: /],
      [
        "an unclosed stylesheet rule",
        SOURCE.replace(".doc-toc ol { list-style: none; margin: 0; padding: 0; }", ".doc-toc ol { list-style: none; margin: 0; padding: 0;"),
        /kit stylesheet: unbalanced braces \(1 rule left open\)/,
      ],
      [
        "an unterminated block comment",
        SOURCE.replace("/* ---- before/after slider (pointer + keyboard, ARIA slider) ---- */", "/* ---- before/after slider (pointer + keyboard, ARIA slider) ----"),
        /unterminated block comment at line \d+/,
      ],
    ];
    for (const [name, text, expected] of cases) {
      writeFileSync(source, text);
      const failed = run(["node", join(dir, "scripts/build-template.mjs")]);
      expect(failed.status, name).toBe(1);
      expect(failed.stderr, name).toMatch(expected);
      expect(failed.stdout, name).toBe("");
      expect(readFileSync(template).equals(before), name).toBe(true);
    }

    // a missing kit source is named, and nothing is written
    rmSync(source);
    const missing = run(["node", join(dir, "scripts/build-template.mjs")]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("cannot read " + source);
    expect(readFileSync(template).equals(before)).toBe(true);
  });
});
