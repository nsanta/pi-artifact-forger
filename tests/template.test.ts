import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const template = readFileSync(resolve(ROOT, "resources/artifact-forger/_template.html"), "utf8");

describe("canonical template design contract", () => {
  it("keeps the design system markers", () => {
    for (const marker of ["THEMES", "DEFAULT_PALETTE = 'dusk'", "applyTheme", "renderAllMermaid", "updateChartsTheme", "diagram-stage"]) {
      expect(template).toContain(marker);
    }
  });

  it("pins CDN builds and never floats @latest", () => {
    for (const pin of ["mermaid@11.4.1", "chart.js@4.4.7", "lucide@0.460.0", "cdn.tailwindcss.com/3.4.17"]) {
      expect(template).toContain(pin);
    }
    expect(template).not.toMatch(/@latest/);
    // no bare, unpinned Tailwind Play URL
    expect(template).not.toMatch(/cdn\.tailwindcss\.com["/](?![0-9])/);
  });

  it("pins every jsDelivr script with an SRI hash and CORS mode", () => {
    const scripts = [...template.matchAll(/<script\b[^>]*\bsrc="(https:\/\/cdn\.jsdelivr\.net[^"]*)"[^>]*>/g)];
    expect(scripts.length).toBeGreaterThanOrEqual(3);
    for (const [tag, src] of scripts) {
      expect(tag, src).toMatch(/\sintegrity="sha384-[A-Za-z0-9+/]+=*"/);
      expect(tag, src).toMatch(/\scrossorigin="anonymous"/);
    }
  });

  it("supports the diagram look knob (classic|neo|handDrawn compatible)", () => {
    // theme 'base' + themeVariables is the palette-agnostic path the rules rely on
    expect(template).toContain("theme: 'base'");
    expect(template).toContain("themeVariables");
  });

  it("sizes diagrams from a fit-to-container baseline, not natural scale", () => {
    // 100% must adapt to diagram size: fit computed from viewBox vs stage box,
    // applied as explicit pixel width (mermaid's width:100%/max-width collapses
    // to the browser's 300x150 default inside a flex wrapper)
    for (const marker of ["measureDiagram", "computeFit", "applyDiagramSize", "state.natural[id]", "viewBox"]) {
      expect(template).toContain(marker);
    }
    expect(template).toContain("Math.min(availW / nat.w, availH / nat.h)");
    // the old transform-scale approach must not come back
    expect(template).not.toContain("style.transform = `scale(");
    // flex centering must stay overflow-safe (scrollable when zoomed in)
    expect(template).toContain('class="m-auto"');
    expect(template).not.toContain("items-center justify-center\">\n          <div id=");
  });

  it("is a complete html document", () => {
    expect(template.trimStart().startsWith("<!DOCTYPE html>")).toBe(true);
    expect(template.trimEnd().endsWith("</html>")).toBe(true);
  });
});

describe("document kit contract", () => {
  const kitStart = template.indexOf("<!-- GENRE:DOCUMENT KIT -->");
  const kitEnd = template.indexOf("<!-- /GENRE:DOCUMENT KIT -->");
  const kit = kitStart >= 0 && kitEnd > kitStart ? template.slice(kitStart, kitEnd) : "";
  const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

  it("marks the contract version and delimits both layout blocks exactly once", () => {
    expect(count(template, "contract:artifact-forger v7")).toBe(1);
    expect(count(template, "<!-- GENRE:DASHBOARD STARTER -->")).toBe(1);
    expect(count(template, "<!-- /GENRE:DASHBOARD STARTER -->")).toBe(1);
    expect(count(template, "<!-- GENRE:DOCUMENT KIT -->")).toBe(1);
    expect(count(template, "<!-- /GENRE:DOCUMENT KIT -->")).toBe(1);
  });

  it("ships the contract v7 Content-Security-Policy meta in the head", () => {
    const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/.exec(template);
    expect(meta, "CSP meta").toBeTruthy();
    const policy = new Map(
      meta![1]
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [name, ...sources] = part.split(/\s+/);
          return [name, sources.join(" ")];
        })
    );
    expect(policy.get("default-src")).toBe("'none'");
    expect(policy.get("base-uri")).toBe("'none'");
    expect(policy.get("connect-src")).toBe("'none'");
    expect(policy.get("frame-src")).toBe("'none'");
    expect(policy.get("object-src")).toBe("'none'");
    expect(policy.get("form-action")).toBe("'none'");
    expect(policy.get("worker-src")).toBe("blob:");
    expect(policy.get("script-src")).toContain("https://cdn.jsdelivr.net");
    expect(policy.get("script-src")).toContain("'unsafe-eval'"); // sandboxed playground blob worker only
    const head = template.slice(0, template.indexOf("</head>"));
    expect(head.indexOf("Content-Security-Policy")).toBeLessThan(head.indexOf("cdn.tailwindcss.com"));
    expect(head.indexOf("Content-Security-Policy")).toBeLessThan(head.indexOf("fonts.googleapis.com"));
  });

  it("keeps the kit self-inert: .doc-scoped CSS and DOM-guarded JS", () => {
    const css = kit
      .slice(kit.indexOf("<style>"), kit.indexOf("</style>"))
      .replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim());
    expect(selectors.length).toBeGreaterThan(20);
    for (const sel of selectors) {
      expect(sel.startsWith("@") || sel.includes(".doc")).toBe(true);
    }
    const js = kit.slice(kit.indexOf("<script>"), kit.lastIndexOf("</script>"));
    expect(js).toContain("querySelector('.doc')");
    expect(js).toContain("if (!doc) return");
    // F3: checklist persistence is deliberately absent in v1
    expect(js).not.toContain("localStorage");
  });

  it("validates static figure numbering authored by the agent", () => {
    expect(kit).toContain("Fig\\.");
    expect(kit).toContain("expected Fig.");
  });

  it("defers shared boot until the document is parsed (fit-before-kit race)", () => {
    // boot must not run while the kit <style> is still unparsed, or diagram
    // fitting measures an unstyled layout and the svg overflows the stage
    expect(template).toContain("document.readyState === 'loading'");
    expect(template).toContain("addEventListener('DOMContentLoaded', bootShared)");
    // fit system re-applies on load as belt-and-suspenders (shared region)
    expect(template).toContain("addEventListener('load', reapplyAll)");
    // shared render must tolerate a stripped kit (dashboard artifacts)
    expect(template).toContain("typeof measureDiagram === 'function'");
  });

  it("keeps kit CSS token-pure (no hex literals — token purity enforced)", () => {
    const css = kit
      .slice(kit.indexOf("<style>"), kit.indexOf("</style>"))
      .replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3}\b|#[0-9a-fA-F]{6}\b/);
  });

  it("ships batch-3 interactive vocabulary with library guards", () => {
    for (const marker of [
      ".webgl-stage",
      ".param-panel",
      ".sm-sim",
      ".graph-stage",
      ".ba-slider",
      ".col-menu",
      ".playground-output",
      "--syntax-1",
      "theme:change",
      "typeof THREE === 'undefined'",
      "typeof hljs !== 'undefined'",
      "typeof cytoscape === 'undefined'",
      "webglcontextlost",
      "worker.terminate()",
    ]) {
      expect(kit).toContain(marker);
    }
    // M1: no parallel syntax color pipeline — highlighting reads token vars
    expect(kit).toContain("pre.doc-code[data-lang] .hljs-keyword");
  });

  it("ships PRINT-MODE v4 in the shared region: sheets, margin boxes, identity, clones, presets", () => {
    const dashEnd = template.indexOf("<!-- /GENRE:DASHBOARD STARTER -->");
    const printJs = template.indexOf("/* PRINT-MODE:BEGIN");
    expect(printJs).toBeGreaterThan(dashEnd);
    expect(printJs).toBeLessThan(kitStart);
    const printCss = template.slice(template.indexOf("PRINT-MODE v4 — shared print styling"), template.indexOf("</style>"));
    // page setup: default sheet + named sheets + margin boxes fed by identity vars
    for (const marker of [
      "size: A4",
      "@page sheet-letter",
      "@page sheet-a4-landscape",
      'html[data-page="letter"] body { page: sheet-letter; }',
      ".doc-landscape { page: sheet-a4-landscape; }",
      "counter(page)",
      "counter(pages)",
      "var(--print-title, \"\")",
      "var(--print-stamp, \"\")",
      "var(--print-footer, \"\")",
      "--print-bg",
      'html:not([data-print-mode="as-is"])',
      'html[data-print="economy"]',
      'html[data-breaks="h2"]',
      "-webkit-print-color-adjust",
      "print-color-adjust",
      ".has-print-clone",
      ".diagram-print",
      "#swatch-strip",
      "html[data-cover] body > header",
    ]) {
      expect(printCss, marker).toContain(marker);
    }
    // handlers: identity at boot, synchronous chart re-theme, no mode flip
    const printJsBlock = template.slice(printJs, template.indexOf("/* PRINT-MODE:END */"));
    for (const marker of [
      "applyPrintIdentity",
      "metaValue('artifact-version')",
      "metaValue('artifact-date')",
      "metaValue('artifact-status')",
      "metaValue('artifact-source')",
      "--print-stamp",
      "--print-footer",
      "@page :first",
      "function printTheme()",
      "beforeprint",
      "afterprint",
      "updateChartsTheme(printTheme())",
      "updateChartsTheme(getActiveTheme())",
    ]) {
      expect(printJsBlock, marker).toContain(marker);
    }
    // the old mode flip + localStorage write-back must not come back
    expect(template).not.toContain("printRestoreMode");
    expect(printJsBlock).not.toContain("localStorage");
    // boot composes identity before anything renders; clones flag readiness
    expect(template).toMatch(/function bootShared\(\) \{\s*applyPrintIdentity\(\);\s*initCharts\(\);\s*applyTheme\(\);/);
    for (const marker of ["data-print-ready", "svg-print-", "has-print-clone", "mermaidConfig(THEMES[state.palette].light)", "devicePixelRatio: Math.max(window.devicePixelRatio || 1, 2)"]) {
      expect(template, marker).toContain(marker);
    }
    // head: identity meta tags + header print button
    for (const name of ["artifact-version", "artifact-date", "artifact-status", "artifact-source"]) {
      expect(template).toContain(`<meta name="${name}" content="" />`);
    }
    expect(template).toContain('id="print-button"');
    expect(template).toContain('onclick="window.print()"');
  });

  it("ships the print v4 kit vocabulary: cover, landscape, TOC page, print substitutes", () => {
    for (const marker of [
      ".doc .doc-cover",
      "grid-column: 1 / -1",
      ".cover-eyebrow",
      ".cover-meta",
      "height: 100vh",
      '.doc-toc[data-toc-print="on"]',
      "data-toc-print",
      "a[data-print-page]",
      ".doc .doc-landscape",
      ".doc .print-only",
      "cy.png(",
      "toDataURL(",
      "is-pristine",
      "disagrees with .spec-meta",
      ".doc button, .doc select",
    ]) {
      expect(kit, marker).toContain(marker);
    }
  });

  it("ships the batch-1 kit vocabulary with named guards", () => {
    for (const marker of [
      "aria-sort",
      "data-filterable",
      "table-filter",
      ".pros-cons",
      ".milestone",
      ".diff-pair",
      ".changelog-list",
      "pre.doc-code del",
      ".doc-search",
      "ctrlKey || e.metaKey",
    ]) {
      expect(kit).toContain(marker);
    }
    // keyboard activation for sort + search focus management
    expect(kit).toContain("e.key === 'Enter' || e.key === ' '");
    expect(kit).toContain("lastFocus.focus()");
    // bespoke overlay by design — native <dialog> deliberately not used
    expect(kit).not.toContain("showModal");
  });
});
