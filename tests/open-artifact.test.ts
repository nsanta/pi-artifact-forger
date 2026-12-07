// Tests for scripts/open-artifact.mjs. The platform, the environment, the browser
// answer and the launch are injected into openArtifact(), so no test starts a
// process: the launch is a recorder that answers per call. The real CLI is run for
// two things only — the --dry-run line and the usage exits — and neither starts a
// browser.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { UsageError, openArtifact } from "../scripts/open-artifact.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = resolve(ROOT, "scripts", "open-artifact.mjs");
const USAGE = "usage: node scripts/open-artifact.mjs <artifact.html> [--dry-run]";
const TIMEOUT = 30_000; // vitest's default is 5 s; each spawn of node gets room

// The scratch dir: an artifact, a non-HTML file, and a data dir whose applications/
// holds Firefox's desktop entry. The injected environment names that data dir and
// points XDG_DATA_DIRS at an empty one, so the entry lookup finds it there and only there.
const scratch = mkdtempSync(join(tmpdir(), "artifact-forger-open-test-"));
const artifact = join(scratch, "artifact.html");
const notes = join(scratch, "notes.txt");
const dataHome = join(scratch, "data");
mkdirSync(join(dataHome, "applications"), { recursive: true });
mkdirSync(join(scratch, "no-entries"));
writeFileSync(artifact, "<!doctype html><title>artifact</title>");
writeFileSync(notes, "not an artifact");
writeFileSync(join(dataHome, "applications", "firefox_firefox.desktop"), "[Desktop Entry]\n");
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const url = pathToFileURL(resolve(artifact)).href;
const NO_DISPLAY = "skipped: no display (neither DISPLAY nor WAYLAND_DISPLAY is set)";
const FIREFOX = "firefox_firefox.desktop";
const FIRST_FAILURE = "spawn gtk-launch ENOENT";
const LAST_FAILURE = "spawn xdg-open ENOENT";

// "as row 1": a display set, and the scratch entry on the data path
const linuxEnv = { DISPLAY: ":0", XDG_DATA_HOME: dataHome, XDG_DATA_DIRS: join(scratch, "no-entries") };
const headlessEnv = { DISPLAY: "", WAYLAND_DISPLAY: "" };

/** The injected browser answer and launch, where neither may be asked: a call fails the test. */
const never = (): never => {
  throw new Error("asked for, but nothing may be started or queried here");
};
const firefox = () => FIREFOX;

// The injected launch: records each [command, args] in order; the nth start rejects
// with the nth message (a missing message: the start resolves, like a real `spawn`)
type Recorded = [command: string, args: string[]];
function recorder(messages: string[] = []) {
  const launches: Recorded[] = [];
  const launch = async (command: string, args: string[]) => {
    launches.push([command, args]);
    const message = messages[launches.length - 1];
    if (message !== undefined) throw new Error(message);
  };
  return { launches, launch };
}

const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8", timeout: TIMEOUT, env: { ...process.env, ...env } });

