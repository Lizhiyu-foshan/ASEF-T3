# M9-02 执行报告 — 灰度、观察与 H4 在隔离环境联合演练

**任务**: M9-02（backlog docs/10a #M9-02）；评审 §7.3＋backlog 验收（**用户点名 H4 演练**）
**执行**: 2026-12-23T03:0xZ（UTC）
**角色**: SPEC＋契约＋裁决 = OpenCode 统筹；四件套实现 = KimiCode（thread `mcp:e0d1ba18-7b88-4885-bfba-c0cde72f3ba5`）；**H4 联合演练 = 统筹编排**（M4-05/M6-02 先例，集成层真模块×四件套）

## 1. 交付摘要（新包 @asef/observation，集成提交 16e0119＋演练 6/6）

| 四件套 | 语义 |
|---|---|
| ObservationSpec | 批次窗口/样本阈值/错误率/p95/查询步长结构化＋校验 |
| 指标适配器 | pullWindow 步进完整性（缺口＝指标迟到）＋原始计数逐点保留 |
| ReleasePlan | 制品摘要绑定＋H3 授权引用＋**预签 H4**（条件/恢复计划 ID/签署人） |
| RecoveryPlan | validForDigest（只能回特定健康版本）＋步骤＋摘要稳定＋validateRecoveryPlan 六门 |

## 2. H4 联合演练（集成层真模块×四件套，隔离注入执行器）

| 分支 | 模块 | 结果 |
|---|---|---|
| B1 样本不足 | promote（M5 真模块） | HOLD ✓ |
| B2 指标迟到 | observation（M9-02） | 窗口不完整 ✓ |
| B3 原故障复发 | promote | METRIC_BREACH→STOPPED ✓ |
| B4 锁冲突 | release（M5 真模块） | NOT_HOLDER 拒绝 ✓ |
| B5 预签 H4 命中 | observation 四件套 | 恢复允许 ✓ |
| B6 不可逆迁移 | observation 四件套 | 冻结转人工 ✓ |

**H4 DRILL RESULT: PASS (6/6)**（evidence/h4-drill.json）

## 3. 先红后绿与协作

| 阶段 | 结果 |
|---|---|
| 沙箱 m902 基线 | 契约缺 src＝红 |
| KimiCode 交付＋统筹修订 1 例后 | **10/10 全绿**＋tsc 0 |
| 主仓集成 | **616 passed＋3 skip 零回归**（606→616＝+10） |
| 评审用例 | 23/23 维持 |
| 类型检查 | observation 包 tsc 0 错 |

- **Kimi 抓统筹缺陷第 14 例**：完整窗口夹具 2 点 vs 窗口需 20 步——按 SPEC 完整性语义修夹具（程序化 20 点）
- 计数勘误第 7 次（12 实为 10）
- 统筹自查 1 例：演练窗口 from/to 倒置（负窗口恒"完整"）——B2 初跑失败自查修正

## 4. 边界

- 演练为隔离注入执行器（无真实流量）；真实流量灰度随 M9-03 准入评审后的试点授权
- 联合演练覆盖六分支；Argo Rollouts 等真实流量控制器委托（评审 §7.2）随试点集成
