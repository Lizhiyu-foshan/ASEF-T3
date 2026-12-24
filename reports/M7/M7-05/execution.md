<!-- AUD-01 更正二（2026-12-23）：本文件历史内容保留原样。涉及：51/51 为集成时点 m705 沙箱测试总数（沙箱子集选择——未复制主仓全部测试文件，如 decisions 等；当前主仓同两目录 31+24=55，git diff 8a8f795..HEAD 为空）。二次归因更正：51→55 之差非「后续阶段新增」，而是沙箱子集选择差异。 -->
详见 reports/M7/AUD01-addendum.md（Git 留痕）。 -->

# M7-05 执行报告 — 将交接和写权放进同一事务

**任务**: M7-05（backlog docs/10a #M7-05）；评审 R07/R08/R09＋§5.2「交接只有一次提交」
**执行**: 2026-12-22T23:4xZ ～ 2026-12-23T00:0xZ（UTC）
**角色**: SPEC＋契约测试＋裁决＋审查＋集成 = OpenCode 统筹；实现 = KimiCode（thread `mcp:2834184e-78f4-4756-85de-c5d066e970e9`，两轮，kimi-code/k3.1-pro,thinking）

## 1. 交付摘要（集成提交 8a8f795）

| 评审项 | 修复 |
|---|---|
| R07 · AC-07 | `startAttempt` 事务内核对 ownership：epoch 不符 → `EPOCH_MISMATCH`；revision 不符 → `REVISION_MISMATCH`（新码）；无 ownership 行保持旧行为（向后兼容） |
| R08 · AC-40 | 删除 `handoff.consumed_utc` 全局唯一索引（schema 幂等 `DROP INDEX IF EXISTS` 迁移）；消费一次语义改由条件更新（`WHERE consumed_utc IS NULL`＋changes 判定）保证——两个独立任务可同刻各消费一次，同 bundle 二次消费仍 `HANDOFF_ALREADY_CONSUMED` |
| R09 · AC-40 | handover `receive` 持久化接收者身份；`commit` 比对——非接收者 → `WRONG_RECEIVER` 且零写权 |
| §5.2 | 新增 `commitHandoffTransfer`：单事务完成 校验→交权→新 epoch（账本计算＝旧＋1，调用方不可指定）→新 Attempt→条件消费→双证据事件（`HANDOFF_CONSUMED`＋`OWNERSHIP_TRANSFERRED`，流 `handoff:<bundleId>`）；任一步失败全回滚零副作用；`BEGIN IMMEDIATE` 串行化写者 |
| 资源 | 新增 `close()`（文件型账本关闭底层句柄）＋`getHandoff()` 读回 |

## 2. 先红后绿

| 阶段 | 结果 |
|---|---|
| 沙箱 m705 契约基线（实现前） | **9 failed / 42 passed**（51 例＝沙箱子集口径——未复制主仓全部测试选择；当前主仓同两目录 31+24=55——AUD-01 二次更正 2026-12-23） |
| 第 1 轮交付（统筹独立复跑） | **49 passed / 2 failed**（失败＝统筹测试缺陷，见 §3）；tsc 0 错 |
| 追加轮（close() 后） | **51 passed / 0 failed**（沙箱口径；tsc 0 错） |
| 主仓集成后四包联测 | **97 passed / 0 failed** |
| 主仓全量 | **493 passed＋3 skip 零回归** |
| 评审用例 | **14/23**（R07/R08/R09 转绿） |
| 类型检查 | ledger/handover 包 tsc 0 错 |

## 3. KimiCode 抓到统筹测试缺陷（第 4 例，程序合规）

- 缺陷：契约中两个文件级用例（迁移测试、双连接测试）在 SQLite 连接未关闭时 `rmSync` 临时目录 →
  Windows EPERM（Linux 不暴露，属统筹测试的可移植性缺陷）。KimiCode 未改测试、列出独立复现
  （含 WAL/DELETE 两种 journal 模式），按红线正确上报。
- 裁决：ledger 增加 `close()` API（文件型账本资源管理本就需要，生产部署亦需要）＋统筹修订测试
  先关闭再清理（文件内留裁决注释）。追加轮以 `t3 thread send` 续同一线程完成。

## 4. 单事务回滚验证（KimiCode 交付＋统筹契约覆盖）

- 契约：bundle 已消费 → 整单拒绝且 ownership/attempt/evidence 零变化；from Attempt 未终结 → 同上。
- 实现方附加证据：以重复 `newAttemptId` 制造事务后段失败 → `late-failure rollback: PASS`（ownership、
  消费状态、事件全部不变）。
- 双连接用例证明另一连接读回一致；`BEGIN IMMEDIATE` 保证写者串行。
- 进程级杀进程测试（提交前后 SIGKILL）属阶段收口 E2E 证据（M7 收口时随 e2e 演练），SQLite 事务
  原子性为机制保证。

## 5. 边界

- 跨机/集中式数据库按评审 §5.2 明示不在本轮（先本机 SQLite 版本化迁移）。
- M8-01 将把正式 Workflow 绑定到 `commitHandoffTransfer`（Run/Attempt/epoch 全链），本轮交付模块层。