describe("openArtifact() — Linux: the default browser by its desktop entry, xdg-open as the stated fallback", () => {
  it("row 1: launches the browser xdg-settings names, by its desktop entry, with the URL as its only argument", async () => {
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: firefox, launch });
    expect(launches).toEqual([["gtk-launch", [FIREFOX, url]]]);
    expect(result).toEqual({ status: "opened", line: `opened ${url} with ${FIREFOX}` });
  });

  it("row 1, the entry under XDG_DATA_DIRS instead of XDG_DATA_HOME — the other place gtk-launch looks", async () => {
    const { launches, launch } = recorder();
    const env = { DISPLAY: ":0", XDG_DATA_HOME: "", XDG_DATA_DIRS: `${join(scratch, "no-entries")}:${dataHome}` };
    const result = await openArtifact(artifact, { platform: "linux", env, browserAnswer: firefox, launch });
    expect(launches).toEqual([["gtk-launch", [FIREFOX, url]]]);
    expect(result).toEqual({ status: "opened", line: `opened ${url} with ${FIREFOX}` });
  });

  it("row 2: an empty answer is no default browser registered — xdg-open, and the line says so", async () => {
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: () => "", launch });
    expect(launches).toEqual([["xdg-open", [url]]]);
    expect(result).toEqual({ status: "opened", line: `opened ${url} with xdg-open (no default browser registered)` });
  });

  it("any other output is no browser registered too; only one desktop-entry id is an id", async () => {
    for (const answer of ["Firefox Web Browser", `${FIREFOX}\nbrave-browser.desktop`, `${FIREFOX} %u`, undefined]) {
      const { launches, launch } = recorder();
      const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: () => answer, launch });
      expect(launches, String(answer)).toEqual([["xdg-open", [url]]]);
      expect(result, String(answer)).toEqual({ status: "opened", line: `opened ${url} with xdg-open (no default browser registered)` });
    }
    // an id with whitespace around it is still that id
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: () => `  ${FIREFOX}\n`, launch });
    expect(launches).toEqual([["gtk-launch", [FIREFOX, url]]]);
    expect(result).toEqual({ status: "opened", line: `opened ${url} with ${FIREFOX}` });
  });

  it("row 3: an id with no desktop entry on the data path is not launched — xdg-open names the id", async () => {
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: () => "brave-browser.desktop", launch });
    expect(launches).toEqual([["xdg-open", [url]]]);
    expect(result).toEqual({ status: "opened", line: `opened ${url} with xdg-open (brave-browser.desktop has no desktop entry)` });
  });

  it("row 4: a first start that fails falls back to xdg-open, and the line carries the failure", async () => {
    const { launches, launch } = recorder([FIRST_FAILURE]);
    const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: firefox, launch });
    expect(launches).toEqual([
      ["gtk-launch", [FIREFOX, url]],
      ["xdg-open", [url]],
    ]);
    expect(result).toEqual({ status: "opened", line: `opened ${url} with xdg-open (${FIREFOX} did not launch: ${FIRST_FAILURE})` });
  });

  it("row 5: when every start fails, the last opener's failure is the skip", async () => {
    const { launches, launch } = recorder([FIRST_FAILURE, LAST_FAILURE]);
    const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: firefox, launch });
    expect(launches).toEqual([
      ["gtk-launch", [FIREFOX, url]],
      ["xdg-open", [url]],
    ]);
    expect(result).toEqual({ status: "skipped", line: `skipped: no opener (xdg-open: ${LAST_FAILURE})` });
  });

  it("row 6: with neither DISPLAY nor WAYLAND_DISPLAY set, nothing is asked — neither the browser answer nor the launch", async () => {
    for (const env of [headlessEnv, {}]) {
      const { launches, launch } = recorder();
      const result = await openArtifact(artifact, { platform: "linux", env, browserAnswer: never, launch });
      expect(launches).toEqual([]);
      expect(result).toEqual({ status: "skipped", line: NO_DISPLAY });
    }
    // either variable alone is a display
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "linux", env: { ...linuxEnv, DISPLAY: "", WAYLAND_DISPLAY: "wayland-0" }, browserAnswer: firefox, launch });
    expect(launches).toEqual([["gtk-launch", [FIREFOX, url]]]);
    expect(result).toEqual({ status: "opened", line: `opened ${url} with ${FIREFOX}` });
  });
});

describe("openArtifact() — macOS, Windows, anything else", () => {
  it("row 7: macOS runs open with the URL; the browser is never asked", async () => {
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "darwin", env: headlessEnv, browserAnswer: never, launch });
    expect(launches).toEqual([["open", [url]]]);
    expect(result).toEqual({ status: "opened", line: `opened ${url} with open` });
  });

  it("row 8: Windows runs rundll32 url.dll,FileProtocolHandler with the URL as one argument; the browser is never asked", async () => {
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "win32", env: headlessEnv, browserAnswer: never, launch });
    expect(launches).toEqual([["rundll32", ["url.dll,FileProtocolHandler", url]]]);
    expect(result).toEqual({ status: "opened", line: `opened ${url} with rundll32 url.dll,FileProtocolHandler` });
  });

  it("row 9: an unknown platform is skipped before anything is asked", async () => {
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "freebsd", env: {}, browserAnswer: never, launch });
    expect(launches).toEqual([]);
    expect(result).toEqual({ status: "skipped", line: "skipped: unknown platform freebsd" });
  });

  it("an opener that cannot be started is the skip on a single-opener platform too", async () => {
    const { launches, launch } = recorder(["spawn open ENOENT"]);
    const result = await openArtifact(artifact, { platform: "darwin", env: headlessEnv, browserAnswer: never, launch });
    expect(launches).toEqual([["open", [url]]]);
    expect(result).toEqual({ status: "skipped", line: "skipped: no opener (open: spawn open ENOENT)" });
  });
});

