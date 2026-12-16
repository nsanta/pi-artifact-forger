#!/usr/bin/env node
// Headless render check for artifact-forger artifacts: opens one artifact in a
// detected Chrome/Chromium over the DevTools pipe transport (no listening port,
// no WebSocket client, no npm dependency), waits for the kit's boot and prints
// one compact report — console traffic, per-diagram SVG fit and text size,
// Chart.js canvases, document kit (TOC / scrollspy / Ctrl+K), print identity
// and light clones. The browser is detected, never installed; it opens the
// artifact over file:// and Node never reads or writes the file.
//
// Usage: node scripts/check-render.mjs <artifact.html> [--viewport N] [--json]
// Exit codes: 0 ok or skipped, 1 failures, 2 usage.
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const START_TIMEOUT_MS = 10_000;
const LOAD_TIMEOUT_MS = 15_000;
const BOOT_TIMEOUT_MS = 10_000;
const COMMAND_TIMEOUT_MS = 10_000;
const GLOBAL_TIMEOUT_MS = 60_000;
const EXIT_GRACE_MS = 2_000;
const POLL_MS = 100;
const STDERR_TAIL = 4_096;
const TEXT_LIMIT = 200;
const VIEWPORT_HEIGHT = 800;

const TAILWIND_NOTICE = /cdn\.tailwindcss\.com should not be used in production/;
const PATH_NAMES = ["google-chrome", "chromium", "chromium-browser", "chrome"];
const CACHE_EXECUTABLES = [
  "chrome-linux64/chrome",
  "chrome-linux/chrome",
  "chrome-linux-arm64/chrome",
  "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
  "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
  "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
  "chrome-win64/chrome.exe",
  "chrome-win/chrome.exe",
];
// The kit guards each library on its global; a failed script request is
// attributed by the library's name in the <script src> URL (see NEEDS_JS).
const LIBRARIES = [
  { key: "mermaid", label: "Mermaid", needed: (n) => `${n} diagram holder${n === 1 ? "" : "s"}` },
  { key: "chart", label: "Chart.js", needed: (n) => `${n} chart canvas${n === 1 ? "" : "es"}` },
  { key: "lucide", label: "Lucide", needed: (n) => `${n} icon${n === 1 ? "" : "s"}` },
];

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}
class RunStopped extends Error {}
class BrowserClosed extends Error {}
class CommandTimeout extends Error {}
class ProbeFailed extends Error {}

const collapse = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
// Terminal hygiene: text the artifact controls (console args, identity values, ids, a
// browser's stderr) may carry control characters — the report and the notices drop
// them; --json keeps them under JSON's own escaping.
// eslint-disable-next-line no-control-regex -- control characters are what this filter removes
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;
const plain = (text) => String(text ?? "").replace(CONTROL, "");
const truncate = (text, limit = TEXT_LIMIT) => {
  const clean = plain(text);
  return clean.length > limit ? clean.slice(0, limit) : clean;
};
const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const clip = (label) => label.padEnd(14);
const keyOf = (key) => {
  const clean = plain(key);
  return `${clean.length >= 6 ? clean : clean.padEnd(6)}  `;
};

// --------------------------------------------------------------------------- //
// Browser detection — filesystem lookups only, nothing is spawned or installed
// --------------------------------------------------------------------------- //

function isRegularFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isExecutableFile(path) {
  if (!isRegularFile(path)) return false;
  if (process.platform === "win32") return true;
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** google-chrome / chrome → Google Chrome, any other basename → Chromium. */
function browserName(executable) {
  const base = basename(executable).replace(/\.exe$/i, "").toLowerCase();
  return base === "google-chrome" || base === "chrome" ? "Google Chrome" : "Chromium";
}

/** Playwright's browser cache: $PLAYWRIGHT_BROWSERS_PATH, else the platform default (null without a home dir). */
function playwrightCacheDir(env) {
  if (env.PLAYWRIGHT_BROWSERS_PATH) return env.PLAYWRIGHT_BROWSERS_PATH;
  try {
    if (process.platform === "darwin") return join(homedir(), "Library", "Caches", "ms-playwright");
    if (process.platform === "win32") return join(env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "ms-playwright");
    return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "ms-playwright");
  } catch {
    return null;
  }
}

