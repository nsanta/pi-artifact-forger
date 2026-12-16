// The build spec contract: genres, placeholders, allowed keys and the
// extraScripts tag policy.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scriptTagProblems, SRI_HASH } from "./cdn.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

export const CANONICAL_TEMPLATE = resolve(HERE, "..", "..", "resources/artifact-forger/_template.html");
export const COMPONENTS_SHEET = resolve(HERE, "..", "..", "resources/artifact-forger/COMPONENTS.md");

export const GENRES = ["dashboard", "report", "tech-spec", "product-spec", "manual", "decision", "roadmap", "simulation"];
export const HTML_PRESETS = {
  page: ["letter", "a3", "a4-landscape", "a3-landscape"],
  breaks: ["h2"],
  print: ["brand", "economy"],
  printMode: ["as-is"],
};
export const STRIP_KEYS = ["chart", "mermaid"];
// PRINT-MODE arrived with contract v4: a stale copy from before it prints the old way, a later one as a document
export const PRINT_MODE_SINCE = 4;
const LUCIDE_REASON =
  "strip.lucide is rejected: the template's applyTheme() calls lucide.createIcons() unguarded " +
  "and the sticky header uses Lucide icons, so stripping Lucide breaks boot";

const JS_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function validateSpec(spec) {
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

const EXTRA_SCRIPT_ATTRS = new Set(["src", "integrity", "crossorigin"]);
export { SRI_HASH };

/**
 * Validates one `spec.extraScripts` entry: a pinned https tag on an allowed
 * CDN (jsDelivr with SRI, or the pinned Tailwind Play CDN), no body, no other
 * attributes.
 */
export function checkExtraScript(entry, index) {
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
  if (parsed.src === undefined) reject("missing src (no other attributes are allowed)");
  for (const problem of scriptTagProblems(parsed)) reject(problem);
}
