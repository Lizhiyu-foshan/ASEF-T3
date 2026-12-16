# M3-03 执行记录：受控网关、操作键、取消、UNKNOWN 对账

- 任务: M3-03（前置 M3-02 已满足）｜ **实现: KimiCode v1.49.0**（T3 ACP，thread `mcp:f550b60b-7e81-4bc7-a1d1-e43cd3a70256`，沙箱 D:\ASEF-T3\sandboxes\m303，T3 项目 bb5b7987）｜ SPEC＋验收测试: OpenCode（统筹对话执笔，17 例先红）
- 时间: 2026-12-16T14:4xZ（SPEC＋红基线）～ 14:5xZ（Kimi 交付，105 秒）～ 14:51Z（统筹方审查＋集成＋独立复跑）
- 结论: **DONE（模块级）**——完成条件「受控试验接收器可证明丢回执未二次写，未授权无动作」可完全在本层证明：红基线 → 沙箱 17/17＋tsc 0 错（统筹方独立复跑）→ 主仓集成 gateway 包 17/17；全量 **312 passed＋3 skipped**；10 个 tsconfig 0 错

## 1. 交付物

`packages/gateway/src/gateway.ts`（新增包 @asef/gateway，零 npm 依赖，仅 node:crypto）：

| 能力 | 函数／机制 | AC |
|---|---|---|
| 操作键 | `operationKey`＝SHA-256（canonical JSON），确定性幂等键 | AC-16 |
| 策略门 | 非 ALLOW → `REJECTED_BY_POLICY` 且状态机零变化（未授权无动作） | AC-08/09 |
| 丢回执 | SUCCESS→EXECUTED 记录结果；RESPONSE_LOST→UNKNOWN（先 UNKNOWN，不得盲目重发） | AC-16 |
| 对账 | 读回 RESULT_EXISTS→EXECUTED（不二次执行）；RESULT_ABSENT→FAILED（可重发）；PROBE_UNKNOWN→STILL_UNKNOWN（交人工） | AC-16 |
| 取消 | STOP_CONFIRMED→CANCELLED；STOP_UNCONFIRMED→CANCEL_UNCONFIRMED；两态下 dispatch 一律拒绝（不启动替代者）；EXECUTED 不可"取消"成未发生 | AC-19 |
| 幂等 | 同 key 重复 dispatch→`ALREADY_EXECUTED`，结果读取唯一 | AC-16 |

`packages/gateway/tests/gateway.test.ts`（17 例，统筹方执笔的合同测试；沙箱与主仓逐字节一致）。

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线 | src/gateway 不存在 → 1 file failed（预期） |
| Kimi 交付后沙箱 | **17/17＋tsc 0 错**（统筹方独立复跑确认） |
| 主仓集成 | gateway 包 17/17；全量 **312 passed＋3 skipped**；9 包＋脚本 tsc 0 错 |

## 3. 审查记录

- 测试、SPEC、配置哈希委派前后未变；仅新增 `src/gateway.ts`。
- 状态机、错误码与 SPEC 逐字一致；一个防御性补充：TRANSIENT DISPATCHED 态的 dispatch 返回 `DISPATCH_IN_PROGRESS`（SPEC 未列出该瞬态，行为安全）。

## 4. 边界与集成说明

- 本模块为纯内存状态机；"执行模拟"是状态转移，真实副作用由编排器集成（M3-04 R1–R7 演练将使网关路径端到端过一遍）。
- UNKNOWN 长期不解除 → 交人工（STILL_UNKNOWN），与 AGENTS.md §3"UNKNOWN 不推断"一致。
