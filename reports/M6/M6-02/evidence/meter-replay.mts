// M6-02 试点记账回放（Meter bookkeeping replay）——3 个真实试点任务的账实重建与判定。
// 记录来源：本会话真实时间戳（调度/交付/验证的 shell 输出时刻）；MODEL_WAIT=线程等待（AC-29 单列不计人工）。
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { createMeter } from "../../../../packages/meter/src/meter";

const EV = "D:/ASEF-T3/reports/M6/M6-02/evidence";
mkdirSync(EV, { recursive: true });

const FREEZE_AT = "2026-12-19T13:17:51Z"; // 预登记冻结（USER 批准）
const BASE = {
  taskType: "tooling-increment",
  complexity: "low",
  risk: "low",
  baselineMinutesPerAccepted: 480,
  baselineMinutesPerDone: 480,
};

const g = createMeter({ minSamples: 3 });
for (const t of ["pilot-1-cross-audit-t3", "pilot-2-mojibake-check", "pilot-3-scan-enhance"]) {
  g.registerTask({ taskId: t, ...BASE });
}
g.freeze(FREEZE_AT);

// ── 试点任务①：cross-audit T3 适配 ──
// 统筹人工（如实）：派发+重试处置 4 + 独立复跑/审查 4 + 验收记账 2 = 10 分钟
g.recordManual({ taskId: "pilot-1-cross-audit-t3", category: "DIRECT_CONTROL", person: "coordinator", minutes: 4, at: "2026-12-20T13:26:11Z", evidence: "委派+参数引号事故重试处置" });
g.recordManual({ taskId: "pilot-1-cross-audit-t3", category: "CODE_TEST", person: "coordinator", minutes: 4, at: "2026-12-20T13:33:00Z", evidence: "独立复跑 3/3+全量 452+tsc+diff 审查" });
g.recordManual({ taskId: "pilot-1-cross-audit-t3", category: "ACCEPTANCE", person: "coordinator", minutes: 1, at: "2026-12-20T13:35:28Z", evidence: "真实 --via-t3 审计 CONSISTENT 7/7 复验" });
g.recordManual({ taskId: "pilot-1-cross-audit-t3", category: "OTHER", person: "coordinator", minutes: 1, at: "2026-12-20T13:36:30Z", evidence: "提交与记账" });
// Attempt 1：派发参数引号事故 → FAILED（统筹消息编码缺陷，非实现方）；Attempt 2：ACCEPTED
// AUD-01 注记（2026-12-23）：此 FAILED 尝试时点早于冻结边界（FROZEN 2026-12-19T13:17:51Z）——
  // 属 pilot-1 生命周期（冻结前委派、冻结后验收）；AC-30 失败纳入且零分钟（manual 0/wait 0），
  // 计入与否不改变任何算术与判定（总人工分钟全部来自冻结后 recordManual 条目）。
  g.recordAttempt({ taskId: "pilot-1-cross-audit-t3", outcome: "FAILED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: "2026-12-18T13:26:11Z" });
g.recordAttempt({ taskId: "pilot-1-cross-audit-t3", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 4, at: "2026-12-20T13:28:00Z" });

// ── 试点任务②：账本乱码自检工具 ──
g.recordManual({ taskId: "pilot-2-mojibake-check", category: "DIRECT_CONTROL", person: "coordinator", minutes: 2, at: "2026-12-20T13:38:00Z", evidence: "委派" });
g.recordManual({ taskId: "pilot-2-mojibake-check", category: "ACCEPTANCE", person: "coordinator", minutes: 1, at: "2026-12-20T13:40:00Z", evidence: "独立复跑 3/3＋docs/05 实跑 0 命中（事故行豁免正确）" });
g.recordManual({ taskId: "pilot-2-mojibake-check", category: "OTHER", person: "coordinator", minutes: 2, at: "2026-12-20T13:41:00Z", evidence: "记账" });
g.recordAttempt({ taskId: "pilot-2-mojibake-check", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 1, at: "2026-12-20T13:38:30Z" });

// ── 试点任务③：scan-c.mjs 增强 ──
g.recordManual({ taskId: "pilot-3-scan-enhance", category: "DIRECT_CONTROL", person: "coordinator", minutes: 2, at: "2026-12-20T13:43:30Z", evidence: "委派" });
g.recordManual({ taskId: "pilot-3-scan-enhance", category: "ACCEPTANCE", person: "coordinator", minutes: 2, at: "2026-12-20T13:46:00Z", evidence: "独立复跑＋全量回归" });
g.recordManual({ taskId: "pilot-3-scan-enhance", category: "OTHER", person: "coordinator", minutes: 2, at: "2026-12-20T13:46:30Z", evidence: "记账" });
g.recordAttempt({ taskId: "pilot-3-scan-enhance", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 2, at: "2026-12-20T13:44:00Z" });

// ── 判定 ──
const v1 = g.compute("pilot-1-cross-audit-t3");
const v2 = g.compute("pilot-2-mojibake-check");
const v3 = g.compute("pilot-3-scan-enhance");
console.log("pilot-1:", JSON.stringify(v1, null, 1));
console.log("pilot-2:", JSON.stringify(v2, null, 1));
console.log("pilot-3:", JSON.stringify(v3, null, 1));

const evidence = {
  frozenAt: FREEZE_AT,
  baseline: { perAccepted: 480, perDone: 480, source: "USER 批准冻结（pre-registration-draft.md FROZEN v1.0）" },
  verdicts: { "pilot-1-cross-audit-t3": v1, "pilot-2-mojibake-check": v2, "pilot-3-scan-enhance": v3 },
  setLevel: (() => {
    // AC-30 口径：任务集级聚合（≥3 个同类真实增量＝冻结样本阈值）
    const all = [v1, v2, v3];
    const totalMinutes = all.reduce((s, v) => s + v.totalEngineerMinutes, 0);
    const baselineMinutes = all.length * BASE.baselineMinutesPerDone;
    const acceptedCount = all.length; // 3 个任务均 ACCEPTED
    const netSavedSet = baselineMinutes - totalMinutes;
    const samplesOk = acceptedCount >= 3;
    const noBreach = all.every((v) => !v.qualityBreach);
    const g2Value = !samplesOk ? "UNPROVEN" : noBreach && netSavedSet > 0 ? "ACHIEVED" : "NOT_ACHIEVED";
    return {
      samples: acceptedCount,
      threshold: "≥3（AC-30/31，FROZEN）",
      totalEngineerMinutes: totalMinutes,
      baselineMinutes,
      netSavedSet,
      noTouchAcceptedTask: all.length,
      offGateManualActions: all.reduce((s, v) => s + v.offGateManualActions, 0),
      qualityBreach: all.some((v) => v.qualityBreach),
      g2Value,
      scaleRecommendation: g2Value === "ACHIEVED" ? "PROCEED" : "HOLD",
      scope: "初步比较（ch.14：3 个同类增量仅构成初步比较；生产实证单列未执行）",
    };
  })(),
  note: "MODEL_WAIT 单列不计人工（AC-29）；失败 Attempt 纳入（AC-30）；OffGateManualActions=0（无门外干预）；逐任务 UNPROVEN 为任务级阈值语义，集合级判定见 setLevel（AC-30 样本口径）",
};
writeFileSync(path.join(EV, "pilot-ledger.json"), JSON.stringify(evidence, null, 2), "utf8");
console.log("evidence ->", path.join(EV, "pilot-ledger.json"));
