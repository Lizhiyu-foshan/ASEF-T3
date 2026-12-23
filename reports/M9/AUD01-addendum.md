# M9 回溯性补记（AUD-01 二测触发，2026-12-23，统筹对话）

针对 cross-audit-M9-20261223T161338.md 三项 FAIL。本补记不改动历史内容。

## A1. M9-01「templates/business-ci-template.yml 不存在」——确认属实，已补

统筹 SPEC 将模板后延至集成放置，但集成时遗漏。已补交付 `templates/business-ci-template.yml`
（两 job unit/integration、Node 22、npm ci→tsc→vitest、merge HEAD＋archive 摘要输出）。

## A2. M9-02「B4 仅断言 ok=false，未记录拒绝码」——确认属实，已修

h4-drill.mts B4 现断言 `foreign.ok === false && code === "NOT_HOLDER"` 并在 evidence 记录
拒绝码；演练重跑 **PASS 6/6**（evidence/h4-drill.json 已更新含 code 字段）。

## A3. M9-03 两处计数/归因错误——确认属实，更正

1. 「25 包配置」实为 **24**（dd07541 时点）——同源计数错误第 7 次，按 Git 为准更正。
2. 「任务级去重内建于 @asef/observation」归因错误——任务级/试点级去重实际位于
   **@asef/meter 的 computePilot()**（M7-07 交付）；observation 为演练语义层（六分支）。
   更正归因，本补记为准。
