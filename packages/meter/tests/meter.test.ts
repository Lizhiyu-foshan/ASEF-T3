// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M6-01：时间账本（AC-29 MODEL_WAIT 不冒充）＋失败纳入（AC-30）＋样本不足 UNPROVEN/HOLD（AC-31）。
import { describe, it, expect } from "vitest";
import { createMeter } from "../src/meter";

const AT = "2026-12-20T00:00:00Z";
const BASE = { taskType: "api", complexity: "mid", risk: "low", baselineMinutesPerAccepted: 500, baselineMinutesPerDone: 400 };

function frozen() {
  const g = createMeter({ minSamples: 3 });
  g.registerTask({ taskId: "t1", ...BASE });
  g.freeze(AT);
  return g;
}

describe("A. 预登记与冻结", () => {
  it("A1 登记成功；重复 DUPLICATE_TASK；空字段 INVALID_INPUT；基线非正整数 INVALID_INPUT", () => {
    const g = createMeter();
    expect(g.registerTask({ taskId: "t1", ...BASE })).toEqual({ ok: true });
    expect(g.registerTask({ taskId: "t1", ...BASE })).toEqual({ ok: false, code: "DUPLICATE_TASK" });
    expect(g.registerTask({ taskId: "", ...BASE })).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(g.registerTask({ taskId: "t2", ...BASE, baselineMinutesPerAccepted: 0 })).toEqual({ ok: false, code: "INVALID_INPUT" });
  });
  it("A2 freeze 成功记录 frozenAt；幂等返回同值；空 at INVALID_INPUT", () => {
    const g = createMeter();
    expect(g.freeze(AT)).toEqual({ ok: true, frozenAt: AT });
    expect(g.freeze("2026-12-21T00:00:00Z")).toEqual({ ok: true, frozenAt: AT }); // 首次时刻为准
    expect(g.freeze("")).toEqual({ ok: false, code: "INVALID_INPUT" });
  });
  it("A3 采样前版本冻结：冻结后 registerTask → FROZEN；冻结前 recordManual → NOT_FROZEN", () => {
    const g = createMeter();
    expect(g.recordManual({ taskId: "t1", category: "CODE_TEST", person: "p", minutes: 10, at: AT, evidence: "e" })).toEqual({ ok: false, code: "NOT_FROZEN" });
    g.registerTask({ taskId: "t1", ...BASE });
    g.freeze(AT);
    expect(g.registerTask({ taskId: "t2", ...BASE })).toEqual({ ok: false, code: "FROZEN" });
  });
  it("A4 冻结前 recordAttempt／recordModelWait／compute → NOT_FROZEN", () => {
    const g = createMeter();
    g.registerTask({ taskId: "t1", ...BASE });
    expect(g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT })).toEqual({ ok: false, code: "NOT_FROZEN" });
    expect(g.recordModelWait("t1", 10, AT)).toEqual({ ok: false, code: "NOT_FROZEN" });
    expect(g.compute("t1")).toEqual({ ok: false, code: "NOT_FROZEN" });
  });
});

describe("B. 时间账本（AC-29：类别账本；MODEL_WAIT 单列）", () => {
  it("B5 recordManual 成功 e-0001；未知任务 UNKNOWN_TASK；minutes 非正整数／空 evidence INVALID_INPUT", () => {
    const g = frozen();
    const r = g.recordManual({ taskId: "t1", category: "CODE_TEST", person: "p1", minutes: 100, at: AT, evidence: "ev-1" });
    expect(r).toEqual({ ok: true, entryId: "e-0001" });
    expect(g.recordManual({ taskId: "ghost", category: "CODE_TEST", person: "p", minutes: 10, at: AT, evidence: "e" }).code).toBe("UNKNOWN_TASK");
    expect(g.recordManual({ taskId: "t1", category: "CODE_TEST", person: "p", minutes: 0, at: AT, evidence: "e" }).code).toBe("INVALID_INPUT");
    expect(g.recordManual({ taskId: "t1", category: "CODE_TEST", person: "p", minutes: 10, at: AT, evidence: "" }).code).toBe("INVALID_INPUT");
  });
  it("B6 entryId 全局顺序 e-0002；跨类别累计进 totalEngineerMinutes", () => {
    const g = frozen();
    g.recordManual({ taskId: "t1", category: "CODE_TEST", person: "p", minutes: 100, at: AT, evidence: "e1" });
    const r = g.recordManual({ taskId: "t1", category: "ACCEPTANCE", person: "p", minutes: 50, at: AT, evidence: "e2" });
    expect(r.entryId).toBe("e-0002");
    expect(g.compute("t1")).toMatchObject({ ok: true, totalEngineerMinutes: 150 });
  });
  it("B7 recordModelWait 累计返回；非法 minutes INVALID_INPUT", () => {
    const g = frozen();
    expect(g.recordModelWait("t1", 30, AT)).toEqual({ ok: true, modelWaitMinutes: 30 });
    expect(g.recordModelWait("t1", 15, AT)).toEqual({ ok: true, modelWaitMinutes: 45 });
    expect(g.recordModelWait("t1", 0, AT).code).toBe("INVALID_INPUT");
  });
  it("B8 AC-29：MODEL_WAIT 单列——不计入 totalEngineerMinutes", () => {
    const g = frozen();
    g.recordManual({ taskId: "t1", category: "DIRECT_CONTROL", person: "p", minutes: 100, at: AT, evidence: "e" });
    g.recordModelWait("t1", 600, AT);
    const v = g.compute("t1");
    expect(v).toMatchObject({ ok: true, totalEngineerMinutes: 100, modelWaitMinutes: 600 });
  });
});

