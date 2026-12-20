# M6-01 执行记录：试点预登记、成本口径、基线、质量和样本阈值

- 任务：M6-01（前置 M4-05 DONE）；完成条件：采样前版本冻结，维护和失败成本入账，样本不足不签收益
- AC：AC-29（时间账本类别，MODEL_WAIT 不冒充人工）、AC-30（≥3 同类真实增量，失败/退回/废弃纳入）、AC-31（样本不足 → G2_VALUE=UNPROVEN＋HOLD，不得签 MVP_DUAL_GOAL_DONE）

## 1. 交付物 A：测量语义模块 `@asef/meter`（KimiCode 委派）

| 项 | 内容 |
|---|---|
| 委派 | thread `mcp:9f370fc4`（k3.1-pro,thinking，路径式定位 sandboxes\m601——新防复发纪律首次应用 ✓） |
| 红基线 | src 缺失 → 1 file failed（预期） |
| 交付 | 18/20 自报＋**如实指出统筹测试 2 处缺陷**（第三次实现方质检奏效）：①D14 我误按 accepted+done 除——SPEC 公式为 total÷accepted／total÷done；②D20 漏记 attempt 却断言计数——统筹修正两处测试 |
| 独立复跑 | **20/20＋tsc 0 错** |
| 审查 | 冻结门控（采样从预登记后开始）／类别枚举运行时校验（MODEL_WAIT 结构性不可冒充，AC-29）／五类 Attempt 计数（AC-30）／判定顺序（样本不足 UNPROVEN→质量违约 NOT_ACHIEVED→有效维度全正 ACHIEVED）／只读副本——逐字一致 |
| 集成 | 新包 @asef/meter；全量 **449 passed＋3 skipped**；18 包＋scripts tsc 0 错 |

## 2. 交付物 B：试点预登记书草案（待 USER 批准冻结）

见 `reports/M6/pre-registration-draft.md`——任务集定义、成本口径（ch.14 公式冻结）、人工基线（拟值，待 USER 批准/修订）、质量/安全/样本阈值。**USER 批准即执行 freeze（采样前版本冻结），此后不得移动球门。**

## 3. 边界

- 预登记批准后，M6-02 对照试点需真实任务采样——**是否使用真实生产任务由 USER 届时独立授权**（框架纪律；AC-58 签署分离）。
