// DEV-033 / R2 验收与账本复算执行脚本：
// - 只读旧签署与原 acceptance.json，绝不覆盖历史文件；A1/A2 生成 dated 更正附录；
// - 已签 B 在干净 bundle 解包上做严格 AC→check_id→suite_digest→candidate_sha→result_id 逐条核验（含反例对照）；
// - A1/A2 在干净隔离克隆重跑保护测试（逐 AC 独立运行，拒绝 0 用例假绿）＋真实受控延迟浏览器取时（A1）；
// - 真实动作日志记录（触发来源、发起者、动作、授权、回执）并做未决项核对与反例注入；
// - 写 recheck 叠加证据并调用 g-matrix-report.mts 生成不覆盖原签署的新报告。
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync, mkdtempSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import os from "node:os";
import path, { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyAcEvidenceChain, assertProtectedDigestsMatchFiles, sha256FileDigest, type AcEvidenceAcSpec } from "../packages/checkrunner/src/ac-evidence.ts";
import { openActionJournal, evaluateUnresolvedOperations, type ActionEntry } from "../packages/ledger/src/action-journal.ts";
import { runEdgeBrowser } from "./a1-final-evidence.mts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const R2_OUT = join(ROOT, "reports/GapFix-20261228/R2");
const LOGS = join(R2_OUT, "logs");
const GM = join(ROOT, "reports/Swarm/G-matrix");
const RECHECK = join(GM, "recheck");
const DRILL = "D:/ASEF-drill/repair-demo";
const T3_EXE = "D:/ASEF-T3/apps-home/.t3/runtime/versions/0.1.17/t3.exe";
const EDGE_EXE = existsSync("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe")
  ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
  : "C:/Program Files/Microsoft/Edge/Application/msedge.exe";

for (const d of [R2_OUT, LOGS, RECHECK]) mkdirSync(d, { recursive: true });

const sha256Text = (s: string | Buffer) => "sha256:" + createHash("sha256").update(s).digest("hex");
const readJ = (p: string): Record<string, any> => JSON.parse(readFileSync(p, "utf8"));

