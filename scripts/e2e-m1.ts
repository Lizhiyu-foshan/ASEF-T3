// M1 端到端联调（01 §11.1 首条开发任务）：
// contract → ledger 预留 → worktree 隔离 → L1 修复（工具门） → 强制检查 → 策略判定
// → 候选 → 真实 T3 Run（经适配器） → EXPORT_ONLY 导出 → 离线校验 → 反馈去重 → Attempt 收尾
// 运行: npx tsx scripts/e2e-m1.ts   （需要试验 Server 在线）
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

import { validateTaskContract, checkTargetAllowance } from "../packages/contracts/src/index";
import { openLedger } from "../packages/ledger/src/ledger";
import { createWorktree, removeWorktree } from "../packages/runtime/src/worktree";
import { createToolGate } from "../packages/runtime/src/toolgate";
import { runChecks } from "../packages/checkrunner/src/checkrunner";
import { determineCandidate } from "../packages/checkrunner/src/candidate";
import { evaluate } from "../packages/policy/src/policy";
import { createT3Adapter } from "../packages/adapters/t3/src/t3adapter";
import { buildExportPackage, verifyExportPackage, reportKey, shouldSendReport } from "../packages/export/src/index";

const legs: string[] = [];
function leg(name: string, ok: boolean, detail?: string): void {
  legs.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) {
    console.error(legs.join("\n"));
    throw new Error(`E2E leg failed: ${name}`);
  }
}

const tmp = mkdtempSync(path.join(tmpdir(), "asef-e2e-"));

// ---- 1. CONTRACT：夹具合同验证 + 目标在 M1 允许范围 ----
const contract = JSON.parse(
  readFileSync("packages/contracts/fixtures/valid/task-t217-r3.export-only.json", "utf8"),
);
const v = validateTaskContract(contract);
leg("contract: schema validation", v.ok, v.errors.join("; "));
leg("contract: target within EXPORT_ONLY allowance", checkTargetAllowance(contract, ["EXPORT_ONLY"]));

// ---- 2. LEDGER：单写者所有权 + Attempt 预算预留 ----
const ledger = openLedger(path.join(tmp, "ledger.db"));
ledger.acquireOwnership("t217-e2e", 3, "run-e2e-m1", 1, "2026-12-14T15:50:00Z");
ledger.startAttempt("att-e2e-1", "t217-e2e", 3, 1, "2026-12-14T15:50:01Z");
leg("ledger: ownership + attempt reserved", true);

// ---- 3. RUNTIME：隔离 worktree + 受限工具门完成 L1 修复 ----
const repo = path.join(tmp, "fixture-repo");
mkdirSync(repo, { recursive: true });
const git = (args: string[], cwd: string): string => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
git(["init"], repo);
git(["config", "core.autocrlf", "false"], repo);
git(["config", "user.email", "e2e@local"], repo);
git(["config", "user.name", "e2e"], repo);
writeFileSync(path.join(repo, "file.txt"), "original\n");
writeFileSync(path.join(repo, "README.md"), "readme\n");
git(["add", "."], repo);
git(["commit", "-m", "base"], repo);
const wt = path.join(tmp, "worktree");
const { headSha } = createWorktree(repo, wt);
leg("runtime: worktree created at base", headSha.length === 40);

const gate = createToolGate({
  worktree: wt,
  tools: ["read", "edit", "approved_local_command"],
  localCommands: [],
});
gate.edit("file.txt", "fixed content\n"); // L1 修复（在允许路径内）
leg("runtime: L1 fix applied via tool gate", readFileSync(path.join(wt, "file.txt"), "utf8") === "fixed content\n");

// ---- 4. CHECKRUNNER：强制检查（真实执行）----
const checkResults = runChecks(
  [
    {
      checkId: "content-check",
      command: process.execPath,
      args: ["-e", "const c = require('fs').readFileSync('file.txt','utf8'); if (c !== 'fixed content\\n') process.exit(1);"],
      cwd: wt,
    },
  ],
  { workspace: wt, subjectSha: headSha },
);
leg("checkrunner: mandatory check PASS", checkResults[0]?.status === "PASS");

