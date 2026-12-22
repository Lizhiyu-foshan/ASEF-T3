# M7-02 执行报告 — 统一交付上限和业务验收判定

**任务**: M7-02（backlog docs/10a #M7-02）；评审 R10/R11＋基线 docs/01 §7 四档
**执行**: 2026-12-22T23:5xZ ～ 2026-12-23T00:0xZ（UTC）
**角色**: SPEC＋契约测试＋裁决＋审查＋集成 = OpenCode 统筹；实现 = KimiCode（thread `mcp:faa0decd-1df0-424c-a112-98c097c9c160`，kimi-code/k3.1-pro,thinking）

## 1. 交付摘要（集成提交 8a8f795）

| 评审项 | 修复 |
|---|---|
| R10 · AC-44 | `DeliveryMode` 扩为四档（与合同 target 枚举对齐）；PR_ONLY 任何情况 BLOCKED＋`PR_ONLY_MODE_NO_MERGE`（非短路，其余门禁原因照常累积）——"检查满足"≠"有权合并"；STAGING/PRODUCTION 保留全绿＋审查新鲜 → MERGE_ALLOWED 的授权合并路径；`assertRemoteWriteAllowed` 四档×push/open_pr/merge 判定表落地 |
| R11 · AC-41/42 | staging 汇总改全称判定：已录**每个**模式 decision 均 ACCEPTED 才 accepted=true；任一 REJECTED → releaseReady=false（人工否决压过规则通过，与顺序无关） |
| 枚举统一 | staging `AcceptanceMode` 增规范词 MIXED（合同 judge 口径），HYBRID 保留兼容别名；未知模式仍 INVALID_MODE |

## 2. 先红后绿

| 阶段 | 结果 |
|---|---|
| 沙箱 m702 契约基线（实现前） | **7 failed / 35 passed**（42 例） |
| KimiCode 交付后（统筹独立复跑） | **42 passed / 0 failed**；tsc 0 错 |
| 主仓集成后四包联测 | ledger＋handover＋prpolicy＋staging **97 passed / 0 failed** |
| 主仓全量 | **493 passed＋3 skip**（470→493＝+23：M7-02 11 例＋M7-05 12 例；m704 红灯契约未随本提交入库） |
| 评审用例 | **14/23**（R10/R11 转绿；C01–C06＋R01–R03＋R07–R09 不回归） |
| 类型检查 | prpolicy/staging 包＋scripts tsc 0 错 |

## 3. 测试裁决记录（不静默改测）

prpolicy.test.ts 三处（文件内留注释，历史见 git）：
1. 「合法 PR → MERGE_ALLOWED」：原在 PR_ONLY 下期待 MERGE_ALLOWED，与基线 §7 冲突——改用
   STAGING 合同表达"全绿合法 PR 可过合并评估"；PR_ONLY 全绿必 BLOCKED 由新契约覆盖。
2. 「多违规 → 原因累积」精确数组：首因增 `PR_ONLY_MODE_NO_MERGE`（模式原因居首，与既有
   EXPORT_ONLY 原因位置一致）。
3. 「合并队列」两用例：队列语义属 STAGING＋，改 STAGING 合同（PR_ONLY 队列阻断由新契约覆盖）。

KimiCode 答复「未发现契约缺陷」。

## 4. 四档×操作判定表（KimiCode 交付，统筹核验）

| 目标 | push | open_pr | merge |
|---|---|---|---|
| EXPORT_ONLY | 拒 `EXPORT_ONLY_NO_REMOTE_WRITE` | 拒（同） | 拒（同） |
| PR_ONLY | 拒 `PR_ONLY_NO_DIRECT_PUSH` | 允许 | 拒 `MERGE_REQUIRES_EVALUATION` |
| STAGING | 拒 `PR_ONLY_NO_DIRECT_PUSH` | 允许 | 模式层允许（仍须 evaluateMerge 全门禁） |
| PRODUCTION | 拒 `PR_ONLY_NO_DIRECT_PUSH` | 允许 | 模式层允许（同上） |

## 5. 边界

- M4 E2E 脚本（e2e-m4.mts）历史上用 PR_ONLY＋MERGE_ALLOWED 进入合并分支——评审明示
  "M4 如需合并，传入已授权 STAGING 合同"；E2E 脚本随 M8-06 重跑时对齐，本轮不改 E2E（scripts tsc 0 错确认无类型回归）。
- contract schema JSON 本就是四档 target，无需改动；project.config.schema 的 allowed_targets 对齐属 M7-04。
