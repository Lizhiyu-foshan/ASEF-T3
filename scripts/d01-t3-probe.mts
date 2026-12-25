// D01 真机 T3 能力探测（Wave 0 D01）——使用已注册的纯本地 m0_counter 工作流（零模型 token、零外部网络）。
// 实测：按键唯一启动、问答原生记录（answeredBy/answeredAt）、信号幂等（--id）、停止读回与停止后无再推进、
//       撤回与跨实例只读恢复读回、resume 非暂停行为、双 Harness 在位。结束后清理全部待答项。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createT3Adapter } from "../packages/adapters/t3/src/t3adapter.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = resolve(ROOT, "reports/Swarm/D01/evidence");
const launcher = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";

const adapter = createT3Adapter({ launcherPath: launcher, timeoutMs: 20000 });
const adapterB = createT3Adapter({ launcherPath: launcher, timeoutMs: 20000 }); // 模拟重启后的新实例

function rawWorkflow(args: string[]) {
  const r = spawnSync(process.execPath, [launcher, "workflow", ...args], { encoding: "utf8", timeout: 20000 });
  return { exitCode: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function pollUntil(runId: string, pred: (run: Record<string, unknown>) => boolean, timeoutMs = 15000) {
  const t0 = Date.now();
  let last: Record<string, unknown> = {};
  while (Date.now() - t0 < timeoutMs) {
    const s = adapter.workflowShow(runId) as unknown as { run: Record<string, unknown>; steps: unknown[] };
    last = s.run;
    if (pred(s.run)) return { matched: true, elapsedMs: Date.now() - t0, run: s.run, steps: s.steps };
    await sleep(400);
  }
  const s = adapter.workflowShow(runId) as unknown as { run: Record<string, unknown>; steps: unknown[] };
  return { matched: false, elapsedMs: Date.now() - t0, run: s.run, steps: s.steps };
}

const isTerminal = (r: Record<string, unknown>) => ["completed", "stopped", "cancelled", "failed", "succeeded"].includes(String(r.status));

const createdRunIds: string[] = [];
const stamp = Date.now();
const results: Record<string, unknown> = { startedAt: new Date().toISOString(), launcher, host: process.platform + " " + process.arch };

try {
  // ── P1 按键唯一启动 ──
  const key1 = `d01-probe-idem-${stamp}`;
  const s1 = adapter.workflowStart("m0_counter", key1, {});
  createdRunIds.push(s1.runId);
  const s2 = adapter.workflowStart("m0_counter", key1, {});
  let thirdOutcome: unknown;
  try {
    const s3 = adapter.workflowStart("m0_counter", key1, { extra: "same-key-diff-input" });
    thirdOutcome = { runId: s3.runId, sameAsFirst: s3.runId === s1.runId };
  } catch (e) {
    thirdOutcome = { error: (e as Error).message.slice(0, 200) };
  }
  const listAfter = adapter.workflowList().filter((r) => r.runId === s1.runId);
  results.P1_key_idempotency = {
    key: key1,
    runId1: s1.runId,
    runId2: s2.runId,
    sameRunId: s1.runId === s2.runId,
    countInListForRunId: listAfter.length,
    differentInputSameKey: thirdOutcome,
  };

  // 等 P1 停在 probe_gate
  const w1 = await pollUntil(s1.runId, (r) => r.status !== "running", 15000);
  results.P1_waiting_state = { matched: w1.matched, status: w1.run.status, stepsCount: w1.steps.length };

  // ── P2 问答列表、原生身份字段、signal --id 幂等 ──
  const qLegacy = adapter.workflowQuestions().filter((q) => q.runId === s1.runId);
  const qJson = adapter.workflowQuestionsJson().filter((q) => q.runId === s1.runId);
  const rawQ = rawWorkflow(["questions", "--json"]);
  let rawQItems: unknown[] = [];
  try { rawQItems = JSON.parse(rawQ.stdout) as unknown[]; } catch { rawQItems = []; }

  const sigId = `d01-sig-${stamp}-1`;
  const ansStatus1 = adapter.workflowSignal(s1.runId, "probe_gate", { choice: "Continue" }, sigId);
  const dupRaw = rawWorkflow(["signal", JSON.stringify({ choice: "Continue" }), "--run", s1.runId, "--wait", "probe_gate", "--id", sigId]);
  // 同键改异值重发（测 --id 去重强度）
  const dupDiffRaw = rawWorkflow(["signal", JSON.stringify({ choice: "Hold" }), "--run", s1.runId, "--wait", "probe_gate", "--id", sigId]);

  const done1 = await pollUntil(s1.runId, isTerminal, 15000);
  results.P2_question_and_signal = {
    legacyQuestionsFound: qLegacy.length,
    jsonQuestionsFound: qJson.length,
    jsonQuestionShape: qJson[0]?.question ?? null,
    rawQuestionsJsonSample: rawQItems.slice(0, 2),
    firstSignalResult: ansStatus1,
    duplicateSignalSameValue: { exitCode: dupRaw.exitCode, stdout: dupRaw.stdout.trim().slice(0, 120), stderr: dupRaw.stderr.trim().slice(0, 120) },
    duplicateSignalDiffValue: { exitCode: dupDiffRaw.exitCode, stdout: dupDiffRaw.stdout.trim().slice(0, 120), stderr: dupDiffRaw.stderr.trim().slice(0, 120) },
    afterAnswer: { matched: done1.matched, status: done1.run.status, result: done1.run.result, detail: done1.run.detail },
    stepsSnapshot: done1.steps,
  };

  // 已完成 Run 再发信号（迟投/重投不得重启已完成 Run）
  const lateSig = rawWorkflow(["signal", JSON.stringify({ choice: "Hold" }), "--run", s1.runId, "--wait", "probe_gate", "--id", `${sigId}-late`]);
  await sleep(500);
  const afterLate = adapter.workflowShow(s1.runId) as unknown as { run: Record<string, unknown> };
  results.P2_late_signal_on_completed = {
    signalExit: lateSig.exitCode,
    signalStdout: lateSig.stdout.trim().slice(0, 120),
    statusUnchanged: afterLate.run.status === done1.run.status,
    status: afterLate.run.status,
    resultUnchanged: JSON.stringify(afterLate.run.result) === JSON.stringify(done1.run.result),
  };

  // ── P3 停止（取消）与停止后读回 ──
  const keyC = `d01-probe-cancel-${stamp}`;
  const cStart = adapter.workflowStart("m0_counter", keyC, {});
  createdRunIds.push(cStart.runId);
  await pollUntil(cStart.runId, (r) => r.status !== "running", 10000);
  adapter.workflowCancel(cStart.runId, "D01 capability probe cancel");
  const cShow = await pollUntil(cStart.runId, isTerminal, 10000);
  const sigOnCancelled = rawWorkflow(["signal", JSON.stringify({ choice: "Continue" }), "--run", cStart.runId, "--wait", "probe_gate", "--id", `late-cancel-${stamp}`]);
  await sleep(600);
  const cAfter = adapter.workflowShow(cStart.runId) as unknown as { run: Record<string, unknown> };
  results.P3_cancel_and_post_cancel_signal = {
    statusAfterCancel: cShow.run.status,
    endedAtSet: Boolean(cShow.run.endedAt),
    signalAfterCancel: { exitCode: sigOnCancelled.exitCode, stdout: sigOnCancelled.stdout.trim().slice(0, 120), stderr: sigOnCancelled.stderr.trim().slice(0, 120) },
    statusStillUnchanged: cAfter.run.status === cShow.run.status,
    endedAtUnchanged: cAfter.run.endedAt === cShow.run.endedAt,
  };

  // ── P4 撤回恢复 + 跨实例读回 + 非暂停 resume ──
  const keyW = `d01-probe-withdraw-${stamp}`;
  const wStart = adapter.workflowStart("m0_counter", keyW, {});
  createdRunIds.push(wStart.runId);
  await pollUntil(wStart.runId, (r) => r.status !== "running", 10000);
  adapter.workflowWithdraw(wStart.runId, "probe_gate");
  const wShow = await pollUntil(wStart.runId, isTerminal, 10000);

  // 用全新的 adapterB 实例读回所有原 Run（不依赖本地内存）
  const readbackB: Record<string, unknown> = {};
  for (const rid of [s1.runId, cStart.runId, wStart.runId]) {
    const s = adapterB.workflowShow(rid) as unknown as { run: Record<string, unknown> };
    readbackB[rid] = { status: s.run.status, result: s.run.result, endedAt: s.run.endedAt };
  }
  let resumeNonPaused: unknown;
  try {
    adapterB.workflowResume(cStart.runId);
    resumeNonPaused = { ok: true };
  } catch (e) {
    resumeNonPaused = { ok: false, code: (e as { code?: string }).code, message: (e as Error).message.slice(0, 200) };
  }
  results.P4_withdraw_and_recovery = {
    withdrawStatus: wShow.run.status,
    withdrawDetail: wShow.run.detail,
    crossInstanceReadbackB: readbackB,
    resumeOnNonPausedCancelledRun: resumeNonPaused,
  };

  // ── P5 双 Harness 可执行件与 provider 配置在位（不调用模型、不烧额度）──
  const lockText = readFileSync(resolve(ROOT, "config/t3-version.lock"), "utf8");
  const hMatches = [...lockText.matchAll(/-\s+id:\s*(\S+)[\s\S]*?executable:\s*(\S+)[\s\S]*?model_slug:\s*(\S+)/g)];
  const harnessProbes = [];
  for (const m of hMatches) {
    const [id, exe, model] = [m[1]!, m[2]!, m[3]!];
    const exists = existsSync(exe);
    let versionOut = "";
    if (exists) {
      const v = spawnSync(exe, ["--version"], { encoding: "utf8", timeout: 10000, windowsHide: true });
      versionOut = ((v.stdout || "") + (v.stderr || "")).trim().slice(0, 80);
    }
    harnessProbes.push({ id, executable: exe, exists, versionProbe: versionOut, lockModelSlug: model });
  }
  let settingsProviders: string[] = [];
  const settingsCandidates = [
    resolve(ROOT, "apps-home/.t3/userdata/settings.json"),
    "C:/Users/home/.t3/userdata/settings.json",
  ];
  for (const sp of settingsCandidates) {
    if (existsSync(sp)) {
      try {
        const s = JSON.parse(readFileSync(sp, "utf8")) as { providerInstances?: Record<string, unknown>; providers?: Record<string, unknown> };
        const keys = Object.keys(s.providerInstances ?? s.providers ?? {});
        if (keys.length > 0) { settingsProviders = [...settingsProviders, ...keys.map((k) => `${k} (@${sp})`)]; }
      } catch { /* ignore */ }
    }
  }
  results.P5_dual_harness = {
    harnessProbes,
    configuredProviderInstances: settingsProviders,
    codexProbeNote: "Codex 周额度受限：按用户指示不发起 Codex 模型调用；仅核查锁内 opencode 与 acpRegistry_kimicode 可执行件及 T3 配置",
  };
} finally {
  // 清理：绝不留悬挂待答 Run 给用户「Needs you」
  const cleanup: Array<Record<string, unknown>> = [];
  for (const rid of createdRunIds) {
    try {
      const s = adapter.workflowShow(rid) as unknown as { run: Record<string, unknown> };
      if (!isTerminal(s.run)) {
        adapter.workflowCancel(rid, "D01 probe cleanup");
        const end = await pollUntil(rid, isTerminal, 8000);
        cleanup.push({ runId: rid, afterCleanupStatus: end.run.status });
      } else {
        cleanup.push({ runId: rid, afterCleanupStatus: s.run.status });
      }
    } catch (e) {
      cleanup.push({ runId: rid, error: (e as Error).message.slice(0, 120) });
    }
  }
  results.cleanup = cleanup;
  results.finishedAt = new Date().toISOString();
  const stillOpenQuestions = adapter.workflowQuestionsJson().filter((q) => createdRunIds.includes(q.runId));
  results.leftoverOpenQuestionsOnProbeRuns = stillOpenQuestions.length;

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(resolve(OUT_DIR, "d01-probe.json"), JSON.stringify(results, null, 2), "utf8");
  console.log(JSON.stringify({
    P1: results.P1_key_idempotency,
    P2_summary: {
      legacyQ: (results.P2_question_and_signal as Record<string, unknown>).legacyQuestionsFound,
      jsonQ: (results.P2_question_and_signal as Record<string, unknown>).jsonQuestionsFound,
      firstSig: (results.P2_question_and_signal as Record<string, unknown>).firstSignalResult,
      afterAnswer: (results.P2_question_and_signal as Record<string, unknown>).afterAnswer,
      late: results.P2_late_signal_on_completed,
    },
    P3: results.P3_cancel_and_post_cancel_signal,
    P4: {
      withdrawStatus: (results.P4_withdraw_and_recovery as Record<string, unknown>).withdrawStatus,
      resumeNonPaused: (results.P4_withdraw_and_recovery as Record<string, unknown>).resumeOnNonPausedCancelledRun,
    },
    P5: results.P5_dual_harness,
    leftoverOpenQuestions: results.leftoverOpenQuestionsOnProbeRuns,
  }, null, 2));
}