/** The highest `chromium-<digits>` directory of a Playwright cache (never the headless shell). */
function cachedChromium(cacheDir) {
  let entries;
  try {
    entries = readdirSync(cacheDir);
  } catch {
    return null;
  }
  const revisions = entries.filter((name) => /^chromium-\d+$/.test(name)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
  return revisions[0] ? join(cacheDir, revisions[0]) : null;
}

/**
 * The ordered browser candidates: $PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH alone when set,
 * then google-chrome / chromium / chromium-browser / chrome on PATH, then Playwright's
 * cached Chromium. Names follow the executable's basename (google-chrome / chrome →
 * Google Chrome, anything else → Chromium); Playwright's build is always Chromium.
 * Throws UsageError when the env var does not point at a file.
 */
export function findBrowser(env = process.env) {
  const explicit = env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (explicit) {
    if (!isRegularFile(explicit)) {
      throw new UsageError(`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH is not a file: ${explicit}`);
    }
    return [{ executable: explicit, name: browserName(explicit) }];
  }
  const candidates = [];
  const dirs = (env.PATH || "").split(delimiter).filter(Boolean);
  for (const name of PATH_NAMES) {
    const dir = dirs.find((d) => isExecutableFile(join(d, name)));
    if (dir) candidates.push({ executable: join(dir, name), name: browserName(name) });
  }
  const revision = cachedChromium(playwrightCacheDir(env));
  if (revision) {
    const relative = CACHE_EXECUTABLES.find((rel) => isRegularFile(join(revision, rel)));
    // Playwright's cache holds its own Chromium build whatever the binary is called
    if (relative) candidates.push({ executable: join(revision, relative), name: "Chromium" });
  }
  return candidates;
}

function noBrowserReason() {
  const cache = playwrightCacheDir(process.env) ?? "(no home directory)";
  return `no browser found (looked for $PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, ${PATH_NAMES.join(", ")} on PATH, Playwright Chromium under ${cache})`;
}

// --------------------------------------------------------------------------- //
// Pure rules: console filter, diagram thresholds, result builder
// --------------------------------------------------------------------------- //

/** Drops the Tailwind Play CDN production notice — the only filtered line — and keeps every other entry. */
export function filterConsole(entries) {
  return entries.filter((entry) => !TAILWIND_NOTICE.test(entry.text));
}

/**
 * Fit and estimated text size of one rendered diagram.
 * fit = applied width ÷ viewBox width (null without a usable viewBox); textPx = the SVG's
 * computed base font-size × fit. Only `rendered: false` is a failure; the flags are warnings.
 */
export function assessDiagram(m) {
  if (!m.rendered) return { fit: null, textPx: null, warnings: [] };
  const usable = [m.viewBoxWidth, m.viewBoxHeight].every((v) => typeof v === "number" && Number.isFinite(v) && v > 0);
  const fit = usable ? m.appliedWidth / m.viewBoxWidth : null;
  const textPx = fit === null || typeof m.fontSize !== "number" ? null : m.fontSize * fit;
  const warnings = [];
  if (fit !== null && fit < 0.6) warnings.push("fit < 0.6");
  if (textPx !== null && textPx < 9) warnings.push("text < 9 px");
  if (!m.inlineSize && Math.round(m.rectWidth) === 300) warnings.push("fit not applied (SVG at the 300 px default)");
  if (!usable) warnings.push("no viewBox");
  return { fit, textPx, warnings };
}

/**
 * Pure: facts (what the driver measured) → RenderResult. Applies the exit rules and lays
 * out the text report and the --json object.
 */
export function buildResult(facts) {
  const skipped = [...(facts.skipped ?? [])];
  const runFailures = [...(facts.runFailures ?? [])];
  const boot = facts.boot ?? { ready: null, contract: null };
  const collected = facts.console ?? { errors: [], warnings: [] };
  const measured = skipped.length === 0 && facts.measured !== false;
  const diagrams = measured ? facts.diagrams ?? [] : [];
  const stagesWithoutHolder = measured ? facts.stagesWithoutHolder ?? [] : [];
  const charts = measured ? facts.charts ?? [] : [];
  const identity = measured && facts.identity ? unquote(facts.identity) : null;
  const print = facts.print ?? { readyAfterBeforeprint: null, clones: 0, stages: 0 };
  const notes = { identity: [], print: [] };
  const failures = [];

  if (skipped.length === 0) {
    if (boot.ready === "false") failures.push("boot did not complete (data-print-ready=false)");
    else if (boot.ready === null) {
      if ((boot.contract ?? 0) >= 4) failures.push("data-print-ready never set (boot did not reach the diagram render)");
      else if (measured) notes.print.push("no data-print-ready flag (pre-v4 contract)");
    }
    failures.push(...runFailures.filter((f) => f.startsWith("library ")));
    for (const d of diagrams) {
      if (!d.rendered) failures.push(`diagram ${d.id} NOT RENDERED (no svg in #mermaid-${d.id})`);
    }
    for (const entry of collected.errors) {
      failures.push(`${entry.uncaught ? "uncaught exception" : "console error"}: ${entry.text}`);
    }
    failures.push(...runFailures.filter((f) => !f.startsWith("library ")));
  }

  const status = skipped.length > 0 ? "skipped" : failures.length > 0 ? "failed" : "ok";
  if (identity && identity.stamp === "") notes.identity.push("print stamp is empty");

  const lines = [];
  if (skipped.length === 0) {
    const browser = facts.browser;
    const viewport = measured && facts.viewport ? `${facts.viewport.width}×${facts.viewport.height}` : "n/a";
    const seconds = typeof facts.durationMs === "number" ? `${(facts.durationMs / 1000).toFixed(1)} s` : "n/a";
    lines.push(`render check  ${facts.file}`);
    lines.push(`browser       ${browser.name} ${browser.version} · viewport ${viewport} · ${seconds}`);

    lines.push(`${clip("console")}${plural(collected.errors.length, "error")} · ${plural(collected.warnings.length, "warning")}`);
    for (const entry of collected.errors) lines.push(`  ${entry.uncaught ? "uncaught" : "error"} ${truncate(entry.text)}`);
    for (const warning of collected.warnings) lines.push(`  warn ${truncate(warning)}`);

    if (!measured) lines.push(`${clip("diagrams")}n/a (not measured)`);
    else if (diagrams.length === 0 && stagesWithoutHolder.length === 0) lines.push(`${clip("diagrams")}n/a (no diagrams)`);
    else {
      lines.push(`${clip("diagrams")}${diagrams.length + stagesWithoutHolder.length}`);
      for (const d of diagrams) {
        if (!d.rendered) {
          lines.push(`  ${keyOf(d.id)}NOT RENDERED (no svg in #mermaid-${plain(d.id)})`);
          continue;
        }
        const size = (w, h) => (w === null || h === null ? "n/a×n/a" : `${Math.round(w)}×${Math.round(h)}`);
        const a = assessDiagram(d);
        let rest = `rendered · viewBox ${size(d.viewBoxWidth, d.viewBoxHeight)} · applied ${size(d.appliedWidth, d.appliedHeight)}`;
        rest += ` · fit ${a.fit === null ? "n/a" : a.fit.toFixed(2)} · text ${a.textPx === null ? "n/a" : a.textPx.toFixed(1)} px`;
        for (const warning of a.warnings) rest += ` · WARN ${warning}`;
        lines.push(`  ${keyOf(d.id)}${rest}`);
      }
      for (const n of stagesWithoutHolder) lines.push(`  ${keyOf(`(stage ${n})`)}no diagram holder`);
    }

    if (!measured) lines.push(`${clip("charts")}n/a (not measured)`);
    else if (!facts.chartjs) lines.push(`${clip("charts")}n/a (no Chart.js)`);
    else {
      const head = String(charts.length);
      lines.push(`${clip("charts")}${facts.otherCanvases > 0 ? `${head} · ${facts.otherCanvases} canvas in webgl/graph stages counted only` : head}`);
      charts.forEach((chart, index) => {
        let rest = `${chart.mounted ? "mounted" : "not mounted"} · container ${chart.height} px`;
        if (!chart.mounted) rest += " · WARN not mounted";
        if (chart.height === 0) rest += " · WARN container height 0";
        lines.push(`  ${keyOf(chart.id || `(canvas ${index + 1})`)}${rest}`);
      });
    }

    const doc = measured ? facts.doc : null;
    if (!measured) lines.push(`${clip("doc")}n/a (not measured)`);
    else if (!doc) lines.push(`${clip("doc")}n/a (no .doc)`);
    else lines.push(`${clip("doc")}TOC ${doc.tocEntries} entries · scrollspy ${doc.scrollspy} · Ctrl+K palette ${doc.palette}`);

    if (!measured) lines.push(`${clip("identity")}n/a (not measured)`);
    else if (!identity) lines.push(`${clip("identity")}n/a (no print identity)`);
    else {
      const [title, stamp, footer] = [identity.title, identity.stamp, identity.footer].map(plain);
      lines.push(`${clip("identity")}title "${title}" · stamp "${stamp}" · footer "${footer}"`);
    }
    for (const note of notes.identity) lines.push(`  WARN ${note}`);

    if (!measured) lines.push(`${clip("print")}n/a (not measured)`);
    else {
      lines.push(`${clip("print")}data-print-ready ${print.readyAfterBeforeprint ?? "n/a"} · light clones ${print.clones}/${print.stages}`);
    }
    for (const note of notes.print) lines.push(`  WARN ${note}`);

    if (status === "ok") lines.push("OK");
    else {
      lines.push("FAIL");
      for (const failure of failures) lines.push(`  - ${truncate(failure)}`);
    }
  }

  const json = {
    file: facts.file,
    browser: facts.browser ? { ...facts.browser } : null,
    viewport: measured && facts.viewport ? { ...facts.viewport } : null,
    durationMs: facts.durationMs ?? null,
    status,
    reasons: skipped,
    console: skipped.length > 0 ? null : { errors: collected.errors, warnings: collected.warnings },
    diagrams: measured
      ? diagrams.map((d) => {
          const a = assessDiagram(d);
          return {
            id: d.id,
            rendered: d.rendered,
            viewBox: !d.rendered || d.viewBoxWidth === null || d.viewBoxHeight === null ? null : { width: Math.round(d.viewBoxWidth), height: Math.round(d.viewBoxHeight) },
            applied: !d.rendered || d.appliedWidth === null || d.appliedHeight === null ? null : { width: Math.round(d.appliedWidth), height: Math.round(d.appliedHeight) },
            fit: a.fit === null ? null : round(a.fit, 2),
            textPx: a.textPx === null ? null : round(a.textPx, 1),
            warnings: a.warnings,
          };
        })
      : null,
    charts: measured && facts.chartjs ? charts.map((c) => ({ id: c.id, mounted: c.mounted, height: c.height })) : null,
    otherCanvases: measured ? facts.otherCanvases : null,
    doc: measured && facts.doc ? { ...facts.doc } : null,
    identity,
    print: measured ? { ...print } : null,
    failures,
  };
  return { status, reasons: skipped, failures, lines, json };
}

/** --print-* values are JSON-quoted strings: unquote when the value parses, else keep the trimmed text. */
function unquote(identity) {
  const out = {};
  for (const name of ["title", "stamp", "footer"]) {
    const raw = collapse(identity[name]);
    try {
      out[name] = JSON.parse(raw);
    } catch {
      out[name] = raw;
    }
  }
  return out;
}

// --------------------------------------------------------------------------- //
// DevTools pipe transport: \0-terminated JSON on the child's fds 3 (write) and 4 (read)
// --------------------------------------------------------------------------- //

class Connection {
  constructor(child) {
    this.write = child.stdio[3];
    this.read = child.stdio[4];
    this.nextId = 1;
    this.pending = new Map();
    this.waiters = new Set();
    this.listeners = new Map();
    this.buffer = Buffer.alloc(0);
    this.closed = false;
    this.read.on("data", (chunk) => this.onData(chunk));
    for (const socket of [this.read, this.write]) {
      socket.on("error", () => this.onClose());
      socket.on("close", () => this.onClose());
    }
    this.read.on("end", () => this.onClose());
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    let index;
    while ((index = this.buffer.indexOf(0)) !== -1) {
      const raw = this.buffer.subarray(0, index).toString("utf8");
      this.buffer = this.buffer.subarray(index + 1);
      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        continue;
      }
      if (message.id !== undefined) {
        const pending = this.pending.get(message.id);
        if (!pending) continue;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
        else pending.resolve(message.result ?? {});
      } else {
        for (const handler of this.listeners.get(message.method) ?? []) handler(message.params ?? {}, message.sessionId);
      }
    }
  }

  onClose() {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) pending.reject(new BrowserClosed("browser pipe closed"));
    this.pending.clear();
    for (const waiter of this.waiters) waiter.reject(new BrowserClosed("browser pipe closed"));
    this.waiters.clear();
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(handler);
    return () => this.listeners.get(method)?.delete(handler);
  }

  send(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new BrowserClosed("browser pipe closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.write.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
    });
  }

  /** Resolves with the next event of `method` tagged for the session; rejects when the pipe closes. */
  waitEvent(method, sessionId) {
    const promise = new Promise((resolve, reject) => {
      const waiter = { reject };
      const off = this.on(method, (params, eventSession) => {
        if (eventSession !== sessionId) return;
        off();
        this.waiters.delete(waiter);
        resolve(params);
      });
      this.waiters.add(waiter);
    });
    // a waiter abandoned before its event (a navigation that fails outright) must not
    // surface as an unhandled rejection when the pipe closes; the caller's race still sees it
    promise.catch(() => {});
    return promise;
  }

  destroy() {
    this.onClose();
    this.read.destroy();
    this.write.destroy();
  }
}

