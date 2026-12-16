# M2-03 执行记录：六源归并引擎（跨 Harness 委派第八例，两回合）

- 任务: M2-03 ｜ 统筹/验收: OpenCode 主对话 ｜ **实现: KimiCode v1.49.0**（T3 ACP，thread `mcp:b7fdf68e-f06d-4239-8ec4-fdaacbfe628a`）
- 时间: 2026-12-16T10:05Z ～ 10:12:46Z（UTC，两回合分段）
- 结论: **模块级 DONE**（沙箱 10/10→主仓集成 179 passed＋3 skip＋intake tsc 0 错）

## 1. 交付物

`packages/intake/src/merge.ts`（STAGE 1 核心归并＋STAGE 2 冲突/撤回）：
- 分组：links 中第一个 `github:` 条目为 linkRef；无则 links[0]；都无 ""
- sourceRefs：按 signalId 排序＋signalId+contentHash 去重
- requirementClauses（REQUIREMENT_DOC＋APPROVED，按 clauseId 排序）＋draftClauses
- decisionClauses（MINUTES，draft 标记，按 excerpt 排序）
- prototypeObservations（referenceOnly 恒 true，永不升格）
- logWindows（LOG 聚合窗口）/bugRefs
- **冲突检测（AC-66）**：同 topicTag＋≥2 个不同 directive 的 APPROVED 条目 → ConflictEntry（a/b 字典序）＋h1Required=true
- **撤回处理**：withdrawn=true 信封 → source_object_id 入 withdrawn 列表（排序去重），sourceRefs 保留可追溯但不参与冲突

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| STAGE 1（核心归并＋排序） | 六源归并 3/3＋原型不升格 2/2＋文档单源 1/1＋冲突/撤回 stub（预期红） |
| STAGE 2（冲突＋撤回） | **10/10 全绿＋tsc 0 错** |
| 主仓集成 | **179 passed＋3 skip**＋intake tsc 0 错 |

## 3. AC 覆盖（分段）

- AC-67（720 顺序离线归并一致）: 顺序无关三排列测试 ✓；六源→一提案、六引用、原型不升格 ✓
- AC-66（文档 vs 纪要冲突＋原型第三交互→H1）: 冲突检测＋h1Required ✓
- AC-33 前置（四源→单提案）: 四源子集回归在 E2E 续测
- AC-36 前置（冲突纪要并列出处交 H1）: 冲突条目含 a/b 来源 ✓

## 4. 观察项

- 撤回信封 directive 不参与冲突——符合 SPEC §B.9（历史保留但不影响当前判定）
- 撤回信封的 sourceRefs 保留——历史可追溯 ✓
