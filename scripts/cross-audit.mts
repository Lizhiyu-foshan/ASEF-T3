// 跨 Harness 交叉审计（Codex CLI）。
// 用法: npx tsx scripts/cross-audit.mts [STAGE] [--allow-full-access]
//
// 权限说明（H2 决定项 DEV-011a，2026-12-16 用户限范围授权）：
//   默认 -s read-only：安全，但 Codex exec 非交互模式下命令会被拒绝（实测），审计为 UNDETERMINED。
//   --allow-full-access：启用 --dangerously-bypass-approvals-and-sandbox。与 AGENTS.md §3
//   "不得打开宿主全权限解决自动化卡点"存在张力，须经用户明确授权后才可使用。
//   未授权时自动化交叉审计不可用，应改走 T3 界面人工发起。
//
// 判定门是纯函数 scripts/lib/verdict.mts（受控回归 scripts/tests/verdict.test.mts）：
//   Codex 进程非 exit 0                        → UNDETERMINED（不读结果文件）
//   文本出现 INCONSISTENT                      → INCONSISTENT（优先，因其包含 CONSISTENT 子串）
//   无 "AUDIT RESULT: X/Y PASS"，或 X、Y 任一为 0 → UNDETERMINED（零项通过不算审计）
//   X !== Y                                    → PARTIAL（部分通过不得视为 CONSISTENT）
//   X === Y 且出现 CONSISTENT                  → CONSISTENT
//
// 2026-12-16 修复（审计复现的两个边缘缺陷）：
//   ① 旧结果文件被当成本次结果：现在运行前先删旧文件，且仅当 Codex 进程 exit 0 才读结果；
//   ② "0/0 PASS" 被放行：现在零项通过一律 UNDETERMINED。
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { computeVerdict } from "./lib/verdict.mts";

const argv = process.argv.slice(2);
const stage = (argv.find((a) => !a.startsWith("--")) ?? "M2").toUpperCase();
if (!/^M[0-6]$/.test(stage)) throw new Error("Invalid milestone");
const fullAccess = argv.includes("--allow-full-access");
const repoRoot = path.resolve(import.meta.dirname, "..");
// CODEX_EXE：仅供受控测试注入替身。注入时不写审计报告——替身的输出不是审计证据。
const injectedExe = process.env.CODEX_EXE ?? "";
const isTestDouble = injectedExe !== "";
const codexExe = injectedExe || path.join(
  process.env.USERPROFILE ?? "",
  ".codex", "packages", "standalone", "current", "bin", "codex.exe",
);
const promptFile = path.join(repoRoot, "scripts", "codex-audit-prompt.txt");
const tmpDir = path.join(process.env.TEMP ?? "", "opencode");
const resultFile = path.join(tmpDir, `codex-audit-${randomUUID()}.txt`);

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
console.log(`[3/5] spawnSync args: ${args.length} elements (${isTestDouble ? "via shell: injected test double" : "no shell"})`);

console.log("[4/5] Running codex exec...");
mkdirSync(tmpDir, { recursive: true });
// A per-run path prevents another concurrent audit from supplying this result.
// 仅注入的测试替身需要 shell；真实 codex.exe 永不走 shell（避免参数拼接）
const r = spawnSync(codexExe, args, { cwd: repoRoot, encoding: "utf8", timeout: 600_000, shell: isTestDouble });
const spawnError = r.error ? ` error=${(r.error as NodeJS.ErrnoException).code ?? r.error.message}` : "";
console.log(`[4/5] codex exit=${r.status} signal=${r.signal}${spawnError}`);

// 仅当本次进程 exit 0 才读结果；进程失败一律不信任结果文件
const ranOk = r.status === 0;
const resultContent = ranOk && existsSync(resultFile) ? readFileSync(resultFile, "utf8") : "";

// ---- 判定门 ----
const { verdict, ratio } = computeVerdict({ resultContent, ranOk });
console.log(`[5/5] verdict: ${verdict}${ratio ? ` (Codex ${ratio[0]}/${ratio[1]} PASS)` : " (no ratio line)"}`);

if (isTestDouble) {
  console.log("\nCROSS-AUDIT REPORT: (not written — CODEX_EXE test double; its output is not audit evidence)");
} else {
  const auditDir = path.join(repoRoot, "reports", "audit");
  mkdirSync(auditDir, { recursive: true });
  const utc = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).stdout?.trim() ?? "?";
  const reportMd = [
    `# 跨 Harness 交叉审计报告（Codex CLI · ${stage} 阶段）`,
    "",
    `- 运行时刻: ${utc}`,
    `- 被审计提交: HEAD ${head}`,
    `- 审计 Harness: Codex v0.178.0（ChatGPT，独立视角）`,
    `- 权限模式: ${fullAccess ? "full-access（用户授权 DEV-011a）" : "read-only"}`,
    `- Codex 进程: exit=${r.status}${spawnError}`,
    `- 审计结论: **${verdict}**`,
    "",
    "## Codex 原始审计输出",
    "",
    "```",
    resultContent,
    "```",
  ].join("\n");

  const reportFile = path.join(auditDir, `cross-audit-${stage}-${utc.replace(/[:\-]/g, "").slice(0, 15)}.md`);
  writeFileSync(reportFile, reportMd, "utf8");
  if (ranOk) rmSync(resultFile, { force: true });
  console.log(`\nCROSS-AUDIT REPORT: ${reportFile}`);
}
console.log(`CROSS-AUDIT RESULT: ${verdict}`);
process.exit(verdict === "CONSISTENT" ? 0 : 1);
