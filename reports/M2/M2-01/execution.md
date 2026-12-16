# M2-01 执行记录：signal v2 双读 Schema＋IM/会议纪要接入（跨 Harness 委派第五例）

- 任务: M2-01（含 M2-00 遗留 P1 适配）｜ 统筹/验收: OpenCode 主对话 ｜ **实现: KimiCode v1.49.0**（T3 ACP，thread `mcp:0035825b-fd8e-4956-a8ef-5063d2435189`）
- 时间: 2026-12-15T15:35Z ～ 15:48Z（UTC；T3 线程 mcp:0035825b 15:35:20Z 创建、15:38:43Z 完成，15:48:10Z 提交 758df1e 完成集成。原文误记为 2026-12-14T23:37Z ～ 23:47Z——实为本地时间且日期错一天，2026-12-16 据线程记录与提交历史更正）
- 结论: **DONE**（沙箱 21/21＋tsc 0 错 → 主仓集成 139 passed＋3 skip＋contracts/intake tsc 0 错）

## 1. 交付物（审查后集成）

- `packages/contracts/src/schemas/asef.signal.v2.schema.json`——v2：schema_version=asef.signal/v2、source 枚举 6 值、可选 document/prototype 详情对象（互斥＋来源交叉检查）
- `packages/contracts/src/validate-signal.ts`——validateSignalAuto 双读（按 schema_version 分发 v1/v2/unknown）；手写轻量校验器（type/required/const/enum/minLength/pattern/items/not）
- `packages/intake/`——createIntake：投递键去重（同键同文 DUPLICATE／同键异文含 canonical payload 指纹比对 QUARANTINED）、业务键版本序（数值感知比较、乱序保留、同版本异文隔离）、DELETE 撤回、转发关联 forwardLink、extractClaims（IM→OBSERVATION；MINUTES→DECISION＋draft 标记；REQUIREMENT_DOC→REQUIREMENT＋clauseId；REFERENCE_PROTOTYPE→OBSERVATION＋referenceOnly）
- tests：signal-v2.test.ts（10）＋intake.test.ts（11）

## 2. 审查确认的实现要点（Kimi 报告）

1. intake 门面共享模块级存储——满足验收测试跨 it 块的状态累积预期（SPEC 语义）
2. 投递重放除 content_hash 外加 canonical payload 指纹比对——覆盖"同键异 excerpt 但 hash 未变"的测试场景（比我方 SPEC 更严，正确）
3. 同 revision＋同 hash＋新 delivery_id → ACCEPTED 幂等（不重复建历史）
4. 手写校验器仅覆盖所用 JSON Schema 关键词（依赖-free 约束下的合理取舍）

## 3. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线 | 2 files failed（预期） |
| Kimi 交付后沙箱 | **21/21＋tsc 0 错**（统筹方独立复跑确认；SPEC 笔误"22"由 Kimi 如实指出实为 21） |
| 主仓集成（含导入路径修正×2＋index 显式导出） | **139 passed＋3 live skip＋contracts/intake tsc 0 错** |

## 4. 集成缺陷（统筹方两笔，即时修复）

1. validate-signal.ts 集成时误指旧 validate.ts → 测试改指 validate-signal
2. intake 包缺 src/validate.ts＋src/schemas/v2＋fixtures/v1 三件依赖 → 补拷后 11/11

## 5. AC 覆盖（分段）

- AC-60 前置（REQUIREMENT_DOC 信封＋document 定位字段校验）✓；AC-34 前置（投递去重/同键异文隔离）✓；AC-37 前置（撤回标记＋history 保留）✓；AC-69 前置（来源边不重复计数——forwardLink 关联不新建）✓
- 全链闭环在 M2-03 六源归并后联调
