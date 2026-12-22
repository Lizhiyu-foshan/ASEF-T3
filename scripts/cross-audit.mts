// 跨 Harness 交叉审计（Codex CLI，或经 T3 线程）。
// 用法: npx tsx scripts/cross-audit.mts [STAGE] [--allow-full-access] [--via-t3] [--audit-project <path>]
//
// 权限说明（H2 决定项 DEV-011a，2026-12-16 用户限范围授权）：
//   默认 -s read-only：安全，但 Codex exec 非交互模式下命令会被拒绝（实测），审计为 UNDETERMINED。
//   --allow-full-access：启用 --dangerously-bypass-approvals-and-sandbox。与 AGENTS.md §3
//   "不得打开宿主全权限解决自动化卡点"存在张力，须经用户明确授权后才可使用。
//   --via-t3：ADR-DEV-03 的 opt-in 路径，经 T3 Codex provider 启动审计线程；默认仍直连 Codex CLI。
//
// 判定门是纯函数 scripts/lib/verdict.mts（受控回归 scripts/tests/verdict.test.mts）：
//   Codex 进程非 exit 0                        → UNDETERMINED（不读结果文件或线程输出）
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
import { pathToFileURL } from "node:url";
import { computeVerdict } from "./lib/verdict.mts";

/** 从 t3 thread start --json 的输出提取审计全文，并复用统一判定门。 */
export function parseThreadAudit(jsonRaw: string) {
  let resultContent = "";
  try {
    const output: unknown = JSON.parse(jsonRaw);
    if (typeof output === "object" && output !== null && "reply" in output && typeof output.reply === "string") {
      resultContent = output.reply;
    }
  } catch {
    // 损坏的线程输出不能构成审计证据，按空文本走 fail-closed 判定。
  }
  return { resultContent, ...computeVerdict({ resultContent, ranOk: true }) };
}

