# M6 回溯性补记（AUD-01 二测触发，2026-12-23，统筹对话）

针对 cross-audit-M6-20261223T160632.md 唯一 FAIL（M6-03 Meter eligibility 断言）。

## A1. 事实确认

Codex 核实：M6-03/execution.md 将 `mvpDualGoalEligible=true` 归因于 Meter；留存试点账本
（pilot-ledger.json）逐任务记录该字段为 false；setLevel 聚合只有 ACHIEVED/PROCEED，
**无 mvpDualGoalEligible 字段**——该布尔在 M6 时点证据中不可验证。统筹确认：M6-03 撰写
时该断言为**推算**（3 任务均 ACCEPTED＋零违约→按 AC-30/31 推 eligible），非留存证据输出。

## A2. 现时闭环（实测）

M7-07 起 meter 提供 `computePilot()`（试点级聚合判定，含 mvpDualGoalEligible）。以
**逐字节相同的留存记账输入**回放（probe-m6-pilot-eligibility.mts，已入库本目录）：

```json
{ "ok": true, "acceptedTasks": 3, "g2Value": "ACHIEVED", "scaleRecommendation": "PROCEED", "mvpDualGoalEligible": true, "totalEngineerMinutes": 21, "modelWaitMinutes": 7 }
```

M6-03 报告声称的集合级布尔**现时可验证且为真**；21 人工分钟为账本实记；modelWait 7（4+1+2）为**现行 meter 回放实测**（留存 pilot-ledger.json 三任务 modelWait 均记 0——R15 缺陷时代 recordAttempt 未累加等待；两数值分属缺陷前/后实现，均为真实测量。统筹原表述「与账本一致」不准确，特此更正——Codex 二测发现）。
账本一致。复验命令：npx tsx reports/M6/M6-02/evidence/probe-m6-pilot-eligibility.mts。

## A3. 结论

- M6 时点：断言为推算（证据中无字段）——Codex 发现成立。
- 现时：同一输入经现行 computePilot 实测输出该布尔为 true——断言经回溯验证成立。
- M6-03 分层结论（工程 PASS／生产未执行／双目标 HOLD 建议）不受影响。
