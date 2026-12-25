# Codex 交叉审计（M3–M9 全量实跑）结果与修复分诊报告

- 生成时间（UTC）：2026-12-25T15:37:11.631Z
- 政策依据：AGENTS.md §2.7a（AUD-01）＋用户 2026-12-25 指令「Codex还有额度，可以继续试进行审计验证，直至run out额度」「失败报超额了就挂起，并标注」
- **额度结果**：ALL_PLANNED_STAGES_COMPLETED_WITHOUT_QUOTA_ERROR — 额度未耗尽，无 PENDING_CODEX_QUOTA 项；7 份报告全部为 INCONSISTENT（如实入账，不记 CONSISTENT）
- **诚实声明**：本轮 7 个阶段的 Codex 交叉审计结论**全部为 `INCONSISTENT`**，没有任何一个被记为 `CONSISTENT` / `PASS`。历史 USER 验收记录不被自动撤销，今日复审报告原样保留且可公开核查。

## 1. 各阶段实审结论汇总

| 阶段 | 模型 / 通道 | 判定 | 通过比 | 配额信号 | 报告 |
|---|---|---|---|---|---|
| M8 | gpt-6.3-astra / T3 --via-t3 | INCONSISTENT | 6/11 | 无 | reports/audit/cross-audit-M8-20261225T150205.md |
| M9 | gpt-6.3-astra / T3 --via-t3 | INCONSISTENT | 5/7 | 无 | reports/audit/cross-audit-M9-20261225T151013.md |
| M7 | gpt-6.3-astra / T3 --via-t3 | INCONSISTENT | 11/12 | 无 | reports/audit/cross-audit-M7-20261225T151338.md |
| M6 | gpt-6.3-astra / T3 --via-t3 | INCONSISTENT | 10/12 | 无 | reports/audit/cross-audit-M6-20261225T151541.md |
| M5 | gpt-6.3-astra / T3 --via-t3 | INCONSISTENT | 5/7 | 无 | reports/audit/cross-audit-M5-20261225T151814.md |
| M4 | gpt-6.3-astra / T3 --via-t3 | INCONSISTENT | 7/11 | 无 | reports/audit/cross-audit-M4-20261225T152112.md |
| M3 | gpt-6.3-astra / T3 --via-t3 | INCONSISTENT | 7/8 | 无 | reports/audit/cross-audit-M3-20261225T152411.md |

所有报告中通用检查「当前全量 Vitest」「T3 版本锁（v0.1.17）」「M7/M8/M9 评审门」均为 PASS。FAIL 集中在下述三类。

## 2. 已在本轮修复闭环（无需用户决策项）

1. **M5-03 AC-53/AC-54 与 M5-04 覆盖矩阵（真实代码/验证缺陷）**
   - 根因：F03 844e239 把 requestRelease 收窄为 H3 致 H4 回滚 NO_VALID_DECISION；R17 后 R10 未注册候选 409；旧驱动复用固定目录读陈旧残留文件且不查 HTTP 状态 → HEAD 干净目录下 e2e-m5.mts R10 TypeError 崩溃
   - 修复：新增 requestRecovery(H4 专属)＋staging-service 可选 deployGuard/slotArtifactId（同步原子 CAS＋一次性 permit）＋scripts/lib/strict-recovery.mts＋修 e2e-m5.mts 用全新临时目录重跑 19/19 PASS EXIT=0＋13 例新契约测试（全量 826 通过）
2. **M4-01 execution.md 残缺（缺 §1–5）**
   - 修复：从 git 提交 0ccc4eb 逐字恢复 §1–5 原文并保留原 §6，附 dated 恢复说明（非编造）
3. **M4 summary 与 05 账本 AC 编号不一致**
   - 修复：查明 AC-27/66/69 系 summary 误写，账本与提交 0ccc4eb 一致为 AC-44/45/46，更正 summary 并加日期标记
4. **M4 summary 与 05 账本 M4-05 STAGE 2 计数不一致**
   - 修复：05 账本 M4-05 行更正为「10 执行／7 留证」并注记 3 项未留证历史缺口，与 summary 一致
5. **M7 summary §3 5 处 vs 3+2+3+1=9 计数口径矛盾**
   - 修复：核准为 5 个文件/资产类别位置（4 测试文件＋1 矩阵文件），原括号数字系 grep 注释行数单位混用，已写明各文件具体用例明细
6. **M3 summary §5–§6 仍把已解除的 B-04 标为阻塞**
   - 修复：据 f1bceaf、docs/05 §2 M3-02 与用户 2026-12-17 验收记录更正 B-04 已解除（2026-12-16T16:40Z），保留历史注记
