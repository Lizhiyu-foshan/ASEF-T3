// 阶段收口验证（单次运行——统筹方根据报告修复后手动重跑，不自动循环）。
// 用法: npx tsx scripts/stage-close.mts [STAGE]
// 流程: audit-stage.mts → Codex cross-audit.mts → 汇总判定
// 退出码: 0=全部通过（可提交验收），1=有失败项（统筹方修复后重跑）
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { checkClosure } from "./lib/closure.mts";
import { cleanAuditInputs } from "./lib/ledger.mts";
import path from "node:path";

const argv = process.argv.slice(2);
const stage = (argv.find((a) => !a.startsWith("--")) ?? "M2").toUpperCase();
if (!/^M\d{1,3}$/.test(stage) || process.env.CODEX_EXE) {
  throw new Error("Stage closure requires a real auditor and a valid milestone");
}
const fullAccess = argv.includes("--allow-full-access"); // DEV-011a: user-authorized only
const repoRoot = path.resolve(import.meta.dirname, "..");
const findings: Array<{ id: string; check: string; verdict: string; detail: string }> = [];

function sh(cmd: string, args: string[], cwd?: string, timeout?: number) {
  // Windows: npx 是 .cmd shim，必须经 shell 解析；判断对象是 cmd 而非 args[0]
  return spawnSync(cmd, args, { encoding: "utf8", cwd, timeout, shell: cmd === "npx" });
}

function stripAnsi(s: string | null | undefined): string {
  return (s ?? "").replace(/\x1b\[[0-9;]*m/g, "");
}

// 被核对对象在任何报告写入之前取定：审计结论只对这一个提交有效
const auditedHead = sh("git", ["rev-parse", "HEAD"]).stdout?.trim() ?? "?";
function cleanInputs(): boolean {
  const status = sh("git", ["status", "--porcelain", "--untracked-files=all"], repoRoot);
  return status.status === 0 && cleanAuditInputs(status.stdout);
}
const startedClean = cleanInputs();
console.log(`\n===== Stage Close Verification: ${stage} @ ${auditedHead} =====\n`);

// ---- 1. 审计门（机械核对）----
console.log("[Step 1] audit-stage.mts");
const audit = sh("npx", ["tsx", "scripts/audit-stage.mts", stage], repoRoot, 120_000);
const auditOut = stripAnsi(audit.stdout);
const auditPass = audit.status === 0 && /ALL PASS/.test(auditOut);
const auditDrifts = [...auditOut.matchAll(/DRIFT\s+\[([^\]]+)\]/g)].map((m) => m[1]);
console.log(`  → ${auditPass ? "ALL PASS" : "DRIFT: " + auditDrifts.join(", ")}`);
findings.push({ id: "audit-stage", check: "机械核对", verdict: auditPass ? "PASS" : "FAIL", detail: auditDrifts.join(", ") || "ALL PASS" });

// ---- 2. Codex 交叉审计 ----
console.log("\n[Step 2] Codex cross-audit");
const cross = sh("npx", ["tsx", "scripts/cross-audit.mts", stage, "--via-t3", ...(fullAccess ? ["--allow-full-access"] : [])], repoRoot, 600_000);
const crossOut = stripAnsi(cross.stdout);

// 以 cross-audit.mts 打印的判定行为准：与 scripts/lib/verdict.mts 是同一套分类（含 PARTIAL）。
// 此前这里用子串匹配自行重判，PARTIAL 会被标成 UNDETERMINED。
const crossVerdict = [...crossOut.matchAll(/CROSS-AUDIT RESULT:\s*(\w+)/g)].pop()?.[1] ?? "UNDETERMINED";
const crossReport = ([...crossOut.matchAll(/CROSS-AUDIT REPORT:\s*(\S.*)$/gm)].pop()?.[1] ?? "").trim();
const crossPass = cross.status === 0 && crossVerdict === "CONSISTENT";
console.log(`  → ${crossVerdict} (exit=${cross.status})`);
findings.push({ id: "cross-audit", check: "Codex 语义审计", verdict: crossVerdict, detail: `exit=${cross.status}` });

// ---- 汇总 ----
const allPass = checkClosure({
  start: auditedHead, end: sh("git", ["rev-parse","HEAD"], repoRoot).stdout?.trim() ?? "",
  clean: startedClean && cleanInputs(), auditPass, crossStatus: cross.status, verdict: crossVerdict,
  testDouble: !!process.env.CODEX_EXE || !existsSync(crossReport)
});
console.log(`\n===== ${stage} Stage Close Result =====`);
console.log(`  audit-stage: ${auditPass ? "PASS" : "FAIL"}`);
console.log(`  cross-audit: ${crossPass ? "PASS" : "FAIL"}`);
console.log(`  overall: ${allPass ? "✅ ALL PASS — READY FOR ACCEPTANCE" : "❌ NOT READY — FIX FINDINGS AND RERUN"}`);

// ---- 写报告 ----
const reportDir = path.join(repoRoot, "reports", "audit");
mkdirSync(reportDir, { recursive: true });
const utc = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const reportMd = [
  `# Stage Close Verification (${stage})`,
  "",
  `- Time: ${utc}`,
  `- Audited commit: ${auditedHead}（工作树${startedClean ? "干净" : "有未提交变更"}；本结论只对该提交有效）`,
  `- audit-stage: ${auditPass ? "PASS" : "FAIL"}`,
  `- cross-audit: ${crossPass ? "PASS" : "FAIL"}（${crossVerdict}；权限模式 ${fullAccess ? "full-access，用户授权 DEV-011a" : "read-only"}）`,
  `- cross-audit report: ${crossReport || "(none)"}`,
  `- Overall: **${allPass ? "READY FOR ACCEPTANCE" : "NOT READY"}**`,
  "",
  "| Check | Verdict |",
  "|---|---|",
  ...findings.map((f) => `| ${f.id} | ${f.verdict} |`),
  "",
].join("\n");

const reportFile = path.join(reportDir, `stage-close-${stage}-${utc.replace(/[:\-]/g, "").slice(0, 15)}.md`);
writeFileSync(reportFile, reportMd, "utf8");
console.log(`\nREPORT: ${reportFile}`);

process.exit(allPass ? 0 : 1);