// --------------------------------------------------------------------------- //
// Run control: bounded waits, the global cap, the abort signal
// --------------------------------------------------------------------------- //

class Run {
  constructor(signal) {
    this.reason = null;
    this.stopped = new Promise((_, reject) => {
      this.reject = reject;
    });
    this.stopped.catch(() => {});
    this.cap = setTimeout(() => this.stop(`render check timed out after ${GLOBAL_TIMEOUT_MS / 1000} s`), GLOBAL_TIMEOUT_MS);
    this.onAbort = () => this.stop("render check aborted");
    if (signal) {
      if (signal.aborted) this.onAbort();
      else signal.addEventListener("abort", this.onAbort);
    }
    this.signal = signal;
  }

  stop(reason) {
    if (this.reason) return;
    this.reason = reason;
    this.reject(new RunStopped(reason));
  }

  /** The promise, rejected after `ms` with `timedOut()`, or as soon as the run is stopped. */
  race(promise, ms, timedOut) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(timedOut()), ms);
    });
    return Promise.race([promise, timeout, this.stopped]).finally(() => clearTimeout(timer));
  }

  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  dispose() {
    clearTimeout(this.cap);
    this.signal?.removeEventListener("abort", this.onAbort);
  }
}

/** Plain timeout for cleanup paths, which must run even when the run is stopped. */
function withTimeout(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]).finally(() => clearTimeout(timer));
}

