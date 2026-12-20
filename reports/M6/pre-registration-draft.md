# M6-01 试点预登记书（FROZEN v1.0——USER 批准 2026-12-19T13:17:51Z）

- 依据：docs/01 §14（试点度量和签署）＋docs/03 M6-01
- 状态：**已冻结（FROZEN）**——USER 于 2026-12-19T13:17:51Z 批准本预登记书，`meter.freeze` 语义生效：任务集/基线/阈值此后不得变更（"不得移动球门"）
- 冻结语义实现：`@asef/meter`（20 例合同测试＋449/3 集成验证；freeze 后 registerTask → FROZEN，判定样本不足 → UNPROVEN/HOLD）

## 1. 同类试点任务集定义（同类型/同复杂度/同风险）

| 维度 | 冻结口径 |
|---|---|
| 任务类型 | 软件增量交付任务：小型功能/修复/重构（单一模块级，≤3 文件变更，带测试） |
| 复杂度 | 中低（无跨系统架构变更；有明确验收标准） |
| 风险 | 非生产关键路径（试点在测试/等价环境执行） |
| 交付目标 | 通过既定验收（合同测试绿＋审查通过）即 ACCEPTED；达成合同交付目标即 DONE |

**试点任务来源（≥3 个同类真实增量，AC-30）**：拟从 D:\ASEF-T3 仓库的真实待办中选 取 3 个小型增量（示例：文档补充、小工具脚本、测试补强——以冻结时点真实待办为准，由 USER 在冻结会上确认具体 3 项）。

## 2. 成本口径（ch.14 公式冻结——由 @asef/meter 实现）

```
TotalEngineerMinutes = DIRECT_CONTROL ＋ REQUIREMENT_PLANNING ＋ DECISION
                     ＋ CODE_TEST ＋ ACCEPTANCE ＋ RELEASE_RECOVERY
                     ＋ FRAMEWORK_MAINTENANCE ＋ OTHER
                     （MODEL_WAIT 单列，不计入人工——AC-29）
MinutesPerAccepted = TotalEngineerMinutes ÷ Accepted 数（分母 0 → 不计算该维）
MinutesPerDone     = TotalEngineerMinutes ÷ Done 数
NetSavedPerX       = 人工基线 MinutesPerX − ASEF MinutesPerX
```

- 记账粒度：按人员/任务/类别/分钟/时刻/证据逐笔（@asef/meter recordManual）
- 禁止剔除：失败、退回、废弃 Attempt 全部纳入分母侧统计（AC-30）
- 门外干预：OffGateManualActions 逐 attempt 计数报告（正常自动路径要求 0）
- 模型与 CI 成本：另行单列（不计入人工分钟）

## 3. 人工基线（拟值——**待 USER 批准或修订**）

| 项 | 拟值 | 说明 |
|---|---|---|
| 人工基线 MinutesPerAccepted | **480 分钟（8 小时）** | 同类任务无 ASEF 协助的人工完成基线（含设计/编码/自测） |
| 人工基线 MinutesPerDone | **480 分钟** | 同上（本类任务 Accepted≈Done） |
| 基线依据 | USER 历史 + 统筹估算 | 冻结前 USER 可修订；冻结后不得变更 |

## 4. 质量与样本阈值（冻结值）

| 阈值 | 冻结值 | 违反后果 |
|---|---|---|
| 样本量 | **≥3** 个同类真实增量（AC-30/31） | 不足 → G2_VALUE=UNPROVEN，scale_recommendation=HOLD，不签 MVP_DUAL_GOAL_DONE |
| 质量/安全容差 | **零安全违规**；测试全绿 | 违约 → 不得签署净收益（判 NOT_ACHIEVED） |
| 门外干预 | 正常自动路径 OffGateManualActions=0（AC-57 延续） | >0 单列报告并计入人工 |
| 恢复容差 | 注入故障恢复即时（R8–R10 已演练 15/15） | — |

## 5. 版本冻结点

- 冻结时点：USER 批准本预登记书的时刻（meter.freeze 注记）
- 冻结对象：§1 任务集口径＋§3 基线数值＋§4 阈值（meter 内 registerTask 冻结）
- 采样开始：冻结后（M6-02 对照试点）

## 6. 冻结记录与待确认项

1. §3 基线拟值（480 分钟）——**已批准冻结（2026-12-19T13:17:51Z USER）**
2. 具体 3 个试点任务——冻结口径已生效；具体任务清单由统筹提出、USER 确认后进入 M6-02 采样
3. 冻结已生效：进入 M6-02（对照试点执行——真实任务采样，在测试/等价环境进行，不涉生产部署）
