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

- 本模块为登记簿语义层；**本机受控 staging HTTP 服务**（DEV-021 方案 A 的实际环境）由统筹方按同语义搭建并做正反向实测——已于 2026-12-17T16:39Z 完成，见 §5。
- 真实 STAGING 全链（AC-48：部署→验收→观察→工单回写）随 M4-05。

## 5. 实际环境演练（DEV-021 方案 A：本机受控 staging）——2026-12-17T16:39Z

环境形态：`scripts/staging-service.mts`（统筹对话自建的验收基础设施，非框架模块）——真模块 @asef/staging 的 HTTP 壳；仅绑 `127.0.0.1:4773`（独立端口）、独立临时数据目录（`asef-m403-staging-*`）、非系统服务；**部署走真实字节落盘，读回哈希一律从磁盘文件重算**（环境观测，非内存声明）。演练驱动 `scripts/tests/m403-drill.test.mts`（12 例，纳入常驻套件防回归）。

### 正向（全部通过）

| 项 | 结果 |
|---|---|
| AC-41 部署读回精确匹配 | 真实字节（3072 B，`sha256=809fef5074222ed5907632612af51534957bf159dad8c356dbbf14d65182564d`）落盘 → 磁盘重算读回＝候选摘要；读回含 `{env:STAGING, artifactId, sha256, deployedAt}` |
| 独立三算一致 | 驱动独立哈希＝服务磁盘读回＝落盘文件（`Buffer.compare=0` 逐字节一致） |
| 幂等读回 | 同字节重复部署不产生第二次部署（保留首次 `deployedAt`） |
| AC-42 三模式签署人 | RULE(`rule:asef-policy-v1`)／HUMAN(`user:Lizhiyu`)／HYBRID(`hybrid:rule+user`) 分别 ACCEPTED → `accepted=true`、`releaseReady=true`（staged＋ACCEPTED）；`stagedAt`＝首次部署时刻 |
| releaseReady 门控 | 已 ACCEPTED 未 staged → `false`；HUMAN **REJECTED**（反向人工量表）→ staged 但不放行 |

### 反向（全部按预期拒绝，零副作用）

| 注入 | 结果 |
|---|---|
| 重复候选登记 | `DUPLICATE_ARTIFACT` |
| 坏摘要（`sha256:zz`） | `INVALID_SHA` |
| 篡改字节（3200 B，`sha256=26ec5fd54198a53d4d793c6e915f62f4ea210fca4af2f29c51dde5c80f6fbb54`） | `DEPLOY_DIGEST_MISMATCH`，环境保持未部署 |
| 未知候选部署／验收 | `UNKNOWN_ARTIFACT` |
| 同模式重签 | `DUPLICATE_ACCEPTANCE` |
| 非法模式 `AUTO` | `INVALID_MODE` |

### 验证与落账

- 演练单跑 **12/12**；全量 **371 passed＋3 skipped**（35 文件，1 skip 为 live 门控）；tsc（14 包配置＋scripts）0 错。
- 工件字节固定 → 摘要确定性可复现（上表两个 SHA-256）。
- M4-03 任务行升 **DONE（模块层＋实际环境演练）**；AC-48 真实 STAGING 全链仍随 M4-05。
