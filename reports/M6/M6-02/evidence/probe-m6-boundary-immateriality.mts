// AUD-01 闭环追加（Codex 三测：冻结采样边界冲突仍计入）——算术不变性双跑对照：
// 排除 pre-freeze FAILED 尝试后重算，证明计入与否不改变任何结论（零分钟贡献，仅 attempts 计数 +1）。
import { createMeter } from "../../../../packages/meter/src/meter";

const FREEZE_AT = "2026-12-19T13:17:51Z";
const BASE = {
  taskType: "tooling-increment",
  complexity: "low",
  risk: "low",
  baselineMinutesPerAccepted: 480,
  baselineMinutesPerDone: 480,
};
const TASKS = ["pilot-1-cross-audit-t3", "pilot-2-mojibake-check", "pilot-3-scan-enhance"];
const MANUALS = [
  { t: "pilot-1-cross-audit-t3", cat: "DIRECT_CONTROL", min: 4, ev: "委派+重试" },
  { t: "pilot-1-cross-audit-t3", cat: "CODE_TEST", min: 4, ev: "复跑" },
  { t: "pilot-1-cross-audit-t3", cat: "ACCEPTANCE", min: 1, ev: "复验" },
  { t: "pilot-1-cross-audit-t3", cat: "OTHER", min: 1, ev: "记账" },
  { t: "pilot-2-mojibake-check", cat: "DIRECT_CONTROL", min: 2, ev: "委派" },
  { t: "pilot-2-mojibake-check", cat: "ACCEPTANCE", min: 1, ev: "复跑" },
  { t: "pilot-2-mojibake-check", cat: "OTHER", min: 2, ev: "记账" },
  { t: "pilot-3-scan-enhance", cat: "DIRECT_CONTROL", min: 2, ev: "委派" },
  { t: "pilot-3-scan-enhance", cat: "ACCEPTANCE", min: 2, ev: "复跑" },
  { t: "pilot-3-scan-enhance", cat: "OTHER", min: 2, ev: "记账" },
];

function buildMeter(opts: { includePreFreeze: boolean }) {
  const g = createMeter({ minSamples: 3 });
  for (const t of TASKS) g.registerTask({ taskId: t, ...BASE });
  g.freeze(FREEZE_AT);
  for (const m of MANUALS) g.recordManual({ taskId: m.t, category: m.cat, person: "coordinator", minutes: m.min, at: "2026-12-20T13:40:00Z", evidence: m.ev });
  // pilot-1：1 FAILED（pre-freeze，仅 includePreFreeze 时）＋1 ACCEPTED；pilot-2/3：各 1 ACCEPTED
  if (opts.includePreFreeze) {
    g.recordAttempt({ taskId: "pilot-1-cross-audit-t3", outcome: "FAILED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: "2026-12-18T13:26:11Z" });
  }
  for (const t of TASKS) {
    g.recordAttempt({ taskId: t, outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 4, at: "2026-12-20T13:44:00Z" });
  }
  return g;
}

const withPre = buildMeter({ includePreFreeze: true }).computePilot();
const noPre = buildMeter({ includePreFreeze: false }).computePilot();
const identical =
  withPre.ok && noPre.ok &&
  withPre.g2Value === noPre.g2Value &&
  withPre.mvpDualGoalEligible === noPre.mvpDualGoalEligible &&
  withPre.acceptedTasks === noPre.acceptedTasks &&
  withPre.totalEngineerMinutes === noPre.totalEngineerMinutes;
console.log(JSON.stringify({ withPreFreeze: withPre, withoutPreFreeze: noPre, identical }, null, 1));
console.log(identical ? "BOUNDARY-IMMATERIAL: YES" : "BOUNDARY-IMMATERIAL: NO");
