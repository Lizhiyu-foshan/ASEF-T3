// M7-07 契约测试（统筹执笔 2026-12-23，评审 R14/R15＋backlog M7-07）——实现方不得修改。
// 语义来源：外部架构评审 §3.2（R14 试点按不同任务计数；R15 recordAttempt 校验了 modelWaitMinutes
// 却未计入）与 FROZEN 口径（AC-30/31：样本＝去重任务；模型等待单列且不计人工）。
import { describe, it, expect } from "vitest";
import { createMeter } from "../src/meter";

const AT = "2026-12-22T00:00:00Z";
const LATER = "2026-12-22T01:00:00Z";

function frozenTask(m: ReturnType<typeof createMeter>, taskId: string, minutes = 30) {
  expect(m.registerTask({ taskId, taskType: "test", complexity: "low", risk: "low", baselineMinutesPerAccepted: minutes, baselineMinutesPerDone: minutes }).ok).toBe(true);
}

describe("R15 AC-29 recordAttempt 的 modelWaitMinutes 单列且不计人工", () => {
  it("回放口径：recordManual 2 分钟＋recordAttempt modelWait 4 分钟 → 人工 2、等待 4", () => {
    const m = createMeter({ minSamples: 3 });
    frozenTask(m, "one");
    expect(m.freeze(AT).ok).toBe(true);
    expect(m.recordManual({ taskId: "one", category: "ACCEPTANCE", person: "qa", minutes: 2, at: LATER, evidence: "test" }).ok).toBe(true);
    expect(m.recordAttempt({ taskId: "one", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 4, at: LATER }).ok).toBe(true);
    const v = m.compute("one");
    expect(v.ok && v.totalEngineerMinutes).toBe(2);
    expect(v.ok && v.modelWaitMinutes).toBe(4);
  });

  it("recordModelWait 与 recordAttempt 均为合法计入入口，各自累加（等待总量＝两者之和）", () => {
    const m = createMeter({ minSamples: 3 });
    frozenTask(m, "w");
    m.freeze(AT);
    m.recordAttempt({ taskId: "w", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 4, at: LATER });
    m.recordModelWait("w", 5, LATER);
    const v = m.compute("w");
    expect(v.ok && v.modelWaitMinutes).toBe(9);
  });

  it("modelWaitMinutes 不进入人工分钟也不进入 minutesPerAccepted 分母", () => {
    const m = createMeter({ minSamples: 3 });
    frozenTask(m, "p", 10);
    m.freeze(AT);
    m.recordManual({ taskId: "p", category: "ACCEPTANCE", person: "qa", minutes: 10, at: LATER, evidence: "e" });
    m.recordAttempt({ taskId: "p", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 100, at: LATER });
    const v = m.compute("p");
    expect(v.ok && v.totalEngineerMinutes).toBe(10);
    expect(v.ok && v.minutesPerAccepted).toBe(10);
    expect(v.ok && v.modelWaitMinutes).toBe(100);
  });
});

describe("R14 AC-30/31 样本按去重任务计数", () => {
  it("同一任务 3 次 ACCEPTED 仍是 1 个样本 → 任务级 UNPROVEN（R14）", () => {
    const m = createMeter({ minSamples: 3 });
    frozenTask(m, "one");
    m.freeze(AT);
    for (let i = 0; i < 3; i++) {
      m.recordAttempt({ taskId: "one", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: LATER });
    }
    expect(m.compute("one").ok && m.compute("one").g2Value).toBe("UNPROVEN");
  });

  it("新试点接口：3 个去重任务各 1 次 ACCEPTED → 试点级 ACHIEVED（≥minSamples）", () => {
    const m = createMeter({ minSamples: 3 });
    for (const t of ["a", "b", "c"]) frozenTask(m, t);
    m.freeze(AT);
    for (const t of ["a", "b", "c"]) {
      m.recordManual({ taskId: t, category: "ACCEPTANCE", person: "qa", minutes: 5, at: LATER, evidence: "e" });
      m.recordAttempt({ taskId: t, outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: LATER });
    }
    const pilot = m.computePilot();
    expect(pilot).toMatchObject({ ok: true, acceptedTasks: 3, g2Value: "ACHIEVED", scaleRecommendation: "PROCEED" });
  });

  it("试点接口：失败 Attempt 只贡献成本不贡献样本；2 个去重任务 <3 → UNPROVEN", () => {
    const m = createMeter({ minSamples: 3 });
    for (const t of ["a", "b", "c"]) frozenTask(m, t);
    m.freeze(AT);
    m.recordAttempt({ taskId: "a", outcome: "FAILED", noTouch: false, offGateManualMinutes: 10, modelWaitMinutes: 0, at: LATER });
    for (const t of ["a", "b"]) {
      m.recordAttempt({ taskId: t, outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: LATER });
    }
    const pilot = m.computePilot();
    expect(pilot).toMatchObject({ ok: true, acceptedTasks: 2, g2Value: "UNPROVEN", scaleRecommendation: "HOLD" });
  });

  it("试点接口：净节省 ≤0 或质量违约 → NOT_ACHIEVED（样本达标为前提）", () => {
    const m = createMeter({ minSamples: 3 });
    for (const t of ["a", "b", "c"]) frozenTask(m, t, 10);
    m.freeze(AT);
    for (const t of ["a", "b", "c"]) {
      m.recordManual({ taskId: t, category: "ACCEPTANCE", person: "qa", minutes: 99, at: LATER, evidence: "e" });
      m.recordAttempt({ taskId: t, outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: LATER });
    }
    const pilot = m.computePilot();
    expect(pilot).toMatchObject({ ok: true, acceptedTasks: 3, g2Value: "NOT_ACHIEVED" });
  });
});
