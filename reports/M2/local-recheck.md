# M2 模块复验与修复记录

- 时间: 2026-12-16T13:17:47Z ～ 2026-12-16T13:29:06Z（收口前）
- 基线为 main @ 91478f1。Codex 按本轮用户要求直接修复。以往任务的实施者、签署和原始测试记录保留。
- 当前结果为本地模块及只读 T3 查询验证。DEV-012～015 仍需有权人决定，M2-08 仍按 DEV-011b 保留至 M4-05。

## 复现与复测

| UTC | 操作 | 结果 |
|---|---|---|
| 13:18:11 | `npx vitest run --reporter=basic` | 基线 236 通过，3 跳过，退出 0 |
| 13:20:51 | `npx vitest run packages/ledger/tests/assets.test.ts packages/ledger/tests/decisions.test.ts packages/intake/tests/reference.test.ts scripts/tests/closure.test.mts --reporter=basic` | 红基线，退出 1。4 项失败，另有 2 个测试文件缺实现无法加载 |
| 13:25:41 | 上述命令增加 `scripts/tests/verdict.test.mts` | 24 通过，退出 0 |
| 13:26:23 | PowerShell 设置 `$env:ASEF_T3_LIVE='1'` 后运行 `npx vitest run packages/adapters/t3/tests/t3adapter.live.test.ts --reporter=basic` | 真实试验 Server 只读查询与审计链 3/3，退出 0 |
| 13:26～13:28 | `npm run typecheck:scripts` 和对 git ls-files '*tsconfig.json' 的每一条路径运行 `node node_modules/typescript/bin/tsc -p <路径> --noEmit` | 脚本及九个包级配置退出 0。末次修改后重查 intake 和脚本，退出 0 |
| 13:27:20 | `npx vitest run packages/intake/tests/reference.test.ts scripts/tests/closure.test.mts --reporter=basic` | 补测红基线，退出 1。无链接撤回未阻断已关联内容，未区分新增与被修改的审计报告 |
| 13:28:07 | `npx vitest run --reporter=basic` | 247 通过，0 失败，3 跳过，退出 0。新增 11 例，既有用例未改 |

## 可复核边界

- M2-03／AC-66。用冲突提案、三个来源、快照和提案摘要建立 H1 问题。问题、身份和回答写入 SQLite 证据链。ADOPT 或 ADAPT 必须同时提供 Given/When/Then，EXCLUDE 或 DEFER 禁止生成验收条款。H1 不授予执行权。见 `packages/ledger/tests/decisions.test.ts`。
- M2-04／AC-27、28。资产登记保留 predecessor_asset_id，撤回追加 WITHDRAWN。启动时在同一写事务内核对声明的资产版本、基线和摘要并固定引用，拒绝缺失或撤回版本。历史引用不被覆盖。见 `packages/ledger/tests/assets.test.ts`。调用方仍需提供可信的资产摘要，未重放生产候选。
- M2-04／AC-37、68。按项目、实例和对象识别本批撤回，阻止关联组继续输出已撤回正文。来源引用仍可追踪。撤回后重新授权需由上游提供新的有效输入批次。
- M2-05／AC-08、43。H2 绑定项目、合同、计划、版本、动作和目标。错误角色、身份、问题哈希、越界分支、过期、重复和撤销均有反例。按序号条件写入，防止并发覆盖或二次消费。调用方须传入可信身份和时钟，先通过策略检查再消费决定。没有执行外部动作。真实多身份 T3 回答与拒绝路径仍待 B-03。
- M2-05／AC-69。将允许的参考范围与项目、角色、来源 ACL、Provider 数据域和批准范围取交集并扣除排除项。仅交付快照摘要和收窄后的离线工具列表，禁止继承网页工具、网络、凭据或原始地址。用真实 ToolGate 模块检查拒绝路径。见 `packages/intake/tests/reference.test.ts`。不代表真实业务沙箱隔离实证。
- M2-07／AC-63。修正不带路径的 URL 泄露查询参数的问题。拒绝带凭据或非 HTTP(S) 地址。没有联网采集。
- 审计。按最后的结果与账实结论判定，每次运行用独立临时文件，非零退出不读结果。收口核对初末提交及工作树，拒绝测试替身作为验收证据。受控回归在 `scripts/tests/closure.test.mts`、`verdict.test.mts`。

## 接手

收口命令为 `npx tsx scripts/stage-close.mts M2 --allow-full-access`，仅限本轮用户确认的 DEV-011a 审计范围。实际结果与被核对提交另记在 05 §3 和 reports/audit/。回退按 Git 逆向撤销本轮代码与卡片更新，保留审计及失败记录，重新核对所指基线。没有表结构迁移，已追加事件不得删除。
