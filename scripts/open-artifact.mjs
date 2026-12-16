#!/usr/bin/env node
// Opens a finished artifact in the user's default browser — the forger's open step
// (agents/artifact-forger.md §4) on Linux, macOS and Windows. The opener is chosen
// from process.platform, never from which command happens to exist: Linux launches
// the browser `xdg-settings get default-web-browser` names, by its desktop entry
// (`gtk-launch <id> <url>`), and falls back to `xdg-open` with the reason in its
// line; macOS runs `open`, Windows `rundll32 url.dll,FileProtocolHandler`. Every
// opener is started detached with stdio ignored and never awaited: the file:// URL
// is one argv element, never a shell string. Nothing is installed, fetched or sent
// to a print dialog; the artifact is never read or modified.
//
// Usage: node scripts/open-artifact.mjs <artifact.html> [--dry-run]
// Exit codes: 0 opened, skipped or dry-run (one line on stdout — a skip is never something to debug), 2 usage.
import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DESKTOP_ENTRY_ID = /^[A-Za-z0-9_.-]+\.desktop$/;
const NO_DISPLAY = "no display (neither DISPLAY nor WAYLAND_DISPLAY is set)";

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

function isRegularFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// --------------------------------------------------------------------------- //
// Linux: the default browser's desktop entry, where gtk-launch looks for it
// --------------------------------------------------------------------------- //

/** `xdg-settings get default-web-browser`: its trimmed stdout, or "" when it answers nothing — not installed, a non-zero exit. */
function defaultBrowserAnswer(env) {
  return new Promise((answer) => {
    const child = spawn("xdg-settings", ["get", "default-web-browser"], { env, stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.once("error", () => answer(""));
    child.once("close", (code) => answer(code === 0 ? stdout.trim() : ""));
  });
}

/** The answer is an id only when it is one desktop-entry id; any other output is no browser registered. */
const desktopEntryId = (answer) => {
  const trimmed = String(answer ?? "").trim();
  return DESKTOP_ENTRY_ID.test(trimmed) ? trimmed : "";
};

/** Whether `id` has a desktop entry where gtk-launch looks: the applications directory of $XDG_DATA_HOME (default ~/.local/share), then of each colon-separated XDG_DATA_DIRS (default /usr/local/share:/usr/share). A file check; nothing is started. */
function hasDesktopEntry(id, env) {
  const dirs = [env.XDG_DATA_HOME || join(homedir(), ".local", "share"), ...(env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":").filter(Boolean)];
  return dirs.some((dir) => isRegularFile(join(dir, "applications", id)));
}

// --------------------------------------------------------------------------- //
// Launch: detached, never awaited
// --------------------------------------------------------------------------- //

/** Starts the opener and resolves once the process exists — the only proof a launch gives, since an exit code would mean waiting. Rejects when it could not be started. */
function launchDetached(command, args) {
  return new Promise((started, failed) => {
    const child = spawn(command, args, { detached: true, stdio: "ignore" });
    child.on("error", failed);
    child.once("spawn", () => {
      child.unref();
      started();
    });
  });
}

// --------------------------------------------------------------------------- //
// The open step itself
// --------------------------------------------------------------------------- //

/**
 * Runs the plan in order: each opener after the previous one failed to start, with
 * that failure as the fallback's reason. Resolves { status, line } — 'opened' for a
 * start, 'skipped' when the last one could not start, 'dry-run' when nothing is started.
 */
async function runAttempts(url, attempts, { launch, dryRun }) {
  let carried = "";
  for (const [index, attempt] of attempts.entries()) {
    const note = carried || attempt.note;
    if (dryRun) return { status: "dry-run", line: `dry-run: ${[attempt.command, ...attempt.args].join(" ")}${note ? ` (${note})` : ""}` };
    try {
      await launch(attempt.command, attempt.args);
      return { status: "opened", line: `opened ${url} with ${attempt.opener}${note ? ` (${note})` : ""}` };
    } catch (error) {
      const message = error?.message ?? String(error);
      if (index === attempts.length - 1) return { status: "skipped", line: `skipped: no opener (${attempt.command}: ${message})` };
      carried = `${attempt.opener} did not launch: ${message}`;
    }
  }
}

/**
 * Opens `file` — an existing .html file — in the user's default browser and returns
 * { status: 'opened' | 'skipped' | 'dry-run', line }: the one line the CLI prints.
 * Throws only UsageError (bad arguments); every environmental condition is a result.
 * The platform, the environment, the browser answer and the launch are injectable
 * for the tests, so no test starts a process.
 */
/**
 * @param {string} file
 * @param {{ platform?: string, env?: Record<string, string | undefined>, browserAnswer?: (env: Record<string, string | undefined>) => string | Promise<string>, launch?: (command: string, args: string[]) => Promise<unknown> | unknown, dryRun?: boolean }} [options]
 */
export async function openArtifact(file, { platform = process.platform, env = process.env, browserAnswer = defaultBrowserAnswer, launch = launchDetached, dryRun = false } = {}) {
  if (typeof file !== "string" || file === "") throw new UsageError("expected one artifact file");
  const path = resolve(file);
  if (!isRegularFile(path)) throw new UsageError(`artifact not found or not a regular file: ${file}`);
  if (!path.endsWith(".html")) throw new UsageError(`artifact is not an .html file: ${file}`);
  const url = pathToFileURL(path).href;

  // Each attempt: the command and argv to start, the name the `opened` line gives it,
  // and the reason it is a fallback ("" for the first choice)
  let attempts;
  if (platform === "linux") {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return { status: "skipped", line: `skipped: ${NO_DISPLAY}` };
    const id = desktopEntryId(await browserAnswer(env));
    const launchable = id && hasDesktopEntry(id, env) ? id : "";
    // gtk-launch exits at once for an id it cannot resolve — an exit this script never waits to see — so an id
    // without an entry file takes the fallback, and the line says which id
    const reason = launchable ? "" : id ? `${id} has no desktop entry` : "no default browser registered";
    attempts = [
      ...(launchable ? [{ command: "gtk-launch", args: [launchable, url], opener: launchable, note: "" }] : []),
      { command: "xdg-open", args: [url], opener: "xdg-open", note: reason },
    ];
  } else if (platform === "darwin") {
    attempts = [{ command: "open", args: [url], opener: "open", note: "" }];
  } else if (platform === "win32") {
    attempts = [{ command: "rundll32", args: ["url.dll,FileProtocolHandler", url], opener: "rundll32 url.dll,FileProtocolHandler", note: "" }];
  } else {
    return { status: "skipped", line: `skipped: unknown platform ${platform}` };
  }
  return runAttempts(url, attempts, { launch, dryRun });
}

// --------------------------------------------------------------------------- //
// CLI
// --------------------------------------------------------------------------- //

const USAGE = "usage: node scripts/open-artifact.mjs <artifact.html> [--dry-run]";

function usageError(message) {
  process.stderr.write(`error: ${message}\n${USAGE}\n`);
  return 2;
}

async function main(argv) {
  let file = null;
  let dryRun = false;
  try {
    for (const arg of argv) {
      if (arg === "--dry-run") dryRun = true;
      else if (arg.startsWith("-")) throw new UsageError(`unknown option: ${arg}`);
      else if (file === null) file = arg;
      else throw new UsageError(`expected exactly one artifact file, got a second one: ${arg}`);
    }
    if (file === null) throw new UsageError("expected one artifact file");
    const result = await openArtifact(file, { dryRun });
    process.stdout.write(`${result.line}\n`);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) return usageError(error.message);
    throw error;
  }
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
