// 阶段收口自动化（审计→修复→重审循环，最多 3 轮，超限升级用户）。
// 用法: npx tsx scripts/stage-close.mts [STAGE]
// 全自动：审计门 → Codex 交叉审计 → PASS 则输出"可验收"→ FAIL 则收集发现并重试 → 3 轮后升级。
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

const stage = (process.argv[2] ?? "M2").toUpperCase();
const MAX_ROUNDS = 3;
const repoRoot = path.resolve(import.meta.dirname, "..");
const results: Array<{ round: number; audit: string; cross: string }> = [];

function sh(cmd: string, args: string[], cwd?: string, timeout?: number) {
  return spawnSync(cmd, args, { encoding: "utf8", cwd, timeout, shell: args[0] === "npx" });
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

console.log(`\n===== 阶段收口自动化：${stage} =====`);
console.log(`策略：审计门 → Codex 交叉审计 → PASS 则可验收 → FAIL 修复后重审 → 最多 ${MAX_ROUNDS} 轮\n`);

let round = 0;
let auditPass = false;
let crossPass = false;

while (round < MAX_ROUNDS) {
  round++;
  console.log(`\n----- ROUND ${round}/${MAX_ROUNDS} -----`);

  // ---- 1. 审计门（机械核对）----
  console.log(`\n[Round ${round}] Step 1: audit-stage`);
  const audit = sh("npx", ["tsx", "scripts/audit-stage.mts", stage], repoRoot, 120_000);
  const auditOut = stripAnsi(audit.stdout);
  auditPass = audit.status === 0 && /ALL PASS/.test(auditOut);
  const auditDrifts = [...auditOut.matchAll(/DRIFT\s+\[([^\]]+)\]/g)].map((m) => m[1]);
  console.log(`  audit-stage: ${auditPass ? "ALL PASS" : "DRIFT: " + auditDrifts.join(", ")}`);
  results.push({ round, audit: auditPass ? "PASS" : `DRIFT(${auditDrifts.join(",")})`, cross: "pending" });

  // ---- 2. Codex 交叉审计 ----
  console.log(`\n[Round ${round}] Step 2: Codex cross-audit`);
  const cross = sh("npx", ["tsx", "scripts/cross-audit.mts", stage], repoRoot, 600_000);
  const crossOut = stripAnsi(cross.stdout);
  crossPass = cross.status === 0 && /CONSISTENT/.test(crossOut);
  const crossVerdict = (crossOut.match(/CROSS-AUDIT RESULT: (\w+)/) ?? [])[1] ?? "unknown";
  console.log(`  cross-audit: ${crossVerdict}`);
  results[results.length - 1].cross = crossVerdict;

  // ---- 3. 判定 ----
  if (auditPass && crossPass) {
    console.log(`\n===== ROUND ${round}: ALL PASS — 阶段可提交验收 =====`);
    break;
  }

  if (round < MAX_ROUNDS) {
    console.log(`\n[Round ${round}] FAIL — 统筹方需修复后重跑本脚本`);
    console.log(`  修复范围: ${auditPass ? "" : "audit-stage DRIFT"}${!auditPass && !crossPass ? "＋" : ""}${!crossPass ? "Codex findings" : ""}`);
    console.log(`  修复后重新运行: npx tsx scripts/stage-close.mts ${stage}`);
    break; // 暂停等待修复（下轮由统筹方手动触发）
  }
}

// ---- 汇总 ----
const lastAudit = results[results.length - 1];
const allGreen = lastAudit.audit === "PASS" && lastAudit.cross === "PASS";

console.log(`\n===== ${stage} 阶段收口结果 =====`);
console.log(`总轮数: ${round}`);
for (const r of results) {
  console.log(`  Round ${r.round}: audit=${r.audit}  cross=${r.cross}`);
}

if (allGreen) {
  console.log(`\n✅ ${stage} READY FOR USER ACCEPTANCE`);
  console.log(`   审计报告: reports/audit/`);
  console.log(`   用户操作: 审阅审计报告 → 回复验收决定`);
} else {
  console.log(`\n❌ ${stage} NOT READY — ${MAX_ROUNDS - round + 1} rounds remaining`);
  console.log(`   统筹方修复上述发现后重新运行本脚本`);
  console.log(`   若 ${MAX_ROUNDS} 轮后仍不通过 → 升级用户决策`);
}

// ---- 写收口报告 ----
const reportDir = path.join(repoRoot, "reports", "audit");
mkdirSync(reportDir, { recursive: true });
const utc = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const reportMd = [
  `# 阶段收口自动化报告（${stage}）`,
  "",
  `- 运行时刻: ${utc}`,
  `- 总轮数: ${round}/${MAX_ROUNDS}`,
  `- 最终状态: ${allGreen ? "READY FOR ACCEPTANCE" : "NOT READY"}`,
  "",
  "| Round | audit-stage | Codex cross-audit |",
  "|---|---|---|",
  ...results.map((r) => `| ${r.round} | ${r.audit} | ${r.cross} |`),
  "",
].join("\n");

const reportFile = path.join(reportDir, `stage-close-${stage}-${utc.replace(/[:\-]/g, "").slice(0, 15)}.md`);
writeFileSync(reportFile, reportMd, "utf8");
console.log(`\nREPORT: ${reportFile}`);

process.exit(allGreen && auditPass && crossPass ? 0 : 1);
