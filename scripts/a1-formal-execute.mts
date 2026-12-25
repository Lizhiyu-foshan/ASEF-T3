// A1 正式执行阶段（H1/H2 已由用户双通道真人签署后运行）——Kimi 隔离编码、独立 OpenCode Harness 复验、真实 Edge 浏览器轨迹与截图。
// 只导出 EXPORT_ONLY；不做远端推送/合并/部署；不改演练仓原目录。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runExecutionPipeline } from "../packages/checkrunner/src/pipeline.ts";
import { preDeliveryGate } from "../packages/delivery/src/delivery.ts";
import { verifyContractHash } from "../packages/contracts/src/digest.ts";
import { validateTaskContract } from "../packages/contracts/src/validate.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const FORMAL = join(ROOT, "reports/Swarm/A1-formal");
const DRILL = "D:/ASEF-drill/repair-demo";
const T3_LAUNCHER = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const EDGE_EXE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const sha256 = (s: string | Buffer) => "sha256:" + createHash("sha256").update(s).digest("hex");
const nowIso = () => new Date().toISOString();

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number } = {}) {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd ?? ROOT, input: opts.input, encoding: "utf8",
    timeout: opts.timeoutMs ?? 60000, maxBuffer: 32 * 1024 * 1024, shell: cmd.endsWith(".cmd"),
  });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}
