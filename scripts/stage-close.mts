// 阶段收口验证（单次运行——统筹方根据报告修复后手动重跑，不自动循环）。
// 用法: npx tsx scripts/stage-close.mts [STAGE]
// 流程: audit-stage.mts → Codex cross-audit.mts → 汇总判定
// 退出码: 0=全部通过（可提交验收），1=有失败项（统筹方修复后重跑）
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const stage = (argv.find((a) => !a.startsWith("--")) ?? "M2").toUpperCase();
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

console.log(`\n===== Stage Close Verification: ${stage} =====\n`);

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
const cross = sh("npx", ["tsx", "scripts/cross-audit.mts", stage, ...(fullAccess ? ["--allow-full-access"] : [])], repoRoot, 600_000);
const crossOut = stripAnsi(cross.stdout);

// INCONSISTENT 优先检查——"INCONSISTENT" 包含 "CONSISTENT" 子串，反向会误判
const isInconsistent = /\bINCONSISTENT\b/.test(crossOut);
const isConsistent = !isInconsistent && /\bCONSISTENT\b/.test(crossOut);
const crossPass = cross.status === 0 && isConsistent;
const crossVerdict = isInconsistent ? "INCONSISTENT" : isConsistent ? "CONSISTENT" : "UNDETERMINED";
console.log(`  → ${crossVerdict} (exit=${cross.status})`);
findings.push({ id: "cross-audit", check: "Codex 语义审计", verdict: crossVerdict, detail: `exit=${cross.status}` });

// ---- 汇总 ----
const allPass = auditPass && crossPass;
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
  `- audit-stage: ${auditPass ? "PASS" : "FAIL"}`,
  `- cross-audit: ${crossPass ? "PASS" : "FAIL"}`,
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
