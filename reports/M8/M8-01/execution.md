# M8-01 执行报告 — 落地唯一 T3 主流程和持久化外部操作

**任务**: M8-01（backlog docs/10a #M8-01）；评审 §5.1（Workflow 版本化、无独立定时器）＋§5.2（先记后发、三分对账、稳定键）
**执行**: 2026-12-23T01:0xZ ～ 01:4xZ（UTC）
**角色**: SPEC＋契约 = OpenCode 统筹；实现 = KimiCode（thread `mcp:2db5a3f9-fd20-4a0e-94c5-80a0da9e4735`，从零建包）

## 1. 交付摘要（集成提交 6120b99，新包 @asef/effects＋workflows/asef-export-v1.ts）

| 评审语义 | 实现 |
|---|---|
| 「事务内先写效果意图与 outbox」 | `recordIntent` 同一 SQLite 事务写 effects 行（INTENT）＋outbox 行（pending）；`dispatch` 前置校验 outbox 已确认（未确认拒绝，执行器零调用） |
| 「投递器只执行目标、摘要和授权均匹配的动作」 | dispatch 以记录为准三要素校验，通过后调执行器并同事务写回执（EXECUTED） |
| 「稳定键绑定业务动作与版本，不含重试次数或 Harness 名」 | opKey 唯一约束；同键重复意图 → DUPLICATE_OP_KEY |
| 「外部已执行但未写回时重启，外部效果仍只有一次」 | `dispatchUnrecorded`（崩溃模拟）→ 重启 `reconcile(opKey, RESULT_EXISTS)` → EXECUTED 补录回执，执行器不重放；同键重复意图仍被拒 |
| 「区分查到结果、确认不存在、暂不可知」 | reconcile 三分：RESULT_EXISTS→EXECUTED／RESULT_ABSENT→FAILED（同键版本化后缀有限重试，attempts 计数）／UNKNOWABLE→**FROZEN_H4**（冻结＋人工对账入口，dispatch 与再对账均拒绝） |
| 「单 Run 完成 EXPORT_ONLY」 | `pipeline.ts`：checks→candidate→export intent→dispatch→evidence；**幂等续跑**（crashAfterStep 崩溃模拟→重启续跑导出恰一次）；必需检查失败→CANDIDATE_REJECTED 零外部效果 |
| 「没有独立推进任务的定时器」 | `workflows/asef-export-v1.ts`：具名版本化单 Run 定义，契约正则断言无 setTimeout/setInterval/cron；执行器经 bindAsefExportSteps 宿主绑定 |

## 2. 先红后绿

| 阶段 | 结果 |
|---|---|
| 沙箱 m801 基线 | 契约套件加载失败（src 从零缺失＝红） |
| KimiCode 交付（统筹独立复跑） | **20 passed / 0 failed**（契约 10＋Kimi 自补单元 10）＋tsc 0 |
| 主仓集成 | **571 passed＋3 skip 零回归**（551→571＝+20） |
| 类型检查 | effects 包 tsc 0 错 |
| 评审用例 | 21/23 维持（M8-01 无 R 编号项） |

## 3. 协作记录

- Windows EPERM（契约临时目录清理）：实现侧以**作用域数据库连接**消化——句柄不阻塞 rmSync，
  契约测试未改（与 m705 的 close() API 路线并列的另一合法解法）。
- 契约计数勘误：10 例（统筹 SPEC 写 11，第三次计数笔误——记录在案）。
- 状态机（实现答复，统筹逐行核对）：INTENT → OUTBOX_CONFIRMED → EXECUTED／RECEIPT_UNKNOWN →
  reconcile → EXECUTED／FAILED／FROZEN_H4；重试须有顺序 FAILED 前驱且 action/target/digest/
  authorization 四匹配。

## 4. 边界

- 真实导出执行器与 T3 宿主实跑（一个 Run 真完成 EXPORT_ONLY）随 M8-06 集成验收（宿主绑定模式已就位）
- PR_ONLY/STAGING 目标扩展开 M8-06/M9-01
- 跨机多写、集中式数据库维持评审原判（先本机 SQLite）
