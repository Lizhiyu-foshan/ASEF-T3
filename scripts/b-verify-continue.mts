// 接续 B 候选验证（复用首轮并发集成产物，不重跑开发模型）：浏览器 E2E → 导出 bundle → 两退化 → 干净解包全命令实测。
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync, readdirSync, mkdtempSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import path, { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const B_OUT = join(ROOT, "reports/Swarm/B-run");
const PROJECT_DIR = "D:/ASEF-drill/b-ticket-mvp";
const sha256 = (b: string | Buffer) => "sha256:" + createHash("sha256").update(b).digest("hex");

function run(cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number; env?: Record<string, string | undefined> } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, encoding: "utf8", timeout: opts.timeoutMs ?? 60000, maxBuffer: 32 * 1024 * 1024, env: opts.env ? { ...process.env, ...opts.env } as NodeJS.ProcessEnv : process.env });
  return { status: r.status, signal: r.signal, stdout: r.stdout || "", stderr: r.stderr || "" };
}
function git(cwd: string, args: string[]) {
  const r = run("git", args, { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.slice(0, 300)}`);
  return r.stdout.trim();
}
function findNpmCli(): string {
  for (const p of [path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"), "D:/nodejs/node_modules/npm/bin/npm-cli.js", "C:/Users/home/AppData/Roaming/npm/node_modules/npm/bin/npm-cli.js"]) if (existsSync(p)) return p;
  throw new Error("npm-cli.js not found");
}
const NPM_CLI = findNpmCli();
function npmRun(cwd: string, args: string[], timeoutMs = 120000, extraEnv?: Record<string, string | undefined>) {
  return run(process.execPath, [NPM_CLI, ...args], { cwd, timeoutMs, env: extraEnv });
}
function tapCounts(text: string) {
  const pAll = [...text.matchAll(/(?:^|\r?\n)\s*[#ℹ]\s*pass\s+(\d+)/g)].map((m) => Number(m[1]));
  const fAll = [...text.matchAll(/(?:^|\r?\n)\s*[#ℹ]\s*fail\s+(\d+)/g)].map((m) => Number(m[1]));
  return { pass: pAll.length ? pAll[pAll.length - 1]! : 0, fail: fAll.length ? fAll[fAll.length - 1]! : 0 };
}

async function probeNpmStart(cwd: string, port: number) {
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [NPM_CLI, "start"], { cwd, env: { ...process.env, PORT: String(port), TICKET_DB_PATH: path.join(cwd, "data", `probe-${port}.db`) }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = "";
  child.stdout?.on("data", (d) => { out += d.toString("utf8"); });
  child.stderr?.on("data", (d) => { out += d.toString("utf8"); });
  let apiStatus = 0, pageStatus = 0;
  try {
    for (let i = 0; i < 50; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/tickets`);
        if (r.status === 200) {
          apiStatus = r.status;
          const pr = await fetch(`http://127.0.0.1:${port}/`);
          pageStatus = pr.status;
          const html = await pr.text();
          if (html.includes("ticket-list")) break;
        }
      } catch { /* retry */ }
      await new Promise((r) => setTimeout(r, 150));
    }
  } finally {
    try { spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  }
  return { passed: apiStatus === 200 && pageStatus === 200, httpApiStatus: apiStatus, pageStatus, detail: `npm start HTTP /api/tickets=${apiStatus} page=${pageStatus}` };
}

function collectSrcTreeSha(dir: string): string {
  const entries: string[] = [];
  const walk = (sub: string) => {
    for (const e of readdirSync(path.join(dir, sub), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === ".git" || e.name === "node_modules" || e.name === "data") continue;
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.isFile()) entries.push(rel + ":" + sha256(readFileSync(path.join(dir, rel))));
    }
  };
  walk("");
  return sha256(entries.join("\n"));
}

