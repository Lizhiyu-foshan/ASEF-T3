# M3-02 双向真实线程 E2E 记录（AC-03/04 模块外实测）

- 执行: 2026-12-16T14:3xZ ～ 14:4xZ ｜ 编排: OpenCode（GLM-5.4）统筹对话（DEV-010 允许的协调角色；交接包由 `packages/handover` 模块构建与记账）
- 交结名词: "harness" 标记为线程的提供方标签；**AC-04 跨 Harness 对调腿受 B-04 阻塞**（见 §4），本轮四个线程均为 KimiCode（两个方向的真实线程）

## 方向一 A→B（任务：登录超时 Bug 分析→修复三步）

| 腿 | 线程 | 提供方 | 交付 |
|---|---|---|---|
| A（前半程，只分析不实施） | `mcp:51705757-1fb3-4edd-b1f5-d3bd05d9afba` | acpRegistry_kimicode | `e2e/a-to-b/analysis.md`（1318 B；含 3 条 STEP: 剩余步骤） |
| 事务 | 统筹方以模块执行 | — | buildPackage（digest `7013a40e…`）→ receive `pkg-e2e-d1/opencode` ok → **消费前 hasWriteAuthority=false** → commit ok（writerEpoch 1）→ 消费后 true → 重复 commit `DUPLICATE_CONSUMED` |
| B（续程，全新线程零背景） | `mcp:af27ae9a-6c21-499a-90d7-cfcd4cfa97a8` | acpRegistry_kimicode | `fix.md`（5689 B）＋`regression-test.md`（3696 B）＋`verification.md`（3470 B），零追问（AC-03） |

事务日志原文: `sandboxes/m302/e2e/transactions-d1.json`（沙箱目录，不入库）

## 方向二 对调后 B→A（任务：部署回滚计划→runbook/演练两步）

| 腿 | 线程 | 提供方 | 交付 |
|---|---|---|---|
| A′（前半程） | `mcp:bbf3a552-ff58-4cf8-8b1d-dde2a7c32851` | acpRegistry_kimicode | `e2e/b-to-a/plan.md`（820 B；含 2 条 STEP: 剩余步骤） |
| 事务 | 统筹方以模块执行 | — | buildPackage（digest `c3a0e433…`）→ receive `pkg-e2e-d2/kimicode` ok → 消费前无写权 → commit ok → 消费后 true → 重复 commit `DUPLICATE_CONSUMED` |
| B′（续程，全新线程零背景） | `mcp:bf0e002b-8a39-4c9b-88ca-3877270b6b76` | acpRegistry_kimicode | `runbook.md`（3713 B）＋`rehearsal.md`（3725 B），零追问 |

事务日志原文: `sandboxes/m302/e2e/transactions-d2.json`

## 结论与边界

- AC-03（A 做一半交给 B，B 不再询问背景并完成）: **PASS**——两个真实 Thread（方向一）；方向二同构复验。
- AC-40（拒收、宕机、重复消费保持单写）: **PASS**——模块层合同测试＋本轮事务探针（消费前无写权／提交后仅接收方有权／重复 commit 拒绝）。
- AC-04（对调实际 Harness）: **部分**——方向对调已实测（角色互换、路径对称），但两腿均为 KimiCode 线程；跨 Harness 对调腿受 **B-04**（OpenCode API key 过期，thread `mcp:38c5f691` failed）阻塞，解除后补一条跨 Harness 腿即闭环。
- 产出物位于沙箱 `sandboxes/m302/e2e/`（gitignore 内，按"交付包不含整个工作目录"保留在环境侧；本文件为其证据索引）。
