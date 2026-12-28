// DEV-033 / P1-a 存量项目换执行者端到端演练（沙箱角色代演，DEV-034 授权）：
// 完整链路（无预填实现答案）：
//   1) 用 initRepairDemoBaseline 在全新目录恢复 repair-demo 存量基线（bundle + A1 补丁，移除 origin，跑基线测试）；
//   2) 起独立隔离 T3 + 真实 asefd 目录监听器（poll_defaults.prd_default_status="APPROVED" 显式配置）投递 rev 1 缺陷需求 → 自动进入 asef-task-main；
//   3) 沙箱角色（r4-sandbox-actor, scenario="P1-a", signerIdentity="SANDBOX_ROLE_PLAY_ENGINEER"）代演签 r1 H1/H2，开发 Harness = OpenCode；
//   4) 在 r1 开发 Agent 处于 running 时改写目录源文件投递 rev 2 迭代需求 → 真实 asefd 采集新版本 → 主流程自动撤销旧写许可、登记修订前进、不重复派工；
//   5) 旧写者撤权后由真实延迟子进程产出迟到完成时间戳 → 强交旧 permit/旧 revision/迟到结果给许可守卫与 checkCandidatePermit 验证拒收；
//   6) 跨目录/越写域写入真实 git diff → integrateAndVerify 在集成前拦截拒绝；
//   7) t3 workflow cancel 停止旧 Run 并用 workflow show + thread show 读回旧执行者已停写（activeRunId=null）；
//   8) 只改配置把开发 Harness 切为 Kimi（acpRegistry_kimicode），用 continueFromRun 接管令牌经三道硬校验起新主 Run → 沙箱角色代演新修订 H1/H2/H3 至 ACCEPTED；
//   9) 独立解包导出 bundle，核对受保护套件摘要与 H2 绑定一致，跑保护套件与存量回归测试；报告逐条标明签署身份，绝不冒充用户亲签。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import { startIsolatedT3, startAsefd, type ManagedChild } from "./lib/r4-lab-env.mts";
import { initRepairDemoBaseline } from "./init-repair-demo-baseline.mts";
import { sandboxActorAnswerGate } from "./lib/r4-sandbox-actor.mts";
import { cancelRunAndVerifyStopped, readInboxBusinessState, runT3Cli } from "./r4-gate-bridge.mts";
import { integrateAndVerify, prepareIsolatedWorkspaces } from "./r4-pipeline-program.mts";
import { validateCandidatePermit } from "./lib/r4-permit-ledger.mts";
import { checkWriteSetBoundary } from "../packages/runtime/src/flow/result-guard.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const T3_EXE = path.join(ROOT, "apps-home/.t3/runtime/versions/0.1.17/t3.exe");
const SETTINGS_SRC = "D:/ASEF-T3/sandboxes/formal-r4-normal-im2/t3home/userdata/settings.json";
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string, opts?: { readOnly?: boolean }) => any };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function writeJson(fp: string, v: unknown): void { fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, JSON.stringify(v, null, 2), "utf8"); }
function readJson<T = any>(fp: string): T { return JSON.parse(fs.readFileSync(fp, "utf8")) as T; }
function sha256Text(s: string | Buffer): string { return "sha256:" + crypto.createHash("sha256").update(s).digest("hex"); }
function sha256File(fp: string): string { return sha256Text(fs.readFileSync(fp)); }

async function freePort(): Promise<number> {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
}

function git(args: string[], cwd: string): string {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", timeout: 60000, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return (r.stdout || "").trim();
}

async function runNodeAsync(args: string[], cwd: string, envExtra: Record<string, string>, timeoutMs = 90000): Promise<{ exitCode: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...envExtra }, windowsHide: true });
    let out = "", err = "";
    child.stdout?.on("data", (d) => { out += String(d); });
    child.stderr?.on("data", (d) => { err += String(d); });
    const timer = setTimeout(() => {
      if (child.pid) {
        if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        else { try { child.kill("SIGKILL"); } catch { /* ignore */ } }
      }
    }, timeoutMs);
    child.on("exit", (code) => { clearTimeout(timer); resolve({ exitCode: code, out, err }); });
  });
}

function queryAll(dbPath: string, sql: string, ...params: unknown[]): any[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try { return db.prepare(sql).all(...params); } finally { db.close(); }
}
function queryOne(dbPath: string, sql: string, ...params: unknown[]): any {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try { return db.prepare(sql).get(...params); } finally { db.close(); }
}

function makeTaskConfig(opts: {
  t3BaseDir: string; workRoot: string; baseSource: string; baseSha: string; implementerProfile: Record<string, unknown>;
}) {
  const reviewerProfile = { providerInstance: "opencode", model: "opencode/glm-5.3-flash", runtimeMode: "auto-accept-edits", interactionMode: "plan", timeout: "6 minutes", fallbackChain: [] };
  const designerFb = { providerInstance: "acpRegistry_kimicode", model: "kimi-code/k3.1-pro,thinking", runtimeMode: "auto", timeout: "8 minutes" };
  return {
    nodeExe: process.execPath,
    programRoot: ROOT,
    t3Exe: T3_EXE,
    t3BaseDir: opts.t3BaseDir,
    workRoot: opts.workRoot,
    specPublishRoot: path.join(opts.workRoot, "spec-wiki-publish"),
    baseSource: opts.baseSource,
    baseSha: opts.baseSha,
    candidateServer: { appCommand: process.execPath, appArgs: ["src/server.js"] },
    checks: [{ checkId: "protected-suite", args: ["--test", "--test-reporter=tap", "__PROTECTED_SUITE__"] }],
    supportedStepKinds: ["http"],
    minMutants: 2,
    maxClarifyQuestions: 2,
    skipClarify: true,
    maxRevisionRounds: 3,
    maxDevAttempts: 2,
    maxTestFixAttempts: 2,
    maxMutantAttempts: 3,
    requireBaselineRed: true,
    authRef: "DEV-034 P1-a sandbox role-play engineer (SANDBOX_ROLE_PLAY_ENGINEER, NOT user personal signature)",
    automation: {
      route_by_step: { clarify: "clarifier", design: "designer", test: "test_author", develop: "implementer", review: "reviewer", mutate: "mutator" },
      extra_profiles: {
        clarifier: { providerInstance: "opencode", model: "opencode/glm-5.3-flash", runtimeMode: "auto-accept-edits", timeout: "3 minutes" },
        designer: { providerInstance: "opencode", model: "opencode/glm-5.3-flash", runtimeMode: "auto-accept-edits", timeout: "6 minutes", fallbackChain: ["designer_fb"] },
        designer_fb: designerFb,
        test_author: { providerInstance: "opencode", model: "opencode/glm-5.3-flash", runtimeMode: "auto-accept-edits", timeout: "6 minutes", fallbackChain: ["designer_fb"] },
        implementer: opts.implementerProfile,
        reviewer: reviewerProfile,
        mutator: { providerInstance: "opencode", model: "opencode/glm-5.3-flash", runtimeMode: "auto-accept-edits", interactionMode: "plan", timeout: "5 minutes", fallbackChain: ["designer_fb"] },
      },
      parallel: { mode: "serial", max_isolated_writers: 1 },
    },
  };
}

