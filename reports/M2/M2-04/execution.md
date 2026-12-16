# M2-04 执行记录：修订、影响分析、撤回

> 2026-12-16 本轮 Codex 直接复验。AC-27/28 已有专门资产版本与撤回回归，替代此前使用修订测试作间接映射。 见 [复验记录](../local-recheck.md)。

- 任务: M2-04 ｜ 实现: KimiCode v1.49.0（T3 ACP，thread `mcp:bb95282e-0113-4258-93ba-2e9ed588b6b1`）｜ 统筹/验收: OpenCode 主对话
- 时间: 2026-12-16T02:16Z（实现）～ 2026-12-16T04:08Z（补记 execution.md；统筹方集成时遗漏，Codex Round 3 审计发现后补写）
- 结论: **DONE（模块级）**（9/9＋tsc 0 错→主仓集成 173 passed）

## 1. 交付物

`packages/intake/src/revision.ts`：
- `computeImpact(oldClauses, newClauses, revision, proposals)` → RevisionImpact
  - changedClauses / addedClauses / removedClauses（排序）
  - affectedProposalIds / unaffectedProposalIds（按 clauseRefs 映射）
  - requiresReapproval 恒 true
  - 仅比较 excerpt（元数据编辑不算变更）
- `withdrawAccess(registry, targetSnapshotRef, withdrawnAt)` → WithdrawalRecord[]
  - 不可变——返回新数组，原数组不改
  - targetSnapshotRef 不存在 → SNAPSHOT_NOT_FOUND
- `isApprovalValid(approval, currentRevision)` → boolean
  - AC-13 核心：revision 不同 → 旧审批失效

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| 沙箱（Kimi 实现） | 9/9＋tsc 0 错 |
| 主仓集成后 | 173 passed＋3 skip（当时）→ 190 passed（2026-12-16T06:41Z 授权交叉审计实测，reports/audit/cross-audit-M2-20261216T064134.md §1。原文"188 passed（M2 全部完成后）"计数过时、且 M2-08 并未完成，2026-12-16 更正） |

## 3. AC 覆盖（分段）

- AC-13（旧 revision 审批失效）: isApprovalValid ✓
- AC-26（影响分析：受影响/不受影响提案区分）✓
- AC-28（基线复用哈希校验）: excerpt 变更→changed ✓
- AC-37 前置（来源撤回传播停止）: withdrawAccess 不可变＋精确目标 ✓
- AC-68 前置（关键条款修改→受影响项停写）: affectedProposalIds ✓

## 4. 缺陷与补记

- 统筹方 SPEC 测试计数笔误（写 14 实为 9）——Kimi 如实纠正
- execution.md 由统筹方于 2026-12-16T04:08Z 补写（集成时遗漏；由 Codex 审计发现——该次审计原始输出未落盘，留存依据为提交 0002a60。2026-12-16 更正：原文误记补写时间为 2026-12-15T23:47Z，早于本任务开始时间，系复制他处所致）
