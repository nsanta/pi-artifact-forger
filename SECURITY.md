# Security policy

## Reporting a vulnerability

Open a private security advisory on the GitHub repository
(`https://github.com/nsanta/pi-artifact-forger` → **Security** → **Report a
vulnerability**). Do not open a public issue for an exploit report. Include the
affected script or contract version, the input that triggers it, and what an
attacker gains. Expect an acknowledgement within a few days.

## What an artifact is

An artifact is one HTML file opened over `file://`. There is no server, no
runtime dependency and no network call of its own. It does load pinned
third-party scripts from jsDelivr (plus Tailwind's Play CDN and Google Fonts)
and it runs whatever inline JavaScript the artifact body or `authoring.js`
contains.

### Trust model

- **An artifact is executable content.** Opening one runs its inline
  JavaScript with the same privileges as any local HTML file. Only open
  artifacts from sources you trust, the same as any downloaded document.
- **`forge check` is a lint, not a sandbox.** It is a structural validator
  (envelope, balanced scripts, markers, identity meta, `.doc-footer`, figures,
  escape leftovers, `@latest`, ESM/`fetch(`/dynamic `import(` in inline
  scripts). It does not block all inline JS, remote subresources (`<img>`,
  `<iframe>`, `<form>`, `WebSocket`, …) or every way a body can load
  something, and a passing artifact is not an audited artifact.
- **`forge build` never writes an artifact that fails `check`.** The build runs
  the same rules before writing and exits 1 naming the failures. Spec text
  fields (`title`, `badge`, `subtitle`, `identity.*`) are HTML-escaped before
  they are spliced in; `body.html`, `authoring.js` and a `cover` are markup/JS
  by contract and are not sanitised. Build inputs are as trusted as the output.
- **`scripts/check-render.mjs` runs artifact JavaScript** in a local
  Chrome/Chromium over the DevTools pipe, with network access. Run it only on
  artifacts you would open yourself.
- **`scripts/export_pdf.py`** drives a local browser through the artifact's
  print stylesheet; the artifact still executes during export.
- **The Document Kit's playground** evaluates the visitor's own code via
  `new Function` inside a Blob worker. That is its purpose, not a boundary.
- **`scripts/install-agent.mjs` writes into `~/.pi/agent`** (or `$HOME`'s
  equivalent) and removes legacy copies of the two installed files. `--check`
  is read-only and byte-compares first; run it before an install if you need
  to see what would change.
- **Maintainer tooling** (`scripts/make-examples.mjs --with-geo`) downloads
  `world-atlas@2.0.2/countries-110m.json` and caches it under
  `examples/.geo-cache/`; the cache and the download are both verified against
  a pinned SHA-256 hash and refused on mismatch. It is not part of the
  published runtime.

## Hardening in place

- **No runtime dependencies.** Everything in `scripts/` uses Node built-ins (or
  the Python standard library plus optionally installed Playwright/`pypdf` for
  PDF export).
- **Pinned CDN builds only, never `@latest`.** The template pins
  `tailwindcss@3.4.17`, `lucide@0.460.0`, `chart.js@4.4.7` and
  `mermaid@11.4.1`; every jsDelivr script carries a `sha384` SRI hash and
  `crossorigin="anonymous"`. `extraScripts` entries in a spec must be pinned
  `https://` URLs, and when an `integrity` hash is given the build requires
  `crossorigin="anonymous"`.
- **Spec text cannot inject markup.** `setHeader` and `setIdentity` escape
  every spec-supplied text node and attribute value; a value such as
  `<script>…` renders as text. The Document Kit builds every dynamic UI region
  with DOM APIs and text nodes (`createElement`/`textContent`), never
  `innerHTML` or `insertAdjacentHTML`, so artifact content cannot re-parse as
  markup.
- **Contract v7 locks the artifact down.** The template carries a
  Content-Security-Policy meta (`default-src 'none'`, pinned style/font/script
  origins, `connect-src 'none'`, `frame-src 'none'`, `object-src 'none'`;
  `'unsafe-eval'`/Blob workers only for the code playground) and `forge check`
  enforces it for v7 documents: no frames/embeds/objects/forms, no meta
  refresh, no remote subresources outside the font hosts, no remote CSS
  `url()`/`@import`, no network APIs in inline JS, and `<script src>` only from
  the pinned CDN allowlist with SRI. v6 documents keep the older rule set.
- **Import-time purity.** `scripts/forge.mjs` and the other package scripts
  perform no I/O at import; the CLI is the only entry that writes files.
- **Local-only tooling.** The factory dashboard binds `127.0.0.1` and guards
  path traversal; `open-artifact.mjs` passes the `file://` URL as a single
  argument (never a shell string). File writes in the build/generator/installer
  are atomic (same-directory temp file + rename), and `install-agent.mjs`
  refuses to write through a symlink destination, so it can never overwrite a
  file outside `~/.pi/agent` through one.
- **Supply chain in the repo gate.** `factory/checks.sh` runs `npm ci
  --prefer-offline`, `npm audit --audit-level=high`, `npm run typecheck`,
  `npm run lint` and `npm test`; `.github/workflows/ci.yml` repeats those on
  Node 20 and 22 plus runs the Playwright PDF export tests in a separate job.
  The dev toolchain is kept current (`vitest`/`eslint` are on releases with no
  open advisories). Optional Python tooling is never installed automatically.