// --------------------------------------------------------------------------- //
// Launch and lifecycle
// --------------------------------------------------------------------------- //

function launch(candidate, url) {
  const tmpDir = mkdtempSync(join(tmpdir(), "artifact-forger-check-"));
  const args = [
    "--headless",
    "--remote-debugging-pipe",
    `--user-data-dir=${join(tmpDir, "profile")}`,
    "--no-first-run",
    "--no-default-browser-check",
    url,
  ];
  // detached (POSIX): the browser leads its own process group, so teardown can clear
  // any helper that outlives it — they would otherwise share this process's group.
  const child = spawn(candidate.executable, args, { detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"] });
  const attempt = { candidate, child, tmpDir, conn: new Connection(child), exit: null, spawnError: null, stderrTail: "" };
  child.stdout.resume();
  child.stderr.on("data", (chunk) => {
    attempt.stderrTail = (attempt.stderrTail + chunk.toString("utf8")).slice(-STDERR_TAIL);
  });
  child.on("error", (error) => {
    attempt.spawnError = error;
  });
  attempt.exited = new Promise((resolveExit) => {
    child.once("exit", (code, signal) => {
      attempt.exit = { code, signal };
      resolveExit();
    });
    child.once("error", () => {
      attempt.exit = { code: null, signal: null, error: attempt.spawnError?.message };
      resolveExit();
    });
  });
  return attempt;
}

function exitDescription(exit) {
  if (!exit) return "exit code unknown";
  if (exit.signal) return `signal ${exit.signal}`;
  if (exit.code !== null && exit.code !== undefined) return `exit code ${exit.code}`;
  return exit.error ? `spawn error: ${exit.error}` : "exit code unknown";
}

/**
 * Browser.close, SIGKILL if still alive, its process group cleared of helpers that
 * outlived it, pipes destroyed, temp dir removed once the process has exited — and
 * re-removed if something still wrote into it.
 */
async function teardown(attempt) {
  const { child, conn, tmpDir } = attempt;
  if (!conn.closed) await withTimeout(conn.send("Browser.close").catch(() => {}), EXIT_GRACE_MS);
  if (!attempt.exit) await withTimeout(attempt.exited, EXIT_GRACE_MS);
  if (!attempt.exit && child.pid) {
    try {
      child.kill("SIGKILL");
    } catch {
      // already gone
    }
    await withTimeout(attempt.exited, EXIT_GRACE_MS);
  }
  if (process.platform !== "win32" && child.pid) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // the group is already empty
    }
  }
  conn.destroy();
  child.stdout.destroy();
  child.stderr.destroy();
  await removeTempDir(tmpDir);
}

