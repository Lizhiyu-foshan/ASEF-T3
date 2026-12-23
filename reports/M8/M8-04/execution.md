# M8-04 执行报告 — 生成实施清单并自动处理基线变化（关 R05/R06）

**任务**: M8-04（backlog docs/10a #M8-04）；评审 R05/R06＋§5.1 交换物（ImplementationPlan/BaselineSnapshot/ChangeImpactRecord）
**执行**: 2026-12-23T01:5xZ ～ 02:1xZ（UTC）
**角色**: SPEC＋契约＋裁决 = OpenCode 统筹；实现 = KimiCode（thread `mcp:bf217087-de9f-4265-b72a-86e65df145c1`）

## 1. 交付摘要（集成提交 3070194，新包 @asef/planning＋两处语义修复）

| 项 | 交付 |
|---|---|
| R05 · AC-37/68 | `computeImpact` 变更判定扩展：excerpt **或** status **或** acceptanceGivenWhenThen 逐字段——APPROVED→DRAFT 撤回型翻转（正文不变）正确识别受影响提案 |
| R06 · AC-26 | `compareDocVersions` 逐字段结构化比较（excerpt/status/kind/given/when/then），字段级 before/after 序列化——Then 3 秒→2 秒不再隐形 |
| ImplementationPlan | `buildImplementationPlan`：PLAN_CYCLE_REJECTED（编译时无环）／WRITE_SCOPE_CONFLICT／AC_NOT_COVERED／UNKNOWN_AC_REF／INVALID_INPUT；规范化 JSON sha256 |
| BaselineSnapshot＋ChangeImpactRecord | 来源 revision/contentHash 变化 → 绑定资产失效（TEST 类入 reverify）；contractDigest 变化 → AUTHORIZATION 失效（**旧授权不得用于新 Attempt**）；WITHDRAWN 资产失效＋不得复用注记且不进重验；无变化零失效 |

## 2. 先红后绿

| 阶段 | 结果 |
|---|---|
| 沙箱 m804 基线 | 既有 18 例绿＋planning 契约缺模块红 |
| KimiCode 交付＋统筹修订 1 例后 | **33/33 全绿**＋tsc 0 |
| 主仓集成 | **586 passed＋3 skip 零回归**（571→586＝+15） |
| 评审用例 | **23/23 全绿**（R05/R06 转绿；17 项 R＋6 项对照全部关闭） |
| 类型检查 | intake/docparse/planning 三包 tsc 0 错 |

## 3. 协作与裁决记录（Kimi 抓统筹测试缺陷第 11 例）

- **withdrawn 断言自相矛盾**：契约 163 行精确等价 `["auth-1","test-1"]`（排除 withdrawn）与
  165 行要求 withdrawn 在同数组中带注记——不可同时成立。Kimi 按 SPEC 包含语义实现并在
  不得改测试的红线下如实上报矛盾。统筹按 SPEC 语义修正 163 行为包含式断言。
- 契约计数勘误：15 例（统筹先后写 13/31，第四次计数笔误——统一记录）。

## 4. 边界

- 计划/快照为值对象（无持久化）；真实 Run 绑定随 M8-05/M8-06 集成（效果账链路承载）
- 依赖图跨资产传播失效（资产→资产传递失效）未在本层实现（backlog「沿依赖图生成失效清单」的
  传递闭包部分随 M8-05 计划图一并评估）
