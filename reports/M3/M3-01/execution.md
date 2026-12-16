# M3-01 执行记录：能力目录、重试上限、子任务预算、路由切换（M3 首项）

- 任务: M3-01（前置 M2-08 的依赖例外经 DEV-011b 部分签署与 DEV-012 授权覆盖）｜ **实现: KimiCode v1.49.0**（T3 ACP，thread `mcp:2dd72df6-7a94-47bb-9801-b97e8b1e166c`，沙箱 D:\ASEF-T3\sandboxes\m301，T3 项目 3607c2a7）｜ SPEC＋验收测试: OpenCode（统筹对话执笔，先红后绿）
- 时间: 2026-12-16T13:5xZ（SPEC＋红基线）～ 2026-12-16T14:0xZ（Kimi 交付，89 秒）～ 2026-12-16T14:1xZ（统筹方审查 diff＋集成＋独立复跑）
- 结论: **DONE（模块级）**——红基线（src 不存在）→ 沙箱 26/26＋tsc 0 错（统筹方独立复跑）→ 主仓集成 policy 包 52/52；全量 273 passed＋3 skipped；10 个 tsconfig 0 错

## 1. 交付物

`packages/policy/src/orchestration.ts`（新增，纯策略层，零 IO／零依赖）：

| 能力 | 函数 | 语义 |
|---|---|---|
| 能力目录（AC-06） | `buildCatalog`／`catalogAllows` | 目录外动作、未授予网络／数据域、超 harness 上限一律拒绝（`ACTION_NOT_GRANTED`／`NETWORK_NOT_GRANTED`／`DOMAIN_NOT_GRANTED`／`LEVEL_EXCEEDS_HARNESS`），短路顺序固定 |
| 重试上限 | `canRetry` | attempts 与 route-switch 双计数，任一达上限即 false |
| 子任务预算 | `allocateSubBudget`／`chargeParent` | 每维 ≤ 父剩余（父超支按 0），超支报首个维度；子消耗逐维计入父账且不改入参——**子任务不扩大权限** |
| 路由切换 | `switchRoute` | 不合格候选过滤（`UNHEALTHY`／`UNAUTHORIZED`／`LEVEL_EXCEEDS_CEILING`／`CAPABILITY_MISSING`）并留淘汰原因；稳定排序选优（successRate↓→cost↑→latency↑→id）；**usage 原样结转——换路由不刷新预算**；switches 上限 |
| 计划绑定授权（AC-10） | `authorizationUsableForPlan` | planHash 不一致→旧授权失效；过期→失效 |
| 写者 epoch 守卫（AC-07） | `assertCurrentWriter` | 旧 epoch → `EPOCH_MISMATCH`（存储层等价机制 `ledger.acquireOwnership` 于 M1-02 已有） |

`packages/policy/tests/orchestration.test.ts`（26 例，统筹方执笔的合同测试；沙箱与主仓文件逐字节一致）。

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线 | src/orchestration 不存在 → 1 file failed（预期） |
| Kimi 交付后沙箱 | **26/26＋tsc 0 错**（统筹方独立复跑确认；非采信自述） |
| 主仓集成 | policy 包 52/52；全量 **273 passed＋3 skipped**；9 包＋脚本 tsc 0 错 |

## 3. AC 覆盖（模块级）

- AC-06（未批准不得获得目录外能力）: `catalogAllows` 直接用例 ✓
- AC-07（只允许当前写者）: `assertCurrentWriter` 直接用例 ✓；存储层由 M1-02 ledger 承担
- AC-10（计划外 L2/L3 旧许可失效→H2′）: `authorizationUsableForPlan` 直接用例 ✓；升级授权本身由 policy.evaluate 已测
- 完成条件「不合格候选被过滤，换路由不刷新预算，子任务不扩大权限」: 三者均有直接用例 ✓

## 4. 边界与集成说明

- 集成适配仅两处：共享类型与 `levelRank` 改从 `./policy` 导入（沙箱内为本地副本），逻辑与沙箱实现逐行一致。
- 本模块为纯策略层；接入编排器（runtime/workflow）在 M3-02 双向交接实测时进行；真实两 Harness 交接（AC-03/04/05）属 M3-02。
- M3 阶段验收为双重交叉审计（DEV-018）：Codex 报告＋统筹方独立报告一并提交。
