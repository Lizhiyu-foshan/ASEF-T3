# M3 阶段总结（summary）

- 阶段: M3 跨 Harness 与故障恢复（docs/03 M3-01～04）｜ 报告日期: 2026-12-16
- 对象: 内容定稿见 §1 各提交；被核对提交以收口验证报告与交接卡为准 ｜ T3 v0.1.16（verified）
- 验收方式: **双重交叉审计（DEV-018）**——Codex（cross-audit.mts，DEV-011a/017 授权）＋统筹对话（OpenCode）独立报告，一并提交
- 分工: 实现 KimiCode v1.49.0（T3 ACP 沙箱 m301/m302/m303，三回合）；SPEC＋验收测试＋审查集成 OpenCode；M3-04 演练 OpenCode 亲做（M0-05 先例）

## 1. 任务状态

| 任务 | 状态 | 报告 | 溯源 |
|---|---|---|---|
| M3-01 能力目录/重试上限/子任务预算/路由切换 | DONE（模块级） | M3-01/execution.md | thread `mcp:2dd72df6`（沙箱 m301） |
| M3-02 实现包/只读接收/写权事务 | DONE（模块级＋真实双向线程 E2E） | M3-02/execution.md＋e2e-bidirectional.md | thread `mcp:2319af39`（沙箱 m302）＋E2E 四线程 |
| M3-03 受控网关/操作键/取消/UNKNOWN 对账 | DONE（模块级） | M3-03/execution.md | thread `mcp:f550b60b`（沙箱 m303） |
| M3-04 R1–R7 演练/恢复/备份/回退 | DONE | M3-04/execution.md | OpenCode 演练（M0-05 先例） |

主仓测试：**312 passed / 0 failed / 3 live skipped**（packages 275＋scripts/tests 37）。10 个 tsconfig 0 错。

## 2. 建成物

| 包 | 能力 | 关键语义 |
|---|---|---|
| policy（orchestration.ts） | 能力目录、重试上限、子任务预算、路由切换 | 目录外能力拒绝（AC-06）；子任务每维不超父剩余（不扩大权限）；**换路由 usage 原样结转（不刷新预算）**；计划哈希绑定旧授权失效（AC-10）；写者 epoch 守卫（AC-07） |
| handover | 跨 Harness 交接包、只读接收、写权事务 | 摘要密封（篡改即拒）；缺项逐类拒收且零账目（AC-05）；RECEIVED 无写权→COMMIT 唯一转移→重复消费拒绝（AC-40）；崩溃重放幂等；无方向分支（AC-04） |
| gateway | 受控网关、操作键、取消、UNKNOWN 对账 | 策略门零状态变化（AC-08/09）；丢响应先 UNKNOWN、读回补证不二次执行（AC-16）；取消不启动替代者（AC-19） |

## 3. 演练（M3-04）

AC-17 重启恢复（32 Run 逐条一致）、AC-25 定义回退（不兼容 @2 被平台拒→回退→@1 摘要不变继续出 Run）、AC-24 WIP vs 人工改动（冲突非静默覆盖）、AC-15/23 定点复跑（runtime 22＋export 6）、AC-16/19/39/40 引用本轮模块级证据。详见 M3-04/execution.md 演练矩阵。

## 4. E2E（M3-02 附带）

四个真实线程双向交接（Kimi 前半程→密封包→模块事务→Kimi 续程零追问×2 方向），事务探针验证消费前无写权/提交后仅接收方有权/重复消费拒绝。证据：M3-02/e2e-bidirectional.md。

## 5. AC 覆盖

- 直接（模块级用例）：AC-05/06/07/10（M3-01）；AC-05/06/07/40（M3-02）；AC-08/09/16/19（M3-03）
- 演练：AC-15/17/24/25（本轮真实演练）；AC-16/19/40（模块＋E2E）；AC-39（引用 M0-05＋模块）
- 随 M4 实装：AC-03/04 的真实跨 Harness 双线程腿（AC-04 受 B-04 阻塞）；网关/交接模块与 runtime 的接线

## 6. 已知限制

1. **B-04**：OpenCode Provider API key 过期，AC-04 跨 Harness 对调腿待解除后补一条 E2E
2. 三个新模块为策略/事务层；与 runtime 编排器的接线随 M4 实装（语义已由合同测试与演练覆盖）
3. M3-02 E2E 两腿均为 KimiCode 线程（跨 Harness 腿见 B-04）；AC-03 的"两个真实 Thread"已满足
4. 真实多身份拒绝路径随 M4-05（DEV-014）

## 7. M4 准入

按 DEV-019：M3 验收通过后自动进入 M4-01（授权测试仓库接入 PR_ONLY 等）。**注意**：M4-01 起涉及授权测试仓库的受控写入——范围边界（PR_ONLY、禁 push 主分支）将在 M4-01 SPEC 中定义并按 H2 提请确认，属"高风险操作"例外，不在自动推进范围内。
