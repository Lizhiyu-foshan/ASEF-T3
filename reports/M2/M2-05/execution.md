# M2-05 执行记录：决策校验、H2 和偏离处理

- 任务: M2-05 ｜ 统筹/验收: OpenCode 主对话
- 结论: **DONE**（由 M1-03 policy 引擎覆盖，证据链完整）

## 1. 覆盖映射

| M2-05 要求 | 已有实现/测试 | 证据 |
|---|---|---|
| 决策校验（AC-08/09） | policy.evaluate：L2 无授权→REQUIRE_HUMAN/H2；L3→REQUIRE_HUMAN | packages/policy/tests/policy.test.ts（L2 push 无授权/L3 无授权断言） |
| 旧授权不复用（AC-10 核心） | evaluate：actionLevel > riskCeiling → escalated+REQUIRE_HUMAN；level L1 授权对 L2 动作无效 | policy.test "old L1 authorization cannot be reused for L2 action" |
| 有效窄授权放行 | evaluate：authorization.level ≥ actionLevel 且未过期 → ALLOW | policy.test "L2 push with valid narrow authorization allows" |
| 授权过期（AC-43 语义） | evaluate：expiresUtc < nowUtc → 授权不计数 | policy.test "expired authorization does not count" |
| H2 偏离处理 | evaluate 返回 REQUIRE_HUMAN/H2 → 上层编排器转 H2 问题 | policy 引擎＋workflow agent 步骤（M0 已验证问答通道） |
| AC-43 多身份 | P0-03 界面补测：Needs-you answeredBy=t3 pair＋session UUID（三通道身份 distinct） | reports/M0/M0-03/p0-03-execution.md §7 |
| AC-69（来源边＋权限交集） | M2-07 prototype：结构零网络自检；M2-01 intake：来源边 forwardLink 不重复计数 | reports/M2/M2-07/execution.md；reports/M2/M2-01/execution.md |

## 2. 新增测试

本任务未新增测试文件——所有断言已在 M1-03（policy.test 24 tests）＋P0-03（界面补测）中覆盖。如后续需要独立测试文件可从 policy.test 拆分。

## 3. 遗留

- 角色级授权拒绝（P0-03 遗留）→ M1+ 补测（05 §4 已记录）
- H2 人工决策的 E2E 界面流（Needs you 回答 H2 问题）在 M4-05 实测
