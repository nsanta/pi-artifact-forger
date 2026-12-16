// The remote origins a single-file artifact may load, and the rules for the
// tags that point at them. Shared by build (extraScripts) and check (contract
// v7 script rules) so the two can never disagree.

export const SRI_HASH = /^sha(?:256|384|512)-[A-Za-z0-9+/]+=*$/;

export const SCRIPT_HOSTS = ["cdn.jsdelivr.net", "cdn.tailwindcss.com"];
export const LINK_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

/** A URL that would leave the file for the network: `http://`, `https://` or protocol-relative `//host`. */
export const isRemoteUrl = (value) => /^\s*(?:https?:)?\/\//i.test(String(value ?? ""));

/** Parses an absolute https URL; returns null for anything else. */
export function httpsUrl(src) {
  if (!/^https:\/\//i.test(src)) return null;
  try {
    const url = new URL(src);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * The problems with a `<script src="…">` tag under the pinned-library policy
 * (contract v7 and `spec.extraScripts`). Returns an array of plain reasons;
 * empty when the tag is acceptable. `attrs.integrity` and
 * `attrs.crossorigin` come from the tag when present.
 */
export function scriptTagProblems(attrs, { requireIntegrityOnJsdelivr = true } = {}) {
  const problems = [];
  const src = attrs.src;
  if (typeof src !== "string" || !src) {
    problems.push("missing src");
    return problems;
  }
  if (/^http:\/\//i.test(src)) {
    problems.push("http:// is not allowed — use https");
    return problems;
  }
  if (!/^https:\/\//i.test(src)) {
    problems.push("src must be an https:// URL with a pinned version");
    return problems;
  }
  const url = httpsUrl(src);
  if (!url) {
    problems.push("src must be an https:// URL with a pinned version");
    return problems;
  }
  const host = url.hostname.toLowerCase();
  if (!SCRIPT_HOSTS.includes(host)) {
    problems.push("script host " + JSON.stringify(host) + " is not allowed (only " + SCRIPT_HOSTS.join(" and ") + ")");
    return problems;
  }
  if (host === "cdn.tailwindcss.com") {
    // the Play CDN sends no CORS header, so an SRI hash can never validate
    if (!/^\/\d+\.\d+\.\d+$/.test(url.pathname)) {
      problems.push("unversioned URL — Tailwind Play CDN must be pinned to an exact version (https://cdn.tailwindcss.com/3.4.17)");
    }
    if (attrs.integrity) problems.push("Tailwind Play CDN sends no CORS header: integrity cannot be verified there");
    return problems;
  }
  // jsDelivr: /npm/<pkg>@<version>/... (scoped packages: /npm/@scope/pkg@<version>/...)
  if (!/^\/npm\/(?:@[^/]+\/)?[^/@]+@\d[\w.]*(?:\/|$)/.test(url.pathname)) {
    problems.push("unversioned URL — pin a version (@N.N.N) on https://cdn.jsdelivr.net/npm/…");
  }
  if (attrs.integrity !== undefined && attrs.integrity !== "" && !SRI_HASH.test(attrs.integrity)) {
    problems.push('integrity must be an SRI hash ("sha384-…")');
  }
  if (attrs.crossorigin !== undefined && attrs.crossorigin !== "anonymous") {
    problems.push('crossorigin must be "anonymous" (CDNs do not set credentials)');
  }
  if (requireIntegrityOnJsdelivr && !attrs.integrity) {
    problems.push("script tag is missing an integrity SRI hash");
  }
  if (attrs.integrity && attrs.crossorigin !== "anonymous") {
    problems.push('integrity requires crossorigin="anonymous" (SRI needs a CORS response)');
  }
  return problems;
}
