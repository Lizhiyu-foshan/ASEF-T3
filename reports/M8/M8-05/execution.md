# M8-05 执行报告 — 独立生成用例并执行先红后绿的开发循环

**任务**: M8-05（backlog docs/10a #M8-05）；评审 §四「独立生成测试」行
**执行**: 2026-12-23T02:2xZ（UTC）
**角色**: SPEC＋契约 = OpenCode 统筹；实现 = KimiCode（thread `mcp:cf107157-c26a-4baa-9b84-cf1be92ea293`）

## 1. 交付摘要（集成提交 d03e458，新包 @asef/testgen）

| 评审语义 | 实现 |
|---|---|
| 「从 AC 生成正常、反向和边界用例」 | buildTestPlan：每条冻结合同 AC 确定性生成 NORMAL/REVERSE（expectedSent 序列断言）＋BOUNDARY 用例，全部绑定 acId |
| 「模型不能改写验收预期」 | protectedDigest（规范化排序 cases JSON sha256）；verifyProtection 对任何断言改写返回 false |
| 「故意移除关键行为应让对应测试变红」 | runCases 变异检测：移除去重 → sent 序列 [1,1]≠[1,0] → 对应用例 FAIL（契约正反两例） |
| 「修复预算」 | runDevLoop：有界红绿（ACCEPTED＋attemptsUsed≤maxAttempts／BUDGET_EXHAUSTED 不接受） |

## 2. 先红后绿

| 阶段 | 结果 |
|---|---|
| 沙箱 m805 基线 | src 缺失＝套件红 |
| KimiCode 交付（统筹独立复跑） | **6 passed / 0 failed**＋tsc 0 |
| 主仓集成 | **592 passed＋3 skip 零回归**（586→592＝+6） |
| 类型检查 | testgen 包 tsc 0 错 |

## 3. 记录

- 契约计数勘误第 5 次：SPEC 写 7 例实为 6 例（Kimi 指出，Vitest 独立确认）——记录在案
- 无契约缺陷上报；用例生成规则与变异机制见实现答复（统筹抽查 testgen.ts 关键行一致）

## 4. 边界

- 确定性规则生成（非 LLM）——真实 LLM 生成评估随 M8-06 集成
- 干净快照复验随 M8-06 E2E（本层注入执行器）
