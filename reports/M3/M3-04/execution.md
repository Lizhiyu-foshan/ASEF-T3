# M3-04 执行记录：R1–R7 演练、H4 本地恢复、备份还原、旧定义回退（M3 收口项）

- 任务: M3-04（前置 M3-03 已满足）｜ 执行: OpenCode（GLM-5.4）统筹对话（演练类任务，M0-05 先例；DEV-010 例外同 M0-05）
- 时间: 2026-12-16T14:5xZ（重启演练）～ 14:56Z（定义回退演练）～ 15:0xZ（AC-24 git 演练＋定点复跑）
- 结论: **DONE**——9 个 AC 全部有本轮新鲜证据或既有 PASS 记录引用；试验 Server 重启一次（演练要求），33 条 Run 全部终态

## 1. 演练矩阵

| AC | 演练内容 | 结果 | 证据 |
|---|---|---|---|
| AC-17 | 重启试验 T3（pid 23440 → taskkill → WMI 重启 pid 23224），比对重启前后全部 Run | **PASS**：32 条 Run 的 runId/定义/状态逐条一致（IDENTICAL），0 非终态 | runs-before-restart.txt／runs-after-restart.txt |
| AC-25 | 部署不兼容定义 m0_counter@2（payload 强制新字段 forceV2）→ 平台拒绝启动（`Missing key ["forceV2"]`）→ 回退删除 @2 → @1 摘要不变（29615f15…）→ 旧版继续出 Run（`ff142176`，完成后经 signal 收口） | **PASS** | 本文件 §2；ADR-DEV-01 基线摘要一致 |
| AC-24 | 临时 git 仓：agent WIP（stash）→ 同文件人工改动（commit）→ stash pop 产生**冲突而非静默覆盖** → 人工合并保留 base+wip+manual 三行 | **PASS**（恢复未覆盖人工改动: True） | 本文件 §3；baseRef 87b0687／manualRef 828ae70 |
| AC-15 | runtime 检查点合同测试复跑（22 例：worktree 生命周期、tool gate 超时等）＋ M0-05 §1–§5 演练记录（取消/重启恢复/代码步重入/agent 失败暂停/回执丢失） | **PASS**（引用＋复跑） | runtime.test.ts；p0-05-execution.md |
| AC-23 | export 离线包合同测试复跑（6 例：verifyExportPackage 校验链） | **PASS**（复跑） | exporter.test.ts |
| AC-16 | 网关模块合同测试（操作键；丢响应→UNKNOWN→读回补证不二次执行；UNKNOWN 不得盲目重发）＋ M3-02 E2E 事务探针 | **PASS**（本轮模块级） | gateway.test.ts；e2e-bidirectional.md |
| AC-19 | 网关取消语义（STOP_CONFIRMED→CANCELLED；STOP_UNCONFIRMED→不启动替代者；读回后如实记账） | **PASS**（本轮模块级） | gateway.test.ts |
| AC-40 | 交接包写权事务（消费前无 B 写权→commit→仅接收方有权；重复消费拒绝）＋ M3-02 E2E 双向事务 | **PASS**（本轮模块级＋E2E） | handover.test.ts；e2e-bidirectional.md |
| AC-39 | 代码重入/原生暂停/离线恢复无双派发：M0-05 §3–§5 PASS 记录＋网关"不二次派发"合同用例（UNKNOWN 阻断重发、EXECUTED 幂等） | **PASS**（引用＋本轮模块级） | p0-05-execution.md；gateway.test.ts |

## 2. AC-25 定义回退明细

1. 基线：`m0-counter.ts`（v1）SHA-256 = 29615F15…ABB6（与 ADR-DEV-01 记录一致）
2. 部署 `m0-counter-v2.ts`（version: 2，payload 强制 `forceV2` 字段）→ 热重载 "Workflows registered"
3. `workflow start m0_counter --key m3-04-drill-a` → **平台拒绝**：`The payload does not fit workflow m0_counter: Missing key at ["forceV2"]`（不兼容被强制）
4. 回退：删除 v2 文件 → 热重载 → `workflow start --key m3-04-drill-b` → runId `ff142176…`（version 1）正常启动
5. 完整性：v1 摘要不变；v2 零残留；Run 总数 33（32 快照＋drill-b），drill-b 经 signal 应答收口（result `{"bumped":1}`），全部终态

## 3. AC-24 明细

- 仓：`%TEMP%\opencode\ac24-repo`（演练后保留）
- 序列：base commit（87b0687）→ file.txt 加 "wip line" → `git stash push`（WIP 保存，stashRef 189ce12）→ 同文件加 "manual hotfix" 并 commit（828ae70）→ `git stash pop` → **冲突标记出现（未静默覆盖）** → 人工合并为 base+wip+manual → 最终断言三行俱全、无冲突标记

## 4. 边界

- AC-04 跨 Harness 对调腿仍受 B-04（OpenCode key 过期）阻塞——解除后补一条跨 Harness E2E，不影响 M3-04 本任务各 AC。
- 网关/交接模块已作为主仓包集成并测试；与 runtime 编排器的接线在 M4 实装（M3 交付为模块层语义＋本层演练）。

---

## 回溯性补记（AUD-01 重测触发，2026-12-23，统筹对话）

Codex 重测（cross-audit-M3-20261223T154843.md）确认：m0-counter.ts v1 现文件 SHA-256
（29615F15…ABB6B）与本报告记录一致；三笔临时 git 提交（87b0687/828ae70/189ce12）在指定
临时仓验证通过；v2 文件缺失与报告的删除记录一致。
未能独立重建的部分：「33 个 Run 全终态」为 M3 时代 T3 Server 侧状态（当时以 server 查询
验证），两份重启快照文件不足以完整重建该时点状态；后续阶段（T3 0.1.17 升级、M8-06
asef-export 工作流部署）使 workflows/ 目录现状态偏离 M3 时点摘要——属证据的时点性局限，
非交付缺失。本补记不改动上文历史内容。

---

## 回溯性验证补记（AUD-01 二测触发，2026-12-23，统筹对话）

Codex 二测（cross-audit-M3-20261223T155335.md）确认其余各项通过，唯一未过项为「33 个 Run
全终态」缺独立原始记录。现以 T3 Server 现存记录补验（只读查询
apps-home/.t3/userdata/statev2.sqlite workflow_runs 表）：

- Run ff1421765c7b7c3698dbd36e81d4cc66（idempotency_key＝m3-04-drill-b，即本演练第 33 个 Run）：
  **status＝completed**，started 2026-12-16T14:56:42Z，ended 2026-12-16T14:59:02Z，
  result {\"bumped\":1}——与本报告 AC-25 演练声明一致。
- 全库 Run 状态分布（2026-12-23 查询）：completed 46／stopped 3／cancelled 3＝**零非终态**；
  快照仅含 32 行系快照时点早于第 33 Run 结束。

复验命令（审计方可重放）：node scripts/probe-m3-run33.cjs（只读查询）。本补记不改动上文历史内容。