function injectMutantNoConcurrency(dir: string): string {
  const srcDir = path.join(dir, "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".js"));
  for (const f of files) {
    const fp = path.join(srcDir, f);
    const orig = readFileSync(fp, "utf8");
    let t = orig.replace(/\s+AND\s+assignee\s+IS\s+NULL/gi, "");
    t = t.replace(/assignee\s+IS\s+NULL\s+AND\s+/gi, "").replace(/WHERE\s+assignee\s+IS\s+NULL/gi, "WHERE 1=1");
    if (t === orig) {
      t = t.replace(/\.status\s*===\s*['"]待处理['"]/g, "true").replace(/\.status\s*!==\s*['"]待处理['"]/g, "false");
    }
    if (t !== orig) { writeFileSync(fp, t, "utf8"); return `modified src/${f}: removed concurrency guard predicates`; }
  }
  for (const f of files) {
    const fp = path.join(srcDir, f);
    const t = readFileSync(fp, "utf8");
    const nt = t.replace(/\.changes\s*===\s*1/g, "true").replace(/\.changes\s*>\s*0/g, "true");
    if (nt !== t) { writeFileSync(fp, nt, "utf8"); return `modified src/${f}: forced changes-check to true`; }
  }
  throw new Error("could not inject concurrency-guard mutant");
}

function injectMutantMemoryOnly(dir: string): string {
  const srcDir = path.join(dir, "src");
  for (const f of readdirSync(srcDir).filter((f) => f.endsWith(".js"))) {
    const fp = path.join(srcDir, f);
    const t = readFileSync(fp, "utf8");
    if (!t.includes("DatabaseSync")) continue;
    const nt = t.replace(/new\s+DatabaseSync\s*\(\s*[^)]+\)/g, 'new DatabaseSync(":memory:")');
    if (nt !== t) { writeFileSync(fp, nt, "utf8"); return `modified src/${f}: DatabaseSync(':memory:')`; }
  }
  throw new Error("could not inject memory mutant");
}

async function main() {
  const logsDir = join(B_OUT, "logs");
  mkdirSync(logsDir, { recursive: true });
  const integrationDir = join(B_OUT, "work/integration");

  // 1. 干净验证副本注入受保护测试跑完整 API + 浏览器 E2E
  const vd = join(B_OUT, "work/verify-continuation");
  rmSync(vd, { recursive: true, force: true });
  git(B_OUT, ["clone", "--quiet", PROJECT_DIR, vd]);
  git(vd, ["remote", "remove", "origin"]);
  for (const sub of ["src", "web"]) if (existsSync(path.join(integrationDir, sub))) cpSync(path.join(integrationDir, sub), join(vd, sub), { recursive: true });
  mkdirSync(join(vd, "test"), { recursive: true });
  cpSync(join(B_OUT, "protected-tests/b-protected.test.js"), join(vd, "test/b-protected.test.js"));
  cpSync(join(B_OUT, "protected-tests/e2e-browser.mjs"), join(vd, "test/e2e-browser.mjs"));
  git(vd, ["add", "-A"]);
  git(vd, ["-c", "user.email=a@b", "-c", "user.name=A", "commit", "--quiet", "-m", "candidate verified for continuation"]);

  const npmTest = npmRun(vd, ["test"], 120000);
  writeFileSync(join(logsDir, "continuation-npm-test.log.txt"), npmTest.stdout + npmTest.stderr, "utf8");
  const c1 = tapCounts(npmTest.stdout + npmTest.stderr);
  console.log(`npm test exit=${npmTest.status} pass=${c1.pass} fail=${c1.fail}`);
  if (npmTest.status !== 0 || c1.fail > 0 || c1.pass < 6) {
    console.log((npmTest.stdout + npmTest.stderr).slice(-2500));
    process.exit(6);
  }

  const shotsDir = join(B_OUT, "e2e-shots/candidate");
  const e2eRun = npmRun(vd, ["run", "test:e2e"], 180000, { B_E2E_SHOT_DIR: shotsDir });
  writeFileSync(join(logsDir, "continuation-e2e.log.txt"), e2eRun.stdout + e2eRun.stderr, "utf8");
  console.log(`npm run test:e2e exit=${e2eRun.status} tail=${(e2eRun.stdout + e2eRun.stderr).slice(-800)}`);
  if (e2eRun.status !== 0) {
    console.log("E2E failed — candidate API passed, browser needs fix. See logs.");
    process.exit(7);
  }

  // 2. 导出交付仓库与 bundle
  const deliverRepo = join(B_OUT, "delivery/b-ticket-mvp-repo");
  rmSync(deliverRepo, { recursive: true, force: true });
  git(B_OUT, ["clone", "--quiet", PROJECT_DIR, deliverRepo]);
  git(deliverRepo, ["remote", "remove", "origin"]);
  for (const sub of ["src", "web"]) if (existsSync(path.join(integrationDir, sub))) cpSync(path.join(integrationDir, sub), join(deliverRepo, sub), { recursive: true });
  mkdirSync(join(deliverRepo, "test"), { recursive: true });
  cpSync(join(B_OUT, "protected-tests/b-protected.test.js"), join(deliverRepo, "test/b-protected.test.js"));
  cpSync(join(B_OUT, "protected-tests/e2e-browser.mjs"), join(deliverRepo, "test/e2e-browser.mjs"));
  writeFileSync(join(deliverRepo, "README.md"), [
    "# 故障处理小工具 MVP（B 场景交付原型）",
    "",
    "## 运行时与依赖",
    `- Node.js >= 24.0.0（本次验收实测版本：\`${process.version}\`），内置 node:http 与 node:sqlite，零外部 npm 依赖。`,
    "- 浏览器测试 `npm run test:e2e` 使用本机 Microsoft Edge（headless 自动驱动）。",
    "",
    "## 安装与启动",
    "```bash",
    "npm ci",
    "npm start",
    "```",
    "- 启动地址：`http://127.0.0.1:4173`（页面 `/`，接口 `/api/tickets`）。可用环境变量 `PORT`、`TICKET_DB_PATH` 覆盖（见 `config.example.json`）。",
    "",
    "## 停止方法",
    "- 前台按 `Ctrl+C` 结束；或结束对应 `node src/server.js` 进程。数据已落盘不会丢。",
    "",
    "## 数据初始化与重置",
    "- 首次启动自动建库建表（初始空列表）。",
    "- 重置为空：执行 `npm run reset:data`；或停止服务后删除 `data/tickets.db` 再启动。",
    "",
    "## 测试",
    "- `npm test`：接口/并发/状态流/重启持久化测试。",
    "- `npm run test:e2e`：真实浏览器端到端测试。",
    "",
  ].join("\n"), "utf8");
  git(deliverRepo, ["add", "-A"]);
  git(deliverRepo, ["-c", "user.email=asef@local", "-c", "user.name=ASEF", "commit", "--quiet", "-m", "feat: B MVP ticket progress tracker (parallel isolated tasks integrated & verified)"]);
  const finalSha = git(deliverRepo, ["rev-parse", "HEAD"]);
  const bundlePath = join(B_OUT, "delivery/b-ticket-mvp.bundle");
  rmSync(bundlePath, { force: true });
  git(deliverRepo, ["bundle", "create", bundlePath, "--all"]);
  const patchPath = join(B_OUT, "delivery/b-from-scaffold.patch");
  writeFileSync(patchPath, git(deliverRepo, ["diff", git(deliverRepo, ["rev-parse", "HEAD~1"]), finalSha], "utf8") as never, "utf8");

  // 3. 两退化
  const m1Dir = join(B_OUT, "mutants/m1-no-concurrency-guard");
  rmSync(m1Dir, { recursive: true, force: true });
  git(B_OUT, ["clone", "--quiet", deliverRepo, m1Dir]); git(m1Dir, ["checkout", "--quiet", finalSha]); git(m1Dir, ["remote", "remove", "origin"]);
  const m1Info = injectMutantNoConcurrency(m1Dir);
  const m1Run = npmRun(m1Dir, ["test"], 120000);
  const m1Text = m1Run.stdout + m1Run.stderr;
  writeFileSync(join(logsDir, "mutant1.tap.txt"), m1Text, "utf8");
  const m1Counts = tapCounts(m1Text);
  const m1NotOk = m1Text.split(/\r?\n/).filter((l) => /✖|not ok/.test(l));
  console.log(`mutant1 exit=${m1Run.status} pass=${m1Counts.pass} fail=${m1Counts.fail}`);

  const m2Dir = join(B_OUT, "mutants/m2-in-memory-storage");
  rmSync(m2Dir, { recursive: true, force: true });
  git(B_OUT, ["clone", "--quiet", deliverRepo, m2Dir]); git(m2Dir, ["checkout", "--quiet", finalSha]); git(m2Dir, ["remote", "remove", "origin"]);
  const m2Info = injectMutantMemoryOnly(m2Dir);
  const m2Run = npmRun(m2Dir, ["test"], 120000);
  const m2Text = m2Run.stdout + m2Run.stderr;
  writeFileSync(join(logsDir, "mutant2.tap.txt"), m2Text, "utf8");
  const m2Counts = tapCounts(m2Text);
  const m2NotOk = m2Text.split(/\r?\n/).filter((l) => /✖|not ok/.test(l));
  console.log(`mutant2 exit=${m2Run.status} pass=${m2Counts.pass} fail=${m2Counts.fail}`);

  // 4. 干净解包验收
  const cleanParent = mkdtempSync(path.join(os.tmpdir(), "b-clean-unpack-"));
  const cleanDir = path.join(cleanParent, "b-ticket-mvp");
  git(cleanParent, ["clone", "--quiet", bundlePath, cleanDir]);
  git(cleanDir, ["remote", "remove", "origin"]);
  const ciRun = npmRun(cleanDir, ["ci", "--no-audit", "--no-fund", "--offline"], 120000);
  const cleanTest = npmRun(cleanDir, ["test"], 120000);
  writeFileSync(join(logsDir, "clean-unpack-npm-test.log.txt"), cleanTest.stdout + cleanTest.stderr, "utf8");
  const cleanTapC = tapCounts(cleanTest.stdout + cleanTest.stderr);
  const probe = await probeNpmStart(cleanDir, 52339);
  const cleanE2e = npmRun(cleanDir, ["run", "test:e2e"], 180000, { B_E2E_SHOT_DIR: join(B_OUT, "e2e-shots/clean-unpack") });
  writeFileSync(join(logsDir, "clean-unpack-e2e.log.txt"), cleanE2e.stdout + cleanE2e.stderr, "utf8");
  try { rmSync(cleanParent, { recursive: true, force: true }); } catch {}

  const p1 = JSON.parse(readFileSync(join(logsDir, "e02-parallel-attempt-1.json"), "utf8"));
  const summary = {
    at: new Date().toISOString(), scenario: "B", deliveryTarget: "EXPORT_ONLY",
    specPackageHash: JSON.parse(readFileSync(join(B_OUT, "b-meta-formal.json"), "utf8")).packageHash,
    designAgent: JSON.parse(readFileSync(join(B_OUT, "b-meta-formal.json"), "utf8")).designAgent,
    scaffoldSha: git(deliverRepo, ["rev-parse", "HEAD~1"]), finalCandidateSha: finalSha,
    deliverRepo, bundlePath, bundleSha256: sha256(readFileSync(bundlePath)), patchPath, sourceTreeSha256: collectSrcTreeSha(deliverRepo),
    devHarness: "Kimi Code (acpRegistry_kimicode / kimi-code/k3.1-pro,thinking)",
    parallelProof: {
      modeUsed: p1.modeUsed, maxConcurrentActive: p1.maxConcurrentActive, overlapMs: p1.overlapMs, overlapProven: p1.overlapProven,
      integratorCount: p1.integratorCount, h1BaselineApprovalRef: "DEV-024",
      tasks: p1.tasks.map((t: { taskId: string; filesChanged: string[]; startMs: number; endMs: number; scopeOk: boolean }) => ({ taskId: t.taskId, filesChanged: t.filesChanged, durationMs: t.endMs - t.startMs, scopeOk: t.scopeOk })),
    },
    budgetTransparencyNote: "第 1 次 Kimi 并发开发即通过全部 6 项 API 测试；第 2/3 轮系协调者验证脚本误把 Node 24 spec 报告的 ℹ pass 当 0 计数误判失败而触发的无效重试（已在脚本与账本如实披露并修正解析，未删减历史日志）。",
    candidateProtectedVerification: { npmTestPass: c1.pass, npmTestFail: c1.fail, npmTestExit: npmTest.status, npmRunTestE2eExit: e2eRun.status, passed: npmTest.status === 0 && e2eRun.status === 0, e2eShotsDir: shotsDir },
    mutants: {
      mutant1RemoveConcurrencyGuard: { transform: m1Info, exitCode: m1Run.status, caught: m1Run.status !== 0, ...m1Counts, failedLines: m1NotOk.slice(0, 5) },
      mutant2InMemoryStorage: { transform: m2Info, exitCode: m2Run.status, caught: m2Run.status !== 0, ...m2Counts, failedLines: m2NotOk.slice(0, 5), persistenceTestFailed: m2NotOk.some((l) => l.includes("B-P4") || l.includes("重启")) },
    },
    cleanUnpackVerification: {
      npmCiExit: ciRun.status, npmTestExit: cleanTest.status, npmTestPass: cleanTapC.pass, npmTestFail: cleanTapC.fail,
      npmStartProbe: probe, npmRunTestE2eExit: cleanE2e.status,
      passed: ciRun.status === 0 && cleanTest.status === 0 && cleanTapC.pass >= 6 && probe.passed && cleanE2e.status === 0,
    },
    boundaries: { prodVerified: false, remoteBusinessPush: 0, mergeToRemote: 0, deploy: 0 },
  };
  const allOk = summary.candidateProtectedVerification.passed
    && summary.parallelProof.maxConcurrentActive === 2 && summary.parallelProof.overlapProven && summary.parallelProof.overlapMs > 0 && summary.parallelProof.integratorCount === 1
    && summary.mutants.mutant1RemoveConcurrencyGuard.caught
    && summary.mutants.mutant2InMemoryStorage.caught && summary.mutants.mutant2InMemoryStorage.persistenceTestFailed
    && summary.cleanUnpackVerification.passed;
  (summary as Record<string, unknown>).allMachineChecksPass = allOk;
  writeFileSync(join(B_OUT, "b-execution-summary.json"), JSON.stringify(summary, null, 2), "utf8");
  console.log(JSON.stringify(summary, null, 2));
  process.exit(allOk ? 0 : 11);
}

main().catch((e) => { console.error(e); process.exit(1); });