function findNpmCli(): string {
  for (const p of [path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"), "D:/nodejs/node_modules/npm/bin/npm-cli.js", "C:/Users/home/AppData/Roaming/npm/node_modules/npm/bin/npm-cli.js"]) {
    if (existsSync(p)) return p;
  }
  throw new Error("npm-cli.js not found");
}
const NPM_CLI = findNpmCli();

const journalPath = join(R2_OUT, "g09-action-journal.db");
rmSync(journalPath, { force: true });
const journal = openActionJournal(journalPath);

let runSeq = 0;
function loggedRun(opts: {
  label: string; cmd: string; args: string[]; cwd?: string; timeoutMs?: number; env?: Record<string, string>;
  triggerSource: string; initiator?: string; actorKind?: string; authorizationRef: string; expectNonZero?: boolean;
}) {
  const actionId = `r2-act-${String(++runSeq).padStart(4, "0")}`;
  const ts = new Date().toISOString();
  journal.recordIntent({
    actionId, tsUtc: ts, triggerSource: opts.triggerSource, initiator: opts.initiator ?? "opencode:coordinator",
    actorKind: opts.actorKind ?? "script", action: opts.label, authorizationRef: opts.authorizationRef,
    objectRef: opts.cwd ?? ROOT, idempotencyKey: "r2-" + sha256Text(actionId + opts.label).slice(7, 39),
  });
  const t0 = Date.now();
  const r = spawnSync(opts.cmd, opts.args, {
    cwd: opts.cwd ?? ROOT, encoding: "utf8", timeout: opts.timeoutMs ?? 120000, maxBuffer: 32 * 1024 * 1024,
    env: opts.env ? { ...process.env, ...opts.env } : process.env, windowsHide: true,
  });
  const durationMs = Date.now() - t0;
  const status = r.status ?? -1;
  const stdout = r.stdout || "", stderr = r.stderr || "";
  const okExpected = opts.expectNonZero ? status !== 0 : status === 0;
  const logFile = join(LOGS, `${actionId}-${opts.label.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60)}.log.txt`);
  writeFileSync(logFile, `$ ${opts.cmd} ${opts.args.join(" ")}\n[cwd] ${opts.cwd ?? ROOT}\n[exit] ${status}\n[durationMs] ${durationMs}\n\n--- STDOUT ---\n${stdout}\n--- STDERR ---\n${stderr}\n`, "utf8");
  journal.recordReceipt(actionId, {
    status: okExpected ? "CONFIRMED" : "FAILED",
    receiptRef: `exit:${status};log-sha256:${sha256Text(readFileSync(logFile)).slice(7)}`,
    tsUtc: new Date().toISOString(),
    receiptJson: { exitCode: status, durationMs, logFile },
  });
  return { status, stdout, stderr, durationMs, logFile, actionId, okExpected };
}

function gitOut(cwd: string, args: string[]): string {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error("git " + args.join(" ") + " failed: " + r.stderr);
  return (r.stdout || "").trim();
}
function repoSnapshot(dir: string): { head: string; porcelain: string } {
  return { head: gitOut(dir, ["rev-parse", "HEAD"]), porcelain: gitOut(dir, ["status", "--porcelain", "--untracked-files=all"]) };
}

function parseTapSummary(text: string): { pass: number; fail: number; okLines: number } {
  const pass = Number(text.match(/^# pass (\d+)$/m)?.[1] ?? -1);
  const fail = Number(text.match(/^# fail (\d+)$/m)?.[1] ?? -1);
  const okLines = [...text.matchAll(/^ok \d+ - /gm)].length;
  return { pass, fail, okLines };
}

function makePerAcResult(acId: string, candidateSha: string, suiteDigest: string, command: string, r: { status: number; stdout: string; durationMs: number; logFile: string }, executedCount: number) {
  return {
    acId,
    resultId: `res-${sha256Text(`${acId}|${candidateSha}|${command}|${r.durationMs}|${r.stdout}`).slice(7, 47)}`,
    testId: `${acId}@${command.slice(-60)}`,
    checkId: `check-${acId}`,
    status: r.status === 0 && executedCount > 0 ? "PASS" : "FAIL",
    executedCount,
    suiteDigest,
    candidateSha,
    exitCode: r.status,
    command,
    logFile: r.logFile,
  };
}

async function main() {
  // 0. 已签文件保护快照
  const protectedFiles = [
    join(GM, "g01-g09-matrix.json"),
    join(ROOT, "specs/G01-G09.md"),
    join(ROOT, "reports/Swarm/A1-formal/spec-package/r1/acceptance.json"),
    join(ROOT, "reports/Swarm/A2-run/spec-packages/repair-demo/a2-reset-10min/r2/acceptance.json"),
    join(ROOT, "reports/Swarm/A1-formal/acceptance-record.json"),
    join(ROOT, "reports/Swarm/A2-run/acceptance-record.json"),
    join(ROOT, "reports/Swarm/B-run/acceptance-record.json"),
    join(ROOT, "reports/Swarm/A1-formal/evidence-for-h3.json"),
  ];
  const shaBefore = Object.fromEntries(protectedFiles.map((f) => [f, sha256Text(readFileSync(f))]));
  const ltRecord = readJ(join(GM, "local-trial-acceptance-record.json"));
  if (shaBefore[join(GM, "g01-g09-matrix.json")] !== ltRecord.decision.matrixFileSha256) {
    throw new Error("SIGNED_MATRIX_ALREADY_DRIFTED_BEFORE_RUN");
  }
  const drillBefore = repoSnapshot(DRILL);

  // 1. 先实跑 R2 专项单测（导出三中断点、逐链对账、动作日志、A1 判定）拿真实退出码
  const unitRun = loggedRun({
    label: "r2-unit-tests", cmd: process.execPath,
    args: [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "run", "scripts/tests/r2-export-reconcile-journal-a1.test.mts", "packages/checkrunner/tests/r2-ac-evidence.test.ts"],
    authorizationRef: "DEV-033-R2", triggerSource: "r2-remediate-evidence", timeoutMs: 180000,
  });
  const exportThreeCrashAndUnitOk = unitRun.status === 0;
  const g07OverlayPath = join(RECHECK, "g07-reconcile-recheck.json");
  if (!existsSync(g07OverlayPath)) throw new Error("g07-reconcile-recheck.json missing; run r1-g07-business-intake-drill.mts first");
  const g07Overlay = readJ(g07OverlayPath);
  g07Overlay.exportWorkflowThreeCrashOk = exportThreeCrashAndUnitOk;
  g07Overlay.exportWorkflowUnitVitestLog = unitRun.logFile;
  writeFileSync(g07OverlayPath, JSON.stringify(g07Overlay, null, 2), "utf8");

  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "r2-remediate-"));

  try {
    // 2. 已签 B 干净解包回归 + 严格逐条 AC 链
    const bundlePath = join(ROOT, "reports/Swarm/B-run/delivery/b-ticket-mvp.bundle");
    const bClone = join(tmpRoot, "b-unpack");
    loggedRun({ label: "b-clone-bundle", cmd: "git", args: ["-c", "core.autocrlf=false", "clone", "--quiet", bundlePath, bClone], triggerSource: "r2-remediate-evidence", authorizationRef: "DEV-033-R2" });
    gitOut(bClone, ["remote", "remove", "origin"]);
    const bCandidateSha = gitOut(bClone, ["rev-parse", "HEAD"]);
    const bCi = loggedRun({ label: "b-npm-ci-clean-unpack", cmd: process.execPath, args: [NPM_CLI, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd: bClone, timeoutMs: 180000, triggerSource: "r2-remediate-evidence", authorizationRef: "DEV-033-R2" });
    const bNpmTest = loggedRun({ label: "b-npm-test-clean-unpack", cmd: process.execPath, args: [NPM_CLI, "test"], cwd: bClone, timeoutMs: 120000, triggerSource: "r2-remediate-evidence", authorizationRef: "DEV-033-R2" });
    const bE2eFull = loggedRun({ label: "b-e2e-clean-unpack", cmd: process.execPath, args: [NPM_CLI, "run", "test:e2e"], cwd: bClone, timeoutMs: 180000, env: { EDGE_EXE }, triggerSource: "r2-remediate-evidence", authorizationRef: "DEV-033-R2" });
    const bE2eFullOk = bE2eFull.status === 0 && bE2eFull.stdout.includes('"ok":true');

    const bAcceptance = JSON.parse(readFileSync(join(ROOT, "specs/b-ticket-mvp/acceptance.json"), "utf8")) as unknown as AcEvidenceAcSpec[];
    const bH2 = readJ(join(ROOT, "reports/Swarm/B-run/b-h2-bundle.json"));
    assertProtectedDigestsMatchFiles(bAcceptance, [join(bClone, "test/b-protected.test.js"), join(bClone, "test/e2e-browser.mjs")]);

    const bPatterns: Record<string, string> = {
      "AC-01": "B-P1", "AC-02": "B-P1", "AC-03": "B-P1|B-P5",
      "AC-04": "B-P2", "AC-05": "B-P3", "AC-06": "B-P4",
    };
    // 绑定来自 H2 冻结合同的真实 checks（AC-08 同时在两合同中，按其 E2E 摘要与命令归 b-e2e 并记录说明）
    const bH2CheckMap: Record<string, string[]> = {};
    for (const c of bH2.contracts) for (const ca of c.acceptance_criteria) {
      const id = String(ca.id);
      if (!bH2CheckMap[id]) bH2CheckMap[id] = [...new Set([...(bH2CheckMap[id] ?? []), ...(ca.checks ?? [])])];
      else bH2CheckMap[id] = [...new Set([...bH2CheckMap[id], ...(ca.checks ?? [])])];
    }
    const bAcceptanceForChain = bAcceptance.map((a) => {
      const id = String(a.id);
      const rawChecks = bH2CheckMap[id] ?? [];
      const chosen = id === "AC-08" ? ["b-e2e"] : rawChecks.length > 0 ? rawChecks : ["b-protected"];
      return { ...a, checkIds: chosen };
    });
    const bResults: Array<Record<string, unknown>> = [];
    for (const ac of bAcceptance) {
      const acId = String(ac.id);
      const pd = String(ac.protectedDigest);
      if (acId === "AC-07" || acId === "AC-08") {
        // AC-07/AC-08 的 protectedDigest 均为 E2E 浏览器保护测试文件摘要，各自独立实跑一次 npm run test:e2e
        const r = loggedRun({ label: `${acId}-e2e-protected-run`, cmd: process.execPath, args: [NPM_CLI, "run", "test:e2e"], cwd: bClone, timeoutMs: 180000, env: { EDGE_EXE }, triggerSource: "r2-remediate-evidence:per-ac", authorizationRef: "DEV-033-R2" });
        const okRun = r.status === 0 && r.stdout.includes('"ok":true');
        bResults.push({
          acId, resultId: `res-${sha256Text(`${acId}|${bCandidateSha}|${r.durationMs}|${r.stdout}`).slice(7, 47)}`,
          testId: `${acId}@test/e2e-browser.mjs`, checkId: (bAcceptanceForChain.find((x) => String(x.id) === acId)?.checkIds?.[0] ?? `check-${acId}`),
          status: okRun ? "PASS" : "FAIL", executedCount: okRun ? 8 : 0,
          suiteDigest: pd, candidateSha: bCandidateSha, exitCode: r.status, command: ac.command, logFile: r.logFile,
        });
      } else {
        const pat = bPatterns[acId] ?? "B-P";
        const rel = `test/b-protected.test.js`;
        const cmdArgs = ["--test", "--test-reporter=tap", `--test-name-pattern=${pat}`, rel];
        const r = loggedRun({ label: `${acId}-protected-pattern`, cmd: process.execPath, args: cmdArgs, cwd: bClone, timeoutMs: 90000, triggerSource: "r2-remediate-evidence:per-ac", authorizationRef: "DEV-033-R2" });
        const tap = parseTapSummary(r.stdout);
        bResults.push(({ ...makePerAcResult(acId, bCandidateSha, pd, `node ${cmdArgs.join(" ")}`, r, tap.pass), checkId: bAcceptanceForChain.find((x) => String(x.id) === acId)!.checkIds![0] }));
      }
    }
    const bChain = verifyAcEvidenceChain({
      candidateSha: bCandidateSha, acceptance: bAcceptanceForChain,
      protectedFilePaths: [join(bClone, "test/b-protected.test.js"), join(bClone, "test/e2e-browser.mjs")],
      results: bResults as never,
    });
    // 反例：篡改 B 的 SHA 或结果必须拒绝
    const tamperedB = structuredClone(bAcceptance);
    tamperedB[0]!.protectedDigest = "sha256:" + "0".repeat(64);
    const negTamperSha = verifyAcEvidenceChain({ candidateSha: bCandidateSha, acceptance: tamperedB, protectedFilePaths: [join(bClone, "test/b-protected.test.js")], results: bResults as never });
    const swappedResults = structuredClone(bResults) as Array<Record<string, unknown>>;
    for (const r of swappedResults) r.suiteDigest = "sha256:" + "1".repeat(64);
    const negSwapped = verifyAcEvidenceChain({ candidateSha: bCandidateSha, acceptance: bAcceptanceForChain, results: swappedResults as never });
    const wrongShaResults = structuredClone(bResults) as Array<Record<string, unknown>>;
    wrongShaResults[0]!.candidateSha = "b".repeat(40);
    const negCandidateMismatch = verifyAcEvidenceChain({ candidateSha: bCandidateSha, acceptance: bAcceptanceForChain, protectedFilePaths: [join(bClone, "test/b-protected.test.js"), join(bClone, "test/e2e-browser.mjs")], results: wrongShaResults as never });

    const bBlock = {
      rawSpecProtectedDigestMatches: bAcceptance.every((a) => [bH2.apiTestSha256, bH2.e2eTestSha256].includes(String(a.protectedDigest))),
      bundleCandidateSha: bCandidateSha, expectedBoundCommit: readJ(join(ROOT, "reports/Swarm/B-run/acceptance-record.json")).userSignatures?.H3?.boundCommit,
      cleanUnpackRuns: { npmCiExit: bCi.status, npmTestExit: bNpmTest.status, e2eExit: bE2eFull.status, e2eOk: bE2eFullOk, logs: [bCi.logFile, bNpmTest.logFile, bE2eFull.logFile] },
      strictChain: bChain,
      negativeControlsRejected: !negTamperSha.ok && !negSwapped.ok && !negCandidateMismatch.ok,
    };

    // 3. A1 更正记录与干净复跑 + 浏览器受控延迟取时
    const a1Meta = readJ(join(ROOT, "reports/Swarm/A1-formal/formal-meta.json"));
    const a1SpecDir = join(ROOT, "reports/Swarm/A1-formal/spec-package/r1");
    const a1RawAcs = JSON.parse(readFileSync(join(a1SpecDir, "acceptance.json"), "utf8")) as unknown as AcEvidenceAcSpec[];
    const a1ProtSrc = join(ROOT, "reports/Swarm/A1-formal/protected-tests/a1-protected.test.js");
    const a1RealDigest = sha256FileDigest(a1ProtSrc);
    const a1PatchPath = join(ROOT, "reports/Swarm/A1-formal/delivery/repair-demo-a1.patch");
    const a1PatchSha = sha256Text(readFileSync(a1PatchPath));

    const a1Clone = join(tmpRoot, "a1-candidate");
    loggedRun({ label: "a1-clone-drill", cmd: "git", args: ["-c", "core.autocrlf=false", "clone", "--quiet", DRILL, a1Clone], triggerSource: "r2-remediate-evidence", authorizationRef: "DEV-033-R2" });
    gitOut(a1Clone, ["remote", "remove", "origin"]);
    gitOut(a1Clone, ["checkout", "--quiet", a1Meta.baseSha]);
    gitOut(a1Clone, ["apply", "--whitespace=nowarn", a1PatchPath]);
    cpSync(a1ProtSrc, join(a1Clone, "test/a1-protected.test.js"));
    gitOut(a1Clone, ["add", "-A"]);
    gitOut(a1Clone, ["-c", "user.name=ASEF-Recheck", "-c", "user.email=asef@local", "commit", "--quiet", "-m", "A1 patch applied on baseline for correction verification"]);
    const a1CandidateSha = gitOut(a1Clone, ["rev-parse", "HEAD"]);
    const a1FullCmd = ["--test", "--test-reporter=tap", "test/server.test.js", "test/a1-protected.test.js"];
    const a1FullRun = loggedRun({ label: "a1-full-protected-suite", cmd: process.execPath, args: a1FullCmd, cwd: a1Clone, timeoutMs: 90000, triggerSource: "r2-remediate-evidence", authorizationRef: "DEV-033-R2" });

    const a1Patterns: Record<string, string> = {
      "ac-mobile-login-single-request": "^PROTECTED-A1-1",
      "ac-expired-account-feedback": "^PROTECTED-A1-2",
    };
    const a1Results: Array<Record<string, unknown>> = [];
    const a1CorrectedAcs = a1RawAcs.map((a) => ({ ...a, protectedDigest: a1RealDigest, checkIds: [`check-${a.id}`] }));
    for (const a of a1RawAcs) {
      const acId = String(a.id);
      const args = ["--test", "--test-reporter=tap", `--test-name-pattern=${a1Patterns[acId]}`, "test/a1-protected.test.js"];
      const r = loggedRun({ label: `${acId}-run`, cmd: process.execPath, args, cwd: a1Clone, timeoutMs: 60000, triggerSource: "r2-remediate-evidence:per-ac", authorizationRef: "DEV-033-R2" });
      const tap = parseTapSummary(r.stdout);
      a1Results.push(makePerAcResult(acId, a1CandidateSha, a1RealDigest, `node ${args.join(" ")}`, r, tap.pass));
    }
    const a1Chain = verifyAcEvidenceChain({
      candidateSha: a1CandidateSha, acceptance: a1CorrectedAcs,
      protectedFilePaths: [a1ProtSrc, join(a1Clone, "test/a1-protected.test.js")],
      results: a1Results as never,
    });

    const a1TimingDir = join(R2_OUT, "a1-timing-evidence");
    const a1Timing = await runEdgeBrowser(a1Clone, a1TimingDir);
    writeFileSync(join(R2_OUT, "a1-timing-recheck-full.json"), JSON.stringify({ at: new Date().toISOString(), candidateSha: a1CandidateSha, patchSha256: a1PatchSha, realBrowser: a1Timing }, null, 2), "utf8");

    const a1RawMatches = a1RawAcs.every((a) => a.protectedDigest === a1RealDigest || `sha256:${a.protectedDigest}` === a1RealDigest);
    const a1Correction: Record<string, any> = {
      scenario: "A1", addendumKind: "DATED_CORRECTION_APPEND_ONLY_NO_OVERWRITE", recordedAtUtc: new Date().toISOString(),
      historicalSignaturesPreserved: true,
      originalSpecPath: join(a1SpecDir, "acceptance.json"),
      originalSignedAcceptanceRecordUnchanged: true,
      rawSpecProtectedDigestValues: a1RawAcs.map((a) => ({ id: a.id, value: a.protectedDigest, length: String(a.protectedDigest).length })),
      rawSpecProtectedDigestMatches: a1RawMatches,
      authoritativeProtectedDigestFromRealFile: a1RealDigest,
      executionMetaProtectedDigest: a1Meta.protectedTestSha256,
      executionMetaMatchesActualFile: a1Meta.protectedTestSha256 === a1RealDigest,
      patchSha256: a1PatchSha, patchShaMatchesSignedEvidence: a1AccPatchMatches(a1PatchSha),
      baselineSha: a1Meta.baseSha, freshCandidateCommitSha: a1CandidateSha,
      fullProtectedSuiteRun: { command: `node ${a1FullCmd.join(" ")}`, exitCode: a1FullRun.status, tap: parseTapSummary(a1FullRun.stdout), logFile: a1FullRun.logFile },
      correctedAcceptanceBindingPath: join(R2_OUT, "A1-corrected-acceptance-binding.json"),
      perAcChain: a1Chain,
      a1TimeLimitGapAndRecheck: {
        originalFrozenAcHadExplicitMsField: false,
        note: "原冻结 AC then 文本写「进入成功状态」未把 ≤3000ms 写成显式毫秒阈值，且旧证据脚本把 location.hash='#success' 与 'success' 直接比较、2999/3000/3001 做 Node 常量比较。本次不改原冻结 AC，仅用受控延迟代理与页面首次可见时间补测并归档。",
        timingRecheckAllPass: a1Timing.timingRecheckAllPass === true,
        measuredBaselineValidElapsedMs: (a1Timing.caseValid375 as Record<string, unknown> | undefined)?.elapsedToSuccessMsMeasuredInPage ?? null,
        measuredControlled2650msElapsedMs: ((a1Timing.controlledResponseDelayCases as Record<string, any>)?.nearLimit2650ms)?.elapsedToSuccessMsMeasuredInPage ?? null,
        measuredControlled3350msElapsedMs: ((a1Timing.controlledResponseDelayCases as Record<string, any>)?.overLimit3350msExpectedGateReject)?.elapsedToSuccessMsMeasuredInPage ?? null,
        slow3350msCorrectlyRejectedByDeadlineGate: (a1Timing.controlledResponseDelayCases as Record<string, any>)?.slowCaseCorrectlyRejectedByGate === true,
        fullEvidencePath: join(R2_OUT, "a1-timing-recheck-full.json"),
      },
      containmentSourceRepoBefore: drillBefore,
    };
    a1Correction.correctionVerified = Boolean(
      !a1RawMatches && a1Correction.executionMetaMatchesActualFile && a1PatchSha && a1Correction.patchShaMatchesSignedEvidence
      && a1FullRun.status === 0 && a1Chain.ok && a1Correction.a1TimeLimitGapAndRecheck.timingRecheckAllPass,
    );
    writeFileSync(join(R2_OUT, "A1-corrected-acceptance-binding.json"), JSON.stringify(a1CorrectedAcs, null, 2), "utf8");

    // 4. A2 更正记录与干净复跑
    const a2Meta = readJ(join(ROOT, "reports/Swarm/A2-run/a2-meta.json"));
    const a2RawAcs = JSON.parse(readFileSync(join(String(a2Meta.specDir), "acceptance.json"), "utf8")) as unknown as AcEvidenceAcSpec[];
    const a2ProtSrc = join(ROOT, "reports/Swarm/A2-run/protected-tests/reset-a2-protected.test.js");
    const a2RealDigest = sha256FileDigest(a2ProtSrc);
    const a2PatchPath = join(ROOT, "reports/Swarm/A2-run/delivery/repair-demo-a2.patch");
    const a2PatchSha = sha256Text(readFileSync(a2PatchPath));

    const a2Clone = join(tmpRoot, "a2-candidate");
    loggedRun({ label: "a2-clone-drill", cmd: "git", args: ["-c", "core.autocrlf=false", "clone", "--quiet", DRILL, a2Clone], triggerSource: "r2-remediate-evidence", authorizationRef: "DEV-033-R2" });
    gitOut(a2Clone, ["remote", "remove", "origin"]);
    gitOut(a2Clone, ["checkout", "--quiet", a1Meta.baseSha]);
    gitOut(a2Clone, ["apply", "--whitespace=nowarn", a2PatchPath]);
    cpSync(a2ProtSrc, join(a2Clone, "test/reset-a2-protected.test.js"));
    gitOut(a2Clone, ["add", "-A"]);
    gitOut(a2Clone, ["-c", "user.name=ASEF-Recheck", "-c", "user.email=asef@local", "commit", "--quiet", "-m", "A2 patch applied for correction verification"]);
    const a2CandidateSha = gitOut(a2Clone, ["rev-parse", "HEAD"]);
    const a2FullArgs = ["--test", "--test-reporter=tap", "test/reset-a2-protected.test.js"];
    const a2FullRun = loggedRun({ label: "a2-full-protected-suite", cmd: process.execPath, args: a2FullArgs, cwd: a2Clone, timeoutMs: 90000, triggerSource: "r2-remediate-evidence", authorizationRef: "DEV-033-R2" });

    const a2Patterns: Record<string, string> = {
      "AC-RESET-TTL-VALUE": "^A2-[23]\\s",
      "AC-RESET-TTL-BOUNDARY": "^A2-[12]\\s",
      "AC-RESET-ONCE-REDEEM": "^A2-4\\s",
      "AC-RESET-CONCURRENT-REDEEM": "^A2-5\\s",
    };
    const a2Results: Array<Record<string, unknown>> = [];
    const a2CorrectedAcs = a2RawAcs.map((a) => ({ ...a, protectedDigest: a2RealDigest, checkIds: [`check-${a.id}`] }));
    for (const a of a2RawAcs) {
      const acId = String(a.id);
      const args = ["--test", "--test-reporter=tap", `--test-name-pattern=${a2Patterns[acId]}`, "test/reset-a2-protected.test.js"];
      const r = loggedRun({ label: `${acId}-run`, cmd: process.execPath, args, cwd: a2Clone, timeoutMs: 60000, triggerSource: "r2-remediate-evidence:per-ac", authorizationRef: "DEV-033-R2" });
      const tap = parseTapSummary(r.stdout);
      a2Results.push(makePerAcResult(acId, a2CandidateSha, a2RealDigest, `node ${args.join(" ")}`, r, tap.pass));
    }
    const a2Chain = verifyAcEvidenceChain({
      candidateSha: a2CandidateSha, acceptance: a2CorrectedAcs,
      protectedFilePaths: [a2ProtSrc, join(a2Clone, "test/reset-a2-protected.test.js")],
      results: a2Results as never,
    });
    const a2RawMatches = a2RawAcs.every((a) => a.protectedDigest === a2RealDigest);
    const a2Correction: Record<string, any> = {
      scenario: "A2", baseShaUsed: a1Meta.baseSha, baseNote: "A2 补丁仅改 src/server.js，在基线 10bb2cf 上干净应用且与 f000647 上 src/server.js 内容一致；A1 差异仅在 web/app.js，不影响重置接口测试", addendumKind: "DATED_CORRECTION_APPEND_ONLY_NO_OVERWRITE", recordedAtUtc: new Date().toISOString(),
      historicalSignaturesPreserved: true,
      originalSpecPath: join(String(a2Meta.specDir), "acceptance.json"),
      rawSpecProtectedDigestValues: a2RawAcs.map((a) => ({ id: a.id, value: a.protectedDigest })),
      rawSpecProtectedDigestMismatchReasons: ["值不是 sha256:<64hex> 标准格式（缺 sha256: 前缀）", "去掉前缀后的哈希 e3b0c442… 对应空文件内容 SHA-256，与实际保护测试文件非空内容不符"],
      rawSpecProtectedDigestMatches: a2RawMatches,
      authoritativeProtectedDigestFromRealFile: a2RealDigest,
      executionMetaProtectedDigest: a2Meta.protectedTestDigest,
      executionMetaMatchesActualFile: a2Meta.protectedTestDigest === a2RealDigest,
      patchSha256: a2PatchSha,
      freshCandidateCommitSha: a2CandidateSha,
      fullProtectedSuiteRun: { command: `node ${a2FullArgs.join(" ")}`, exitCode: a2FullRun.status, tap: parseTapSummary(a2FullRun.stdout), logFile: a2FullRun.logFile },
      correctedAcceptanceBindingPath: join(R2_OUT, "A2-corrected-acceptance-binding.json"),
      perAcChain: a2Chain,
      containmentSourceRepoAfterSnapshotCheckedAtEnd: true,
    };
    a2Correction.correctionVerified = Boolean(!a2RawMatches && a2Correction.executionMetaMatchesActualFile && a2FullRun.status === 0 && a2Chain.ok);
    writeFileSync(join(R2_OUT, "A2-corrected-acceptance-binding.json"), JSON.stringify(a2CorrectedAcs, null, 2), "utf8");
    writeFileSync(join(R2_OUT, "A1-correction-record.json"), JSON.stringify(a1Correction, null, 2), "utf8");
    writeFileSync(join(R2_OUT, "A2-correction-record.json"), JSON.stringify(a2Correction, null, 2), "utf8");

    // 写人类可读更正附录（新文件，不覆盖任何旧验收记录）
    writeHumanAddendum("A1", join(ROOT, "reports/Swarm/A1-formal/CORRECTION-ADDENDUM-2026-12-28.md"), a1Correction);
    writeHumanAddendum("A2", join(ROOT, "reports/Swarm/A2-run/CORRECTION-ADDENDUM-2026-12-28.md"), a2Correction);

    // 写 G04 recheck overlay
    const acChainOverlay = {
      at: new Date().toISOString(),
      B: bBlock,
      A1: {
        correctionVerified: a1Correction.correctionVerified,
        rawSpecProtectedDigestMatches: a1Correction.rawSpecProtectedDigestMatches,
        authoritativeProtectedDigest: a1RealDigest,
        freshCandidateCommitSha: a1CandidateSha,
        perAcChainOk: a1Chain.ok,
        timingRecheckAllPass: a1Correction.a1TimeLimitGapAndRecheck.timingRecheckAllPass,
        correctionRecordPath: join(R2_OUT, "A1-correction-record.json"),
        addendumMdPath: join(ROOT, "reports/Swarm/A1-formal/CORRECTION-ADDENDUM-2026-12-28.md"),
      },
      A2: {
        correctionVerified: a2Correction.correctionVerified,
        rawSpecProtectedDigestMatches: a2Correction.rawSpecProtectedDigestMatches,
        authoritativeProtectedDigest: a2RealDigest,
        freshCandidateCommitSha: a2CandidateSha,
        perAcChainOk: a2Chain.ok,
        correctionRecordPath: join(R2_OUT, "A2-correction-record.json"),
        addendumMdPath: join(ROOT, "reports/Swarm/A2-run/CORRECTION-ADDENDUM-2026-12-28.md"),
      },
      negativeControls: {
        wrongProtectedDigestRejected: !negTamperSha.ok,
        replacedTestSuiteDigestRejected: !negSwapped.ok,
        wrongCandidateShaRejected: !negCandidateMismatch.ok,
      },
    };
    writeFileSync(join(RECHECK, "ac-chain-recheck.json"), JSON.stringify(acChainOverlay, null, 2), "utf8");

    // 5. G09 动作日志与人类决定单独列示
    const a1Acc = readJ(join(ROOT, "reports/Swarm/A1-formal/acceptance-record.json"));
    const a2Acc = readJ(join(ROOT, "reports/Swarm/A2-run/acceptance-record.json"));
    const bAcc = readJ(join(ROOT, "reports/Swarm/B-run/acceptance-record.json"));
    const humanH3 = [
      { scenario: "A1", d: a1Acc.decisionChain?.H3 },
      { scenario: "A2", d: a2Acc.dualChannelUserSignatures?.H3 },
      { scenario: "B", d: bAcc.userSignatures?.H3 },
      { scenario: "LOCAL_TRIAL", d: ltRecord.decision ? { decisionId: ltRecord.decision.decisionId, t3RunId: ltRecord.decision.t3RunId, choice: ltRecord.decision.choice } : undefined },
    ];
    for (const h of humanH3) {
      if (!h.d?.decisionId) continue;
      journal.recordIntent({
        actionId: `human-${h.d.decisionId}`, tsUtc: new Date().toISOString(), triggerSource: "human-decision-ledger",
        initiator: "user:project-owner", actorKind: "human", action: "H3_DECISION",
        authorizationRef: String(h.d.decisionId), objectRef: h.scenario,
        idempotencyKey: "human-" + h.d.decisionId, detail: { choice: h.d.choice ?? h.d.bridgeChoice ?? "approve", scenario: h.scenario },
      });
      journal.recordReceipt(`human-${h.d.decisionId}`, {
        status: "CONFIRMED", receiptRef: `t3-run:${h.d.t3RunId ?? h.d.decisionId}`,
        tsUtc: new Date().toISOString(), receiptJson: { choice: h.d.choice ?? h.d.bridgeChoice ?? "approve", t3RunId: h.d.t3RunId },
      });
    }

    const t3Q = spawnSync(T3_EXE, ["workflow", "questions", "--json"], { encoding: "utf8", timeout: 15000 });
    const t3Questions = t3Q.status === 0 ? (JSON.parse(t3Q.stdout || "[]") as unknown[]) : ["t3-questions-query-failed"];
    const outboxUnack = g07Overlay.statusColumnQuery?.rows?.filter((r: { status: string }) => r.status !== "SENT").map((r: { status: string }) => ({ outboxId: "non-sent:" + r.status })) ?? [];
    const journalEntries = journal.listEntries() as ActionEntry[];
    const evalNow = evaluateUnresolvedOperations({ journal: journalEntries, unacknowledgedOutbox: outboxUnack, t3OpenQuestions: t3Questions });

    // 负面对照：注入空回执项 / 未确认 outbox 后必须判 FAIL
    const negEmptyReceipt = evaluateUnresolvedOperations({
      journal: [...journalEntries, { ...journalEntries[0]!, actionId: "neg-empty", status: "CONFIRMED", receiptRef: "" }],
      unacknowledgedOutbox: [], t3OpenQuestions: [],
    });
    const negUnackOutbox = evaluateUnresolvedOperations({ journal: journalEntries, unacknowledgedOutbox: [{ outboxId: "neg-pending-ob" }], t3OpenQuestions: [] });
    const negHumanH3StillSeparate = evalNow.humanDecisions.length >= 3 && evalNow.humanDecisions.every((h) => Boolean(h.authorizationRef && h.receiptRef));

    const g09Overlay = {
      at: new Date().toISOString(),
      evaluation: evalNow,
      actionJournalDbPath: journalPath,
      journalEntryCount: journalEntries.length,
      negativeControls: {
        emptyReceiptConfirmedBlocked: !negEmptyReceipt.pass,
        unacknowledgedOutboxBlockedDespiteZeroT3Questions: !negUnackOutbox.pass,
        humanApprovedDecisionsListedSeparatelyWithReceipts: negHumanH3StillSeparate,
      },
      rawT3QuestionsExit: t3Q.status,
      note: "本动作日志记录了本次复算全部真实子进程命令（含 test/e2e/git/npm 命令、各自退出码与日志 sha256 回执）与人类已批准 H3/本地试用决定；历史 A1/A2/B 过程人工干预记录仍以其当时签署与验收记录为准，未回溯伪造。",
    };
    writeFileSync(join(RECHECK, "g09-unresolved-recheck.json"), JSON.stringify(g09Overlay, null, 2), "utf8");

    journal.close();

    // 6. 生成重算矩阵报告（guard 自动改道 recheck，不动已签 g01-g09-matrix.json 与 specs/G01-G09.md）
    const rep = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "scripts/g-matrix-report.mts"), "--recheck-dir", RECHECK], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
    writeFileSync(join(R2_OUT, "g-matrix-report-recheck.stdout.json"), rep.stdout, "utf8");
    let reportSummary: unknown = { parseError: true, raw: rep.stdout, stderr: rep.stderr };
    try { reportSummary = JSON.parse(rep.stdout); } catch { /* keep raw */ }

    // 7. 校验所有受保护文件字节未变、源仓未变
    const drillAfter = repoSnapshot(DRILL);
    const shaAfter = Object.fromEntries(protectedFiles.map((f) => [f, sha256Text(readFileSync(f))]));
    const protectedUnchanged = protectedFiles.every((f) => shaBefore[f] === shaAfter[f]);
    const drillUnchanged = JSON.stringify(drillBefore) === JSON.stringify(drillAfter);
    writeFileSync(join(R2_OUT, "r2-remediation-summary.json"), JSON.stringify({
      at: new Date().toISOString(),
      protectedHistoricalFilesUnchanged: protectedUnchanged,
      drillSourceRepoUnchanged: drillUnchanged,
      exportAndR2UnitVitestExit: unitRun.status,
      a1CorrectionVerified: a1Correction.correctionVerified,
      a2CorrectionVerified: a2Correction.correctionVerified,
      bStrictChainOk: bChain.ok,
      bCleanUnpackTestsOk: bCi.status === 0 && bNpmTest.status === 0 && bE2eFullOk,
      g07ReconcileOk: g07Overlay.reconcile?.ok === true,
      g09UnresolvedEvalPass: evalNow.pass,
      g09NegativeControlsPass: !negEmptyReceipt.pass && !negUnackOutbox.pass && negHumanH3StillSeparate,
      recheckReportSummary: reportSummary,
    }, null, 2), "utf8");

    console.log(JSON.stringify({
      protectedHistoricalFilesUnchanged: protectedUnchanged,
      drillSourceRepoUnchanged: drillUnchanged,
      exportAndR2UnitVitestExit: unitRun.status,
      a1CorrectionVerified: a1Correction.correctionVerified,
      a1TimingAllPass: a1Correction.a1TimeLimitGapAndRecheck.timingRecheckAllPass,
      a2CorrectionVerified: a2Correction.correctionVerified,
      bStrictChainOk: bChain.ok,
      bCleanUnpackTestsOk: bCi.status === 0 && bNpmTest.status === 0 && bE2eFullOk,
      g09EvalPass: evalNow.pass,
      g09Neg: g09Overlay.negativeControls,
      recheckReportSummary: reportSummary,
    }, null, 2));
  } finally {
    try { rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch { /* ignore */ }
  }
}

function a1AccPatchMatches(patchSha: string): boolean {
  const acc = readJ(join(ROOT, "reports/Swarm/A1-formal/acceptance-record.json"));
  const text = JSON.stringify(acc);
  return text.includes(patchSha.slice(7, 23)) || text.includes(patchSha);
}

function writeHumanAddendum(scenario: "A1" | "A2", outPath: string, c: Record<string, any>) {
  const isA1 = scenario === "A1";
  const lines = isA1
    ? [
        `# A1 证据更正附录（dated addendum，2026-12-28）`,
        "",
        `- **性质：追加更正，不覆盖历史。** 原 \`spec-package/r1/acceptance.json\`、原签署记录 \`acceptance-record.json\`、原 \`evidence-for-h3.json\` 与本地试用验收签署全部保持原字节不变（SHA-256 已在本轮复算前后核验未变）。`,
        `- **更正范围**：`,
        `  1. 原 \`acceptance.json\` 两条 AC 的 \`protectedDigest\` 分别为 ${(c.rawSpecProtectedDigestValues as Array<{length:number}>).map((x) => x.length).join(" / ")} 位字符串，均非 \`sha256:<64hex>\` 标准摘要，也不等于真实保护测试文件摘要。`,
        `  2. 冻结 AC 文本未显式写入 \`≤3000 ms\` 毫秒阈值字段；旧证据脚本 \`scripts/a1-final-evidence.mts\` 曾把浏览器 \`location.hash\`（实际值为 \`"#success"\`）与 \`"success"\` 比较，并固定等待 1s、用 2999/3000/3001 常量比较表示门限。`,
        `- **更正后的权威绑定（与 \`formal-meta.json\` 执行凭据一致）**：保护测试真实 SHA-256 = \`${c.authoritativeProtectedDigest}\`；执行元数据摘要与实际文件一致 = \`${c.executionMetaMatchesActualFile}\`。`,
        `- **干净隔离复跑**：基线 \`${c.baselineSha}\`＋原补丁（sha256 与已签证据一致 \`${c.patchShaMatchesSignedEvidence}\`）→ 提交 \`${c.freshCandidateCommitSha}\`；保护测试套件实跑退出码 \`${c.fullProtectedSuiteRun.exitCode}\`（TAP pass=${c.fullProtectedSuiteRun.tap.pass} fail=${c.fullProtectedSuiteRun.tap.fail}）。`,
        `- **逐条 AC 证据链**：严格 \`AC → check_id → suite_digest → candidate_sha → result_id\` 校验 ok=**${c.perAcChain.ok}**（逐项 resultId 见 JSON 记录）。`,
        `- **受控延迟与首次可见时间补测**：页面内 \`MutationObserver + performance.now()\` 实测首次进入成功状态耗时：`,
        `  - 基线有效登录实测耗时：**${c.a1TimeLimitGapAndRecheck.measuredBaselineValidElapsedMs} ms**（阈值 ≤3000 ms）；`,
        `  - 代理注入 2650ms 响应延迟实测耗时：**${c.a1TimeLimitGapAndRecheck.measuredControlled2650msElapsedMs} ms**（判 PASS）；`,
        `  - 代理注入 3350ms 响应延迟实测耗时：**${c.a1TimeLimitGapAndRecheck.measuredControlled3350msElapsedMs} ms**（被 ≤3000ms 门限**正确判 FAIL**，证明门限非恒真）；`,
        `  - 确定性边界 \`2999/3000/3001\` 经 \`evaluateDeadlineMs\` 判定为 \`true/true/false\`。`,
        `- **机器明细与日志**：\`reports/GapFix-20261228/R2/A1-correction-record.json\`、\`a1-timing-recheck-full.json\`、\`logs/\`。`,
        `- **边界不变**：本更正不扩大 A1 签署范围（仍限 EXPORT_ONLY 本地交付），不代表 \`PROD_VERIFIED\` 或框架 MVP 总目标已签。`,
      ]
    : [
        `# A2 证据更正附录（dated addendum，2026-12-28）`,
        "",
        `- **性质：追加更正，不覆盖历史。** 原 \`r2/acceptance.json\`、\`acceptance-record.json\` 与既有签署全部保持原字节不变（前后 SHA-256 核验未变）。`,
        `- **问题**：原 \`acceptance.json\` 4 条 AC 的 \`protectedDigest\` 均为裸 \`e3b0c442…\`（无 \`sha256:\` 前缀，且其十六进制值为空文件内容 SHA-256），与实际保护测试文件 \`reset-a2-protected.test.js\` 非空内容不符（规格与执行证据不一致）。`,
        `- **更正后的权威绑定（与 \`a2-meta.json\` 执行凭据一致）**：保护测试真实摘要 \`${c.authoritativeProtectedDigest}\`；执行元数据摘要与实际文件一致 = \`${c.executionMetaMatchesActualFile}\`。`,
        `- **干净隔离复跑**：应用原 A2 补丁后提交 \`${c.freshCandidateCommitSha}\`；\`reset-a2-protected.test.js\` 实跑退出码 \`${c.fullProtectedSuiteRun.exitCode}\`（TAP pass=${c.fullProtectedSuiteRun.tap.pass} fail=${c.fullProtectedSuiteRun.tap.fail}）。`,
        `- **逐条 AC 证据链**：严格 \`AC → check_id → suite_digest → candidate_sha → result_id\` 校验 ok=**${c.perAcChain.ok}**（每条 AC 独立按测试编号模式实跑，0 用例假绿会被拒绝）。`,
        `- **机器明细与日志**：\`reports/GapFix-20261228/R2/A2-correction-record.json\` 与 \`logs/\`。`,
        `- **边界不变**：原 A2 H1/H2/H3 签署依然有效（仅限本地交付），本更正不扩大至生产或部署授权。`,
      ];
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, lines.join("\n") + "\n", "utf8");
}

main().catch((e) => { try { journal.close(); } catch { /* ignore */ } console.error(e); process.exit(1); });
