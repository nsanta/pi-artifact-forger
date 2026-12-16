// The factory dashboard server: the React bundle and its assets at the root,
// the JSON listings, the SPA fallback, path guards and the loopback Host guard.
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = resolve(ROOT, "factory/bin/dashboard.ts");

// factory/bin/*.ts are run by Node directly (type stripping, unflagged since
// Node 22.18); skip these CLI tests on older Node versions.
const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
const CAN_RUN_TS = nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 18);

type Answer = { status: number; type: string; body: string };

function get(port: number, path: string, host = `127.0.0.1:${port}`): Promise<Answer> {
  return new Promise((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET", headers: { Host: host } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => ok({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", fail);
    req.end();
  });
}

describe.skipIf(!CAN_RUN_TS)("factory dashboard server", () => {
  it("serves the bundle, assets and listings over loopback, guards paths and rejects non-loopback Host headers", async () => {
    // factory/jobs/ is gitignored, so CI has none: create a throwaway job for the listings.
    const jobId = `000-vitest-${process.pid}`;
    const jobDir = resolve(ROOT, "factory/jobs", jobId);
    mkdirSync(jobDir, { recursive: true });
    writeFileSync(join(jobDir, "job.json"), "{}");
    writeFileSync(join(jobDir, "notes.md"), "# notes\n");
    const child = spawn(process.execPath, [SERVER, "--port", "0"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    try {
      const port = await new Promise<number>((ok, fail) => {
        let out = "";
        const timer = setTimeout(() => fail(new Error("dashboard did not print a URL: " + stderr)), 10_000);
        child.stdout.on("data", (chunk) => {
          out += chunk;
          const match = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(out);
          if (match) {
            clearTimeout(timer);
            ok(Number(match[1]));
          }
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          fail(new Error(`dashboard exited ${code}: ${stderr}`));
        });
      });

      const root = await get(port, "/");
      expect(root.status).toBe(200);
      expect(root.type).toContain("text/html");
      expect(root.body).toContain('<div id="root"></div>');
      expect(root.body).toContain("/assets/index-");

      const job = await get(port, `/job/${jobId}`);
      expect(job.status).toBe(200);
      expect(job.body).toBe(root.body);

      const asset = /src="(\/assets\/[^"]+\.js)"/.exec(root.body)?.[1] ?? "";
      const js = await get(port, asset);
      expect(js.status).toBe(200);
      expect(js.type).toContain("text/javascript");
      expect(js.body.length).toBeGreaterThan(1000);

      const css = await get(port, /href="(\/assets\/[^"]+\.css)"/.exec(root.body)?.[1] ?? "");
      expect(css.status).toBe(200);
      expect(css.type).toContain("text/css");

      const jobs = await get(port, "/jobs/");
      expect(jobs.status).toBe(200);
      expect(JSON.parse(jobs.body).jobs).toContain(jobId);
      const listings = await get(port, `/jobs/${jobId}/`);
      expect(listings.status).toBe(200);
      expect(JSON.parse(listings.body).files.length).toBeGreaterThan(0);

      // path guards: an asset path cannot escape the bundle, and %2f does not turn a job path into a file read
      expect((await get(port, "/assets/..%2fconfig.json")).status).toBe(404);
      expect((await get(port, "/assets/../../../etc/passwd")).status).toBe(404);
      // loopback only: an attacker's domain in Host is refused (DNS rebinding)
      expect((await get(port, "/jobs/", "evil.example")).status).toBe(403);
      expect((await get(port, "/jobs/", "localhost:1234")).status).toBe(200);
    } finally {
      child.kill();
      await new Promise<void>((done) => {
        if (child.exitCode !== null) return done();
        child.once("exit", () => done());
        setTimeout(() => {
          child.kill("SIGKILL");
          done();
        }, 2000);
      });
      rmSync(jobDir, { recursive: true, force: true });
    }
  }, 20_000);
});
