# M2-06 执行记录：需求文档导入、条款定位、版本差异（跨 Harness 委派第七例，与 M2-02 并行）

- 任务: M2-06 ｜ 统筹/验收: OpenCode 主对话 ｜ **实现: KimiCode v1.49.0**（T3 ACP 并行回合，thread `mcp:0b550f16-4bd5-4826-bbdf-68fcac24c082`）
- 时间: 2026-12-16T00:45Z ～ 00:48:56Z（UTC）
- 结论: **模块级 DONE**（docparse 9/9＋tsc 0 错 → 主仓集成 169 passed＋3 skip＋docparse tsc 0 错）

## 1. 交付物（审查后集成）

`packages/docparse/`：
- `parseMarkdownDoc`——标题层级构造 sectionPath；REQ-xxx 条款标记；status 行（APPROVED/DRAFT）；数值+单位提取为 metric（NON_FUNCTIONAL）；GIVEN/WHEN/THEN 三行组；空文档/未归类行→unparsed（AC-62 缺项标记）
- `importDoc`——状态门：APPROVED+excerpt→accepted；DRAFT→draftCandidates（不覆盖基线）；空 excerpt→rejected "missing excerpt"（AC-62 缺项不放行）；同批重复 clauseId→rejected
- `compareDocVersions`——按 clauseId 对齐的 added/removed/changed 差异（版本差异追踪）

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线 | 1 file failed（预期） |
| Kimi 交付后沙箱 | 9/9＋tsc 0 错（统筹方独立复跑确认） |
| 主仓集成 | 169 passed＋3 skip＋docparse tsc 0 错 |

## 3. AC 覆盖（分段）

- AC-60 前置（已批准无 Bug 文档独立导入）✓；AC-61 前置（重复/版本差异判定）✓；AC-62 前置（空文档/缺项标记）✓
- 全链闭环（H1 判断、AC 反查）在 M2-03 六源归并后联调
