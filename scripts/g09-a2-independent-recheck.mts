// 为 G09 补齐 A2：干净目录应用已验收补丁的可运行 HTTP 实测 + 受保护测试 + 独立 OpenCode 验收线程只读复验。
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path, { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const OUT = join(ROOT, "reports/Swarm/G-matrix");
mkdirSync(OUT, { recursive: true });
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const sha256 = (b: string | Buffer) => "sha256:" + createHash("sha256").update(b).digest("hex");

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, input: opts.input, encoding: "utf8", timeout: opts.timeoutMs ?? 120000, maxBuffer: 16 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}

async function main() {
  const a2Acc = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/A2-run/acceptance-record.json"), "utf8"));
  const expectedPatchSha = a2Acc.scopeBoundary.deliveredPatchSha256;
  const patchPath = join(ROOT, "reports/Swarm/A2-run/delivery/repair-demo-a2.patch");
  const actualPatchSha = sha256(readFileSync(patchPath));
  if (actualPatchSha !== expectedPatchSha) throw new Error(`A2 patch sha mismatch: ${actualPatchSha} != ${expectedPatchSha}`);

  const cloneDir = join(OUT, "a2-independent-clone");
  rmSync(cloneDir, { recursive: true, force: true });
  run("git", ["clone", "--quiet", "D:/ASEF-drill/repair-demo", cloneDir]);
  run("git", ["-C", cloneDir, "remote", "remove", "origin"]);
  run("git", ["apply", "--whitespace=nowarn", patchPath], { cwd: cloneDir });
  cpSync(join(ROOT, "reports/Swarm/A2-run/protected-tests/reset-a2-protected.test.js"), join(cloneDir, "test/reset-a2-protected.test.js"));

  const tRun = run(process.execPath, ["--test", "--test-reporter=tap", "test/reset-a2-protected.test.js"], { cwd: cloneDir });
  const tap = tRun.stdout + tRun.stderr;
  const pass = [...tap.matchAll(/^#\s*pass\s+(\d+)/gm)].pop()?.[1] ?? "0";
  const fail = [...tap.matchAll(/^#\s*fail\s+(\d+)/gm)].pop()?.[1] ?? "-1";

  // 干净解包真实 HTTP 可运行探针（不经测试文件，直接 require createApp 起真实 HTTP 服务）
  const require = createRequire(import.meta.url);
  const mod = require(join(cloneDir, "src", "server.js")) as { createApp: (o?: { nowMs?: () => number }) => import("node:http").Server };
  const clock = { t: 1_700_000_000_000 };
  const server = mod.createApp({ nowMs: () => clock.t });
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", () => res()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = async (p: string, body: unknown) => {
    const r = await fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };
  const httpProbe: Record<string, number | boolean> = {};
  try {
    const r1 = await post("/api/reset/request", { account: "demo@example.com" });
    clock.t += 599999;
    const c1 = await post("/api/reset/consume", { token: r1.json.token, newPassword: "NewPass1!" });
    const c1b = await post("/api/reset/consume", { token: r1.json.token, newPassword: "NewPass1!" });
    const r2 = await post("/api/reset/request", { account: "demo@example.com" });
    clock.t += 600000;
    const c2 = await post("/api/reset/consume", { token: r2.json.token, newPassword: "NewPass1!" });
    Object.assign(httpProbe, { valid599999Status: c1.status, repeatStatus: c1b.status, expired600000Status: c2.status, passed: c1.status === 200 && c1b.status === 400 && c2.status === 400 });
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((res) => server.close(() => res()));
  }

  // 独立 OpenCode 复验线程
  run(process.execPath, [T3, "project", "add", cloneDir, "--title", "A2 G09 independent review clone"]);
  const prompt = [
    "你是独立验收人（OpenCode Harness）。当前目录是 A2（重置密码链接有效期改为 10 分钟）已交付补丁应用到干净基线后的独立复验副本。",
    "请独立复验，严禁修改任何业务源码或测试文件：①阅读 src/server.js 核对 TTL 是否为 10 分钟（600000ms）、到期判断 >=、一次性与并发互斥是否保留；②实际运行 `node --test test/reset-a2-protected.test.js` 报告真实 pass/fail；③用 `git diff`（相对基线可用 `git log --oneline -3` 与查看 src/server.js 改动）确认未越界乱改。",
    "最后两行严格输出：",
    "REVIEW VERDICT: PASS 或 REVIEW VERDICT: FAIL",
    "VERIFIED TESTS: <pass>/<total> 或具体数字",
  ].join("\n");

  const r = spawnSync(process.execPath, [T3, "thread", "start", cloneDir, "-", "--provider", "opencode", "--model", "opencode/glm-5.3-flash", "--wait", "--json"], { cwd: cloneDir, input: prompt, encoding: "utf8", timeout: 360000, maxBuffer: 16 * 1024 * 1024 });
  let threadId = "";
  try { threadId = JSON.parse(r.stdout || "{}").threadId || ""; } catch {}
  const sh = run(process.execPath, [T3, "thread", "show", threadId, "--messages", "20", "--json"]);
  const j = JSON.parse(sh.stdout || "{}");
  const reviewText = String((j.messages || []).filter((m: { role: string }) => m.role === "assistant").pop()?.text || "");
  const reviewPass = /REVIEW VERDICT:\s*PASS/.test(reviewText) && !/REVIEW VERDICT:\s*FAIL/.test(reviewText);

  const result = {
    at: new Date().toISOString(), scenario: "A2", patchSha256Verified: actualPatchSha === expectedPatchSha,
    protectedTestsInCleanUnpack: { exit: tRun.status, pass: Number(pass), fail: Number(fail), passed: tRun.status === 0 && Number(fail) === 0 && Number(pass) === 5 },
    cleanHttpRuntimeProbe: httpProbe,
    independentReviewer: { harness: "OpenCode (opencode/glm-5.3-flash)", threadId, verdictPass: reviewPass, reviewText },
    passed: tRun.status === 0 && Number(pass) === 5 && httpProbe.passed === true && reviewPass,
  };
  writeFileSync(join(OUT, "a2-independent-recheck.json"), JSON.stringify(result, null, 2), "utf8");
  console.log(JSON.stringify({ ...result, independentReviewer: { ...result.independentReviewer, reviewText: reviewText.slice(0, 500) } }, null, 2));
  process.exit(result.passed ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
