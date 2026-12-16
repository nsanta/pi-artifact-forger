// Small shared helpers: naming, counts, the contract marker and safe reads.
import { readFileSync } from "node:fs";

export const named = (label) => (label ? label + ": " : "");
export const count = (html, needle) => html.split(needle).length - 1;
export const kebabCase = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export const contractVersion = (html) => {
  const version = /contract:artifact-forger v(\d+)/.exec(html);
  return version ? Number(version[1]) : null;
};

/** The pinned version in a registry tag URL: `npm/pkg@1.2.3/...` → `pkg@1.2.3`. */
export const pin = (tag) => /npm\/[^"]*?([\w.-]+@\d[\w.]*)\//.exec(tag)[1];

export function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new Error("cannot read " + path);
  }
}

/** A file whose content becomes part of the artifact (body, authoring JS): readable and not empty. */
export function readContent(path, what) {
  const text = readText(path);
  if (!text.trim()) throw new Error(path + ": empty " + what);
  return text;
}

export function readJson(path) {
  const text = readText(path);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(path + ": invalid JSON (" + error.message + ")", { cause: error });
  }
}

export function rejectClosingTag(text, label) {
  if (/<\/script/i.test(text)) throw new Error(label + ': "</script" would end the inline script early');
}

/** An error whose message should be followed by the CLI usage block. */
export const usageError = (reason) => Object.assign(new Error(reason), { usage: true });
