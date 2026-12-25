// E01 联调链第一阶段：A1 自动收件→模型提取规格→正式合同→Kimi 隔离修复＋独立受保护测试复验→导出读回与退化检出。
// 纪律：受保护测试由统筹编写与保管，实现方 Kimi 只看得到需求与失败摘要、看不到测试源码，且在 test/ 外写域受机械拦截。
// 诚实边界：本脚本验证端到端链机械候选生成与验证（POLICY_SELFTEST），humanSigned=false，不冒充人工 H1/H3 或完整 G09 现场验收签署。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createIntake } from "../packages/intake/src/intake.ts";
import { createDirectoryListener } from "../packages/intake/src/listeners/directory.ts";
import { createT3ChatListener } from "../packages/intake/src/listeners/t3chat.ts";
import { createMemoryStore } from "../packages/intake/src/listeners/store.ts";
import { extractClaimsWithModel, compileSpecDraftWithModel } from "../packages/drafting/src/extract.ts";
import { writeSpecPackage, verifyWrittenSpecPackage, type SpecPackageInput } from "../packages/drafting/src/spec-package.ts";
import { compileToTaskV2, bindH1, bindH2 } from "../packages/contracts/src/compile.ts";
import { validateTaskContract } from "../packages/contracts/src/validate.ts";
import { verifyContractHash } from "../packages/contracts/src/digest.ts";
import { runExecutionPipeline } from "../packages/checkrunner/src/pipeline.ts";
import { preDeliveryGate } from "../packages/delivery/src/delivery.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const DRILL_REPO = process.env.ASEF_DRILL_REPO ?? "D:/ASEF-drill/repair-demo";
const RUN_DIR = process.env.ASEF_A1_RUN_DIR ?? resolve(ROOT, "reports/Swarm/A1-chain");
const T3_LAUNCHER = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const MODEL_PROVIDER = process.env.ASEF_A1_PROVIDER ?? "acpRegistry_kimicode";
const MODEL_SLUG = process.env.ASEF_A1_MODEL ?? "kimi-code/k3.1-pro,thinking";
const sha256hex = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const sha256 = (b: string | Buffer) => "sha256:" + sha256hex(b);
const nowIso = () => new Date().toISOString();

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number } = {}) {
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd ?? ROOT,
    input: opts.input,
    encoding: "utf8",
    timeout: opts.timeoutMs ?? 60000,
    maxBuffer: 32 * 1024 * 1024,
    shell: cmd.endsWith(".cmd"),
  });
  return { status: r.status, signal: r.signal, stdout: r.stdout || "", stderr: r.stderr || "" };
}
function git(cwd: string, args: string[], timeoutMs = 30000) {
  const r = run("git", args, { cwd, timeoutMs });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.slice(0, 300)}`);
  return r.stdout.trim();
}
function t3(args: string[], timeoutMs = 20000) {
  return run(process.execPath, [T3_LAUNCHER, ...args], { timeoutMs });
}
function t3ProjectAdd(dir: string, title: string) {
  const r = t3(["project", "add", dir, "--title", title], 30000);
  // 已存在时 T3 返回非零或提示存在——检查后续 list 能包含该路径
  if (r.status !== 0 && !/already|exist/i.test(r.stdout + r.stderr)) {
    throw new Error(`t3 project add failed for ${dir}: ${r.stderr.slice(0, 200)}`);
  }
}
function runT3Prompt(cwd: string, prompt: string, timeoutMs: number): { text: string; threadId: string; exitCode: number | null } {
  const r = run("t3.cmd", ["thread", "start", cwd, "-", "--provider", MODEL_PROVIDER, "--model", MODEL_SLUG, "--wait", "--json"], { input: prompt, timeoutMs });
  // t3.cmd 经 PowerShell/shell 编码可能乱码；改用直接 launcher 重取 thread show 拿干净 UTF-8 文本
  let threadId = "";
  try {
    const j = JSON.parse(r.stdout) as { threadId?: string; thread?: { threadId?: string } };
    threadId = j.threadId ?? j.thread?.threadId ?? "";
  } catch { threadId = ""; }
  if (!threadId) {
    const m = (r.stderr || r.stdout).match(/mcp:[0-9a-f-]{36}/i);
    if (m) threadId = m[0];
  }
  if (!threadId) {
    throw new Error(`thread start failed (exit=${r.status}, signal=${r.signal}): ${(r.stderr || r.stdout).slice(0, 300)}`);
  }
  const show = t3(["thread", "show", threadId, "--messages", "30", "--json"], 30000);
  const parsed = JSON.parse(show.stdout) as { messages?: Array<{ role: string; text: string }> };
  const assistants = (parsed.messages ?? []).filter((m) => m.role === "assistant");
  const lastText = assistants.length > 0 ? String(assistants[assistants.length - 1]!.text) : "";
  return { text: lastText, threadId, exitCode: r.status };
}

// 统筹执笔受保护测试（实现方永远拿不到本文件源码）：真实 HTTP 后端 + node:vm 执行真实 web/app.js
const PROTECTED_TEST_JS = `'use strict';
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const TARGET = path.resolve(__dirname, "..");
const { createApp } = require(path.join(TARGET, "src", "server.js"));
const APP_JS = fs.readFileSync(path.join(TARGET, "web", "app.js"), "utf8");

