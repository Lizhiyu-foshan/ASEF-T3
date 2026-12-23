# AUD-01 交叉审计评审门禁范围

2026-12-23T16:23:25Z，Codex，基线 `137b443`。用户要求“把交叉审计模板改一下，明确门禁从 M7 开始适用”。

旧模板先对所有阶段要求核对门禁，又让 M0–M6 用当前评审套件补判。现在两个分支互斥。M0–M6 单列 N/A，不补测、不计入通过数和总数，不据此判定账实不一致。M7 起核对 05 §3 与本阶段最新机械审计报告，缺失或冲突记 FAIL。CLI 和 T3 共用 `buildStagePrompt`。机械审计逻辑和历史报告均不变。

## 隔离验证

主仓已有 M3–M9 审计在运行。以下检查在 `sandboxes/aud01-prompt-m7` 中使用本地依赖执行，时间均为 UTC。

| 时间 | 命令 | 结果 | 退出码 |
|---|---|---|---|
| 2026-12-23T16:24:09Z | `../../node_modules/.bin/vitest.cmd run scripts/tests/cross-audit-prompt.test.mts --reporter=basic` | 旧模板下 10 项失败 | 1 |
| 2026-12-23T16:24:57Z | `../../node_modules/.bin/vitest.cmd run scripts/tests --reporter=basic` | 模板、T3 解析与判定共 28 项通过 | 0 |
| 2026-12-23T16:25:42Z | `npm.cmd run typecheck:scripts` | 脚本类型检查通过 | 0 |
| 2026-12-23T16:25:42Z 起 | `../../node_modules/.bin/vitest.cmd run --reporter=basic` | 626 通过，0 失败，3 跳过 | 0 |

直接调用 `buildStagePrompt` 抽验 M6 与 M7。M6 保留全量测试与版本锁，评审门禁为 N/A。M7 要求核对对应收口行与 `reports/audit/M7-<timestamp>.md`。此处仅验证模板，未发起新审计或阶段验收。

## 主仓复测

2026-12-23T16:37:50Z，原 M3–M9 批次进程已退出。核对模板与账本相对 `137b443` 无变更后同步。原批次使用旧模板，保留其报告。

2026-12-23T16:38:11Z 起，`npm.cmd run typecheck:scripts` 退出 0，`npx.cmd vitest run --reporter=basic` 退出 0（626 通过，0 失败，T3 活体 3 项跳过）。新增 10 项模板回归全部通过。