/** rm with retries; a directory that reappears (a late writer) is removed again until the grace runs out. */
async function removeTempDir(tmpDir) {
  const deadline = Date.now() + EXIT_GRACE_MS;
  do {
    try {
      rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // best effort
    }
    if (!existsSync(tmpDir)) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  } while (Date.now() < deadline);
}

async function startBrowser(candidate, url, run) {
  let attempt = null;
  let failure;
  try {
    attempt = launch(candidate, url);
    const answered = attempt.conn.send("Browser.getVersion").then(
      (result) => ({ version: result.product ?? "" }),
      () => ({ closed: true })
    );
    const outcome = await run.race(
      Promise.race([answered, attempt.exited.then(() => ({ exited: true }))]),
      START_TIMEOUT_MS,
      () => ({ timedOut: true })
    );
    if (outcome.version) return { attempt, version: outcome.version.replace(/^Chrome\//, "") };
    if (!outcome.timedOut) await withTimeout(attempt.exited, 1_000);
    const what = attempt.exit
      ? exitDescription(attempt.exit)
      : outcome.timedOut
        ? `did not answer Browser.getVersion within ${START_TIMEOUT_MS / 1000} s`
        : "closed its DevTools pipe without answering";
    const stderr = attempt.stderrTail.split("\n").find((line) => line.trim()) ?? "";
    failure = `${candidate.name} (${candidate.executable}): ${what} — ${truncate(stderr.trim(), TEXT_LIMIT) || "(no stderr)"}`;
  } catch (error) {
    if (error instanceof RunStopped) {
      if (attempt) await teardown(attempt);
      throw error;
    }
    // the launch itself failed (no temp dir, a bad executable): this candidate could not start
    failure = `${candidate.name} (${candidate.executable}): ${error.message}`;
  }
  if (attempt) await teardown(attempt);
  return { failure };
}

// --------------------------------------------------------------------------- //
// Page probes — static strings: nothing from the artifact or argv is interpolated
// --------------------------------------------------------------------------- //

const NEEDS_JS = `(() => {
  const scripts = [...document.scripts].map((s) => s.src);
  const holders = document.querySelectorAll('[id^="mermaid-"]').length;
  const icons = document.querySelectorAll('[data-lucide]').length;
  const canvases = [...document.querySelectorAll('canvas')].filter((c) => !c.closest('.webgl-stage, .graph-stage')).length;
  const chartScript = scripts.some((u) => u.includes('chart'));
  return {
    mermaid: { needed: holders > 0, count: holders, scripts: scripts.filter((u) => u.includes('mermaid')), loaded: typeof mermaid !== 'undefined' },
    chart: { needed: chartScript && canvases > 0, count: canvases, scripts: scripts.filter((u) => u.includes('chart')), loaded: typeof Chart !== 'undefined' },
    lucide: { needed: icons > 0, count: icons, scripts: scripts.filter((u) => u.includes('lucide')), loaded: typeof lucide !== 'undefined' },
    chartScript,
  };
})()`;

const CONTRACT_JS = `(() => {
  for (const node of document.head.childNodes) {
    if (node.nodeType === 8) {
      const m = /contract:artifact-forger v(\\d+)/.exec(node.data);
      if (m) return Number(m[1]);
    }
  }
  return null;
})()`;

// Settle (fonts, two frames), then read everything the report needs in one pass.
const MEASURE_JS = `(async () => {
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const px = (v) => { const n = parseFloat(v); return /^([\\d.]+)px$/.test(String(v || '')) && finite(n) !== null ? n : null; };
  const measure = (holder) => {
    const id = holder.id.replace(/^mermaid-/, '');
    const svg = holder.querySelector('svg');
    if (!svg) return { id, rendered: false, viewBoxWidth: null, viewBoxHeight: null, appliedWidth: null, appliedHeight: null, fontSize: null, rectWidth: null, inlineSize: false };
    const vb = (svg.getAttribute('viewBox') || '').split(/[\\s,]+/).map(Number);
    const usable = vb.length === 4 && vb[2] > 0 && vb[3] > 0;
    const iw = px(svg.style.width), ih = px(svg.style.height);
    const rect = svg.getBoundingClientRect();
    const inlineSize = iw !== null && ih !== null;
    return {
      id, rendered: true,
      viewBoxWidth: usable ? vb[2] : null, viewBoxHeight: usable ? vb[3] : null,
      appliedWidth: inlineSize ? iw : rect.width, appliedHeight: inlineSize ? ih : rect.height,
      fontSize: finite(parseFloat(getComputedStyle(svg).fontSize)),
      rectWidth: rect.width, inlineSize,
    };
  };
  const stages = [...document.querySelectorAll('.diagram-stage')];
  const diagrams = [];
  const stagesWithoutHolder = [];
  stages.forEach((stage, index) => {
    const holders = stage.querySelectorAll('[id^="mermaid-"]');
    if (holders.length === 0) stagesWithoutHolder.push(index + 1);
    else holders.forEach((holder) => diagrams.push(measure(holder)));
  });
  for (const holder of document.querySelectorAll('[id^="mermaid-"]')) {
    if (!holder.closest('.diagram-stage')) diagrams.push(measure(holder));
  }
  const canvases = [...document.querySelectorAll('canvas')];
  const chartCanvases = canvases.filter((c) => !c.closest('.webgl-stage, .graph-stage'));
  const charts = chartCanvases.map((c) => ({
    id: c.id || null,
    mounted: typeof Chart !== 'undefined' && !!Chart.getChart(c),
    height: Math.round(c.parentElement ? c.parentElement.getBoundingClientRect().height : 0),
  }));
  const style = getComputedStyle(document.documentElement);
  const identity = { title: style.getPropertyValue('--print-title'), stamp: style.getPropertyValue('--print-stamp'), footer: style.getPropertyValue('--print-footer') };
  const hasDoc = !!document.querySelector('.doc');
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    diagrams, stagesWithoutHolder, charts,
    otherCanvases: canvases.length - chartCanvases.length,
    doc: hasDoc ? { tocEntries: document.querySelectorAll('.doc-toc a').length } : null,
    identity: identity.title === '' ? null : identity,
  };
})()`;

// Scrollspy is verified by link, not by class: .active is sticky, so a mid-document
// heading must take it over after scrolling unless it already had it.
const SCROLLSPY_JS = `(async () => {
  const active = () => [...document.querySelectorAll('.doc-toc a.active')].map((a) => a.getAttribute('href'));
  const before = active();
  const toc = [...document.querySelectorAll('.doc-toc a[href^="#"]')];
  const entry = toc[Math.floor(toc.length / 2)];
  const id = entry ? entry.getAttribute('href').slice(1) : '';
  const heading = id ? document.getElementById(id) : null;
  if (!heading || before.includes('#' + id)) return 'unverified';
  window.scrollTo(0, window.scrollY + heading.getBoundingClientRect().top - window.innerHeight * 0.15);
  const fraction = heading.getBoundingClientRect().top / window.innerHeight;
  if (fraction < 0.1 || fraction > 0.25) return 'unverified';
  const wanted = '#' + id;
  const tick = (deadline, resolve) => {
    if (active().includes(wanted) || performance.now() > deadline) resolve(active().includes(wanted));
    else requestAnimationFrame(() => tick(deadline, resolve));
  };
  return (await new Promise((resolve) => requestAnimationFrame((t) => tick(performance.now() + 2000, resolve)))) ? 'ok' : 'not activated';
})()`;

// The palette is built lazily on first open: Ctrl+K must open .doc-search with
// the focused input, and Escape on the input must close it.
const PALETTE_JS = `(async () => {
  const isOpen = () => { const o = document.querySelector('.doc-search.open'); return !!o && document.activeElement === o.querySelector('.search-input'); };
  const waitFor = (predicate) => new Promise((resolve) => {
    const tick = (deadline) => {
      if (predicate()) resolve(true);
      else if (performance.now() > deadline) resolve(false);
      else requestAnimationFrame(() => tick(deadline));
    };
    requestAnimationFrame(() => tick(performance.now() + 1000));
  });
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  if (!(await waitFor(isOpen))) return 'not opened';
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return (await waitFor(() => !document.querySelector('.doc-search.open'))) ? 'ok' : 'does not close';
})()`;

// Read immediately after dispatchEvent returns: the handlers are synchronous and
// that is the state a print snapshot would see.
const PRINT_JS = `(() => {
  window.dispatchEvent(new Event('beforeprint'));
  const flag = document.documentElement.getAttribute('data-print-ready');
  return {
    readyAfterBeforeprint: flag === null ? null : flag === 'true',
    clones: document.querySelectorAll('.diagram-stage.has-print-clone').length,
    stages: document.querySelectorAll('.diagram-stage').length,
  };
})()`;

// --------------------------------------------------------------------------- //
// The check itself
// --------------------------------------------------------------------------- //

/**
 * Renders `file` headless in the first detected browser that starts and returns
 * { status: 'ok' | 'failed' | 'skipped', reasons, failures, lines, json }.
 * Throws only UsageError (bad arguments); every environmental condition is a result.
 * @param {string} file
 * @param {{ viewport?: number, signal?: AbortSignal }} [options]
 */
export async function renderCheck(file, { viewport = 1280, signal } = {}) {
  const started = Date.now();
  if (typeof file !== "string" || file === "") throw new UsageError("expected one artifact file");
  const path = resolve(file);
  if (!isRegularFile(path)) throw new UsageError(`artifact not found or not a regular file: ${file}`);
  if (!Number.isInteger(viewport) || viewport <= 0) {
    throw new UsageError(`--viewport must be a positive integer (got ${viewport})`);
  }
  const candidates = findBrowser();
  const facts = {
    file,
    browser: null,
    viewport: null,
    durationMs: null,
    skipped: [],
    runFailures: [],
    boot: { ready: null, contract: null },
    console: { errors: [], warnings: [] },
    measured: false,
    diagrams: [],
    stagesWithoutHolder: [],
    chartjs: false,
    charts: [],
    otherCanvases: 0,
    doc: null,
    identity: null,
    print: { readyAfterBeforeprint: null, clones: 0, stages: 0 },
  };
  const finish = () => {
    facts.durationMs = Date.now() - started;
    return buildResult(facts);
  };
  if (candidates.length === 0) {
    facts.skipped.push(noBrowserReason());
    return finish();
  }

  const url = pathToFileURL(path).href;
  const run = new Run(signal);
  try {
    const startFailures = [];
    let startedBrowser = null;
    for (const candidate of candidates) {
      try {
        const outcome = await startBrowser(candidate, url, run);
        if (outcome.attempt) {
          startedBrowser = outcome;
          break;
        }
        startFailures.push(outcome.failure);
      } catch (error) {
        facts.runFailures.push(error instanceof RunStopped ? run.reason : `render check error: ${error?.message ?? error}`);
        return finish();
      }
    }
    if (!startedBrowser) {
      facts.skipped.push(`no browser could start (${startFailures.join("; ")})`);
      return finish();
    }
    const { attempt, version } = startedBrowser;
    facts.browser = { name: attempt.candidate.name, version, executable: attempt.candidate.executable };
    try {
      await inspect(attempt, run, facts, url, viewport);
      facts.measured = true;
    } catch (error) {
      facts.runFailures.push((await describeError(error, attempt, run)) ?? `render check error: ${error?.message ?? error}`);
    } finally {
      await teardown(attempt);
    }
    return finish();
  } finally {
    run.dispose();
  }
}

async function describeError(error, attempt, run) {
  if (error instanceof RunStopped) return run.reason;
  if (error instanceof BrowserClosed) {
    if (!attempt.exit) await withTimeout(attempt.exited, 1_000);
    return `browser exited early (${attempt.candidate.name}, ${exitDescription(attempt.exit)})`;
  }
  if (error instanceof CommandTimeout) return error.message;
  if (error instanceof ProbeFailed) return `probe failed: ${error.message}`;
  return null;
}

async function inspect(attempt, run, facts, url, viewport) {
  const { conn } = attempt;
  const command = (method, params, sessionId, ms = COMMAND_TIMEOUT_MS) =>
    run.race(conn.send(method, params, sessionId), ms, () => new CommandTimeout(`timed out: ${method} did not answer within ${ms / 1000} s`));
  const evaluate = async (expression, ms = COMMAND_TIMEOUT_MS) => {
    const result = await run.race(
      conn.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId),
      ms,
      () => new CommandTimeout(`page is unresponsive (did not answer within ${ms / 1000} s)`)
    );
    if (result.exceptionDetails) {
      throw new ProbeFailed(collapse(result.exceptionDetails.exception?.description || result.exceptionDetails.text));
    }
    return result.result?.value;
  };

  const { targetInfos } = await command("Target.getTargets");
  const target = targetInfos.find((t) => t.type === "page");
  if (!target) throw new ProbeFailed("no page target in the browser");
  const { sessionId } = await command("Target.attachToTarget", { targetId: target.targetId, flatten: true });

  // Console and network traffic, collected from before the navigation on.
  const consoleRaw = [];
  const consoleArgs = (args) => collapse((args ?? []).map((a) => (a.value !== undefined ? String(a.value) : (a.description ?? a.type ?? ""))).join(" "));
  conn.on("Runtime.consoleAPICalled", (params, sid) => {
    if (sid !== sessionId) return;
    if (params.type === "error") consoleRaw.push({ level: "error", uncaught: false, text: consoleArgs(params.args) });
    else if (params.type === "warning" || params.type === "assert") consoleRaw.push({ level: "warning", text: consoleArgs(params.args) });
  });
  conn.on("Runtime.exceptionThrown", (params, sid) => {
    if (sid !== sessionId) return;
    const details = params.exceptionDetails ?? {};
    consoleRaw.push({ level: "error", uncaught: true, text: collapse(details.exception?.description || details.text) });
  });
  conn.on("Log.entryAdded", (params, sid) => {
    if (sid !== sessionId) return;
    const entry = params.entry ?? {};
    if (entry.level !== "error" || entry.source === "javascript") return;
    consoleRaw.push({ level: "error", uncaught: false, text: collapse(entry.text) });
  });
  const requestUrls = new Map();
  const responseStatus = new Map();
  const failedRequests = new Map();
  conn.on("Network.requestWillBeSent", (params, sid) => {
    if (sid === sessionId) requestUrls.set(params.requestId, params.request?.url ?? "");
  });
  conn.on("Network.responseReceived", (params, sid) => {
    if (sid === sessionId) responseStatus.set(params.requestId, params.response?.status);
  });
  conn.on("Network.loadingFailed", (params, sid) => {
    // only requests this run saw start, and not the ones a navigation cancels
    if (sid !== sessionId || params.canceled || !requestUrls.has(params.requestId)) return;
    if (!responseStatus.has(params.requestId)) failedRequests.set(params.requestId, params.errorText ?? "");
  });
  const flushConsole = () => {
    const kept = filterConsole(consoleRaw);
    facts.console = {
      errors: kept.filter((e) => e.level === "error").map(({ uncaught, text }) => ({ uncaught, text })),
      warnings: kept.filter((e) => e.level === "warning").map((e) => e.text),
    };
  };

  try {
    await runSequence();
  } finally {
    flushConsole();
  }

  async function runSequence() {
    for (const domain of ["Page", "Runtime", "Log", "Network"]) await command(`${domain}.enable`, {}, sessionId);
    await command("Emulation.setDeviceMetricsOverride", { width: viewport, height: VIEWPORT_HEIGHT, deviceScaleFactor: 1, mobile: false }, sessionId);

    // 1. Navigate and wait for load; a page that does not load is offline or blocked.
    //    Enabling the domains replays the initial tab's buffered traffic (the URL on
    //    argv already loaded once): drop it, the navigation is what is measured.
    consoleRaw.length = 0;
    requestUrls.clear();
    responseStatus.clear();
    failedRequests.clear();
    const loaded = conn.waitEvent("Page.loadEventFired", sessionId);
    const navigation = await command("Page.navigate", { url }, sessionId);
    if (navigation.errorText) throw new ProbeFailed(`navigation failed: ${navigation.errorText}`);
    try {
      await run.race(loaded, LOAD_TIMEOUT_MS, () => new CommandTimeout("load timeout"));
    } catch (error) {
      if (!(error instanceof CommandTimeout)) throw error;
      let answers = false;
      try {
        await run.race(conn.send("Runtime.evaluate", { expression: "1", returnByValue: true }, sessionId), COMMAND_TIMEOUT_MS, () => new CommandTimeout("probe"));
        answers = true;
      } catch (probeError) {
        if (!(probeError instanceof CommandTimeout)) throw probeError;
      }
      if (answers) {
        facts.skipped.push(`page did not finish loading within ${LOAD_TIMEOUT_MS / 1000} s (network stall?)`);
        return;
      }
      // thrown, not recorded: nothing was measured, so the sections must say so
      throw new CommandTimeout("page is unresponsive (main thread blocked)");
    }

    // 2. Needed libraries: a network-level failure is offline; a 404 or a script that
    //    loaded without defining its global is a defect of the artifact.
    const needs = await evaluate(NEEDS_JS);
    const unreachable = [];
    for (const lib of LIBRARIES) {
      const need = needs[lib.key];
      if (!need.needed || need.loaded) continue;
      if (need.scripts.length === 0) {
        facts.runFailures.push(`library missing from the artifact: ${lib.label} (needed by ${lib.needed(need.count)})`);
        continue;
      }
      const scriptUrl = need.scripts[0];
      const requestId = [...requestUrls].find(([, u]) => u === scriptUrl)?.[0];
      if (requestId !== undefined && failedRequests.has(requestId)) unreachable.push(lib.label);
      else if (requestId !== undefined && (responseStatus.get(requestId) ?? 0) >= 400) {
        facts.runFailures.push(`library did not load: ${lib.label} (HTTP ${responseStatus.get(requestId)} — ${scriptUrl})`);
      } else {
        facts.runFailures.push(`library did not load: ${lib.label} (loaded, global undefined — ${scriptUrl})`);
      }
    }
    if (unreachable.length > 0) {
      facts.skipped.push(`CDN unreachable (${unreachable.join(", ")})`);
      return;
    }

    // 3. Boot: poll the flag (10 s); never set is a failure on a v4+ contract only.
    const deadline = Date.now() + BOOT_TIMEOUT_MS;
    let ready = null;
    while (Date.now() < deadline) {
      ready = await evaluate(`document.documentElement.getAttribute('data-print-ready')`);
      if (ready === "true") break;
      await run.sleep(POLL_MS);
    }
    facts.boot.ready = ready;
    if (ready === null) facts.boot.contract = await evaluate(CONTRACT_JS);

    // 4. Settle, then one measurement pass.
    const measurement = await evaluate(MEASURE_JS);
    facts.viewport = measurement.viewport;
    facts.diagrams = measurement.diagrams;
    facts.stagesWithoutHolder = measurement.stagesWithoutHolder;
    facts.chartjs = needs.chartScript;
    facts.charts = measurement.charts;
    facts.otherCanvases = measurement.otherCanvases;
    facts.doc = measurement.doc;
    facts.identity = measurement.identity;

    // 5. Document kit checks (only with a .doc).
    if (facts.doc) {
      facts.doc.scrollspy = await evaluate(SCROLLSPY_JS, COMMAND_TIMEOUT_MS + 2_000);
      facts.doc.palette = await evaluate(PALETTE_JS, COMMAND_TIMEOUT_MS + 2_000);
    }

    // 6. Print emulation: the state a print snapshot would see, read synchronously.
    await command("Emulation.setEmulatedMedia", { media: "print" }, sessionId);
    facts.print = await evaluate(PRINT_JS);
    await evaluate(`window.dispatchEvent(new Event('afterprint'))`);
    await command("Emulation.setEmulatedMedia", { media: "" }, sessionId);
  }
}

// --------------------------------------------------------------------------- //
// CLI
// --------------------------------------------------------------------------- //

const USAGE = "usage: node scripts/check-render.mjs <artifact.html> [--viewport N] [--json]";

function usageError(message) {
  process.stderr.write(`error: ${message}\n${USAGE}\n`);
  return 2;
}

async function main(argv) {
  let file = null;
  let viewport = 1280;
  let json = false;
  const parseViewport = (raw) => {
    if (!raw || !/^\d+$/.test(raw) || Number(raw) < 1) throw new UsageError(`--viewport must be a positive integer (got ${raw ?? "nothing"})`);
    return Number(raw);
  };
  try {
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === "--json") json = true;
      else if (arg === "--viewport") viewport = parseViewport(argv[++i]);
      else if (arg.startsWith("--viewport=")) viewport = parseViewport(arg.slice("--viewport=".length));
      else if (arg.startsWith("-") && arg !== "-") throw new UsageError(`unknown option: ${arg}`);
      else if (file === null) file = arg;
      else throw new UsageError(`expected exactly one artifact file, got a second one: ${arg}`);
    }
    if (file === null) throw new UsageError("expected one artifact file");
  } catch (error) {
    return usageError(error.message);
  }

  const controller = new AbortController();
  const onSigint = () => controller.abort();
  process.on("SIGINT", onSigint);
  let result;
  try {
    result = await renderCheck(file, { viewport, signal: controller.signal });
  } catch (error) {
    if (error instanceof UsageError) return usageError(error.message);
    throw error;
  } finally {
    process.off("SIGINT", onSigint);
  }
  if (json) {
    process.stdout.write(`${JSON.stringify(result.json, null, 2)}\n`);
  } else if (result.status !== "skipped") {
    process.stdout.write(`${result.lines.join("\n")}\n`);
  }
  for (const reason of result.reasons) process.stderr.write(`render check skipped: ${reason}\n`);
  if (controller.signal.aborted) return 130;
  return result.status === "failed" ? 1 : 0;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`error: ${error?.stack || error}\n`);
      process.exitCode = 1;
    }
  );
}