describe("openArtifact() — --dry-run names the opener and starts nothing", () => {
  it("row 10: Linux with a default browser", async () => {
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: firefox, launch, dryRun: true });
    expect(launches).toEqual([]);
    expect(result).toEqual({ status: "dry-run", line: `dry-run: gtk-launch ${FIREFOX} ${url}` });
  });

  it("row 11: Linux with no default browser registered — the fallback, with its reason", async () => {
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: () => "", launch, dryRun: true });
    expect(launches).toEqual([]);
    expect(result).toEqual({ status: "dry-run", line: `dry-run: xdg-open ${url} (no default browser registered)` });
  });

  it("a fallback for a missing desktop entry, and a dry run without a display", async () => {
    const { launches, launch } = recorder();
    const result = await openArtifact(artifact, { platform: "linux", env: linuxEnv, browserAnswer: () => "brave-browser.desktop", launch, dryRun: true });
    expect(launches).toEqual([]);
    expect(result).toEqual({ status: "dry-run", line: `dry-run: xdg-open ${url} (brave-browser.desktop has no desktop entry)` });
    const headless = await openArtifact(artifact, { platform: "linux", env: headlessEnv, browserAnswer: never, launch, dryRun: true });
    expect(launches).toEqual([]);
    expect(headless).toEqual({ status: "skipped", line: NO_DISPLAY });
  });

  it("row 12: macOS and Windows", async () => {
    const { launches, launch } = recorder();
    const mac = await openArtifact(artifact, { platform: "darwin", env: headlessEnv, browserAnswer: never, launch, dryRun: true });
    const windows = await openArtifact(artifact, { platform: "win32", env: headlessEnv, browserAnswer: never, launch, dryRun: true });
    expect(launches).toEqual([]);
    expect(mac).toEqual({ status: "dry-run", line: `dry-run: open ${url}` });
    expect(windows).toEqual({ status: "dry-run", line: `dry-run: rundll32 url.dll,FileProtocolHandler ${url}` });
  });
});

describe("openArtifact() — usage", () => {
  it("rejects with UsageError for no file, a missing .html path, a directory and a non-HTML file — and asks for nothing", async () => {
    for (const file of ["", join(scratch, "missing.html"), scratch, notes]) {
      const { launches, launch } = recorder();
      await expect(openArtifact(file, { platform: "linux", env: linuxEnv, browserAnswer: never, launch }), file).rejects.toBeInstanceOf(UsageError);
      expect(launches, file).toEqual([]);
    }
  });
});

describe("scripts/open-artifact.mjs — the CLI", () => {
  it("is importable and inert: importing it launches, prints and writes nothing", () => {
    const r = spawnSync(process.execPath, ["-e", "import('./scripts/open-artifact.mjs').then(m => console.log(typeof m.openArtifact, typeof m.UsageError))"], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: TIMEOUT,
    });
    expect(r.stdout).toBe("function function\n");
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });

  it("--dry-run prints exactly one dry-run: line carrying the URL, with the flag before or after the file — exit 0, stderr empty", () => {
    const r = run([artifact, "--dry-run"], { DISPLAY: ":0" });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
    expect(r.stdout.split("\n")).toEqual([expect.stringMatching(/^dry-run: \S+/), ""]);
    expect(r.stdout).toContain(url);
    expect(run(["--dry-run", artifact], { DISPLAY: ":0" }).stdout).toBe(r.stdout);
  });

  it("exits 2 with error: and the usage line on stderr, and nothing on stdout", () => {
    const cases: [args: string[], message: string][] = [
      [[], "expected one artifact file"],
      [["README.md"], "artifact is not an .html file: README.md"],
      [["examples/nope.html"], "artifact not found or not a regular file: examples/nope.html"],
      [[artifact, "--bogus"], "unknown option: --bogus"],
      [[artifact, "examples/report-sprint-42.html"], "expected exactly one artifact file, got a second one: examples/report-sprint-42.html"],
    ];
    for (const [args, message] of cases) {
      const r = run(args);
      const label = args.join(" ");
      expect(r.status, label).toBe(2);
      expect(r.stdout, label).toBe("");
      expect(r.stderr, label).toBe(`error: ${message}\n${USAGE}\n`);
    }
  });
});
