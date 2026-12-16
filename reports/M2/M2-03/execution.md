# M2-03 执行记录：六源归并引擎（跨 Harness 委派第八例，两回合）

> 2026-12-16 本轮 Codex 直接复验。AC-66 补齐 H1 采用、调整、排除、推迟及依据记录。撤回内容仅保留来源引用。 见 [复验记录](../local-recheck.md)。

- 任务: M2-03 ｜ 统筹/验收: OpenCode 主对话 ｜ **实现: KimiCode v1.49.0**（T3 ACP，thread `mcp:b7fdf68e-f06d-4239-8ec4-fdaacbfe628a`）
- 时间: 2026-12-16T02:05Z ～ 02:12:46Z（UTC，两回合分段；T3 线程 mcp:b7fdf68e 02:10:15Z 创建、02:12:17Z 完成，02:13:44Z 提交 5d9b538。原文误以本地时间 10:05 标 Z，2026-12-16 据线程记录与提交历史更正）
- 结论: **模块级 DONE**（沙箱 10/10→主仓集成 179 passed＋3 skip＋intake tsc 0 错；2026-12-16 复核发现并修复归并隔离缺陷 FIX-1，见 §5）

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
| 2026-12-16 穷举顺序验收（统筹方补写合同测试） | merge.permutations.test.ts 3/3：六源 720 种、旧四源 24 种、多实例 5040 种输入顺序，原始输出各只有 1 种 |
| 2026-12-16 FIX-1 隔离边界修复（见 §5） | merge.isolation.test.ts 先红（5 红 2 绿）→ KimiCode 修复后沙箱 20/20＋tsc 0 错 → 主仓集成 intake 包 49/49（含 AC-34 补测 2 例）＋tsc 0 错 |

## 3. AC 覆盖（2026-12-16 对照 docs/04 原文复核后重写）

| 检查项（docs/06 §6） | 证据 | 结论 |
|---|---|---|
| AC-33（四源 24 种顺序重放） | merge.permutations.test.ts：旧四源 24 种排列原始输出唯一，一提案、四引用 | **PASS（离线重放部分）**；"再实测四类接入"依赖真实接入 → NOT_RUN |
| AC-67（六源 720 种顺序离线归并一致） | merge.permutations.test.ts：720 种排列原始输出唯一；一提案、六引用、两条业务 AC 素材 | **PASS（离线部分）**；真实六源样例随 M2-08 → NOT_RUN |
| AC-36（另一项目同文不关联） | merge.isolation.test.ts 7/7（FIX-1 后） | **PASS（模块级）**；修复前为 FAIL，见 §5 |
| AC-66（文档与纪要冲突） | merge.test.ts：同 topicTag 异 directive → conflict＋h1Required | 冲突检测 **PASS（模块级）**；"采用或排除有记录"**无实现、无用例** → 待用户定口径（05 §5 DEV-015） |
| AC-34／AC-35／AC-38 | 由 M2-01、M2-02 的实现与测试覆盖 | 见各自 execution.md |

此前本节写作"AC-66/67 已测、AC-33/36 前置已测"：AC-67 只测了 3 种排列，AC-33 的 24 种顺序从未测过，AC-36 实际不满足。2026-12-16 更正。

## 4. 观察项

- 撤回信封 directive 不参与冲突——符合 SPEC §B.9（历史保留但不影响当前判定）
- 撤回信封的 sourceRefs 保留——历史可追溯 ✓

## 5. FIX-1 归并隔离边界（2026-12-16）

- **发现方式**：统筹方对照 docs/04 AC 原文逐条核对 M2 各任务检查项时，用探针发现：同一链接、不同 `project_id` 的信号被并入同一提案（两个项目各三条来源 → 1 个提案、6 个引用）；所有无 `links` 的信号被并成一组（同项目两个互不相关的文档 → 1 个提案）。
- **影响**：违反 AC-36「另一项目同文不关联」与 SPEC B.1「无 links → 独立提案」。此前的顺序无关测试全部是单项目批次，未能暴露。
- **根因归属**：统筹方写给实现方的 SPEC（沙箱 m203 `SPEC.md` B.1）把分组键只定义为 linkRef，没有写项目维度；实现方按 SPEC 完成。**缺陷在统筹方的 SPEC，不在实现方。**
- **处置**（DEV-010 协议）：
  1. 统筹方补写验收测试 `packages/intake/tests/merge.isolation.test.ts`（7 例）。主仓与沙箱均先红：5 红 2 绿——2 绿是"同一文档多条条款仍归一案"与"单项目输出 SHA-256 回归锁"，修复后必须保持
  2. 沙箱 SPEC 追加 FIX-1：F1 分组键、F2 `projectId`、F3 输出排序键、F4 其余语义不变
  3. KimiCode 修复：thread `mcp:ba755f24-210d-4c2a-afb1-1ea00f3c2d27`（T3 线程记录：2026-12-16T12:11:16Z 创建、12:12:19Z 完成）
  4. 统筹方审查：只有 `src/merge.ts` 变化（+38／−10）；三份测试、SPEC、三个配置文件的哈希均未变，无新增文件
  5. 统筹方独立复跑沙箱：20/20＋`npx tsc --noEmit` 0 错
  6. 单写入者集成到主仓：intake 包 49/49＋tsc 0 错；全量 236 passed／3 skipped
- **回归保证**：单项目、全有链接的六源批次，输出的 SHA-256 与修复前一致（`480b75e5…2f7`）。
