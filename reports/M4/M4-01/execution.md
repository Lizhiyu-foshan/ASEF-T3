# M4-01 执行记录：PR_ONLY 交付策略模块（保护检查、审查与 SHA 新鲜度、合并队列）——模块层

- 任务: M4-01（M4 首项，前置 M3-04 已验收）｜ **实现: KimiCode v1.49.0**（T3 ACP，沙箱 D:\ASEF-T3\sandboxes\m401，T3 项目 463026d2；三个线程：mcp:0ba07550 首回合触限、mcp:5edfa639 修复回合触限改错、续指令由统筹方按 M1-02 先例分段发送）｜ SPEC＋验收测试: OpenCode（18 例先红）
- 时间: 2026-12-16T17:0xZ ～ 12-17T06:1xZ（跨日分段）
- 结论: **DONE（模块级）**——沙箱 18/18＋tsc 0 错（统筹方独立复跑）→ 集成为 `@asef/prpolicy` → 全量 **330 passed＋3 skipped**；10 个 tsconfig 0 错

## 1. 交付物

`packages/prpolicy/src/prpolicy.ts`（纯策略层）：

| 能力 | 函数 | AC |
|---|---|---|
| 模式边界 | `assertRemoteWriteAllowed`：EXPORT_ONLY 任何远端写拒绝；PR_ONLY 拒直推、merge 须先评估 | AC-44 |
| 合并判定 | `evaluateMerge`：原因**累积**不短路（EXPORT_ONLY／目标分支／来源分支／零检查／失败／跳过／缺失／未审查／head·base 陈旧，常量逐字） | AC-44/45/46 |
| 合并队列 | `evaluateMergeQueueEntry`：目标前进 → `QUEUE_TARGET_MOVED`（需重测） | AC-46 |

`packages/prpolicy/tests/prpolicy.test.ts`（18 例合同测试；沙箱与主仓一致）。

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线 | src 不存在 → 1 file failed（预期） |
| Kimi 首回合 | 触限额中断（零测试写入），部分实现 15/18 |
| 修复回合 | 又触限额，且按统筹方**错误指令**改错一行（见 §3） |
| 统筹方纠偏后 | 沙箱 **18/18**＋tsc 0 错（独立复跑） |
| 主仓集成 | 全量 **330 passed＋3 skipped**；10 tsconfig 0 错 |

## 3. 过程事故与责任（如实）

1. **SPEC 缺陷（统筹方）**：合同测试第三处用例使用了类型中不存在的 `pr.targetBranch` 字段（GitHub 语义里 PR 的 `baseBranch` 就是合并目标）。实现方按 SPEC 实现的 `baseBranch` 比较原本正确；统筹方两次错误指令（先令其"修 targetBranch 比较"、修复线程又照改）把正确实现改坏。处置：恢复实现原行、修正统筹方合同测试 3 处、明确记录。
2. **请求限额两回合**：同 M1-02 先例，按分段续指令推进；第二回合仍触限后改用**全新最小上下文线程**完成一行修复（65 秒）。
3. 责任归属：实现方（Kimi）无责；SPEC 与测试缺陷、错误指令均为统筹方（OpenCode）责任。

## 4. AC 覆盖（模块级）

- AC-44（EXPORT_ONLY 不写远端／PR_ONLY 仅批准分支）: `assertRemoteWriteAllowed`＋模式/分支原因 ✓
- AC-45（跳过、零例、错误来源、旧 SHA 全部阻断）: 各拒绝原因逐类用例 ✓
- AC-46（审查后改 head/base 旧证据失效；合并队列）: STALE_*＋QUEUE_TARGET_MOVED 用例 ✓
- 真实 GitHub 仓库接入（保护规则、凭据、PR 流程实测）：**未做**——属高风险操作，待统筹方报审（§5）

## 5. 待报审（高风险操作）

真实测试仓库接入边界方案（草案）：专用最小仓库；目标分支禁直推；必需检查全过；PR 审查后 SHA 变更即失效；凭据不经过对话；全程留远端前后对照。方案细节与凭据方式（GitHub App 最小范围 vs PAT）将作为 H2 决策提请用户批准后实施。
