# M3-02 执行记录：实现包、只读接收与写权事务（跨 Harness 交接）

- 任务: M3-02（前置 M3-01 已满足）｜ **实现: KimiCode v1.49.0**（T3 ACP，thread `mcp:2319af39-d058-4e9a-a212-3ac0d7edee19`，沙箱 D:\ASEF-T3\sandboxes\m302，T3 项目 ba483ed4）｜ SPEC＋验收测试: OpenCode（统筹对话执笔，22 例先红）
- 时间: 2026-12-16T14:1xZ（SPEC＋红基线）～ 14:2xZ（Kimi 交付，169 秒）～ 14:27Z（统筹方审查＋集成＋独立复跑）
- 结论: **REVIEW（模块级完成；"两个真实 Thread"的双向端到端实测为剩余项，见 §4）**

## 1. 交付物

`packages/handover/src/handover.ts`（新增包 @asef/handover，零 npm 依赖，仅用 node:crypto）：

| 能力 | 函数／机制 | AC |
|---|---|---|
| 摘要密封 | `canonicalJson`（递归键排序、忽略 undefined）＋`sha256Hex`；`buildPackage`／`verifyDigest` | 完整性 |
| 背景随包（不再追问） | `contextSummary` 必填且非空白，缺失即拒 | AC-03（模块层） |
| 双向对称 | 模块无方向分支，`from/to` 只是数据；A→B 与 B→A 同一路径 | AC-04 |
| 缺项拒收 | `REMAINING_WORK_MISSING`／`ARTIFACT_MISSING`／`UNKNOWN_FIELD_MISSING`（字段移除拒、空数组放行），拒收不产生账目记录 | AC-05 |
| 能力不越权 | `requested ⊆ granted`，超出即 `CAPABILITY_REQUEST_DENIED` | AC-06 |
| 单写者 | `receiverEpoch < currentEpoch` → `EPOCH_MISMATCH`（旧进程不得接管） | AC-07 |
| 写权事务 | ABSENT→RECEIVED（只读，无写权）→COMMIT（唯一写权转移时刻）→COMMITTED；`NOT_RECEIVED`／`DUPLICATE_CONSUMED`；崩溃重放幂等（确定性收据） | AC-40 |

`packages/handover/tests/handover.test.ts`（22 例，统筹方执笔的合同测试；沙箱与主仓逐字节一致）。

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线 | src/handover 不存在 → 1 file failed（预期） |
| Kimi 交付后沙箱 | **22/22＋tsc 0 错**（统筹方独立复跑确认） |
| 主仓集成 | handover 包 22/22；全量 **295 passed＋3 skipped**；10 个 tsconfig 0 错 |

## 3. 审查记录

- 测试、SPEC、配置哈希委派前后未变；仅新增 `src/handover.ts`。
- 错误码、检查顺序与 SPEC 逐字一致；一处**合理偏差已记录**：陈旧 epoch 检查置于 DUPLICATE_CONSUMED 之前（附注释）——旧进程重放已消费包得到 `EPOCH_MISMATCH` 而非 `DUPLICATE_CONSUMED`，本合同的争抢用例正是如此断言，两用例均通过。

## 4. 剩余项（完成条件未满足部分）

- AC-03 的证据字段要求"两个真实 Thread"：真实双线程（A 半程→交接包→B 续程→反向）的端到端实测**未跑**。模块层的双向对称测试已过，但按完成条件口径本任务记 **REVIEW**，真实双向 E2E 通过后转 DONE。

## 5. 边界

- 本模块为事务与状态机层：不落工作区文件、不调网络；真实落盘由编排器在 `hasWriteAuthority === true` 后执行（集成阶段）。

---

## 回溯性补记（AUD-01 重测触发，2026-12-23，统筹对话）

本文件 §结论 写于真实双向 E2E 之前，状态标记 REVIEW，并自述「实际双向 E2E 通过后转 DONE」。
该条件已于 2026-12-17 前后满足：真实双向 4 线程＋跨 Harness 4 线程 E2E 全过（见
reports/M3/M3-02/e2e-cross-harness.md 与 e2e-bidirectional.md；B-04 解除于提交 f1bceaf，
账本 §3 M3-02 行与 docs/05 §6 M3 签署行均记录 DONE）。原始 REVIEW 标记未回写系流程尾巴
遗漏（AUD-01 重测由 Codex 发现）。本补记仅补状态回写，不改动上文历史内容。
**当前状态：DONE（模块级＋真实双向/跨 Harness E2E）**——与账本一致。