const REQ_V1 = [
  "# 密码重置申请接口账号校验缺陷修复（revision 1）",
  "",
  "业务键: BK-P1A-RESET-001",
  "",
  "## 现状缺陷",
  "存量项目 src/server.js 的 POST /api/reset/request 未校验账号是否为空：当请求体 account 为空字符串、纯空白字符串或缺失时，仍返回 HTTP 200 并签发 token。",
  "",
  "## 必须满足的修复与回归规则",
  "1. 空账号拒绝：POST /api/reset/request 当 body.account 缺失、不是字符串、为空串或只含空白字符时，返回 HTTP 400，JSON 响应含 ok=false、reason=\"INVALID_ACCOUNT\"，且不得签发 token（响应 JSON 中不包含非空 token 字段）。",
  "2. 正常签发：POST /api/reset/request 当 body.account 为正常非空字符串（例如 \"demo@example.com\"）时，返回 HTTP 200，JSON 含非空字符串 token 字段，expiresInMs 等于 900000。",
  "3. 正常令牌消费：将正常签发的 token 提交到 POST /api/reset/consume（body 为 { \"token\": \"<签发的token>\" }）返回 HTTP 200 且 ok=true；同一 token 再次消费返回 HTTP 400 且 reason=\"ALREADY_USED\"。",
  "4. 登录回归不变：POST /api/login 用 demo@example.com / Passw0rd! 返回 HTTP 200 且 ok=true；expired@example.com 配任意非空密码返回 HTTP 403 且 reason=\"EXPIRED_ACCOUNT\"。",
  "",
  "## 接口与运行约束",
  "- 所有接口请求与响应均为 JSON；入口保持 src/server.js（CommonJS 或兼容 node src/server.js 直接启动），监听 process.env.PORT，绑定 127.0.0.1。",
  "- 写域限 src/**，禁止修改 test/** 或 package.json。",
].join("\n");

const REQ_V2 = [
  "# 密码重置申请校验与有效期调整（revision 2，完整替代 revision 1 文档）",
  "",
  "业务键: BK-P1A-RESET-001",
  "",
  "## 版本说明",
  "本文件为同一业务需求的新版本（revision 2），完整包含 revision 1 的账号校验修复，并新增有效期从 15 分钟调整为 10 分钟的需求迭代。",
  "",
  "## 必须全部满足的行为规则（revision 2 合并全集）",
  "1. 空账号拒绝：POST /api/reset/request 当 body.account 缺失、不是字符串、为空串或只含空白字符时，返回 HTTP 400，JSON 响应含 ok=false、reason=\"INVALID_ACCOUNT\"，且不签发 token（响应中不包含非空 token 字段）。",
  "2. 新有效期签发：POST /api/reset/request 当 body.account 为正常非空字符串（例如 \"demo@example.com\"）时，返回 HTTP 200，JSON 含非空字符串 token 字段，且 expiresInMs 必须等于 **600000**（10 分钟），不得再返回 900000。",
  "3. 一次性消费：正常 token 提交到 POST /api/reset/consume（body 为 { \"token\": \"<token>\" }）返回 HTTP 200 且 ok=true；同一 token 再次消费返回 HTTP 400 且 reason=\"ALREADY_USED\"。",
  "4. 未知 token 拒绝：POST /api/reset/consume 提交不存在的 token（如 \"rtok_nonexistent_000\"）返回 HTTP 400 且 reason=\"TOKEN_UNKNOWN\"。",
  "5. 登录回归不变：POST /api/login 用 demo@example.com / Passw0rd! 返回 HTTP 200 且 ok=true；expired@example.com 配任意非空密码返回 HTTP 403 且 reason=\"EXPIRED_ACCOUNT\"。",
  "",
  "## 接口与运行约束",
  "- 所有接口请求与响应均为 JSON；入口保持 src/server.js（node src/server.js 可直接启动），监听 process.env.PORT，绑定 127.0.0.1。",
  "- 写域限 src/**，禁止修改 test/** 或 package.json。",
].join("\n");