function main(): void {
  const argv = process.argv.slice(2);
  const auditProjectIndex = argv.indexOf("--audit-project");
  const auditProjectValue = auditProjectIndex >= 0 ? argv[auditProjectIndex + 1] : undefined;
  if (auditProjectIndex >= 0 && (!auditProjectValue || auditProjectValue.startsWith("--"))) {
    throw new Error("--audit-project requires a path");
  }
  const stageArgs = argv.filter((_, index) => auditProjectIndex < 0 || index !== auditProjectIndex + 1);
  const stage = (stageArgs.find((a) => !a.startsWith("--")) ?? "M2").toUpperCase();
  if (!/^M[0-7]$/.test(stage)) throw new Error("Invalid milestone");

  const viaT3 = argv.includes("--via-t3");
  const fullAccess = argv.includes("--allow-full-access");
  const repoRoot = path.resolve(import.meta.dirname, "..");
  // CODEX_EXE：仅供受控测试注入替身。注入时不写审计报告——替身的输出不是审计证据。
  const injectedExe = process.env.CODEX_EXE ?? "";
  const isTestDouble = !viaT3 && injectedExe !== "";
  const codexExe = injectedExe || path.join(
    process.env.USERPROFILE ?? "",
    ".codex", "packages", "standalone", "current", "bin", "codex.exe",
  );
  const t3Mjs = "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
  const t3Model = process.env.CROSS_AUDIT_T3_MODEL || "gpt-6.3-astra";
  const auditProjectPath = path.resolve(auditProjectValue ?? "D:\\ASEF-T3");
  const promptFile = path.join(repoRoot, "scripts", "codex-audit-prompt.txt");
  const tmpDir = path.join(process.env.TEMP ?? "", "opencode");
  const resultFile = path.join(tmpDir, `codex-audit-${randomUUID()}.txt`);

  if (viaT3) {
    if (!existsSync(t3Mjs)) {
      console.error(`CROSS-AUDIT FAIL: T3 CLI not found at ${t3Mjs}`);
      process.exit(1);
    }
    console.log(`[1/5] T3 CLI found: ${t3Mjs}`);
    console.log(`[1/5] mode: T3 thread (provider=codex, model=${t3Model}, project=${auditProjectPath})`);
  } else {
    if (!existsSync(codexExe)) {
      console.error(`CROSS-AUDIT FAIL: Codex CLI not found at ${codexExe}`);
      process.exit(1);
    }
    console.log(`[1/5] Codex CLI found: ${codexExe}`);
    console.log(`[1/5] mode: ${fullAccess ? "FULL-ACCESS (explicitly authorized)" : "read-only (default; exec-mode commands likely BLOCKED)"}`);
  }

  const prompt = readFileSync(promptFile, "utf8");
  console.log(`[2/5] Audit prompt loaded (${prompt.length} chars)`);

  const args = viaT3
    ? [t3Mjs, "thread", "start", auditProjectPath, "-", "--provider", "codex", "--model", t3Model, "--wait", "--json"]
    : [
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

  console.log(viaT3 ? "[4/5] Running Codex audit via T3 thread..." : "[4/5] Running codex exec...");
  if (!viaT3) mkdirSync(tmpDir, { recursive: true });
  // A per-run path prevents another concurrent audit from supplying this result.
  // 仅注入的测试替身需要 shell；真实 codex.exe 与 node/t3.mjs 永不走 shell（避免参数拼接）。
  const r = spawnSync(viaT3 ? process.execPath : codexExe, args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 600_000,
    shell: isTestDouble,
    ...(viaT3 ? { input: prompt } : {}), // 消息经 stdin 传入：规避 Windows argv 引号/换行截断（M0-02 适配层事实）
  });
  const spawnError = r.error ? ` error=${(r.error as NodeJS.ErrnoException).code ?? r.error.message}` : "";
  console.log(`[4/5] ${viaT3 ? "t3" : "codex"} exit=${r.status} signal=${r.signal}${spawnError}`);

  // 仅当本次进程 exit 0 才读取结果；进程失败一律不信任结果文件或线程输出。
  const ranOk = r.status === 0;
  const directResultContent = !viaT3 && ranOk && existsSync(resultFile) ? readFileSync(resultFile, "utf8") : "";
  const audit = viaT3
    ? ranOk
      ? parseThreadAudit(r.stdout ?? "")
      : { resultContent: "", verdict: "UNDETERMINED" as const, ratio: null }
    : {
        resultContent: directResultContent,
        ...computeVerdict({ resultContent: directResultContent, ranOk }),
      };
  const { resultContent, verdict, ratio } = audit;

  // ---- 判定门 ----
  console.log(`[5/5] verdict: ${verdict}${ratio ? ` (Codex ${ratio[0]}/${ratio[1]} PASS)` : " (no ratio line)"}`);

  if (isTestDouble) {
    console.log("\nCROSS-AUDIT REPORT: (not written — CODEX_EXE test double; its output is not audit evidence)");
  } else {
    const auditDir = path.join(repoRoot, "reports", "audit");
    mkdirSync(auditDir, { recursive: true });
    const utc = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).stdout?.trim() ?? "?";
    const reportMd = [
      `# 跨 Harness 交叉审计报告（${viaT3 ? "Codex via T3" : "Codex CLI"} · ${stage} 阶段）`,
      "",
      `- 运行时刻: ${utc}`,
      `- 被审计提交: HEAD ${head}`,
      `- 审计 Harness: ${viaT3 ? `Codex via T3（provider=codex，model=${t3Model}，独立视角）` : "Codex v0.178.0（ChatGPT，独立视角）"}`,
      `- 权限模式: ${viaT3 ? `T3 thread（项目 ${auditProjectPath}）` : fullAccess ? "full-access（用户授权 DEV-011a）" : "read-only"}`,
      `- ${viaT3 ? "T3 进程" : "Codex 进程"}: exit=${r.status}${spawnError}`,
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
    if (ranOk && !viaT3) rmSync(resultFile, { force: true });
    console.log(`\nCROSS-AUDIT REPORT: ${reportFile}`);
  }
  console.log(`CROSS-AUDIT RESULT: ${verdict}`);
  process.exit(verdict === "CONSISTENT" ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