// ---- 5. POLICY：L1 修复在预算与上限内 → ALLOW ----
const decision = evaluate({
  actionType: "edit",
  budgetUsage: { attempts: 1, handoffs: 0, fixes: 0, activeMinutes: 5, costUsdCents: 0 },
  budget: { attempts: 3, handoffs: 2, fixes: 2, activeMinutes: 90, costUsdCents: 2000 },
  riskCeiling: "L1",
});
leg("policy: L1 auto-approves", decision.decision === "ALLOW");

// ---- 6. CANDIDATE：强制检查全过 → 技术候选成立 ----
const cand = determineCandidate({ results: checkResults, requiredChecks: ["content-check"] });
leg("candidate: candidate created", cand.candidate);

// ---- 7. T3 Run：真实试验 Server 经适配器完整生命周期 ----
const adapter = createT3Adapter({
  launcherPath: "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs",
});
const runKey = `asef-e2e-m1-${Date.now()}`;
const started = adapter.workflowStart("m0_counter", runKey, {});
leg("t3: workflow started via adapter", typeof started.runId === "string" && started.runId.length > 0);

// 轮询至 waiting（等待点开启→signal 投递）或 completed（此前缓冲的信号自动投递也算到达）
let status = "running";
for (let i = 0; i < 30; i++) {
  const s = adapter.workflowShow(started.runId);
  status = s.run.status;
  if (status === "waiting" || status === "completed") break;
  spawnSync("timeout", ["/t", "1", "/nobreak"], { shell: true, windowsHide: true });
}
leg("t3: run reached a terminal-or-waiting state", status === "waiting" || status === "completed");

if (status === "waiting") {
  const delivered = adapter.workflowSignal(started.runId, "probe_gate", { choice: "Continue" });
  leg("t3: question answered via adapter", delivered === "delivered");
  const shownDone = adapter.workflowShow(started.runId);
  leg("t3: run completed on real server", shownDone.run.status === "completed");
} else {
  leg("t3: run already completed (buffered signal delivered on wait-open)", true);
}
const shown = adapter.workflowShow(started.runId);
leg("t3: real run terminal state on server", shown.run.status === "completed");

// ---- 8. EXPORT：worktree diff → EXPORT_ONLY 包 → 离线校验 ----
const diff = spawnSync("git", ["diff"], { cwd: wt, encoding: "utf8" });
const evidence = ledger.getEvidence("task/t217-e2e/r3");
const pkg = buildExportPackage(
  {
    task: { task_id: "t217-e2e", revision: 3, subjectSha: headSha },
    contract,
    changesPatch: diff.stdout,
    verification: checkResults,
    evidenceEvents: evidence,
    timeLedgerTotals: { DIRECT_CONTROL: 5 },
  },
  path.join(tmp, "delivery"),
);
leg("export: package built with manifest", pkg.artifacts.length === 5);
const offline = verifyExportPackage(path.join(tmp, "delivery"));
leg("export: offline verification PASS (AC-23)", offline.ok && offline.manifestIntact);

// ---- 9. FEEDBACK：状态去重（AC-14）----
const key = reportKey(shown.run);
leg("feedback: first report sends", shouldSendReport(key, null) === true);
leg("feedback: unchanged state does not resend (AC-14)", shouldSendReport(key, key) === false);

// ---- 10. LEDGER：Attempt 收尾 ----
ledger.finishAttempt("att-e2e-1", "SUCCEEDED", "2026-12-14T15:51:00Z");
leg("ledger: attempt finished SUCCEEDED", ledger.getAttempt("att-e2e-1")?.state === "SUCCEEDED");

// ---- 清理（尽力而为；Windows 下打开的 DB 句柄可能延迟释放）----
try {
  removeWorktree(repo, wt);
  rmSync(tmp, { recursive: true, force: true });
} catch (cleanupErr) {
  console.error(`cleanup note (non-blocking): ${(cleanupErr as Error).message}`);
}

console.log("\n" + legs.join("\n"));
console.log(`\nE2E-M1 RESULT: PASS (${legs.length} legs)`);