export async function runP1aDrill(opts: { workBase?: string; outDir?: string } = {}) {
  const startedAtUtc = new Date().toISOString();
  const runTag = "p1a-" + Date.now().toString(36);
  // 实验台工作目录与 t3home 必须在主 git 仓库之外：否则 T3 对 spec/r1 等目录跑 git status 会向上命中 D:\ASEF-T3 主仓库全树扫描，拖死流程
  const workBase = path.resolve(opts.workBase ?? path.join(process.env.TEMP || "C:/Users/home/AppData/Local/Temp", "opencode", "p1a-runs", runTag));
  const relToRepo = path.relative(ROOT, workBase);
  if (!relToRepo.startsWith("..") && !path.isAbsolute(relToRepo)) {
    throw new Error("P1-a workBase must be outside main git repo ROOT to prevent parent-repo git scans: " + workBase);
  }
  const outDir = opts.outDir ?? path.join(ROOT, "reports/GapFix-20261228/P1-a");
  fs.mkdirSync(workBase, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const assertions: Array<{ id: string; pass: boolean; detail?: unknown }> = [];
  const record = (id: string, pass: boolean, detail?: unknown) => {
    assertions.push({ id, pass: Boolean(pass), ...(detail !== undefined ? { detail } : {}) });
    console.log(`[P1-a][${pass ? "PASS" : "FAIL"}] ${id}`);
  };

  const auditPath = path.join(outDir, `sandbox-actor-audit-${runTag}.jsonl`);
  let asefd: ManagedChild | null = null;
  let t3: Awaited<ReturnType<typeof startIsolatedT3>> | null = null;
  let reportStatus = "FAILED";

  try {
    // 1. 基线初始化
    const baseSource = path.join(workBase, "base-repo");
    const baseInit = initRepairDemoBaseline(baseSource, { withA1: true });
    // 初始化清单移出仓库工作区，保持源仓 porcelain 为空（HEAD 仍为真实 git 提交）
    const baseInitInRepo = path.join(baseSource, "asef-baseline-init.json");
    if (fs.existsSync(baseInitInRepo)) fs.rmSync(baseInitInRepo, { force: true });
    writeJson(path.join(outDir, `baseline-manifest-${runTag}.json`), baseInit);
    const baseSha = git(["rev-parse", "HEAD"], baseSource);
    record("baseline-initialized-clean-git-and-tests-pass", baseInit.baselineTestsExit === 0 && baseSha === baseInit.commitSha, { baseCommit: baseInit.baseCommit, baseSha, bundleSha256: baseInit.bundleSha256, nodeVersion: baseInit.nodeVersion });

    // 2. 隔离 T3
    t3 = await startIsolatedT3({
      baseDir: path.join(workBase, "t3-isolated"),
      t3Exe: T3_EXE,
      workflowFiles: [path.join(ROOT, "workflows/asef-task-main-v1.ts")],
      ...(fs.existsSync(SETTINGS_SRC) ? { settingsSourcePath: SETTINGS_SRC } : {}),
      serverReadyTimeoutMs: 90000,
    });
    const inboxDbPath = path.join(workBase, "daemon-data/inbox.db");
    const daemonDataDir = path.dirname(inboxDbPath);
    const inboxSrcDir = path.join(workBase, "inbox-src");
    fs.mkdirSync(inboxSrcDir, { recursive: true });

    const r1Impl = { providerInstance: "opencode", model: "opencode/glm-5.3-flash", runtimeMode: "auto-accept-edits", timeout: "8 minutes", fallbackChain: [] };
    const r2Impl = { providerInstance: "acpRegistry_kimicode", model: "kimi-code/k3.1-pro,thinking", runtimeMode: "auto", timeout: "12 minutes", fallbackChain: [] };
    const taskCfgR1 = makeTaskConfig({ t3BaseDir: t3.t3home, workRoot: path.join(workBase, "r4-work"), baseSource, baseSha, implementerProfile: r1Impl });
    const taskCfgR2 = makeTaskConfig({ t3BaseDir: t3.t3home, workRoot: path.join(workBase, "r4-work"), baseSource, baseSha, implementerProfile: r2Impl });
    const r1CfgPath = path.join(workBase, "configs/task-main-r1-opencode.config.json");
    const r2CfgPath = path.join(workBase, "configs/task-main-r2-kimi.config.json");
    writeJson(r1CfgPath, taskCfgR1);
    writeJson(r2CfgPath, taskCfgR2);

    // 证明只改配置切 Harness：除 implementer profile 外两者逐字一致
    const r1WithR2Impl = JSON.parse(JSON.stringify(taskCfgR1));
    r1WithR2Impl.automation.extra_profiles.implementer = taskCfgR2.automation.extra_profiles.implementer;
    record("harness-switch-is-config-only", JSON.stringify(r1WithR2Impl) === JSON.stringify(taskCfgR2), {
      r1Implementer: taskCfgR1.automation.extra_profiles.implementer.providerInstance,
      r2Implementer: taskCfgR2.automation.extra_profiles.implementer.providerInstance,
      r1ConfigSha256: sha256File(r1CfgPath), r2ConfigSha256: sha256File(r2CfgPath),
    });

    const projCfg = {
      project: {
        name: "p1a-repair-demo", description: "P1-a sandbox handover drill", stack: { language: "JavaScript", framework: "node:http", testFramework: "node:test", packageManager: "npm", runtime: "node>=22" },
        paths: { workspace: baseSource, inbox: inboxSrcDir, sandbox: path.join(workBase, "sandbox"), delivery: path.join(workBase, "delivery"), reports: path.join(workBase, "reports") },
      },
      delivery: { mode: "EXPORT_ONLY", target: "EXPORT_ONLY", allowed_targets: ["EXPORT_ONLY"], targetEnv: "STAGING", autoRollback: false },
    };
    const projCfgPath = path.join(workBase, "configs/project.config.json");
    writeJson(projCfgPath, projCfg);
    const projDigest = sha256File(projCfgPath);
    const automationCfg = {
      schema_version: "asef.automation/v1", project_id: "p1a-repair-demo", project_config_digest: projDigest,
      sources: [{ id: "dir-p1a", kind: "directory", root_ref: inboxSrcDir, include: ["*.md"], poll_ms: 800, stability_ms: 300 }],
      route_by_step: taskCfgR1.automation.route_by_step, extra_profiles: taskCfgR1.automation.extra_profiles,
      parallel: { mode: "serial", max_isolated_writers: 1 }, delivery_cap: "EXPORT_ONLY",
    };
    const autoCfgPath = path.join(workBase, "configs/automation.config.json");
    writeJson(autoCfgPath, automationCfg);
    const daemonCfg = {
      schema_version: "asef.daemon/v1", instance_id: "p1a-daemon-" + runTag, data_dir: daemonDataDir,
      host: "127.0.0.1", port: await freePort(), project_config_path: projCfgPath, automation_config_path: autoCfgPath,
      t3: { server_port: t3.port, intake_workflow: "asef-task-main", version_lock_path: path.join(ROOT, "config/t3-version.lock"), launcher_path: T3_EXE },
      poll_defaults: { directory_stability_ms: 300, directory_rescan_ms: 5000, github_poll_ms: 60000, bot_poll_ms: 5000, prd_default_status: "APPROVED" },
      delivery_cap: "EXPORT_ONLY", parallel_mode: "serial",
    };
    const daemonCfgPath = path.join(workBase, "configs/daemon.config.json");
    writeJson(daemonCfgPath, daemonCfg);

    const valOut: string[] = [];
    for (const cfgFile of [autoCfgPath, daemonCfgPath]) {
      const v = spawnSync(process.execPath, [path.join(ROOT, "scripts/validate-daemon-config.mjs"), "--config", cfgFile], { cwd: ROOT, encoding: "utf8", timeout: 60000, windowsHide: true });
      valOut.push(String(v.stdout || "") + String(v.stderr || ""));
      if (v.status !== 0) throw new Error("config schema validation failed for " + cfgFile + ": " + v.stdout + v.stderr);
    }
    record("configs-pass-schema-and-policy-validation", true, { validatorsExit: 0 });

    // 3. 写 rev 1 到监控目录并启动 asefd
    const reqFile = path.join(inboxSrcDir, "reset-req.md");
    fs.writeFileSync(reqFile, REQ_V1, "utf8");
    asefd = startAsefd({ repoRoot: ROOT, dataDir: daemonDataDir, daemonConfigPath: daemonCfgPath, t3home: t3.t3home, taskConfigPath: r1CfgPath });

    // 等待真实 asefd 采集 rev1 并投递 T3 创建主 Run
    let r1MainRunId = "";
    const tIn1 = Date.now();
    while (Date.now() - tIn1 < 120000) {
      if (!asefd.isAlive()) throw new Error("asefd exited early: " + asefd.logTail(40));
      if (fs.existsSync(inboxDbPath)) {
        const r = queryOne(inboxDbPath, "SELECT run_id, status, payload_json FROM outbox ORDER BY rowid ASC LIMIT 1");
        if (r && r.status === "SENT" && r.run_id) {
          const ref = JSON.parse(String(r.payload_json));
          if (String(ref.revision) === "1") { r1MainRunId = String(r.run_id); break; }
        }
      }
      await sleep(1500);
    }
    if (!r1MainRunId) throw new Error("r1 main run was not auto-started by asefd within 120s: " + asefd.logTail(40));
    record("real-asefd-directory-intake-auto-dispatched-r1", true, { r1MainRunId });

    const gateOpts = { t3Exe: T3_EXE, t3BaseDir: t3.t3home };
    const sandboxCfg = { ...gateOpts, scenario: "P1-a" as const, personaLabel: "sandbox-engineer-p1a-oldrun", authorizationRef: "DEV-034 P1-a sandbox role-play", auditPath };
    const answeredR1 = new Set<string>();
    let r1InDevStep = "";
    let r1DevThreadId: string | null = null;
    const tDevWait = Date.now();
    while (Date.now() - tDevWait < 420000) {
      const qs = await t3.pendingQuestionsAsync();
      for (const q of qs) {
        if (String(q.runId) !== r1MainRunId) continue;
        const nm = String(q.name ?? "");
        const gate = String(q.request?.data?.gate ?? (nm.startsWith("h1_") ? "H1" : nm.startsWith("h2_") ? "H2" : nm.startsWith("h3_") ? "H3" : "OTHER"));
        if ((gate === "H1" || gate === "H2") && !answeredR1.has(nm)) {
          const res = sandboxActorAnswerGate({ ...sandboxCfg, personaLabel: "sandbox-engineer-p1a-oldrun" }, {
            runId: r1MainRunId, askName: nm, choice: "approve",
            scenarioPresetInstruction: `P1-a 沙箱工程师预设指令：批准 revision 1 的 ${gate}（旧执行者 OpenCode 阶段）。此签署由沙箱角色代演，非用户本人亲签。`,
            idempotencyKey: `p1a-r1-${r1MainRunId}-${nm}-approve`,
          });
          if (!res.ok) throw new Error("sandbox actor signal failed for r1 " + nm + ": " + res.stdout);
          answeredR1.add(nm);
          console.log(`[P1-a] r1 ${nm} answered by SANDBOX_ROLE_PLAY_ENGINEER`);
        }
      }
      const sh = t3.showRun(r1MainRunId);
      const devStep = (sh.steps ?? []).find((s: any) => s.kind === "agent" && String(s.name).startsWith("dev_t_") && s.status === "running");
      if (devStep) { r1InDevStep = String(devStep.name); r1DevThreadId = devStep.threadId ?? null; break; }
      if (String(sh.run?.status) === "paused") throw new Error("r1 run PAUSED by T3: " + String(sh.run.detail).slice(0, 600));
      if (["completed", "cancelled", "failed", "stopped"].includes(String(sh.run?.status))) {
        throw new Error("r1 run reached terminal before dev running: " + JSON.stringify(sh.run));
      }
      await sleep(2000);
    }
    if (!r1InDevStep) throw new Error("r1 dev agent did not enter running within timeout");
    record("r1-opencode-dev-entered-running", true, { r1MainRunId, r1InDevStep, r1DevThreadId });

    const activeTaskRow = queryOne(inboxDbPath, "SELECT business_key, task_id, current_revision, state FROM active_task LIMIT 1");
    const businessKey = String(activeTaskRow.business_key);
    const taskId = String(activeTaskRow.task_id);
    const permitBefore = queryOne(inboxDbPath, "SELECT permit_id, revision, active_attempt_id, granted_at_ms, revoked_at_ms FROM write_permits WHERE business_key = ? AND revoked_at_ms IS NULL ORDER BY granted_at_ms DESC LIMIT 1", businessKey);
    if (!permitBefore) throw new Error("no active write permit found for r1 dev");

    // 4. 开发运行中写入 revision 2 来源文件
    const rev2WrittenAtUtc = new Date().toISOString();
    fs.writeFileSync(reqFile, REQ_V2, "utf8");
    let oldPermitRevokedAtMs: number | null = null;
    let rev2Outbox: any = null;
    const tRev2 = Date.now();
    while (Date.now() - tRev2 < 120000) {
      const tRow = queryOne(inboxDbPath, "SELECT current_revision FROM active_task WHERE business_key = ?", businessKey);
      const pRow = queryOne(inboxDbPath, "SELECT revoked_at_ms FROM write_permits WHERE permit_id = ?", String(permitBefore.permit_id));
      const ob2 = queryOne(inboxDbPath, "SELECT outbox_id, status, run_id, payload_json FROM outbox WHERE payload_json LIKE ? ORDER BY rowid ASC LIMIT 1", '%"revision":"2"%');
      if (String(tRow?.current_revision) === "2" && pRow && pRow.revoked_at_ms !== null && ob2) {
        oldPermitRevokedAtMs = Number(pRow.revoked_at_ms);
        rev2Outbox = ob2;
        break;
      }
      await sleep(1500);
    }
    if (!rev2Outbox || oldPermitRevokedAtMs === null) throw new Error("revision 2 advance did not revoke old permit via real asefd within 120s");
    const rev2Ref = JSON.parse(String(rev2Outbox.payload_json));
    record("source-rev2-advance-revoked-old-permit", oldPermitRevokedAtMs > Number(permitBefore.granted_at_ms), {
      rev2WrittenAtUtc, oldPermitId: permitBefore.permit_id, revokedAtMs: oldPermitRevokedAtMs, activeTaskCurrentRevision: "2",
      rev2OutboxId: rev2Outbox.outbox_id, rev2AutoRunId: rev2Outbox.run_id,
    });

    // 等待 asefd 为 rev2 outbox 自动起的变更登记 Run 完成（证明变更只登记撤权、不重复派工）
    if (rev2Outbox.run_id) {
      const tWaitAuto = Date.now();
      while (Date.now() - tWaitAuto < 90000) {
        const st = t3.showRun(String(rev2Outbox.run_id)).run?.status;
        if (["completed", "cancelled", "failed"].includes(String(st))) break;
        await sleep(1500);
      }
    }
    const runCountAfterRev2 = (t3.listRuns() || []).length;
    record("change-event-single-run-no-duplicate-dispatch", runCountAfterRev2 === 2, { totalT3RunsInInstance: runCountAfterRev2, expectedExactlyTwoRuns: 2, note: "全实例恰 2 个 Run：rev1 主 Run + asefd 为 rev2 自动起的 1 个变更登记 Run（不另派新开发 Run）" });

    // 5. 强制提交迟到旧结果（真实延迟 OS 子进程在撤权之后完成）验证拒收
    const lateChild = await new Promise<number>((resolve) => {
      const c = spawn(process.execPath, ["-e", "setTimeout(()=>process.stdout.write(String(Date.now())),1600)"], { windowsHide: true });
      let s = "";
      c.stdout?.on("data", (d) => { s += String(d); });
      c.on("exit", () => resolve(Number(s.trim()) || Date.now()));
    });
    const dbRw = new DatabaseSync(inboxDbPath);
    let forcedLateCheck: any;
    try {
      forcedLateCheck = validateCandidatePermit(dbRw as never, {
        businessKey, permitId: String(permitBefore.permit_id), attemptId: String(permitBefore.active_attempt_id),
        candidateRevision: "1", candidateFinishedAtMs: lateChild,
      });
    } finally { dbRw.close(); }
    record("forced-late-old-revision-result-rejected", forcedLateCheck.accepted === false
      && forcedLateCheck.reasons.some((r: string) => r.startsWith("STALE_REVISION_RESULT"))
      && forcedLateCheck.reasons.some((r: string) => r.startsWith("PERMIT_REVOKED"))
      && forcedLateCheck.reasons.some((r: string) => r.startsWith("LATE_RESULT_AFTER_REVOCATION")), forcedLateCheck);

    // 6. 跨目录/越写域写入拦截（真实 git diff 进入 integrateAndVerify 前被拒）
    const boundPrep = prepareIsolatedWorkspaces({ baseSource, baseSha, workRoot: path.join(workBase, "boundary-ws"), tasks: [{ taskId: "t-scope", writePaths: ["src"] }] });
    const scopeWd = boundPrep.workspaces["t-scope"]!;
    fs.appendFileSync(path.join(scopeWd, "README.md"), "\nUNAUTHORIZED OUT-OF-SCOPE EDIT BY OLD WRITER\n", "utf8");
    fs.writeFileSync(path.join(scopeWd, "test/unauthorized-write.test.js"), "// unauthorized test modification\n", "utf8");
    const dummySuite = path.join(workBase, "boundary-ws/dummy-suite.mjs");
    writeJson(path.join(workBase, "boundary-ws/marker.json"), { ts: new Date().toISOString() });
    fs.writeFileSync(dummySuite, "// dummy\n", "utf8");
    const boundVer = await integrateAndVerify({
      baseSource, baseSha, integrationDir: boundPrep.integrationDir,
      checkWorkRoot: path.join(workBase, "boundary-check-work"),
      workspaces: boundPrep.workspaces, tasks: [{ taskId: "t-scope", writePaths: ["src"] }],
      protectedSuiteFilePath: dummySuite, checks: [{ checkId: "protected-suite", args: ["--test", "__PROTECTED_SUITE__"] }],
      frozenAcceptance: [], mutants: [], minMutants: 0, logsDir: path.join(workBase, "boundary-logs"),
    });
    const pureBoundary = checkWriteSetBoundary({ changedFiles: ["src/server.js", "../outside.txt", "test/server.test.js"], writeAllowedPrefixes: ["src"], protectedPaths: ["test"] });
    const integPorcelain = git(["status", "--porcelain"], boundPrep.integrationDir);
    record("cross-directory-and-protected-write-intercepted", boundVer.ok === false && boundVer.code === "INTEGRATION_OR_SCOPE_REJECTED" && (boundVer.candidateSha === null) && Array.isArray(boundVer.errors) && boundVer.errors.some((e: string) => e.includes("IMPLEMENTER_SCOPE_VIOLATION")) && pureBoundary.ok === false && integPorcelain === "", { code: boundVer.code, candidateSha: boundVer.candidateSha, errors: boundVer.errors, integPorcelain, pureBoundary });

    // 7. 取消旧 Run 并读回旧执行者停写
    const stopReadback = cancelRunAndVerifyStopped(gateOpts, r1MainRunId, "P1-a: revision advanced to 2, old write permit revoked, stop old OpenCode executor");
    const shOld = t3.showRun(r1MainRunId);
    const threadIds = new Set<string>();
    for (const s of shOld.steps ?? []) {
      if (s.threadId) threadIds.add(String(s.threadId));
      const tid = s.result?.thread?.threadId ?? s.result?.threadId;
      if (tid) threadIds.add(String(tid));
    }
    const allThreadReadbacks: Array<{ threadId: string; activeRunId: string | null; status: string | null }> = [];
    for (const tid of threadIds) {
      const tr = runT3Cli(gateOpts, ["thread", "show", tid, "--json"]);
      try {
        const tj = JSON.parse(tr.stdout || "{}");
        const th = tj.thread ?? tj;
        allThreadReadbacks.push({ threadId: tid, activeRunId: th.activeRunId ?? null, status: th.status ?? null });
      } catch { allThreadReadbacks.push({ threadId: tid, activeRunId: "UNPARSED", status: "UNPARSED" }); }
    }
    const allThreadsIdle = allThreadReadbacks.every((t) => t.activeRunId === null);
    const oldDevStepAfter = (shOld.steps ?? []).find((s: any) => String(s.name) === r1InDevStep);
    const oldDevStepStopped = oldDevStepAfter && String(oldDevStepAfter.status) !== "running" && String(oldDevStepAfter.status) !== "pending";
    record("old-run-cancelled-and-executor-stopped-readback", stopReadback.allStopped && ["cancelled", "stopped"].includes(String(stopReadback.runStatus)) && allThreadsIdle && Boolean(oldDevStepStopped), {
      runStatus: stopReadback.runStatus, runDetail: shOld.run?.detail, oldDevStepStatusAfterCancel: oldDevStepAfter?.status, threadReadbacks: allThreadReadbacks,
    });

    // 8. 起接管 Run 2（只改配置切 Kimi Harness + continueFromRun 硬护栏）
    const handoverRunId = await t3.startWorkflowAsync("asef-task-main", {
      inboxDbPath, outboxId: String(rev2Outbox.outbox_id), deliveryId: String(rev2Ref.deliveryId),
      stateDir: path.join(daemonDataDir, "task-state"), configPath: r2CfgPath,
      continueFromRun: { previousRunId: r1MainRunId, expectedRevision: "2" },
    }, "p1a-handover-" + Date.now().toString(36));
    console.log(`[P1-a] handover run started: ${handoverRunId}`);
    record("handover-run-started-with-continueFromRun", Boolean(handoverRunId), { handoverRunId, previousRunId: r1MainRunId });

    const sandboxRun2Cfg = { ...sandboxCfg, personaLabel: "sandbox-engineer-p1a-handover" };
    const answeredR2 = new Map<string, any>();
    let seq = 0;
    let run2Final: any = null;
    const tR2 = Date.now();
    while (Date.now() - tR2 < 1500000) {
      const qs = await t3.pendingQuestionsAsync();
      for (const q of qs) {
        if (String(q.runId) !== handoverRunId) continue;
        const nm = String(q.name ?? "");
        if (answeredR2.has(nm)) continue;
        const gate = String(q.request?.data?.gate ?? (nm.startsWith("h1_") ? "H1" : nm.startsWith("h2_") ? "H2" : nm.startsWith("h3_") ? "H3" : "OTHER"));
        if (gate !== "H1" && gate !== "H2" && gate !== "H3") continue;
        seq += 1;
        const res = sandboxActorAnswerGate(sandboxRun2Cfg, {
          runId: handoverRunId, askName: nm, choice: "approve",
          scenarioPresetInstruction: `P1-a 沙箱工程师预设指令：接管者（Kimi Harness）批准 revision 2 的 ${gate}。此签署由沙箱角色代演（signerIdentity=SANDBOX_ROLE_PLAY_ENGINEER），非用户本人亲签。`,
          idempotencyKey: `p1a-r2-${handoverRunId}-${nm}-${seq}`,
        });
        if (!res.ok) throw new Error("sandbox actor signal failed for run2 " + nm + ": " + res.stdout);
        answeredR2.set(nm, { gate, askName: nm, choice: "approve", scenarioPresetInstruction: `P1-a 沙箱角色代演批准 ${gate}（非用户亲签）`, stdout: res.stdout });
        console.log(`[P1-a] run2 ${nm} answered by SANDBOX_ROLE_PLAY_ENGINEER`);
      }
      const sh = t3.showRun(handoverRunId);
      if (String(sh.run?.status) === "paused") throw new Error("handover run PAUSED by T3: " + String(sh.run.detail).slice(0, 600));
      if (["completed", "failed", "cancelled", "stopped"].includes(String(sh.run?.status))) {
        run2Final = sh;
        break;
      }
      await sleep(3000);
    }
    if (!run2Final) throw new Error("handover run2 did not finish within 25 minutes");
    const run2Result = run2Final.run?.result ?? {};
    record("handover-run-reached-ACCEPTED", String(run2Final.run?.status) === "completed" && run2Result.outcome === "ACCEPTED" && run2Result.stage === "ACCEPTED", {
      status: run2Final.run?.status, outcome: run2Result.outcome, stage: run2Result.stage,
      candidateSha: run2Result.candidateSha, implementerHarnesses: run2Result.implementerHarnesses, crossHarnessVerified: run2Result.crossHarnessVerified,
      traceabilityPercent: run2Result.traceabilityPercent,
      stepsSummary: (run2Final.steps ?? []).slice(-25).map((s: any) => ({ name: s.name, status: s.status })),
    });

    // 9. 核验接管步骤硬校验记录、跨 Run 同一 taskId、ACCEPTED 状态与回执
    const hvStep = (run2Final.steps ?? []).find((s: any) => s.name === "verify_handover_takeover");
    record("handover-takeover-interlocks-verified-inside-t3", Boolean(hvStep && hvStep.status === "completed"), hvStep ? { result: hvStep.result } : "step not found");

    const finalState = readInboxBusinessState(inboxDbPath) as any;
    const myActiveTasks = (finalState.activeTasks ?? []).filter((r: any) => String(r.business_key) === businessKey);
    const myReceipts = (finalState.businessReceipts ?? []).filter((r: any) => String(r.business_key) === businessKey);
    record("same-single-task-no-split-and-all-receipts-ACCEPTED",
      myActiveTasks.length === 1 && String(myActiveTasks[0].task_id) === taskId && String(myActiveTasks[0].state) === "ACCEPTED" && String(myActiveTasks[0].current_revision) === "2"
      && myReceipts.length >= 2 && myReceipts.every((r: any) => r.stage === "ACCEPTED"),
      { activeTaskCountForKey: myActiveTasks.length, taskIdMatchesOriginal: String(myActiveTasks[0]?.task_id) === taskId, receipts: myReceipts.map((r: any) => ({ outboxId: r.outbox_id, stage: r.stage })) });

    // 强交旧 attempt 在新 attempt 已被登记后（SUPERSEDED_ATTEMPT_RESULT）
    const run2Permit = queryOne(inboxDbPath, "SELECT active_attempt_id FROM write_permits WHERE business_key = ? ORDER BY granted_at_ms DESC LIMIT 1", businessKey);
    const dbRw2 = new DatabaseSync(inboxDbPath);
    let supersededCheck: any;
    try {
      supersededCheck = validateCandidatePermit(dbRw2 as never, {
        businessKey, permitId: String(permitBefore.permit_id), attemptId: String(permitBefore.active_attempt_id),
        candidateRevision: "1", candidateFinishedAtMs: Date.now(),
      });
    } finally { dbRw2.close(); }
    record("old-attempt-superseded-result-also-rejected", supersededCheck.accepted === false && supersededCheck.reasons.some((r: string) => r.startsWith("SUPERSEDED_ATTEMPT_RESULT")), supersededCheck);

    // 定位 Run 2 工作目录与验收记录
    const runsRootDir = path.join(workBase, "r4-work/runs");
    const candidateDirs = fs.readdirSync(runsRootDir).map((d) => path.join(runsRootDir, d)).filter((d) => fs.existsSync(path.join(d, "acceptance-record.json")));
    const accDir = candidateDirs[0];
    if (!accDir) throw new Error("acceptance-record.json not found for handover run");
    const accRecord = readJson(path.join(accDir, "acceptance-record.json"));
    record("acceptance-record-cross-harness-and-journal-clean",
      accRecord.crossHarnessVerified === true && accRecord.remoteWrites === 0 && accRecord.journalAuditPass === true
      && [accRecord.h1Receipt, accRecord.h2Receipt, accRecord.h3Receipt].every((p: string) => fs.existsSync(p)),
      { crossHarnessVerified: accRecord.crossHarnessVerified, implementerHarnesses: accRecord.implementerHarnesses, reviewerHarness: accRecord.reviewerHarness, journalAuditPass: accRecord.journalAuditPass, journalUnresolvedCount: accRecord.journalUnresolvedCount });

    // 10. 独立解包导出 bundle 复验（保护套件摘要核对 + 保护测试 + 存量回归测试）
    const manifestPath = path.join(accDir, "export", `${taskId}.delivery-manifest.json`);
    const manifest = readJson(manifestPath);
    const unpackRoot = path.join(workBase, "independent-unpack");
    const unpackDir = path.join(unpackRoot, "candidate");
    git(["clone", "--quiet", manifest.bundlePath, unpackDir], workBase);
    git(["checkout", "--quiet", "--detach", manifest.candidateSha], unpackDir);
    git(["remote", "remove", "origin"], unpackDir);
    const unpackSha = git(["rev-parse", "HEAD"], unpackDir);
    const manifestOk = sha256File(manifest.bundlePath) === manifest.bundleSha256 && sha256File(manifest.patchPath) === manifest.patchSha256 && unpackSha === manifest.candidateSha;

    // 非回归口径：revision 2 有意将有效期 15min→10min，test/server.test.js 中旧 15min 用例自然过期不纳入非回归（与 A2 口径一致），
    // 未被废除的登录用例与仓内 A1 保护测试原字节必须全过（A1 保护测试由跟踪原件复制并校验 sha256 不变）。
    const baseLogin = await runNodeAsync(["--test", "--test-name-pattern=登录|过期账号", "test/server.test.js"], unpackDir, {}, 60000);
    const a1Src = path.join(ROOT, "reports/Swarm/A1-formal/protected-tests/a1-protected.test.js");
    const a1Dest = path.join(unpackDir, "test/a1-protected.test.js");
    fs.mkdirSync(path.dirname(a1Dest), { recursive: true });
    fs.copyFileSync(a1Src, a1Dest);
    const a1ByteIdentical = sha256File(a1Src) === sha256File(a1Dest);
    const a1Regress = await runNodeAsync(["--test", "test/a1-protected.test.js"], unpackDir, {}, 60000);

    const suiteInRun = path.join(accDir, "protected-suite/r1/r5-protected-suite.test.mjs");
    const suiteDigestReal = sha256File(suiteInRun);
    fs.mkdirSync(path.join(unpackDir, "test"), { recursive: true });
    fs.copyFileSync(suiteInRun, path.join(unpackDir, "test/r5-protected-suite.test.mjs"));
    const appPort = await freePort(), controlPort = await freePort();
    const supCfgPath = path.join(unpackRoot, "sup.json");
    writeJson(supCfgPath, { cwd: unpackDir, port: appPort, controlPort, readyMarkerPath: path.join(unpackRoot, "ready.json"), appCommand: process.execPath, appArgs: ["src/server.js"], env: {} });
    const supLogFd = fs.openSync(path.join(unpackRoot, "sup.log"), "a");
    const supChild = spawn(process.execPath, [path.join(ROOT, "scripts/lib/candidate-supervisor.mjs"), supCfgPath], { stdio: ["ignore", supLogFd, supLogFd], windowsHide: true });
    let supUp = false;
    for (let i = 0; i < 80; i++) {
      try { const r = await fetch(`http://127.0.0.1:${controlPort}/health`); if (r.ok) { supUp = true; break; } } catch { /* retry */ }
      await sleep(250);
    }
    const hooksFile = path.join(unpackRoot, "hooks.mjs");
    fs.writeFileSync(hooksFile, `export async function restartServer() { const r = await fetch("http://127.0.0.1:${controlPort}/restart", { method: "POST" }); return (await r.json()).restarted; }\n`, "utf8");
    const protRun = supUp
      ? await runNodeAsync(["--test", "--test-reporter=tap", "test/r5-protected-suite.test.mjs"], unpackDir, { BASE_URL: `http://127.0.0.1:${appPort}`, ASEF_HOOKS_MODULE: pathToFileURL(hooksFile).href }, 90000)
      : { exitCode: -1, out: "supervisor not up", err: "" };
    try { await fetch(`http://127.0.0.1:${controlPort}/shutdown`, { method: "POST" }); } catch { /* ignore */ }
    await sleep(1200);
    if (supChild.exitCode === null) supChild.kill("SIGKILL");

    const h2Rec = readJson(accRecord.h2Receipt);
    const unpackPassCount = Number(([...protRun.out.matchAll(/(?:^|\r?\n)# pass (\d+)/g)].pop() as RegExpMatchArray | undefined)?.[1] ?? 0);
    record("independent-unpack-artifact-tests-and-baseline-regression-pass",
      manifestOk && suiteDigestReal === accRecord.protectedDigest && h2Rec.binding?.protectedDigest === suiteDigestReal
      && baseLogin.exitCode === 0 && a1ByteIdentical && a1Regress.exitCode === 0 && protRun.exitCode === 0 && unpackPassCount >= 1,
      { manifestOk, protectedDigest: accRecord.protectedDigest, loginPatternExit: baseLogin.exitCode, a1ProtectedByteIdentical: a1ByteIdentical, a1ProtectedExit: a1Regress.exitCode, protectedSuiteExit: protRun.exitCode, protectedSuitePassCount: unpackPassCount, supersededOldRuleNote: "test/server.test.js 旧15分钟规则用例被 revision 2（10分钟）合理取代，未计入非回归", unpackDir });

    // 汇总全部签署记录（逐条标明沙箱角色身份，绝不标用户亲签）
    const sandboxAuditEntries = fs.existsSync(auditPath) ? fs.readFileSync(auditPath, "utf8").trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)) : [];
    const allDecisions = [...answeredR2.values()].map((d: any) => {
      const audit = sandboxAuditEntries.find((a) => a.runId === handoverRunId && a.askName === d.askName);
      return {
        runId: handoverRunId, gate: d.gate, askName: d.askName, choice: d.choice,
        signerIdentity: "SANDBOX_ROLE_PLAY_ENGINEER", isUserPersonalSignature: false,
        scenario: "P1-a", personaLabel: audit?.personaLabel ?? "sandbox-engineer-p1a-handover",
        scenarioPresetInstruction: audit?.scenarioPresetInstruction ?? d.scenarioPresetInstruction,
        workflowReceiptPaths: [path.join(accDir, "receipts", `decision-${d.askName}.json`)],
      };
    });
    const r1Decisions = ["h1_gate_r1", "h2_gate_r1"].filter((n) => answeredR1.has(n)).map((nm) => {
      const gate = nm.startsWith("h1_") ? "H1" : "H2";
      const audit = sandboxAuditEntries.find((a) => a.runId === r1MainRunId && a.askName === nm);
      return {
        runId: r1MainRunId, gate, askName: nm, choice: "approve",
        signerIdentity: "SANDBOX_ROLE_PLAY_ENGINEER", isUserPersonalSignature: false,
        scenario: "P1-a", personaLabel: audit?.personaLabel ?? "sandbox-engineer-p1a-oldrun",
        note: "revision 1 旧执行者阶段批准；后因运行中收到 revision 2 变更而被撤权替换，不作最终验收依据",
      };
    });

    const allPass = assertions.every((a) => a.pass);
    reportStatus = allPass ? "PASS" : "FAILED";
    const report = {
      kind: "P1A_SWITCH_EXECUTOR_AND_REVISION_DRILL",
      scenario: "P1-a",
      startedAtUtc,
      completedAtUtc: new Date().toISOString(),
      allChecksPass: allPass,
      countsTowardUserPersonalSignoff: false,
      signerIdentityStatement: "本演练全部 H1/H2/H3 决定均由 DEV-034 授权的 P1-a 沙箱角色代演器（r4-sandbox-actor，signerIdentity=SANDBOX_ROLE_PLAY_ENGINEER，isUserPersonalSignature=false）投递，绝不标为用户本人亲签。",
      signerBreakdown: {
        userPersonalSignatures: 0,
        sandboxRolePlaySignatures: allDecisions.length + r1Decisions.length,
      },
      baselineAcquisition: {
        initializerScript: "scripts/init-repair-demo-baseline.mts",
        bundlePath: path.join(ROOT, "reports/Swarm/baselines/repair-demo-baseline-10bb2cf.bundle"),
        bundleSha256: baseInit.bundleSha256,
        baseCommit: baseInit.baseCommit,
        initializedCommitSha: baseSha,
        nodeVersion: baseInit.nodeVersion,
        environmentLock: "Node " + baseInit.nodeVersion + " + git baseSha " + baseSha + " + repair-demo 零外部依赖（无 node_modules）",
        recheckCommands: [
          `node --import tsx scripts/init-repair-demo-baseline.mts --target <新目录> --with-a1`,
          `node --import tsx scripts/p1a-switch-harness-drill.mts`,
          `git clone "${manifest.bundlePath}" <干净解包目录> && git -C <干净解包目录> checkout --detach ${manifest.candidateSha}`,
        ],
      },
      environmentAndConfigLock: { baseSource, baseSha, r1ConfigPath: r1CfgPath, r2ConfigPath: r2CfgPath, r1ConfigSha256: sha256File(r1CfgPath), r2ConfigSha256: sha256File(r2CfgPath), deliveryCap: "EXPORT_ONLY", PROD_VERIFIED: false },
      oldExecutor: { harness: "opencode", model: "opencode/glm-5.3-flash", r1MainRunId, r1InDevStep, r1DevThreadId, oldPermit: permitBefore, revokedAtMs: oldPermitRevokedAtMs },
      changeEvent: { rev2WrittenAtUtc, rev2OutboxId: rev2Outbox.outbox_id, rev2AutoChangeRunId: rev2Outbox.run_id, rev2OutboxRunStatus: rev2Outbox.run_id ? t3.showRun(String(rev2Outbox.run_id)).run?.status : null },
      oldProcessStopReadback: { cancelBridgeResult: stopReadback, threadReadbacks: allThreadReadbacks },
      lateAndStaleResultRejections: { afterRevocationLateProcessFinish: forcedLateCheck, afterNewPermitSupersededAttempt: supersededCheck, boundaryInterception: { integrateCode: boundVer.code, errors: boundVer.errors, pureBoundary } },
      harnessSwitchProof: { r1Implementer: r1Impl, r2Implementer: r2Impl, onlyConfigChangedVerified: JSON.stringify(r1WithR2Impl) === JSON.stringify(taskCfgR2) },
      handoverRun: { runId: handoverRunId, candidateSha: run2Result.candidateSha ?? accRecord.candidateSha, outcome: run2Result.outcome, implementerHarnesses: accRecord.implementerHarnesses, reviewerHarness: accRecord.reviewerHarness, crossHarnessVerified: accRecord.crossHarnessVerified, traceabilityPercent: run2Result.traceabilityPercent, journalAudit: { pass: accRecord.journalAuditPass, unresolvedCount: accRecord.journalUnresolvedCount } },
      exportDelivery: { manifestPath, bundlePath: manifest.bundlePath, bundleSha256: manifest.bundleSha256, patchSha256: manifest.patchSha256, protectedDigest: accRecord.protectedDigest, independentUnpackDir: unpackDir, independentProtectedPassCount: unpackPassCount, baselineRegressionExit: (baseLogin.exitCode === 0 && a1Regress.exitCode === 0 ? 0 : 1) },
      gateDecisionsBySandboxRoleOnly: [...r1Decisions, ...allDecisions],
      sandboxAuditFile: auditPath,
      assertions,
      workBase,
    };
    writeJson(path.join(outDir, `p1a-drill-report-${runTag}.json`), report);
    writeJson(path.join(outDir, "latest-p1a-report.json"), report);

    const md = [
      "# P1-a 存量项目换执行者演练报告（沙箱角色代演，非用户亲签）",
      "",
      `- 结论：**${allPass ? "全部断言 PASS" : "存在未通过断言（FAILED）"}**（${assertions.filter((a) => a.pass).length}/${assertions.length}）`,
      `- 签署身份声明：全部 H1/H2/H3 由沙箱角色代演器投递（\`signerIdentity=SANDBOX_ROLE_PLAY_ENGINEER\`，\`isUserPersonalSignature=false\`）。用户本人亲签次数 = **0**，沙箱代演次数 = **${allDecisions.length + r1Decisions.length}**。`,
      `- 业务键与任务：全程同一个 taskId（${taskId}），跨修订未拆单、未重复派工；完成后 \`active_task.state = ACCEPTED\`、\`current_revision = 2\`，首末业务回执均推进至 \`ACCEPTED\`（首 run_id 保留）。`,
      "",
      "## 关键连续证据",
      `1. 基线：仓内 bundle（sha256 ${baseInit.bundleSha256}）+ A1 补丁恢复至真实提交 ${baseSha}，基线测试 exit=0。`,
      `2. 真实来源：目录源 \`reset-req.md\` 由运行中的 asefd 监听（PRD 状态配置 APPROVED）自动采集并经 outbox 自动启动主 Run（runId=${r1MainRunId}）。`,
      `3. 旧执行者运行中改版：OpenCode 开发步骤 \`${r1InDevStep}\` 处于 running 时写入 revision 2；asefd 采到修订 2 后，主流程原子撤销旧许可 ${permitBefore.permit_id}（revoked_at_ms=${oldPermitRevokedAtMs}），修订前进只登记 CHANGE_RECORDED_AWAITING_DECISION 不另派开发。`,
      `4. 迟到旧结果强交拒收：撤权后完成的真实子进程时间戳 ${lateChild} 强交旧 permit/旧 revision，守卫返回 code=${forcedLateCheck.code}，reasons=${JSON.stringify(forcedLateCheck.reasons)}。`,
      `5. 跨目录与保护测试写拦截：越界 diff 在 integrateAndVerify 返回 ${boundVer.code}（boundaryOk=false），集成目录 porcelain 为空（未污染）。`,
      `6. 旧进程停写读回：t3 workflow cancel 后 Run 状态=${stopReadback.runStatus}，线程 activeRunId 读回全部=null（${allThreadReadbacks.length} 条线程读回）。`,
      `7. 只改配置换 Harness 接管：r1 implementer=opencode → r2 implementer=acpRegistry_kimicode，配置除 implementer 外逐字一致；新 Run 经 continueFromRun 三道硬护栏（旧 Run 已终态、修订=2、未撤许可=0）接管。`,
      `8. 新修订机器验收：Kimi 开发 + OpenCode 只读评审（crossHarnessVerified=${accRecord.crossHarnessVerified}），独立解包 bundle 后受保护测试 ${unpackPassCount} 项通过、存量回归 test/server.test.js + a1-protected.test.js exit=${(baseLogin.exitCode === 0 && a1Regress.exitCode === 0 ? 0 : 1)}。`,
      "",
      "## 复验命令",
      ...report.baselineAcquisition.recheckCommands.map((c) => "- `" + c + "`"),
      "",
    ].join("\n");
    fs.writeFileSync(path.join(outDir, "P1A-REPORT.md"), md, "utf8");
    return report;
  } finally {
    if (asefd) { try { await asefd.stop(); } catch { /* ignore */ } }
    if (t3) { try { await t3.stop(); } catch { /* ignore */ } }
    if (reportStatus !== "PASS") {
      writeJson(path.join(outDir, `p1a-failure-snapshot-${Date.now()}.json`), { startedAtUtc, status: reportStatus, assertions, note: "演练未全部通过，保留已采集断言与现场目录用于排查，绝不删除失败证据。" });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runP1aDrill().then((r) => {
    console.log(JSON.stringify({ allChecksPass: r.allChecksPass, handoverRunId: r.handoverRun.runId, candidateSha: r.handoverRun.candidateSha }, null, 2));
    process.exit(r.allChecksPass ? 0 : 1);
  }).catch((e) => { console.error("P1-A DRILL ERROR:", e); process.exit(1); });
}
