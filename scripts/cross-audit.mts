// 跨 Harness 交叉审计（Codex CLI）。
// 用法: npx tsx scripts/cross-audit.mts [STAGE] [--allow-full-access]
//
// 权限说明（H2 决定项，2026-12-16 Codex Round 5 审计后改为显式选择）：
//   默认 -s read-only：安全，但 Codex exec 非交互模式下命令会被拒绝（Round 1-2 实测），
//   审计通常为 BLOCKED/UNDETERMINED。
//   --allow-full-access：启用 --dangerously-bypass-approvals-and-sandbox。与 AGENTS.md §3
//   "不得打开宿主全权限解决自动化卡点"存在张力，须经用户明确授权后才可使用。
//   未授权时自动化交叉审计不可用，应改走 T3 界面人工发起。
//
// 判定门（Round 5 修复）：
//   INCONSISTENT → INCONSISTENT（优先，因其包含 CONSISTENT 子串）
//   "AUDIT RESULT: X/Y PASS" 且 X !== Y → PARTIAL（部分通过不得视为 CONSISTENT）
//   仅 X === Y 且 CONSISTENT → CONSISTENT
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const stage = (argv.find((a) => !a.startsWith("--")) ?? "M2").toUpperCase();
const fullAccess = argv.includes("--allow-full-access");
const repoRoot = path.resolve(import.meta.dirname, "..");
const codexExe = path.join(
  process.env.USERPROFILE ?? "",
  ".codex", "packages", "standalone", "current", "bin", "codex.exe",
);
const promptFile = path.join(repoRoot, "scripts", "codex-audit-prompt.txt");
const tmpDir = path.join(process.env.TEMP ?? "", "opencode");
const resultFile = path.join(tmpDir, "codex-audit-result.txt");

if (!existsSync(codexExe)) {
  console.error(`CROSS-AUDIT FAIL: Codex CLI not found at ${codexExe}`);
  process.exit(1);
}
console.log(`[1/5] Codex CLI found: ${codexExe}`);
console.log(`[1/5] mode: ${fullAccess ? "FULL-ACCESS (explicitly authorized)" : "read-only (default; exec-mode commands likely BLOCKED)"}`);

const prompt = readFileSync(promptFile, "utf8");
console.log(`[2/5] Audit prompt loaded (${prompt.length} chars)`);

const args = [
  "exec",
  "-C", repoRoot,
  "-o", resultFile,
  "--color", "never",
  ...(fullAccess
    ? ["--dangerously-bypass-approvals-and-sandbox", "-c", "approval_policy=never", "-s", "danger-full-access"]
    : ["-s", "read-only"]),
  prompt,
];
console.log(`[3/5] spawnSync args: ${args.length} elements (no shell)`);

console.log("[4/5] Running codex exec...");
const r = spawnSync(codexExe, args, { cwd: repoRoot, encoding: "utf8", timeout: 600_000 });
console.log(`[4/5] codex exit=${r.status} signal=${r.signal}`);

const resultContent = existsSync(resultFile) ? readFileSync(resultFile, "utf8") : "";

// ---- 判定门 ----
const isInconsistent = /\bINCONSISTENT\b/.test(resultContent);
const ratio = /AUDIT RESULT:\s*(\d+)\s*\/\s*(\d+)\s*PASS/.exec(resultContent);
const ratioOk = ratio !== null && ratio[1] === ratio[2];
const isConsistent = !isInconsistent && /\bCONSISTENT\b/.test(resultContent);

const verdict: "CONSISTENT" | "INCONSISTENT" | "PARTIAL" | "UNDETERMINED" =
  isInconsistent ? "INCONSISTENT"
  : ratio !== null && !ratioOk ? "PARTIAL"
  : isConsistent && ratioOk ? "CONSISTENT"
  : "UNDETERMINED";

console.log(`[5/5] verdict: ${verdict}${ratio ? ` (Codex ${ratio[1]}/${ratio[2]} PASS)` : " (no ratio line)"}`);

const auditDir = path.join(repoRoot, "reports", "audit");
mkdirSync(auditDir, { recursive: true });
const utc = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const reportMd = [
  `# 跨 Harness 交叉审计报告（Codex CLI · ${stage} 阶段）`,
  "",
  `- 运行时刻: ${utc}`,
  `- 审计 Harness: Codex v0.178.0（ChatGPT，独立视角）`,
  `- 权限模式: ${fullAccess ? "full-access（用户授权）" : "read-only"}`,
  `- 审计结论: **${verdict}**`,
  `- Codex exit: ${r.status}`,
  "",
  "## Codex 原始审计输出",
  "",
  "```",
  resultContent,
  "```",
].join("\n");

const reportFile = path.join(auditDir, `cross-audit-${stage}-${utc.replace(/[:\-]/g, "").slice(0, 15)}.md`);
writeFileSync(reportFile, reportMd, "utf8");
console.log(`\nCROSS-AUDIT REPORT: ${reportFile}`);
console.log(`CROSS-AUDIT RESULT: ${verdict}`);
process.exit(verdict === "CONSISTENT" ? 0 : 1);
