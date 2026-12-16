// Offline smoke tests for factory/bin/job.ts: usage output, config-derived
// egm settings and bad-argument handling (the commands that need no gh/pi call).
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const JOB = resolve(ROOT, "factory/bin/job.ts");
const run = (args: string[]) => spawnSync(process.execPath, [JOB, ...args], { cwd: ROOT, encoding: "utf8", timeout: 20_000 });

describe("factory job CLI (offline)", () => {
  it("prints the writer/usage contract and exits 0 when called with no arguments", () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
    expect(r.stdout).toContain("The only writer of factory/jobs/<job-id>/job.json.");
    expect(r.stdout).toContain("job create");
  });

  it("prints egm-config as one JSON object from config.json", () => {
    const r = run(["egm-config"]);
    expect(r.status, r.stderr).toBe(0);
    const config = JSON.parse(r.stdout);
    expect(config.spec).toMatchObject({ enabled: true, mode: "lean" });
    expect(Array.isArray(config.spec.reviewers)).toBe(true);
  });

  it("rejects a bad command with exit 1 and the usage on stderr", () => {
    const r = run(["bogus"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("job: bad arguments: bogus");
  });
});
