// M6-03 AUD-01 缺口闭环探针：M6-03 报告声称的集合级 mvpDualGoalEligible=true 在 M6 时点
// 的回放中无此字段（Codex 审计发现）。M7-07 起meter 提供 computePilot()——以**同一留存输入**
// （逐字节同 meter-replay.mts 的记账序列）回放，实测该断言现时可验证。
import { createMeter } from "../../../../packages/meter/src/meter";

const FREEZE_AT = "2026-12-19T13:17:51Z";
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

// 记账序列与 meter-replay.mts 逐条一致
g.recordManual({ taskId: "pilot-1-cross-audit-t3", category: "DIRECT_CONTROL", person: "coordinator", minutes: 4, at: "2026-12-20T13:26:11Z", evidence: "委派+参数引号事故重试处置" });
g.recordManual({ taskId: "pilot-1-cross-audit-t3", category: "CODE_TEST", person: "coordinator", minutes: 4, at: "2026-12-20T13:33:00Z", evidence: "独立复跑 3/3+全量 452+tsc+diff 审查" });
g.recordManual({ taskId: "pilot-1-cross-audit-t3", category: "ACCEPTANCE", person: "coordinator", minutes: 1, at: "2026-12-20T13:35:28Z", evidence: "真实 --via-t3 审计 CONSISTENT 7/7 复验" });
g.recordManual({ taskId: "pilot-1-cross-audit-t3", category: "OTHER", person: "coordinator", minutes: 1, at: "2026-12-20T13:36:30Z", evidence: "提交与记账" });
g.recordAttempt({ taskId: "pilot-1-cross-audit-t3", outcome: "FAILED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: "2026-12-18T13:26:11Z" });
g.recordAttempt({ taskId: "pilot-1-cross-audit-t3", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 4, at: "2026-12-20T13:28:00Z" });
g.recordManual({ taskId: "pilot-2-mojibake-check", category: "DIRECT_CONTROL", person: "coordinator", minutes: 2, at: "2026-12-20T13:38:00Z", evidence: "委派" });
g.recordManual({ taskId: "pilot-2-mojibake-check", category: "ACCEPTANCE", person: "coordinator", minutes: 1, at: "2026-12-20T13:40:00Z", evidence: "独立复跑 3/3＋docs/05 实跑 0 命中（事故行豁免正确）" });
g.recordManual({ taskId: "pilot-2-mojibake-check", category: "OTHER", person: "coordinator", minutes: 2, at: "2026-12-20T13:41:00Z", evidence: "记账" });
g.recordAttempt({ taskId: "pilot-2-mojibake-check", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 1, at: "2026-12-20T13:38:30Z" });
g.recordManual({ taskId: "pilot-3-scan-enhance", category: "DIRECT_CONTROL", person: "coordinator", minutes: 2, at: "2026-12-20T13:43:30Z", evidence: "委派" });
g.recordManual({ taskId: "pilot-3-scan-enhance", category: "ACCEPTANCE", person: "coordinator", minutes: 2, at: "2026-12-20T13:46:00Z", evidence: "独立复跑＋全量回归" });
g.recordManual({ taskId: "pilot-3-scan-enhance", category: "OTHER", person: "coordinator", minutes: 2, at: "2026-12-20T13:46:30Z", evidence: "记账" });
g.recordAttempt({ taskId: "pilot-3-scan-enhance", outcome: "ACCEPTED", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 2, at: "2026-12-20T13:44:00Z" });

const pilot = g.computePilot();
console.log(JSON.stringify(pilot, null, 1));
