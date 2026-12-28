// verifyMutantsOnly 判据测试：AC 归属取程序从 TAP not ok 测试名解析的 actualFailedAcIds；按 minMutants 达标且如实列出未抓中/未应用的候选补丁。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { verifyMutantsOnly } from "../r4-pipeline-program.mts";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8 }); } catch { /* ignore */ } } });

function mkCandidateRepo(base: string) {
  const repo = join(base, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "package.json"), '{"name":"m","private":true}', "utf8");
  writeFileSync(join(repo, "src/server.js"), `const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const file = path.join(process.cwd(), "items-db.json");
let rows = [];
try { if (fs.existsSync(file)) rows = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => b += c);
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.method === "GET" && req.url.startsWith("/api/items")) { res.end(JSON.stringify({ items: rows })); return; }
    if (req.method === "POST" && req.url === "/api/items") {
      const body = JSON.parse(b || "{}");
      if (!(body.qty > 0)) { res.statusCode = 400; res.end(JSON.stringify({ error: "bad qty" })); return; }
      rows.push(body); fs.writeFileSync(file, JSON.stringify(rows));
      res.statusCode = 201; res.end(JSON.stringify({ ok: true })); return;
    }
    res.statusCode = 404; res.end("{}");
  });
}).listen(Number(process.env.PORT || 4173), "127.0.0.1");
`, "utf8");
  const g = (a: string[]) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
  g(["init", "--quiet"]); g(["add", "."]); g(["-c", "user.name=t", "-c", "user.email=t@l", "commit", "--quiet", "-m", "c"]);
  const sha = (g(["rev-parse", "HEAD"]).stdout || "").trim();
  return { repo, sha };
}

function mkSuite(base: string) {
  const sf = join(base, "suite.test.mjs");
  writeFileSync(sf, `import test from "node:test";
import assert from "node:assert/strict";
const base = process.env.BASE_URL;
test("AC-1 create valid item returns 201", async () => {
  const r = await fetch(base + "/api/items", { method: "POST", body: JSON.stringify({ name: "m1-ac1", qty: 2 }) });
  assert.equal(r.status, 201);
  const l = await (await fetch(base + "/api/items")).json();
  assert.ok(l.items.some((x) => x.name === "m1-ac1"));
});
test("AC-2 invalid qty returns 400", async () => {
  const r = await fetch(base + "/api/items", { method: "POST", body: JSON.stringify({ name: "bad-ac2", qty: 0 }) });
  assert.equal(r.status, 400);
});
`, "utf8");
  return sf;
}

describe("verifyMutantsOnly：actualFailedAcIds 权威归属与 minMutants 达标规则", () => {
  it("幻觉 expectedAcIds 不误杀真实抓红；2 真抓红 + 1 废补丁在 minMutants=2 达标、minMutants=3 如实不达标", async () => {
    const base = mkdtempSync(join(tmpdir(), "mut-verify-")); dirs.push(base);
    const { repo, sha } = mkCandidateRepo(base);
    const suiteFile = mkSuite(base);
    const mutants = [
      { name: "m1-qty-check-removed", fileRelPath: "src/server.js", find: "if (!(body.qty > 0))", replace: "if (false)", expectedAcIds: ["AC-qty-validation-409"] },
      { name: "m2-always-empty-list", fileRelPath: "src/server.js", find: "res.end(JSON.stringify({ items: rows }));", replace: "res.end(JSON.stringify({ items: [] }));", expectedAcIds: ["AC-list-shape"] },
      { name: "m3-bad-patch", patchText: "--- a/src/ghost.js\n+++ b/src/ghost.js\n@@ -1 +1 @@\n-nope\n+yes\n", expectedAcIds: ["AC-1"] },
    ];
    const baseIn = {
      candidateRepoDir: repo, candidateSha: sha, protectedSuiteFilePath: suiteFile,
      checks: [{ checkId: "suite", args: ["--test", "--test-reporter=tap", "__PROTECTED_SUITE__"] }],
      candidateServer: { appCommand: process.execPath, appArgs: ["src/server.js"] },
      mutants, validAcIds: ["AC-1", "AC-2"], requireTargetAcHit: true,
      checkWorkRoot: join(base, "mwork"), logsDir: join(base, "mlogs"),
    };

    const r2 = await verifyMutantsOnly({ ...baseIn, minMutants: 2 });
    expect(r2.ok, JSON.stringify(r2.mutants.map((m: Record<string, unknown>) => ({ n: m.name, caught: m.caught, modOk: m.modOk, actual: m.actualFailedAcIds })))).toBe(true);
    expect(r2.caughtCount).toBe(2);
    expect(r2.mutantsAllCaught).toBe(false); // 如实保留：并非每个候选补丁都被抓
    const m1: any = r2.mutants[0], m2: any = r2.mutants[1], m3: any = r2.mutants[2];
    expect(m1.caught).toBe(true);
    expect(m1.actualFailedAcIds).toContain("AC-2"); // 程序从 not ok 测试名解析出 AC-2，不被模型幻觉标签误导
    expect(m1.modelExpectedMatched).toBe(false);
    expect(m2.caught).toBe(true);
    expect(m2.actualFailedAcIds).toContain("AC-1");
    expect(m3.caught).toBe(false); // 废补丁如实标 false

    // 提高门槛到 3：只抓到 2 个，必须判未达标
    const r3 = await verifyMutantsOnly({ ...baseIn, minMutants: 3 });
    expect(r3.ok).toBe(false);
    expect(r3.caughtCount).toBe(2);
  }, 90000);
});
