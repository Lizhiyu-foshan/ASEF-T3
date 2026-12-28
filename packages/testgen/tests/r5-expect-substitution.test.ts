// DEV-033 R5 编译器回归：expect 中的 {{stepN.path}} 模板引用必须在断言前替换为真实值（既允许动态比对，也不能放松判错）。
import { describe, it, expect, afterEach } from "vitest";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateAndCompilePlan, compilePlanToNodeTestSource } from "../src/structured-compiler";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true }); } catch { /* ignore */ } } });

async function runSuiteOnServer(expectId: string): Promise<{ status: number | null; out: string }> {
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.method === "POST" && req.url === "/items") { res.statusCode = 201; res.end(JSON.stringify({ id: "srv-real-42", name: "alpha" })); return; }
    if (req.method === "GET" && req.url.startsWith("/items/")) { res.end(JSON.stringify({ id: "srv-real-42", name: "alpha" })); return; }
    res.statusCode = 404; res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  try {
    const plan = validateAndCompilePlan({
      acs: [{ id: "AC-DYN" }],
      cases: [{
        caseId: "c-dyn", acId: "AC-DYN", kind: "NORMAL",
        steps: [
          { kind: "http", method: "POST", path: "/items", body: { name: "alpha" }, expect: { status: 201, jsonSubset: { name: "alpha" } } },
          { kind: "http", method: "GET", path: "/items/{{step0.id}}", expect: { status: 200, jsonPathEquals: { id: expectId }, jsonSubset: { name: "alpha" } } },
        ],
      }],
      capabilities: { supportedStepKinds: ["http"] },
    });
    expect(plan.overallStatus).toBe("ALL_COMPILED");
    const dir = mkdtempSync(join(tmpdir(), "exp-sub-")); dirs.push(dir);
    const fp = join(dir, "dyn.test.mjs");
    writeFileSync(fp, compilePlanToNodeTestSource(plan), "utf8");
    return await new Promise((resolve) => {
      const c = spawn(process.execPath, ["--test", "--test-reporter=tap", fp], {
        env: { ...process.env, BASE_URL: `http://127.0.0.1:${port}` }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
      });
      let so = "", se = "";
      c.stdout.on("data", (d) => so += d);
      c.stderr.on("data", (d) => se += d);
      const t = setTimeout(() => { try { c.kill("SIGKILL"); } catch { /* ignore */ } }, 25000);
      c.on("close", (code) => { clearTimeout(t); resolve({ status: code, out: so + "\n" + se }); });
    });
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

describe("R5 expect 模板替换", () => {
  it("expect 引用 {{step0.id}} 正确时判 PASS，换成不匹配期望时仍判 FAIL（不削弱判错能力）", async () => {
    const ok = await runSuiteOnServer("{{step0.id}}");
    expect(ok.status, ok.out).toBe(0);
    const bad = await runSuiteOnServer("wrong-hardcoded-id");
    expect(bad.status).toBe(1);
  }, 30000);
});
