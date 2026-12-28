// R4 通用检查与变异命令执行器（从 A1/A2/B 脚本抽出：命令来自批准计划/配置，不写死场景命令）。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

export interface SuiteCheckSpec {
  checkId: string;
  command: string; // 可执行文件（如 process.execPath 或 node/npm-cli 路径）
  args: string[];  // 参数数组（不经 shell，防注入与引号截断）
  suiteFilePath: string; // 该 check 对应的保护测试文件（用于真实计算 sha256）
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface ExecutedCheckResult {
  checkId: string;
  resultId: string;
  testId: string;
  status: "PASS" | "FAIL" | "NOT_RUN";
  suiteDigest: string;
  candidateSha: string;
  exitCode: number;
  executedCount: number;
  passCount: number;
  failCount: number;
  durationMs: number;
  commandText: string;
  logFile?: string;
}

function sha256Hex(s: string | Buffer): string {
  return createHash("sha256").update(s).digest("hex");
}

export function sha256File(filePath: string): string {
  return "sha256:" + sha256Hex(readFileSync(filePath));
}

export function parseTestCounts(output: string): { pass: number; fail: number; total: number } {
  // 支持 TAP（# pass / # fail）与 Node spec（ℹ pass / ℹ fail），取最后一次汇总值
  const pAll = [...output.matchAll(/(?:^|\r?\n)\s*[#ℹ]\s*pass\s+(\d+)/g)].map((m) => Number(m[1]));
  const fAll = [...output.matchAll(/(?:^|\r?\n)\s*[#ℹ]\s*fail\s+(\d+)/g)].map((m) => Number(m[1]));
  const sAll = [...output.matchAll(/(?:^|\r?\n)\s*[#ℹ]\s*skipped\s+(\d+)/g)].map((m) => Number(m[1]));
  const pass = pAll.length ? pAll[pAll.length - 1]! : 0;
  const fail = fAll.length ? fAll[fAll.length - 1]! : 0;
  const skipped = sAll.length ? sAll[sAll.length - 1]! : 0;
  void skipped;
  return { pass, fail, total: pass + fail };
}

export function runOneCheck(check: SuiteCheckSpec, cwd: string, candidateSha: string, logsDir?: string): ExecutedCheckResult {
  const t0 = Date.now();
  const r = spawnSync(check.command, check.args, {
    cwd, encoding: "utf8", timeout: check.timeoutMs ?? 120000,
    maxBuffer: 32 * 1024 * 1024, windowsHide: true, shell: false,
    env: check.env ? { ...process.env, ...check.env } as NodeJS.ProcessEnv : process.env,
  });
  const durationMs = Date.now() - t0;
  const status = r.status ?? -1;
  const out = (r.stdout || "") + "\n" + (r.stderr || "");
  const counts = parseTestCounts(r.stdout || r.stderr ? (r.stdout || "") + (r.stderr || "") : "");
  void out;
  const suiteDigest = existsSync(check.suiteFilePath) ? sha256File(check.suiteFilePath) : "sha256:missing-file";
  let logFile: string | undefined;
  if (logsDir) {
    mkdirSync(logsDir, { recursive: true });
    logFile = path.join(logsDir, `${check.checkId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.log.txt`);
    writeFileSync(logFile, `$ ${check.command} ${check.args.join(" ")}\nexit=${status} durationMs=${durationMs}\n\n${r.stdout || ""}\n--- STDERR ---\n${r.stderr || ""}`, "utf8");
  }
  const pass = status === 0 && counts.pass > 0 && counts.fail === 0 && suiteDigest !== "sha256:missing-file";
  return {
    checkId: check.checkId,
    resultId: "res-" + sha256Hex(`${check.checkId}|${candidateSha}|${durationMs}|${r.stdout || ""}`).slice(0, 40),
    testId: `${check.checkId}@suite`,
    status: pass ? "PASS" : "FAIL",
    suiteDigest,
    candidateSha,
    exitCode: status,
    executedCount: counts.pass + counts.fail,
    passCount: counts.pass,
    failCount: counts.fail,
    durationMs,
    commandText: `${check.command} ${check.args.join(" ")}`,
    ...(logFile ? { logFile } : {}),
  };
}

export function runChecksOnCandidate(checks: SuiteCheckSpec[], cwd: string, candidateSha: string, logsDir?: string) {
  const results = checks.map((c) => runOneCheck(c, cwd, candidateSha, logsDir));
  const allPassed = results.length > 0 && results.every((r) => r.status === "PASS");
  return { allPassed, results, failedCheckIds: results.filter((r) => r.status !== "PASS").map((r) => r.checkId) };
}

/** 变异验证：对变异副本跑指定套件，只有「基线曾全过 + 变异后 exit!=0 且该套件真实执行了测试并失败」才算抓住。 */
export function verifyMutantsOnSuites(input: {
  baselineResults: ExecutedCheckResult[];
  runMutant: () => ExecutedCheckResult[];
  expectedCaughtCheckId?: string;
}) {
  const baseOk = input.baselineResults.length > 0 && input.baselineResults.every((b) => b.status === "PASS" && b.executedCount > 0);
  const mRes = input.runMutant();
  const failedRes = mRes.filter((r) => r.status === "FAIL" && r.exitCode !== 0);
  const targetFailed = input.expectedCaughtCheckId ? failedRes.some((r) => r.checkId === input.expectedCaughtCheckId) : failedRes.length > 0;
  const caught = baseOk && targetFailed;
  return { caught, baselineAllPass: baseOk, mutantResults: mRes, code: caught ? "MUTANT_CAUGHT_BY_SUITE" : (baseOk ? "MUTANT_SURVIVED_NOT_CAUGHT" : "BASELINE_NOT_GREEN_INVALID_MUTANT_PROOF") };
}
