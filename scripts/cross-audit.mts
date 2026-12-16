// 跨 Harness 交叉审计自动化（DEV-008+010，Codex CLI）。
// 用法: npx tsx scripts/cross-audit.mts [STAGE]
// 全流程自动：检测 Codex CLI → 构建审计提示 → spawn（数组参数绕 shell 引号）→ 捕获结果 → 输出报告。
// 无需人工介入。退出码 0=Codex 完成（不论结论），1=Codex 本身启动失败。
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
const stage = (process.argv[2] ?? "M2").toUpperCase();
const repoRoot = path.resolve(import.meta.dirname, "..");
const codexExe = path.join(
  process.env.USERPROFILE ?? "",
  ".codex", "packages", "standalone", "current", "bin", "codex.exe",
);
const promptFile = path.join(repoRoot, "scripts", "codex-audit-prompt.txt");
const resultFile = path.join(process.env.TEMP ?? "", "opencode", "codex-audit-result.txt");
const outFile = path.join(process.env.TEMP ?? "", "opencode", "codex-audit-out.txt");
const errFile = path.join(process.env.TEMP ?? "", "opencode", "codex-audit-err.txt");

// ---- 1. 检测 Codex CLI ----
if (!existsSync(codexExe)) {
  console.error(`CROSS-AUDIT FAIL: Codex CLI not found at ${codexExe}`);
  process.exit(1);
}
console.log(`[1/5] Codex CLI found: ${codexExe}`);

// ---- 2. 读取审计提示 ----
const prompt = readFileSync(promptFile, "utf8");
console.log(`[2/5] Audit prompt loaded (${prompt.length} chars)`);

// ---- 3. 构建 spawn 参数（数组绕 shell 引号）----
const args = [
  "exec",
  "--dangerously-bypass-approvals-and-sandbox",
  "-c", "approval_policy=never",
  "-s", "danger-full-access",
  "-C", repoRoot,
  "-o", resultFile,
  "--color", "never",
  prompt,
];
console.log(`[3/5] spawnSync args: ${args.length} elements (no shell)`);

// ---- 4. 执行（同步阻塞，等待完成）----
console.log("[4/5] Running codex exec...");
const r = spawnSync(codexExe, args, {
  cwd: repoRoot,
  encoding: "utf8",
  timeout: 600_000,
});
console.log(`[4/5] codex exit=${r.status} signal=${r.signal}`);

// ---- 5. 结果 ----
const resultContent = existsSync(resultFile)
  ? readFileSync(resultFile, "utf8")
  : "";
// INCONSISTENT 必须先于 CONSISTENT 检查——"INCONSISTENT" 包含 "CONSISTENT" 子串
const verdict = /\bINCONSISTENT\b/.test(resultContent) ? "INCONSISTENT"
  : /\bCONSISTENT\b/.test(resultContent) ? "CONSISTENT"
  : "UNDETERMINED";
const passCount = (resultContent.match(/PASS/g) ?? []).length;
const failCount = (resultContent.match(/FAIL/g) ?? []).length;

console.log(`[5/5] Codex audit verdict: ${verdict} (PASS=${passCount} FAIL=${failCount})`);

// ---- 写审计报告 ----
const auditDir = path.join(repoRoot, "reports", "audit");
mkdirSync(auditDir, { recursive: true });
const utc = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const reportMd = [
  `# 跨 Harness 交叉审计报告（Codex CLI · ${stage} 阶段）`,
  "",
  `- 运行时刻: ${utc}`,
  `- 实现 Harness: KimiCode v1.49.0（T3 ACP）`,
  `- 审计 Harness: Codex v0.178.0（ChatGPT，独立视角）`,
  `- 审计结论: **${verdict}**`,
  `- Codex exit: ${r.status}`,
  "",
  "## Codex 原始审计输出",
  "",
  "```",
  resultContent,
  "```",
  "",
  "## 与 audit-stage.mts 的交叉验证",
  "",
  "- audit-stage.mts：机械核对（脚本化，确定性强）",
  "- Codex 交叉审计：语义审计（AI 视角，可发现脚本未覆盖的问题）",
  "- 两者互补：机械审计确保可量化指标，语义审计发现非量化问题",
].join("\n");

const reportFile = path.join(auditDir, `cross-audit-${stage}-${utc.replace(/[:\-]/g, "").slice(0, 15)}.md`);
writeFileSync(reportFile, reportMd, "utf8");
console.log(`\nCROSS-AUDIT REPORT: ${reportFile}`);
console.log(`CROSS-AUDIT RESULT: ${verdict}`);
process.exit(r.status === 0 ? 0 : 1);