describe("C. Attempt 纳入（AC-30：失败/退回/废弃均计）", () => {
  it("C9 recordAttempt 成功 attemptNo 1→2；未知任务 UNKNOWN_TASK", () => {
    const g = frozen();
    expect(g.recordAttempt({ taskId: "t1", outcome: "FAILED", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT })).toEqual({ ok: true, attemptNo: 1 });
    expect(g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT })).toEqual({ ok: true, attemptNo: 2 });
    expect(g.recordAttempt({ taskId: "ghost", outcome: "DONE", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT }).code).toBe("UNKNOWN_TASK");
  });
  it("C10 outcomes 五类计数（失败/退回/废弃均纳入）", () => {
    const g = frozen();
    g.recordAttempt({ taskId: "t1", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "FAILED", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "RETURNED", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "ABANDONED", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    expect(g.compute("t1")).toMatchObject({
      ok: true,
      attempts: { accepted: 1, done: 1, failed: 1, returned: 1, abandoned: 1 },
    });
  });
  it("C11 offGateManualMinutes／modelWaitMinutes 负数 → INVALID_INPUT", () => {
    const g = frozen();
    expect(g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: false, offGateManualMinutes: -1, modelWaitMinutes: 0, at: AT }).code).toBe("INVALID_INPUT");
    expect(g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: -1, at: AT }).code).toBe("INVALID_INPUT");
  });
  it("C12 offGateManualActions ＝ offGateManualMinutes>0 的 attempt 数", () => {
    const g = frozen();
    g.recordAttempt({ taskId: "t1", outcome: "ACCEPTED", noTouch: false, offGateManualMinutes: 30, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "FAILED", noTouch: false, offGateManualMinutes: 15, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    expect(g.compute("t1")).toMatchObject({ ok: true, offGateManualActions: 2 });
  });
  it("C13 noTouchAcceptedTask ＝ ACCEPTED 且 noTouch 的 attempt 数", () => {
    const g = frozen();
    g.recordAttempt({ taskId: "t1", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "ACCEPTED", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    expect(g.compute("t1")).toMatchObject({ ok: true, noTouchAcceptedTask: 2, attempts: { accepted: 3 } });
  });
});

describe("D. 公式与判定（AC-31：样本不足 UNPROVEN/HOLD）", () => {
  it("D14 公式：total／minutesPerAccepted＝total÷accepted／minutesPerDone＝total÷done／netSaved（基线−实际）", () => {
    const g = frozen();
    g.recordManual({ taskId: "t1", category: "CODE_TEST", person: "p", minutes: 100, at: AT, evidence: "e" });
    g.recordManual({ taskId: "t1", category: "ACCEPTANCE", person: "p", minutes: 50, at: AT, evidence: "e" });
    g.recordAttempt({ taskId: "t1", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    expect(g.compute("t1")).toMatchObject({
      ok: true,
      totalEngineerMinutes: 150,
      minutesPerAccepted: 150,
      minutesPerDone: 150,
      netSavedPerAccepted: 350,
      netSavedPerDone: 250,
    });
  });
  it("D15 分母为 0 不计算收益：accepted=0 → minutesPerAccepted=null（Done 维照算）", () => {
    const g = frozen();
    g.recordManual({ taskId: "t1", category: "CODE_TEST", person: "p", minutes: 200, at: AT, evidence: "e" });
    g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    expect(g.compute("t1")).toMatchObject({
      ok: true,
      minutesPerAccepted: null,
      netSavedPerAccepted: null,
      minutesPerDone: 200,
    });
  });
  it("D16 AC-31：样本 2<3 → UNPROVEN＋HOLD＋mvpDualGoalEligible=false", () => {
    const g = frozen();
    g.recordManual({ taskId: "t1", category: "CODE_TEST", person: "p", minutes: 100, at: AT, evidence: "e" });
    g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    g.recordAttempt({ taskId: "t1", outcome: "DONE", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    expect(g.compute("t1")).toMatchObject({
      ok: true,
      g2Value: "UNPROVEN",
      scaleRecommendation: "HOLD",
      mvpDualGoalEligible: false,
    });
  });
  it("D17 达标：3 个去重任务各 1 次 ACCEPTED 且净节省为正 → 试点级 ACHIEVED＋PROCEED＋eligible；任务级各 1 样本仍 UNPROVEN（M7-07 裁决，R14：原用例单任务 3 次 ACCEPTED 得 ACHIEVED 正是评审指控的缺陷——样本按去重任务计数；历史版本见主仓 git）", () => {
    const g = createMeter({ minSamples: 3 });
    for (const t of ["t1", "t2", "t3"]) {
      expect(g.registerTask({ taskId: t, ...BASE })).toEqual({ ok: true });
    }
    expect(g.freeze(AT)).toEqual({ ok: true, frozenAt: AT });
    for (const t of ["t1", "t2", "t3"]) {
      g.recordManual({ taskId: t, category: "CODE_TEST", person: "p", minutes: 100, at: AT, evidence: "e-" + t });
      g.recordAttempt({ taskId: t, outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    }
    expect(g.compute("t1")).toMatchObject({ ok: true, g2Value: "UNPROVEN" });
    expect(g.computePilot()).toMatchObject({ ok: true, g2Value: "ACHIEVED", scaleRecommendation: "PROCEED", mvpDualGoalEligible: true });
  });
  it("D18 指标明确不达：净节省 ≤0 → 试点级 NOT_ACHIEVED＋HOLD（M7-07 裁决：改 3 个去重任务，样本口径同 R14）", () => {
    const g = createMeter({ minSamples: 3 });
    for (const t of ["t1", "t2", "t3"]) {
      expect(g.registerTask({ taskId: t, ...BASE })).toEqual({ ok: true });
    }
    expect(g.freeze(AT)).toEqual({ ok: true, frozenAt: AT });
    for (const t of ["t1", "t2", "t3"]) {
      g.recordManual({ taskId: t, category: "CODE_TEST", person: "p", minutes: 600, at: AT, evidence: "e-" + t });
      g.recordAttempt({ taskId: t, outcome: "DONE", noTouch: false, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    }
    expect(g.computePilot()).toMatchObject({ ok: true, g2Value: "NOT_ACHIEVED", scaleRecommendation: "HOLD", mvpDualGoalEligible: false });
  });
  it("D19 质量违约 cap：样本达标（3 个去重任务）即便净节省为正也不得签署 → 试点级 NOT_ACHIEVED（M7-07 裁决：去重任务口径）", () => {
    const g = createMeter({ minSamples: 3 });
    for (const t of ["t1", "t2", "t3"]) {
      expect(g.registerTask({ taskId: t, ...BASE })).toEqual({ ok: true });
    }
    expect(g.freeze(AT)).toEqual({ ok: true, frozenAt: AT });
    for (const t of ["t1", "t2", "t3"]) {
      g.recordManual({ taskId: t, category: "CODE_TEST", person: "p", minutes: 100, at: AT, evidence: "e-" + t });
      g.recordAttempt({ taskId: t, outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    }
    expect(g.recordQualityBreach("t1", "安全容差超限（注入演练发现）")).toEqual({ ok: true });
    expect(g.computePilot()).toMatchObject({ ok: true, g2Value: "NOT_ACHIEVED", scaleRecommendation: "HOLD", mvpDualGoalEligible: false });
    expect(g.compute("t1")).toMatchObject({ ok: true, qualityBreach: true });
    expect(g.recordQualityBreach("ghost", "x")).toEqual({ ok: false, code: "UNKNOWN_TASK" });
    expect(g.recordQualityBreach("", "x")).toEqual({ ok: false, code: "INVALID_INPUT" });
  });
  it("D20 compute 未知任务／未冻结；快照为只读副本", () => {
    const g = frozen();
    expect(g.compute("ghost")).toEqual({ ok: false, code: "UNKNOWN_TASK" });
    for (let i = 0; i < 3; i++) {
      g.recordAttempt({ taskId: "t1", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: AT });
    }
    const v = g.compute("t1");
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.attempts.accepted).toBe(3);
    (v.attempts as { accepted: number }).accepted = 99;
    const v2 = g.compute("t1");
    expect(v2.ok).toBe(true);
    if (!v2.ok) return;
    expect(v2.attempts.accepted).toBe(3);
    const g2 = createMeter({ minSamples: 3 });
    g2.registerTask({ taskId: "t1", ...BASE });
    expect(g2.compute("t1")).toEqual({ ok: false, code: "NOT_FROZEN" });
  });
});
