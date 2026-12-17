# M4-03 执行记录：预发布登记模块（候选展示／部署读回／三模式验收）——模块层

- 任务: M4-03（前置 M4-02 已满足；环境选型经 DEV-021 裁定 A＝本机受控 staging）｜ **实现: KimiCode v1.49.0**（T3 ACP，thread `mcp:2d4d7005-c47f-4864-b788-2882a657fbce`，84 秒，沙箱 D:\ASEF-T3\sandboxes\m403，T3 项目 1e24464e）｜ SPEC＋验收测试: OpenCode（统筹对话执笔，13 例先红）
- 时间: 2026-12-17T16:2xZ（SPEC＋红基线）～ 16:3xZ（Kimi 交付 84 秒）～ 16:5xZ（审查＋集成＋独立复跑）
- 结论: **DONE（模块层）**——沙箱 13/13＋tsc 0 错（统筹方独立复跑）→ 集成为 `@asef/staging` → 全量 **359 passed＋3 skipped**；10 个 tsconfig 0 错

## 1. 交付物

`packages/staging/src/staging.ts`（新增包 @asef/staging，纯内存登记簿）：

| 能力 | 机制 | AC |
|---|---|---|
| 候选登记 | `registerCandidate`：`INVALID_SHA`／`DUPLICATE_ARTIFACT` | — |
| 部署读回精确匹配（完成条件） | `stage`：观测摘要 ≠ 登记摘要 → `DEPLOY_DIGEST_MISMATCH`（反向测试）；通过 → 读回 `{env:STAGING, artifactId, sha256, deployedAt}` 精确匹配、重复部署幂等 | M4-03 完成条件 |
| AC-41 候选展示 | `acceptanceState`：staged 可见、`accepted=false`、`releaseReady=false`（STAGING 部署不构成验收） | AC-41 |
| 三模式验收 | `recordAcceptance`：RULE/HUMAN/HYBRID 逐条记录含 `signatory`；同模式重复 → `DUPLICATE_ACCEPTANCE` | AC-42 |
| 真实 STAGING 全链 | 真实环境部署/观察/工单回写 | AC-48（随 M4-05） |

`packages/staging/tests/staging.test.ts`（13 例合同测试；沙箱与主仓逐字节一致）。

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线 | src 不存在 → 1 file failed（预期） |
| Kimi 交付后沙箱 | **13/13＋tsc 0 错**（统筹方独立复跑确认） |
| 主仓集成 | 全量 **359 passed＋3 skipped**；9 包＋脚本 tsc 0 错 |

## 3. 审查记录

- 逐行审查：读回精确匹配、三模式签发人、AC-41 候选展示语义与 SPEC 逐字一致；委派前后 SPEC/tests/配置哈希未变。

## 4. 边界与后续

- 本模块为登记簿语义层；**本机受控 staging HTTP 服务**（DEV-021 方案 A 的实际环境）由统筹方按同语义搭建并做正反向实测（随 M4-04 批次执行）。
- 真实 STAGING 全链（AC-48：部署→验收→观察→工单回写）随 M4-05。