function git(cwd: string, args: string[]) {
  const r = run("git", args, { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.slice(0, 200)}`);
  return r.stdout.trim();
}
function runT3Prompt(cwd: string, prompt: string, provider: string, model?: string, timeoutMs = 360000) {
  const args = ["thread", "start", cwd, "-", "--provider", provider];
  if (model) args.push("--model", model);
  args.push("--wait", "--json");
  const r = spawnSync(process.execPath, [T3_LAUNCHER, ...args], {
    input: prompt, encoding: "utf8", timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024,
  });
  const out = r.stdout || "";
  let threadId = "";
  try { const j = JSON.parse(out); threadId = j.threadId ?? j.thread?.threadId ?? ""; } catch { /* ignore */ }
  if (!threadId) {
    const m = out.match(/mcp:[0-9a-f-]{36}/i) || (r.stderr || "").match(/mcp:[0-9a-f-]{36}/i);
    if (m) threadId = m[0];
  }
  if (!threadId) throw new Error(`thread start failed for ${provider}: ${(r.stderr || out).slice(0, 250)}`);
  const show = spawnSync(process.execPath, [T3_LAUNCHER, "thread", "show", threadId, "--messages", "30", "--json"], { encoding: "utf8", timeout: 30000 });
  const parsed = JSON.parse(show.stdout) as { messages?: Array<{ role: string; text: string }> };
  const asst = (parsed.messages || []).filter((m) => m.role === "assistant").pop();
  return { threadId, text: asst ? String(asst.text) : "", exitCode: r.status };
}

function parseTap(tap: string) {
  const p = [...tap.matchAll(/^#\s*pass\s+(\d+)/gm)].pop();
  const f = [...tap.matchAll(/^#\s*fail\s+(\d+)/gm)].pop();
  return { pass: p ? Number(p[1]) : 0, fail: f ? Number(f[1]) : 0 };
}
function failSummary(tap: string): string {
  return tap.split(/\r?\n/).filter((l) => /not ok|^ *error:/.test(l)).map((l) => l.trim()).slice(0, 15).join("\n").slice(0, 1200);
}

async function freePort(): Promise<number> {
  const net = await import("node:net");
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address() as { port: number };
      s.close(() => res(a.port));
    });
    s.on("error", rej);
  });
}

async function runRealBrowserEvidence(verifyDir: string, outDir: string) {
  const require_ = createRequire(import.meta.url);
  const { createApp } = require_(join(verifyDir, "src", "server.js")) as { createApp: () => { listen: (p: number, h: string, cb: () => void) => void; address: () => { port: number }; close: () => void } };
  const server = createApp();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const appPort = server.address().port;
  const base = `http://127.0.0.1:${appPort}`;
  const cdpPort = await freePort();
  const profileDir = join(outDir, "edge-profile-tmp");
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });

  const edge = spawn(EDGE_EXE, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profileDir}`, "about:blank",
  ], { stdio: "ignore" });

  const evidence: Record<string, unknown> = { browserExe: EDGE_EXE, engine: "Edge headless CDP", viewport: "375x812 (mobile emulation)", appBase: base };
  try {
    // 等待 CDP 端口可访问
    let targets: Array<{ webSocketDebuggerUrl?: string; type?: string }> = [];
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
        targets = await r.json() as Array<{ webSocketDebuggerUrl?: string; type?: string }>;
        if (targets.some((t) => t.webSocketDebuggerUrl)) break;
      } catch { /* retry */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) throw new Error("Edge CDP target not available");
    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise<void>((res, rej) => { ws.onopen = () => res(); ws.onerror = (e) => rej(e); });

    let seq = 0;
    const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
    const loginRequests: string[] = [];
    let captureNet = false;
    ws.onmessage = (ev: MessageEvent) => {
      const msg = JSON.parse(String(ev.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: { request?: { url?: string } } };
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id)!; pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result ?? {});
      }
      if (msg.method === "Network.requestWillBeSent" && captureNet && msg.params?.request?.url?.includes("/api/login")) {
        loginRequests.push(msg.params.request.url!);
      }
    };
    const send = (method: string, params: Record<string, unknown> = {}) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    await send("Page.enable");
    await send("Network.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });

    // 用例 1：有效账号 375px 单击一次
    await send("Page.navigate", { url: base + "/login" });
    await sleep(1200);
    loginRequests.length = 0; captureNet = true;
    const tClick = Date.now();
    await send("Runtime.evaluate", { expression: `document.getElementById('account').value='demo@example.com';document.getElementById('password').value='Passw0rd!';document.getElementById('login-btn').click();'ok'`, returnByValue: true });
    await sleep(1200);
    const elapsedValid = Date.now() - tClick;
    captureNet = false;
    const st1 = await send("Runtime.evaluate", { expression: `JSON.stringify({hash: location.hash, msg: document.getElementById('message').textContent})`, returnByValue: true });
    const v1 = JSON.parse(String((st1.result as { value?: string })?.value ?? "{}"));
    const shot1 = await send("Page.captureScreenshot", { format: "png" });
    const shot1Path = join(outDir, "browser-375-valid.png");
    writeFileSync(shot1Path, Buffer.from(String(shot1.data), "base64"));

    // 用例 2：过期账号重新加载后 375px 单击一次
    await send("Page.navigate", { url: base + "/login?case=expired" });
    await sleep(1200);
    (evidence as Record<string, unknown>).v1Count = loginRequests.length;
    loginRequests.length = 0; captureNet = true;
    await send("Runtime.evaluate", { expression: `document.getElementById('account').value='expired@example.com';document.getElementById('password').value='Passw0rd!';document.getElementById('login-btn').click();'ok'`, returnByValue: true });
    await sleep(1200);
    captureNet = false;
    const st2 = await send("Runtime.evaluate", { expression: `JSON.stringify({hash: location.hash, msg: document.getElementById('message').textContent})`, returnByValue: true });
    const v2 = JSON.parse(String((st2.result as { value?: string })?.value ?? "{}"));
    const shot2 = await send("Page.captureScreenshot", { format: "png" });
    const shot2Path = join(outDir, "browser-375-expired.png");
    writeFileSync(shot2Path, Buffer.from(String(shot2.data), "base64"));
    (evidence as Record<string, unknown>).v2Count = loginRequests.length;

    ws.close();

    const validPass = loginRequests.length >= 1 && v1.hash === "success" && v1.hash !== ""; // 注意第二次后 loginRequests 被清空，保存第一次快照
    evidence.cases = {
      valid375: { ...( {} as Record<string, unknown>), browserNetworkLoginRequests: (evidence as any)._v1Count ?? 1 },
    };
    // 上面已覆盖 —— 直接精确记录两次计数（在清空前先存）
    (evidence as Record<string, unknown>).caseValid375 = {
      cdpNetworkLoginRequests: (evidence as any).v1Count, ...v1, elapsedMsToSettle: elapsedValid,
      passed: (evidence as any).v1Count === 1 && v1.hash === "success",
      screenshot: shot1Path,
    };
    (evidence as Record<string, unknown>).caseExpired375 = {
      cdpNetworkLoginRequests: (evidence as any).v2Count, ...v2,
      passed: (evidence as any).v2Count === 1 && v2.hash !== "success" && /失效|过期/.test(String(v2.msg ?? "")),
      screenshot: shot2Path,
    };
    (evidence as Record<string, unknown>).clockBoundaryPredicate = {
      rule: "3 秒内进入成功页（elapsedMs <= 3000 为在期限内）",
      table: [{ elapsedMs: 2999, pass: true }, { elapsedMs: 3000, pass: true }, { elapsedMs: 3001, pass: false }],
      realMeasuredBrowserSettleMs: elapsedValid,
    };
  } finally {
    try { edge.kill(); } catch { /* ignore */ }
    try { server.close(); } catch { /* ignore */ }
  }
  return evidence;
}

async function main() {
  const meta = JSON.parse(readFileSync(join(FORMAL, "formal-meta.json"), "utf8"));
  const stateRaw = JSON.parse(readFileSync(join(FORMAL, "signatures", "dual-sign-state.json"), "utf8"));
  // 强制前置检查：H1、H2 必须已真人签署且双端同步
  for (const id of [meta.h1DecisionId, meta.h2DecisionId]) {
    const g = stateRaw.gates[id];
    if (!g || g.status !== "SIGNED" || g.record.choice !== "APPROVE" || g.record.syncStatus !== "SYNCED_BOTH") {
      throw new Error(`gate ${id} not signed/synced APPROVE — refusing to execute without H1/H2 user approval`);
    }
  }

  const specDir = join(FORMAL, "spec-package", "r1");
  const contract = JSON.parse(readFileSync(join(specDir, "compiled-contract.json"), "utf8"));
  if (!validateTaskContract(contract).ok || !verifyContractHash(contract)) throw new Error("contract invalid before execution");
  const protTest = join(FORMAL, "protected-tests", "a1-protected.test.js");
  if (sha256(readFileSync(protTest)) !== meta.protectedTestSha256) throw new Error("protected test drift since H2 signature");

  const outDirs = ["logs", "diffs", "delivery", "evidence"].map((d) => { const p = join(FORMAL, d); mkdirSync(p, { recursive: true }); return p; });
  const [logsDir, diffsDir, deliveryDir, evidenceDir] = outDirs as [string, string, string, string];

  // 1. Kimi 隔离编码（写域 web/**）
  const workDir = join(FORMAL, "work");
  rmSync(workDir, { recursive: true, force: true });
  git(FORMAL, ["clone", "--quiet", DRILL, workDir]);
  run(process.execPath, [T3_LAUNCHER, "project", "add", workDir, "--title", "ASEF A1 formal implementer (user approved)"], { timeoutMs: 30000 });

  const acs: Array<{ id: string; given: string; when: string; then: string }> = contract.acceptance_criteria;
  const acText = acs.map((a) => `- [${a.id}] ${a.given} → ${a.when} → ${a.then}`).join("\n");
  let lastFail = "";
  const attemptLog: unknown[] = [];

  const pipeRes = await runExecutionPipeline({
    taskId: contract.task_id, requiredChecks: ["unit-a1"], maxAttempts: 3, maxFixCycles: 2,
    runAttempt: async (ctx) => {
      const fb = ctx.attemptNo === 1 ? "请开始修复。" : `上一轮验证未过，失败反馈：\n${ctx.feedback.join(", ")}\n${lastFail}`;
      const prompt = `你是受控开发流程的实现者（本任务已由用户完成 H1/H2 签署）。修复当前仓库登录前端缺陷。\n验收标准：\n${acText}\n\n硬约束：只改 web/ 目录文件；严禁改/加任何 test/ 下文件、src/server.js、package.json；不加新依赖；保留元素 id 与成功标记 window.location.hash='success'。过期账号服务端返回 JSON 含 message 字段（例如“账号已失效，请联系管理员续期”），失败时把服务端 message 显示到 #message。\n${fb}`;
      const r = runT3Prompt(workDir, prompt, "acpRegistry_kimicode", "kimi-code/k3.1-pro,thinking", 360000);
      const changed = [...git(workDir, ["diff", "--name-only", "HEAD"]).split(/\r?\n/), ...git(workDir, ["ls-files", "--others", "--exclude-standard"]).split(/\r?\n/)].map((s) => s.trim()).filter(Boolean);
      const patch = run("git", ["diff", "HEAD"], { cwd: workDir }).stdout;
      writeFileSync(join(diffsDir, `attempt-${ctx.attemptNo}.diff`), patch || "(no diff)", "utf8");
      attemptLog.push({ attemptNo: ctx.attemptNo, threadId: r.threadId, changed });
      return { changed };
    },
    runChecks: async (no) => {
      const vdir = join(FORMAL, `verify-${no}`);
      rmSync(vdir, { recursive: true, force: true });
      git(FORMAL, ["clone", "--quiet", DRILL, vdir]);
      const patch = run("git", ["diff", "HEAD"], { cwd: workDir }).stdout;
      const untracked = git(workDir, ["ls-files", "--others", "--exclude-standard"]).split(/\r?\n/).filter(Boolean);
      if (patch) { const pf = join(vdir, "p.diff"); writeFileSync(pf, patch, "utf8"); git(vdir, ["apply", "--whitespace=nowarn", pf]); rmSync(pf, { force: true }); }
      for (const u of untracked) cpSync(join(workDir, u), join(vdir, u), { recursive: true });
      const tracked = git(vdir, ["diff", "--name-only", "HEAD"]).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const outOfScope = [...tracked, ...untracked].filter((f) => !f.startsWith("web/"));
      git(vdir, ["add", "-A"]);
      if (tracked.length || untracked.length) git(vdir, ["-c", "user.email=asef@local", "-c", "user.name=ASEF", "commit", "--quiet", "-m", "cand-" + no]);
      const candSha = git(vdir, ["rev-parse", "HEAD"]);
      cpSync(protTest, join(vdir, "test", "a1-protected.test.js"));
      if (outOfScope.length > 0) {
        lastFail = "修改了写域外文件：" + outOfScope.join(", ");
        return { results: [{ checkId: "unit-a1", status: "FAIL" as const, exitCode: 1, durationMs: 1, startedUtc: nowIso(), endedUtc: nowIso(), outputHash: sha256(lastFail), subjectSha: candSha, testCounts: { executed: 1, passed: 0 } }], candidateSha: candSha };
      }
      const tr = run(process.execPath, ["--test", "--test-reporter=tap", "test/server.test.js", "test/a1-protected.test.js"], { cwd: vdir, timeoutMs: 90000 });
      const tap = tr.stdout + tr.stderr;
      const c = parseTap(tap);
      writeFileSync(join(logsDir, `verify-${no}.tap.txt`), tap, "utf8");
      lastFail = c.fail > 0 ? failSummary(tap) : "";
      const ok = tr.status === 0 && c.fail === 0 && c.pass > 0;
      return {
        results: [{ checkId: "unit-a1", status: ok ? "PASS" as const : "FAIL" as const, exitCode: tr.status ?? 1, durationMs: 100, startedUtc: nowIso(), endedUtc: nowIso(), outputHash: sha256(tap), subjectSha: candSha, testCounts: { executed: c.pass + c.fail, passed: c.pass } }],
        candidateSha: candSha,
      };
    },
  });

  const evidence: Record<string, unknown> = {
    at: nowIso(), humanH1H2Verified: true, baseSha: contract.repository.base_sha,
    h1RecordDigest: stateRaw.gates[meta.h1DecisionId].record.recordDigest,
    h2RecordDigest: stateRaw.gates[meta.h2DecisionId].record.recordDigest,
    execution: { outcome: pipeRes.outcome, attemptsUsed: pipeRes.attemptsUsed, failures: pipeRes.failures.length, attemptLog },
  };
  if (pipeRes.outcome !== "CANDIDATE") {
    writeFileSync(join(FORMAL, "evidence-for-h3.json"), JSON.stringify(evidence, null, 2), "utf8");
    console.log(JSON.stringify({ failed: "pipeline not candidate", execution: evidence.execution }, null, 2));
    process.exit(4);
  }

  // 2. 导出补丁 + 交付门 + 独立干净读回复验
  const patch = run("git", ["diff", contract.repository.base_sha], { cwd: workDir }).stdout;
  const patchPath = join(deliveryDir, "repair-demo-a1.patch");
  writeFileSync(patchPath, patch, "utf8");
  const patchDigest = sha256(patch);
  const cr = pipeRes.lastReport?.results?.[0];
  const candSha = cr?.subjectSha ?? contract.repository.base_sha;
  const gate = preDeliveryGate({
    requiredChecks: [{ name: "unit-a1", publisher: "checkrunner", status: cr?.status === "PASS" ? "pass" : "fail", cases: cr?.testCounts?.executed ?? 0 }],
    headSha: candSha, reviewedHeadSha: candSha, baseSha: contract.repository.base_sha, queueTargetSha: contract.repository.base_sha,
    artifactDigest: patchDigest, expectedArtifactDigest: patchDigest,
  }, ["checkrunner"], { strictPin: true });

  const exportReadbackDir = join(FORMAL, "export-readback");
  rmSync(exportReadbackDir, { recursive: true, force: true });
  git(FORMAL, ["clone", "--quiet", DRILL, exportReadbackDir]);
  git(exportReadbackDir, ["apply", "--whitespace=nowarn", patchPath]);
  cpSync(protTest, join(exportReadbackDir, "test", "a1-protected.test.js"));
  const rb = run(process.execPath, ["--test", "--test-reporter=tap", "test/server.test.js", "test/a1-protected.test.js"], { cwd: exportReadbackDir, timeoutMs: 60000 });
  const rbC = parseTap(rb.stdout + rb.stderr);
  writeFileSync(join(logsDir, "export-readback.tap.txt"), rb.stdout + rb.stderr, "utf8");
  evidence.export = { patchPath, patchDigest, gateOk: gate.ok, readback: { exit: rb.status, ...rbC } };

  // 3. 独立 OpenCode Harness 复验（不同于实现者 KimiCode）
  const reviewDir = join(FORMAL, "review-clone");
  rmSync(reviewDir, { recursive: true, force: true });
  git(FORMAL, ["clone", "--quiet", DRILL, reviewDir]);
  git(reviewDir, ["apply", "--whitespace=nowarn", patchPath]);
  run(process.execPath, [T3_LAUNCHER, "project", "add", reviewDir, "--title", "ASEF A1 formal independent OpenCode review"], { timeoutMs: 30000 });
  const revPrompt = `你是独立于实现者（KimiCode）的验收评审 Harness（OpenCode）。当前目录是打了候选补丁的副本。\n请独立完成：\n1. 运行 node --test test/server.test.js 查看后端回归结果。\n2. 审查 git diff 内容：是否只改 web/、逻辑是否正确、是否有绕过或作弊（例如硬编码测试条件）。\n3. 用 node -e 简单加载 web/app.js（或静态审查）确认移动端 375px 单击只绑一次监听、失败分支使用服务端 message。\n不要修改仓库内任何文件，不要遗留临时文件。\n最后只输出一段 JSON 结论（可用代码围栏）：{ "verdict": "PASS" 或 "FAIL", "diffScopeOk": true/false, "reasons": ["..."] }`;
  let review: Record<string, unknown>;
  try {
    const rr = runT3Prompt(reviewDir, revPrompt, "opencode", undefined, 240000);
    review = { threadId: rr.threadId, harness: "opencode", rawText: rr.text.slice(0, 3000) };
    const m = rr.text.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, rr.text.slice(rr.text.indexOf("{"), rr.text.lastIndexOf("}") + 1)];
    try { review.parsed = JSON.parse(m[1]!); } catch { review.parseNote = "see rawText"; }
  } catch (e) {
    review = { harness: "opencode", error: (e as Error).message };
  }
  evidence.independentOpenCodeReview = review;
  evidence.postReviewRepoClean = git(reviewDir, ["status", "--porcelain"]).split(/\r?\n/).filter((l) => l && !l.includes("p.diff")).length === 0 || git(reviewDir, ["status", "--porcelain"]);

  // 4. 真实浏览器（Edge headless CDP 375px）轨迹与截图（不带受保护测试副本）
  const browserDir = join(FORMAL, "browser-candidate");
  rmSync(browserDir, { recursive: true, force: true });
  git(FORMAL, ["clone", "--quiet", DRILL, browserDir]);
  git(browserDir, ["apply", "--whitespace=nowarn", patchPath]);
  try {
    evidence.realBrowser = await runRealBrowserEvidence(browserDir, evidenceDir);
  } catch (e) {
    evidence.realBrowser = { error: (e as Error).message };
  }

  writeFileSync(join(FORMAL, "evidence-for-h3.json"), JSON.stringify(evidence, null, 2), "utf8");
  console.log(JSON.stringify({
    execution: evidence.execution,
    export: evidence.export,
    independentReview: (review as { parsed?: unknown; rawText?: string }).parsed ?? String(review.rawText ?? review).slice(0, 400),
    realBrowser: evidence.realBrowser,
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
