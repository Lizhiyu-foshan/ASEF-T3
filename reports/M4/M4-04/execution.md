# M4-04 执行记录

- 任务：M4-04 联通观察、工单回写、复发和通知（docs/03；前置 M4-03 DONE）
- 完成条件：报告可定位，回声被抑制，复发产生关联提案
- AC：AC-14、AC-38、AC-55、AC-56（模块级；真实通知通道/工单系统接入随 M4-05 真实 STAGING 全链）

## 1. 交付物

`packages/observe/src/observe.ts`（新增包 @asef/observe，纯内存语义层，三工厂）：

| 工厂 | 能力 | AC |
|---|---|---|
| `createObservationLedger` | `notice`：`(subject, factsDigest, phase)` 三元组去重——无新事实不发送（`NO_NEW_FACTS`）；WAITING 必须带 `waitingOn`（等待可见，`INVALID_PHASE`）；`report`：phase/waitingOn/lastFactsDigest/noticeCount——报告可定位；`ingest`：PRIVATE 一律 `IGNORED_PRIVATE` 不扩散，自激回写 `SELF_WRITEBACK`、已知事实 `KNOWN_FACTS`（Issue 重开/历史补采幂等）成环即断 | AC-14／AC-38 |
| `createTicketBridge` | 先落键（PENDING→persist）再发布；回执丢失 → `UNKNOWN`，期间 `RECONCILE_REQUIRED` 禁盲发；`reconcile` 读回存在 → `SETTLED` 不重发（原评论仅一条，复核后收尾），缺失才补发一次；`store` 提供重启等价；`close` 非 SETTLED → `UNSETTLED_COMMENTS` | AC-55 |
| `createIncidentLedger` | 完整链 fileIncident→linkFix（FIXED_ACCEPTED）→markReleased（RELEASED，无 fix 拒 `NOT_FIXED`）→recordRecovery；`recurrence` 对已解决旧事件生成 `<旧id>-r<N>` 关联提案（OPEN 旧事件拒 `PRIOR_NOT_RESOLVED`）；`history` 深拷贝——旧验收/发布/恢复记录完整不可变 | AC-56 |

`packages/observe/tests/observe.test.ts`（20 例合同测试；沙箱与主仓逐字节一致）。

## 2. 委派与验证

| 阶段 | 结果 |
|---|---|
| 红基线 | src 不存在 → 1 file failed（预期，2026-12-17T16:43Z） |
| Kimi 交付 | thread mcp:6898f959（`kimi-code/k3.1-pro,thinking`）；自报告 20/20＋tsc 0 错（结构性忽略，AC-11） |
| 沙箱独立复跑 | **20/20＋tsc 0 错**（2026-12-17T16:52Z 统筹方复跑确认） |
| 审查 | 逐行对照 SPEC：检查顺序固定短路、先落键后发布、复核不重发、`-rN` 顺序编号、history 深拷贝（嵌套克隆）均逐字一致；SPEC/tests/配置哈希未变 |
| 主仓集成 | 新包 @asef/observe（src 与沙箱 SHA256 一致）；全量 **391 passed＋3 skipped**；15 包 tsconfig＋scripts tsc 0 错 |

## 3. 通道事件（委派期间）

- K3.1 Pro 平台侧策略变更：**禁用 thinking 模式被 API 拒绝**（400）；前两次委派空转（零写入，线程 mcp:9b7006b1／mcp:7f01f784）。
- 根因：kimi-cli ACP 路径 `_ModelIDConv.from_acp_model_id` 对不带 `,thinking` 后缀的模型 id 硬编码 thinking=False，且会话结束写回 config.toml（覆盖 `default_thinking`）。
- 修复：T3 委派模型 id 改用 **`kimi-code/k3.1-pro,thinking`** 后缀；T3 fallbackModelSelection 同步更新。config.toml 原样备份于 `config.toml.bak-20261217T1646Z`。同表显示 K3 系列 "Retiring Dec 18"——平台迁移中，后续委派如再现 400 按 BACKLOG 处理。

## 4. 边界与后续

- 本模块为语义层；真实通知通道/工单系统、重启演练（AC-55 真实腿）随 M4-05。
- AC-48 真实 STAGING 全链随 M4-05。