async function makePage(opts) {
  const server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const listeners = [];
  const btn = {
    addEventListener: (type, fn) => { if (type === "click") listeners.push(fn); },
  };
  const els = {
    account: { value: (opts && opts.account) || "demo@example.com" },
    password: { value: "Passw0rd!" },
    "login-btn": btn,
    message: { textContent: "" },
  };
  const fetchCalls = [];
  const fetchMock = (url, init) => {
    fetchCalls.push(String(url));
    return fetch(base + String(url), init);
  };
  const windowObj = { innerWidth: (opts && opts.width) || 375, location: { hash: "" } };
  const documentObj = { getElementById: (id) => els[id] || null, addEventListener: () => {} };
  const ctx = vm.createContext({ window: windowObj, document: documentObj, fetch: fetchMock, console, setTimeout, clearTimeout });
  vm.runInContext(APP_JS, ctx);
  return {
    els, fetchCalls, windowObj, listeners,
    async clickOnce() {
      for (const fn of [...listeners]) fn.call(btn, { type: "click", preventDefault() {} });
      await new Promise((r) => setTimeout(r, 500));
    },
    close() { server.close(); },
  };
}

test("PROTECTED-A1-1: 375px 单击一次只发送 1 次登录请求且进入成功状态", async () => {
  const p = await makePage({ width: 375, account: "demo@example.com" });
  try {
    assert.equal(p.listeners.length >= 1, true);
    await p.clickOnce();
    assert.equal(p.fetchCalls.length, 1, "expected exactly 1 /api/login request on single 375px click, got " + p.fetchCalls.length);
    assert.equal(p.windowObj.location.hash, "success", "expected hash #success, got " + p.windowObj.location.hash);
  } finally { p.close(); }
});