7. **用户抓获签署两端选项不一致（OpenCode 1 项 vs T3 2 项）**
   - 修复：引擎禁止 <2 选项、presentedOptions 不一致即作废剔除＋strictOptionParity、buildHostQuestionFromRequest/resolveHostChoice、T3 工作流动态 options 真机验证，6 例契约测试

**本轮修复后验证**：全量 vitest **826 passed / 5 skipped EXIT=0**（日志 `final-precommit-vitest.log.txt`）；24 个 `tsconfig` 目标 `tsc --noEmit` 全 0（`all-tsc-summary.json`）；评审门 `asef-review.test.mjs` **23/23 PASS**（`review-gate-run.log.txt`）；`scripts/e2e-m5.mts` 在全新临时 `dataDir` 实跑 **19/19 PASS EXIT=0**（`m5-e2e-rerun-fixed.log.txt`），修复前干净目录崩溃铁证见 `m5-e2e-at-head-clean-dir.log.txt`。

提交：代码修复与测试 `dfd81c5`，证据/报告/账本 `efc07b8`（均已推送 origin/main）。

## 3. 不可回溯补造的历史证据缺口（保持 INCONSISTENT 作为已披露限制终态）

- M4/M6/M7/M8/M3 报告中的历史全量测试总数（如 273/295/312、330/346/359/371/391、449、537/551/571/586 等）与历史 tsc 零错误：有提交主题佐证，但只读审计不切换历史提交重跑，按当前 prompt「未独立复现即不计通过」判 FAIL。按 AGENTS.md §2.7a.4 不补造历史，作已披露限制永久保留 INCONSISTENT（用户明示可关闭）。
- M4-05 STAGE 2 三项检查当年未写入证据 JSON（7/10 留证）与 AC-55 当年「恰一条」原始断言：不可回溯补造（历史留证缺口永久留痕）。
- M5-03 AUD01-addendum 披露的前两轮失败演练证据当年未入库：不可回溯补造（已留本轮全新修复后 19/19 与崩溃前证日志）。

按 AGENTS.md §2.7a.4，不伪造历史、不补造当年未落盘的检查记录；除非用户明示关闭，这些项在审计中持续如实计入。

## 4. 需用户决策的事项（统筹不自行降标或修改规则）

### 1. M8-03 / M8-06 冻结契约结构缺少 I02 TaskContract v2 必备字段

M8 freeze.ts（12-23 前产物）早于 Swarm I02 compileToTaskV2（12-25）。I02 新编译器已产出合规 TaskContract v2 并在 A1/A2 使用，但 M8 历史冻结件与 `drafting/freeze.ts` 结构未升级。选项：A 立整改任务升级 freeze 输出对齐 TaskContract v2（需迁移兼容）；B 声明 M8 冻结件为 v1 历史结构、正式 v2 合同统一走 contracts/compile.ts（需在 docs/01 或 ADR 记录口径）
### 2. M8-02 真实渠道适配器未建 / M8-04 跨资产传递失效未实现 / M8 summary 6/6 DONE 与延期项表述

属 AUD-01 已披露的 backlog 级范围缺口（报告曾自行降级/延期但任务行仍标 DONE）。选项：A 立开发任务补齐（真实渠道适配器＋传递失效）；B 调整任务行状态为部分 DONE/顺延并由用户签署范围调整（禁止统筹自行降标）
### 3. M9-01 / M9-02 完整验收证明与 backlog 要求差距（M9-03 PROD_VERIFIED=false 维持 HOLD）

Codex 判 M9-01/M9-02 模块实现与测试在，但缺 backlog 完整验收证明。选项：A 补做对应验收演练；B 维持用户已签范围口径并在 backlog/账本显式登记差异为已披露限制（需用户明示）
### 4. 是否在修复后消耗 Codex 额度重跑交叉审计

剩余历史计数类 FAIL 在现有「未切换历史提交复现即 FAIL」提示规则下重跑仍大概率 INCONSISTENT。选项：A 调整 cross-audit prompt 允许只读 git show <commit> 核查历史文件而不复跑历史全量（需用户批准 prompt 规则变更），再补审；B 接受当前 7 份 INCONSISTENT 为历史复审诚实终态，集中 Codex 额度审后续 Swarm B 场景与剩余波次新交付

## 5. 附：产品层边界重申

- A1、A2 的 H3 是用户对**本地 EXPORT_ONLY 交付补丁**的正式验收；不授予业务远端推送、合并、部署权。
- `PROD_VERIFIED = false`；`MVP_ENGINEERING_DONE` 与 `MVP_DUAL_GOAL_DONE` 保持未签署，待 B 场景及剩余波次满足提案完成条件后另行申请。