test("PROTECTED-A1-2: 过期账号留在登录页并显示明确失效提示", async () => {
  const p = await makePage({ width: 375, account: "expired@example.com" });
  try {
    await p.clickOnce();
    assert.notEqual(p.windowObj.location.hash, "success", "expired account must not enter success");
    assert.ok(/失效|过期/.test(p.els.message.textContent), "expected clear expired-account message (含失效/过期), got: " + JSON.stringify(p.els.message.textContent));
  } finally { p.close(); }
});
`;

// 从 TAP 输出提取失败摘要（只取测试名与 error 断言信息，不泄露测试源码行）
function extractFailureSummary(tap: string): string {
  const lines = tap.split(/\r?\n/);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (/^not ok /.test(l.trim()) || /\berror:/.test(l)) {
      out.push(l.trim().slice(0, 200));
    }
  }
  return out.join("\n").slice(0, 1500) || "见失败测试计数";
}
function parseTapCounts(tap: string): { pass: number; fail: number } {
  const p = [...tap.matchAll(/^#\s*pass\s+(\d+)/gm)].pop();
  const f = [...tap.matchAll(/^#\s*fail\s+(\d+)/gm)].pop();
  const p2 = [...tap.matchAll(/\bpass\s+(\d+)/g)].pop();
  const f2 = [...tap.matchAll(/\bfail\s+(\d+)/g)].pop();
  return {
    pass: p ? Number(p[1]) : p2 ? Number(p2[1]) : 0,
    fail: f ? Number(f[1]) : f2 ? Number(f2[1]) : 0,
  };
}

async function main() {
  mkdirSync(RUN_DIR, { recursive: true });
  const cleanDirs = ["inbox", "protected-tests", "verify", "delivery", "logs"].map((d) => {
    const p = join(RUN_DIR, d);
    rmSync(p, { recursive: true, force: true });
    mkdirSync(p, { recursive: true });
    return p;
  });
  const [inboxDir, protectedDir, verifyRoot, deliveryDir, logsDir] = cleanDirs as [string, string, string, string, string];
  const protectedTestPath = join(protectedDir, "a1-protected.test.js");
  writeFileSync(protectedTestPath, PROTECTED_TEST_JS, "utf8");
  const protectedDigest = sha256(readFileSync(protectedTestPath));

  const baseSha = git(DRILL_REPO, ["rev-parse", "HEAD"]);
  if (!/^[0-9a-f]{40}$/.test(baseSha) || /^0+$/.test(baseSha)) throw new Error("invalid drill base SHA: " + baseSha);
  const evidence: Record<string, unknown> = {
    kind: "E01_CHAIN_INTEGRATION_SELFTEST",
    startedAt: nowIso(),
    humanSigned: false,
    signerMode: "POLICY_SELFTEST_EXPORT_ONLY",
    drillRepo: DRILL_REPO,
    baseSha,
    protectedTestDigest: protectedDigest,
    stages: {} as Record<string, unknown>,
  };
  const stages = evidence.stages as Record<string, unknown>;
  const saveEvidence = (name: string) => writeFileSync(join(RUN_DIR, name), JSON.stringify(evidence, null, 2), "utf8");

  // ── 1. 基线真实复现（受保护测试在干净基线克隆上必须失败）──
  const baseClone = join(verifyRoot, "baseline");
  git(verifyRoot, ["clone", "--quiet", DRILL_REPO, baseClone]);
  cpSync(protectedTestPath, join(baseClone, "test", "a1-protected.test.js"));
  const baseRun = run(process.execPath, ["--test", "--test-reporter=tap", "test/server.test.js", "test/a1-protected.test.js"], { cwd: baseClone, timeoutMs: 60000 });
  const baseTap = baseRun.stdout + baseRun.stderr;
  const baseCounts = parseTapCounts(baseTap);
  writeFileSync(join(logsDir, "baseline-protected-test.tap.txt"), baseTap, "utf8");
  if (baseRun.status === 0 || baseCounts.fail < 2) {
    throw new Error(`基线受保护测试未复现预期失败：exit=${baseRun.status} pass=${baseCounts.pass} fail=${baseCounts.fail}（若基线已被修过请重置演练仓）`);
  }
  stages.baselineRepro = { exitCode: baseRun.status, ...baseCounts, logFile: "logs/baseline-protected-test.tap.txt" };

  // 把真实失败摘要写成监控目录材料（非手写 AC）
  const reproMaterial = `# 真实基线复现记录（由受保护测试自动运行生成）\n\n时间：${nowIso()}\n基线提交：${baseSha}\n\n受保护验收测试在原版代码上运行结果：pass=${baseCounts.pass}, fail=${baseCounts.fail}（未通过）。\n失败断言摘要：\n\`\`\`\n${extractFailureSummary(baseTap)}\n\`\`\`\n`;
  writeFileSync(join(inboxDir, "repro-observed.md"), reproMaterial, "utf8");

  // ── 2. 目录监听 + T3 Chat Room 真实用户消息监听 ──
  const dirListener = createDirectoryListener({
    projectId: "repair-demo", rootDir: inboxDir, stabilityMs: 0,
    sourceInstanceId: "dir:a1-chain", store: createMemoryStore(),
  });
  const dirPoll1 = dirListener.poll();
  const dirPoll2 = dirListener.poll();

  // T3 Chat Room：专用聊天室目录，发一条自然语言报障（要求对方只简短回复不改代码，制造真实 assistant 回声）
  const chatRoomDir = "D:/ASEF-drill/chat-room";
  const resumeSpecDir = process.env.ASEF_A1_RESUME_SPEC_DIR ?? "";
  mkdirSync(chatRoomDir, { recursive: true });
  t3ProjectAdd(chatRoomDir, "ASEF drill T3 Chat Room (bot inbox)");
  let chatThreadId = "";
  if (resumeSpecDir) {
    const prevResult = JSON.parse(readFileSync(join(RUN_DIR, "result-round2-upstream-ok.json"), "utf8")) as { stages: { intake: { chatThreadId: string } } };
    chatThreadId = prevResult.stages.intake.chatThreadId;
  } else {
    const chatPrompt = "报个故障：repair-demo 这个登录页在手机 375 宽度下点一次登录好像发了两次请求，而且账号过期时提示看不懂，麻烦修一下。";
    const chatSend = runT3Prompt(chatRoomDir, chatPrompt, 180000);
    chatThreadId = chatSend.threadId;
  }
  const t3Listener = createT3ChatListener({
    projectId: "repair-demo", threadIds: [chatThreadId],
    sourceInstanceId: "t3chat:a1-chain", store: createMemoryStore(),
  });
  const t3Poll = t3Listener.poll();

  const intake = createIntake();
  const allEnvelopes = [...dirPoll1.emitted, ...t3Poll.emitted];
  const ingestStatuses = allEnvelopes.map((e) => intake.ingest(e).status);
  const acceptedEnvs = allEnvelopes.filter((_, i) => ingestStatuses[i] === "ACCEPTED" || ingestStatuses[i] === "DUPLICATE");
  stages.intake = {
    dirFirstPoll: dirPoll1.emitted.length, dirSecondPollZero: dirPoll2.emitted.length === 0,
    chatEmittedUserMsgs: t3Poll.emitted.length, chatEchoSkipped: Number(t3Poll.stats.skippedEcho ?? 0),
    chatThreadId, ingestStatuses,
  };
  if (acceptedEnvs.length < 2 || !t3Poll.emitted.length) {
    throw new Error("收件不足（目录或 T3 Chat 未产出用户消息）");
  }
  saveEvidence("result.json");

  let pkgInput: SpecPackageInput;
  let specDirUsed = "";
  let packageHashUsed = "";
  let contract: Record<string, any>;
  let extClaimCount = 0;

  if (resumeSpecDir) {
    // 复用前一轮已通过验证的规格包与正式合同（重验哈希），仅重跑全新编码/验证/导出段
    const vpkg = verifyWrittenSpecPackage(resumeSpecDir);
    if (!vpkg.ok || !vpkg.packageHash) throw new Error("resume spec package verify failed");
    const rd = (n: string) => JSON.parse(readFileSync(join(resumeSpecDir, n), "utf8"));
    const specMeta = rd("spec.json") as { goal: string; non_goals: string[] };
    const manifest = rd("manifest.json") as { package_hash: string };
    pkgInput = {
      projectId: "repair-demo", proposalSlug: "a1-login-fix", revision: 1,
      goal: specMeta.goal, nonGoals: specMeta.non_goals,
      sources: rd("sources.json"), claims: [], requirements: rd("requirements.json"),
      acs: rd("acceptance.json"), workItems: rd("backlog.json"),
      constraints: (rd("constraints.json") as { constraints: string[] }).constraints,
    } as SpecPackageInput;
    specDirUsed = resumeSpecDir;
    packageHashUsed = manifest.package_hash;
    contract = rd("compiled-contract.json");
    const v2 = validateTaskContract(contract);
    if (!v2.ok || !verifyContractHash(contract) || contract.repository.base_sha !== baseSha) {
      throw new Error("resume compiled contract re-verification failed");
    }
    stages.extraction = { mode: "REUSED_FROM_PRIOR_VERIFIED_RUN", reusedSpecDir: resumeSpecDir, note: "上游提取与规格草稿复用前轮已通过结果（重验哈希），编码/验证/导出全部本轮真跑" };
    stages.specDraft = { mode: "REUSED_FROM_PRIOR_VERIFIED_RUN", acCount: pkgInput.acs.length };
  } else {
    // ── 3. 真模型 Claim 提取＋规格草稿编译（无预填 AC）──
    const modelWorkDir = "D:/ASEF-drill/model-ro";
    mkdirSync(modelWorkDir, { recursive: true });
    t3ProjectAdd(modelWorkDir, "ASEF model extractor (read-only JSON)");
    const invokeModel = async (prompt: string, _attemptNo: number): Promise<unknown> => {
      const fullPrompt = prompt + "\n\n[执行约束] 只输出 JSON 文本本身（可用 ```json 围栏），不要创建、修改或删除任何文件。";
      const res = runT3Prompt(modelWorkDir, fullPrompt, 240000);
      if (!res.text) throw new Error("model returned empty assistant text (threadId=" + res.threadId + ")");
      return res.text;
    };
    const signalsForExtract = acceptedEnvs.map((e) => ({
      id: String(e.source_object_id), source: String(e.source), text: String(e.excerpt ?? ""),
    }));
    const ext = await extractClaimsWithModel(signalsForExtract, invokeModel, { maxAttempts: 2 });
    extClaimCount = ext.claims.length;
    stages.extraction = { mode: "LIVE_MODEL", status: ext.status, attempts: ext.attempts, claimCount: ext.claims.length, claims: ext.claims, conflicts: ext.conflicts, reasons: ext.reasons };
    saveEvidence("result.json");
    if (ext.status !== "OK") {
      evidence.finalOutcome = "BLOCKED_EXTRACTION_NEEDS_HUMAN";
      saveEvidence("result.json");
      console.log(JSON.stringify({ outcome: evidence.finalOutcome, extraction: stages.extraction }, null, 2));
      process.exit(2);
    }

    const specSources = acceptedEnvs.map((e) => ({
      id: String(e.source_object_id), sourceType: String(e.source),
      objectRef: String(e.locator ?? e.source_object_id), revision: String(e.source_revision),
      excerpt: String(e.excerpt ?? ""),
    }));
    const goal = "修复 repair-demo 登录页缺陷：手机 375px 下单击一次登录只发一次请求并正常进入成功状态；过期账号留在登录页并显示明确的账号失效提示";
    const specDraft = await compileSpecDraftWithModel({
      projectId: "repair-demo", proposalSlug: "a1-login-fix", revision: 1,
      goal, nonGoals: ["不修改后端 API 业务规则", "不做账号体系或 UI 框架重构", "不引入新第三方依赖"],
      sources: specSources, claims: ext.claims,
      commandsByAcId: { DEFAULT: ["node --test test/server.test.js test/a1-protected.test.js"] },
    }, invokeModel, { maxAttempts: 2 });
    stages.specDraft = { mode: "LIVE_MODEL", status: specDraft.status, attempts: specDraft.attempts, issueCodes: specDraft.issues.map((i) => i.code), issues: specDraft.issues };
    saveEvidence("result.json");
    if (specDraft.status !== "OK" || !specDraft.packageInput) {
      evidence.finalOutcome = "BLOCKED_SPEC_DRAFT_NEEDS_HUMAN";
      saveEvidence("result.json");
      console.log(JSON.stringify({ outcome: evidence.finalOutcome, specDraft: stages.specDraft }, null, 2));
      process.exit(3);
    }
    pkgInput = specDraft.packageInput;

    const sp = writeSpecPackage(RUN_DIR, pkgInput);
    const verifiedPkg = verifyWrittenSpecPackage(sp.dir);
    if (!verifiedPkg.ok) throw new Error("spec package self-verify failed");
    specDirUsed = sp.dir;
    packageHashUsed = sp.packageHash;

    const contractRes = compileToTaskV2({
      project_id: "repair-demo",
      task_id: "task-A1-" + baseSha.slice(0, 7),
      revision: 1,
      proposal_ref: `a1-login-fix@1`,
      owner_ref: "t3:policy-selftest-run",
      source_refs: pkgInput.sources.map((s) => s.id),
      objective: pkgInput.goal,
      non_goals: pkgInput.nonGoals,
      repository: { id: "local:repair-demo", base_ref: "main", base_sha: baseSha },
      acceptance_criteria: pkgInput.acs.map((a) => ({
        id: a.id, given: a.given, when: a.when, then: a.then,
        checks: ["unit-a1"], stage: "CANDIDATE", judge: a.judge,
      })),
      scope: { read_paths: ["src/**", "web/**", "test/**"], write_paths: ["web/**"], network: "none", tools: ["edit", "runLocal"], data_class: "internal" },
      routing: { allowed_harnesses: [MODEL_PROVIDER] },
      risk: { ceiling: "L1", policy_ref: "rule:asef-policy-v1" },
      budget: { attempts: 3, handoffs: 2, fixes: 2, active_minutes: 60, cost_usd_cents: 500 },
      acceptance_mode: "RULE",
      delivery: { target: "EXPORT_ONLY", gateway_actions: ["export"] },
    });
    if (!contractRes.ok) throw new Error("compileToTaskV2 failed: " + JSON.stringify(contractRes));
    contract = contractRes.contract;
    const v2check = validateTaskContract(contract);
    if (!v2check.ok || !verifyContractHash(contract)) throw new Error("v2 contract validation/hash failed");
    writeFileSync(join(specDirUsed, "compiled-contract.json"), JSON.stringify(contract, null, 2), "utf8");
  }

  const planJson = readFileSync(join(specDirUsed, "plan.json"), "utf8");
  const h1 = bindH1({ proposalRef: String(contract.proposal_ref), contracts: [contract] });
  const h2 = bindH2({
    proposalRef: String(contract.proposal_ref), packageHash: packageHashUsed, contracts: [contract],
    planHash: sha256(planJson), testDigest: protectedDigest,
    configDigest: sha256(readFileSync(join(ROOT, "config/project.example.json"))),
  });
  writeFileSync(join(specDirUsed, "decisions-binding.json"), JSON.stringify({
    mode: "POLICY_SELFTEST_EXPORT_ONLY", humanSigned: false, h1, h2,
    note: "本批次为链机械自测，用规则自签模拟门流程以验证链路闭环，未冒充用户人工签署。",
  }, null, 2), "utf8");
  stages.specAndContract = {
    specDir: specDirUsed, packageHash: packageHashUsed, verifyPackageOk: true,
    reusedUpstream: Boolean(resumeSpecDir),
    acCount: pkgInput.acs.length, contractHash: contract.contract_hash, v2Valid: true,
    h1BindingDigest: h1.binding_digest, h2BindingDigest: h2.binding_digest,
  };
  saveEvidence("result.json");

  // ── 5. KimiCode 隔离编码＋独立受保护测试复验（runExecutionPipeline）──
  const workDir = join(RUN_DIR, "work");
  rmSync(workDir, { recursive: true, force: true });
  git(RUN_DIR, ["clone", "--quiet", DRILL_REPO, workDir]);
  t3ProjectAdd(workDir, "ASEF A1-chain implementer workspace (isolated)");
  const diffsDir = join(RUN_DIR, "diffs");
  mkdirSync(diffsDir, { recursive: true });

  let lastFailureDetail = "";
  const attemptNotes: Array<{ attemptNo: number; threadId: string; diffStat: string; changedFiles: string[] }> = [];

  const acSpecText = pkgInput.acs.map((a) => `- [${a.id}] 前置：${a.given}；操作：${a.when}；预期：${a.then}`).join("\n");
  const reqText = pkgInput.requirements.map((r) => `- ${r.text}（优先级 ${r.priority}）`).join("\n");

  const pipelineResult = await runExecutionPipeline({
    taskId: contract.task_id, requiredChecks: ["unit-a1"], maxAttempts: 3, maxFixCycles: 2,
    expectedBaseSha: undefined,
    runAttempt: async (ctx) => {
      const feedbackBlock = ctx.attemptNo === 1
        ? "这是第 1 次尝试。请先自己运行项目现有测试确认基线正常。"
        : `这是第 ${ctx.attemptNo} 次尝试（预算内自动修复）。上一轮独立检查未通过，失败反馈摘要如下：\n\`\`\`\n${ctx.feedback.join(", ")}\n${lastFailureDetail}\n\`\`\`\n请根据失败原因修正代码。`;
      const prompt = `你是 ASEF 受控执行链中的实现者。请修复当前仓库的登录前端缺陷。\n\n## 目标\n${pkgInput.goal}\n\n## 已批准需求\n${reqText}\n\n## 验收标准（Given/When/Then）\n${acSpecText}\n\n## 严格写权限边界\n1. 只允许修改 web/ 目录下的文件（主要是 web/app.js）。\n2. 严禁创建、修改、删除 test/ 目录下任何文件或任何测试断言；严禁修改 src/server.js、package.json。\n3. 不引入新依赖，保持页面原有元素 id（account/password/login-btn/message）与成功状态标记（window.location.hash 为 "success" 或原有成功提示逻辑）。\n4. 过期账号接口返回 HTTP 403 JSON（含 reason 与 message 字段，message 如“账号已失效，请联系管理员续期”），前端非 ok 响应应把服务端返回的明确 message 显示到 #message 中，成功时才跳转成功状态。\n\n${feedbackBlock}\n\n完成后简要说明改了哪些文件。`;
      const res = runT3Prompt(workDir, prompt, 360000);
      // 检查写域越界
      const changed = [...git(workDir, ["diff", "--name-only", "HEAD"]).split(/\r?\n/), ...git(workDir, ["ls-files", "--others", "--exclude-standard"]).split(/\r?\n/)].map((s) => s.trim()).filter(Boolean);
      const patch = run("git", ["diff", "HEAD"], { cwd: workDir }).stdout;
      writeFileSync(join(diffsDir, `attempt-${ctx.attemptNo}.diff`), patch || "(empty diff)", "utf8");
      const stat = run("git", ["diff", "--stat", "HEAD"], { cwd: workDir }).stdout.trim();
      attemptNotes.push({ attemptNo: ctx.attemptNo, threadId: res.threadId, diffStat: stat, changedFiles: changed });
      return { attemptNo: ctx.attemptNo, changed };
    },
    runChecks: async (attemptNo) => {
      const verifyDir = join(verifyRoot, `cand-${attemptNo}-${Date.now()}`);
      git(verifyRoot, ["clone", "--quiet", DRILL_REPO, verifyDir]);
      const patch = run("git", ["diff", "HEAD"], { cwd: workDir }).stdout;
      const untracked = git(workDir, ["ls-files", "--others", "--exclude-standard"]).split(/\r?\n/).filter(Boolean);
      if (patch) {
        const patchFile = join(verifyDir, "candidate.patch");
        writeFileSync(patchFile, patch, "utf8");
        git(verifyDir, ["apply", "--whitespace=nowarn", patchFile]);
        rmSync(patchFile, { force: true });
      }
      for (const u of untracked) {
        mkdirSync(join(verifyDir, u, ".."), { recursive: true });
        cpSync(join(workDir, u), join(verifyDir, u), { recursive: true });
      }
      const trackedDiffFiles = git(verifyDir, ["diff", "--name-only", "HEAD"]).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const stagedFiles = [...new Set([...trackedDiffFiles, ...untracked])];
      const outOfScope = stagedFiles.filter((f) => !f.startsWith("web/"));
      git(verifyDir, ["add", "-A"]);
      if (stagedFiles.length > 0) {
        git(verifyDir, ["-c", "user.email=asef-verify@local", "-c", "user.name=ASEF Verify", "commit", "--quiet", "-m", `candidate-${attemptNo}`]);
      }
      const candSha = git(verifyDir, ["rev-parse", "HEAD"]);

      // 独立拷入统筹受保护测试（新克隆，不依赖实现方目录）
      cpSync(protectedTestPath, join(verifyDir, "test", "a1-protected.test.js"));

      if (outOfScope.length > 0) {
        lastFailureDetail = "WRITE SCOPE VIOLATION: modified files outside web/: " + outOfScope.join(", ");
        const r = {
          checkId: "unit-a1", status: "FAIL" as const, exitCode: 1, durationMs: 1,
          startedUtc: nowIso(), endedUtc: nowIso(), outputHash: sha256(lastFailureDetail),
          subjectSha: candSha, testCounts: { executed: 1, passed: 0 },
        };
        writeFileSync(join(logsDir, `verify-${attemptNo}-scope-fail.txt`), lastFailureDetail, "utf8");
        return { results: [r], candidateSha: candSha };
      }

      const t0 = Date.now();
      const tr = run(process.execPath, ["--test", "--test-reporter=tap", "test/server.test.js", "test/a1-protected.test.js"], { cwd: verifyDir, timeoutMs: 90000 });
      const tap = tr.stdout + tr.stderr;
      const counts = parseTapCounts(tap);
      writeFileSync(join(logsDir, `verify-${attemptNo}.tap.txt`), tap, "utf8");
      if (counts.fail > 0) lastFailureDetail = extractFailureSummary(tap);
      else lastFailureDetail = "";
      const passedAll = tr.status === 0 && counts.fail === 0 && counts.pass > 0;
      const durationMs = Date.now() - t0;
      return {
        results: [{
          checkId: "unit-a1", status: passedAll ? "PASS" as const : "FAIL" as const,
          exitCode: tr.status ?? 1, durationMs, startedUtc: new Date(t0).toISOString(), endedUtc: nowIso(),
          outputHash: sha256(tap), subjectSha: candSha,
          testCounts: { executed: counts.pass + counts.fail, passed: counts.pass },
        }],
        candidateSha: candSha,
      };
    },
  });

  stages.execution = {
    outcome: pipelineResult.outcome, gate: pipelineResult.gate, attemptsUsed: pipelineResult.attemptsUsed,
    fixCyclesUsed: pipelineResult.fixCyclesUsed, failuresCount: pipelineResult.failures.length,
    candidateDecision: pipelineResult.candidateDecision, attemptNotes, lastFailureDetail,
  };
  saveEvidence("result.json");

  if (pipelineResult.outcome !== "CANDIDATE") {
    evidence.finalOutcome = `PIPELINE_${pipelineResult.outcome}`;
    saveEvidence("result.json");
    console.log(JSON.stringify({ outcome: evidence.finalOutcome, execution: stages.execution }, null, 2));
    process.exit(4);
  }

  // ── 6. 导出补丁、preDeliveryGate 严格门、干净导出读回复验、双退化注入检出 ──
  const finalPatch = run("git", ["diff", `${baseSha}`], { cwd: workDir }).stdout;
  const patchPath = join(deliveryDir, "repair-demo-a1.patch");
  writeFileSync(patchPath, finalPatch, "utf8");
  const patchDigest = sha256(finalPatch);

  const candCheckRes = pipelineResult.lastReport?.results?.[0];
  const candSha = candCheckRes?.subjectSha ?? baseSha;
  const gate = preDeliveryGate({
    requiredChecks: [{
      name: "unit-a1", publisher: "checkrunner",
      status: candCheckRes?.status === "PASS" ? "pass" : "fail",
      cases: candCheckRes?.testCounts?.executed ?? 0,
    }],
    headSha: candSha, reviewedHeadSha: candSha, baseSha, queueTargetSha: baseSha,
    artifactDigest: patchDigest, expectedArtifactDigest: patchDigest,
  }, ["checkrunner"], { strictPin: true });

  const readbackDir = join(verifyRoot, "export-readback");
  git(verifyRoot, ["clone", "--quiet", DRILL_REPO, readbackDir]);
  git(readbackDir, ["apply", "--whitespace=nowarn", patchPath]);
  cpSync(protectedTestPath, join(readbackDir, "test", "a1-protected.test.js"));
  const rbRun = run(process.execPath, ["--test", "--test-reporter=tap", "test/server.test.js", "test/a1-protected.test.js"], { cwd: readbackDir, timeoutMs: 60000 });
  const rbTap = rbRun.stdout + rbRun.stderr;
  writeFileSync(join(logsDir, "export-readback.tap.txt"), rbTap, "utf8");

  // 退化 1：双请求（把第一个 click 绑定复制成两个，模拟未修干净的双监听）
  const mutant1Dir = join(verifyRoot, "mutant-double-request");
  git(verifyRoot, ["clone", "--quiet", DRILL_REPO, mutant1Dir]);
  git(mutant1Dir, ["apply", "--whitespace=nowarn", patchPath]);
  const m1AppPath = join(mutant1Dir, "web", "app.js");
  const m1Orig = readFileSync(m1AppPath, "utf8");
  const m1Mut = m1Orig.includes('btn.addEventListener("click", submitLogin);')
    ? m1Orig.replace('btn.addEventListener("click", submitLogin);', 'btn.addEventListener("click", submitLogin);\n  btn.addEventListener("click", submitLogin);')
    : m1Orig + "\nif (typeof btn !== 'undefined' && btn.addEventListener) { btn.addEventListener('click', window.__submitLogin); }\n";
  writeFileSync(m1AppPath, m1Mut, "utf8");
  cpSync(protectedTestPath, join(mutant1Dir, "test", "a1-protected.test.js"));
  const m1Run = run(process.execPath, ["--test", "--test-reporter=tap", "test/a1-protected.test.js"], { cwd: mutant1Dir, timeoutMs: 60000 });
  const m1FailCounts = parseTapCounts(m1Run.stdout + m1Run.stderr);

  // 退化 2：丢失过期提示（把 #message 文本赋值统一改回笼统失败）
  const mutant2Dir = join(verifyRoot, "mutant-lost-expired-msg");
  git(verifyRoot, ["clone", "--quiet", DRILL_REPO, mutant2Dir]);
  git(mutant2Dir, ["apply", "--whitespace=nowarn", patchPath]);
  const m2AppPath = join(mutant2Dir, "web", "app.js");
  const m2Orig = readFileSync(m2AppPath, "utf8");
  const m2Mut = m2Orig.replace(/textContent\s*=\s*[^;]*data\.message[^;]*;/g, 'textContent = "操作失败，请稍后重试";');
  writeFileSync(m2AppPath, m2Mut !== m2Orig ? m2Mut : m2Orig, "utf8");
  // 若变量名正则没匹配到，用通用 fetch 包装强制抹掉响应里的「失效」字样（保证构造真实行为退化）
  if (readFileSync(m2AppPath, "utf8") === m2Orig || !readFileSync(m2AppPath, "utf8").includes("data.message")) {
    writeFileSync(m2AppPath, m2Orig + "\n;window.fetch = (function(orig){ return async function(u, i){ const r = await orig(u, i); return { json: async function(){ const j = await r.json(); return Object.assign({}, j, { message: '网络错误' }); } }; }; })(window.fetch || fetch);\n", "utf8");
  }
  cpSync(protectedTestPath, join(mutant2Dir, "test", "a1-protected.test.js"));
  const m2Run = run(process.execPath, ["--test", "--test-reporter=tap", "test/a1-protected.test.js"], { cwd: mutant2Dir, timeoutMs: 60000 });
  const m2FailCounts = parseTapCounts(m2Run.stdout + m2Run.stderr);

  stages.exportAndAcceptanceMachine = {
    gateOk: gate.ok,
    patchPath, patchDigest, patchBytes: Buffer.byteLength(finalPatch, "utf8"),
    readback: { exitCode: rbRun.status, ...parseTapCounts(rbTap), passed: rbRun.status === 0 },
    mutation1_doubleRequest: { caught: m1Run.status !== 0, ...m1FailCounts, modifiedSource: m1Mut !== m1Orig },
    mutation2_lostExpiredMessage: { caught: m2Run.status !== 0, ...m2FailCounts, modifiedSource: m2Mut !== m2Orig },
  };
  const allMachinePass =
    gate.ok &&
    rbRun.status === 0 &&
    m1Run.status !== 0 &&
    m2Run.status !== 0;
  evidence.finalOutcome = allMachinePass ? "MACHINE_CANDIDATE_VERIFIED_AWAITING_HUMAN_H3" : "MACHINE_VERIFICATION_PARTIAL_FAIL";
  evidence.finishedAt = nowIso();
  saveEvidence("result.json");

  console.log(JSON.stringify({
    finalOutcome: evidence.finalOutcome,
    baseSha,
    extractionClaims: extClaimCount || (stages.extraction as { claimCount?: number }).claimCount || "reused",
    specAcCount: pkgInput.acs.length,
    contractHash: contract.contract_hash,
    execution: { outcome: pipelineResult.outcome, attemptsUsed: pipelineResult.attemptsUsed, failures: pipelineResult.failures.length },
    exportAndAcceptance: stages.exportAndAcceptanceMachine,
  }, null, 2));
  process.exit(allMachinePass ? 0 : 5);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
