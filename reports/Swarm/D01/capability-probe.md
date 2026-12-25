# D01 目标主机 T3 能力实测与缺口表（Wave 0 · P0）

- **日期**：2026-12-25　｜　**目标机**：Windows（win32 x64）本机，T3 CLI/Server `v0.1.17`（与 `config/t3-version.lock` `release_version: 0.1.17` 一致）
- **探测方法**：真实 CLI 调用线上 T3 Server（端口 3773），使用已注册的纯本地工作流 `m0_counter@1`（步骤 `bump_counter` 纯计算零模型 token，提问 `probe_gate` 选项 `Continue`/`Hold`）；探测专用 `--key` 前缀 `d01-probe-*` / `d01-leak-probe-*`；**结束后全部 Run 均达终态，遗留待答问题 = 0**（`leftoverOpenQuestionsOnProbeRuns: 0`）。
- **原始证据**：`evidence/d01-probe.json`、`evidence/d01-cross-run-signal-leak.json`、`evidence/doctor-report.json`、各 `evidence/verify-*.log.txt`。

## 1. 五项能力实测结论

| 能力项 | 实测结果 | 证据与关键值 |
|---|---|---|
| **按键唯一启动** | ✅ **同键同 Run（原生支持）**，但同键异内容不报错 | 同一 key `d01-probe-idem-…` 连续三次 `start`（第三次带不同 input）：三次返回**同一 runId** `2b4685b71451a6fe76c5656056c8508f`，`workflow list` 中该 runId **仅 1 个实例**（`sameRunId: true, countInListForRunId: 1`） |
| **问答身份** | ⚠️ **原生记录回答通道与时间，但不校验业务角色身份** | `probe_gate` step `result` 实测：`{ choice: "Continue", answeredBy: "t3 workflow signal", answeredAt: "2026-12-25T03:23:04.006Z" }`。`answeredBy` 是固定通道标识（说明经 CLI `signal` 进入），**不是人或角色标识**；`questions --json` 实际结构 `{ runId, name, request: { title, choices }, askedAt, thread }` |
| **信号幂等（`--id`）** | ✅ **同 `--id` 去重**（重放返回 `Already delivered.`），但异内容同键静默忽略 | 首发 `--id d01-sig-…-1` 返回 `Delivered.` 且 Run 转 `completed`、`result {bumped:1}`；同 `--id` 重发同值和重发**不同值 `Hold`** 均返回 stdout `Already delivered.`、exit 0 |
| **停止（取消）与读回** | ✅ **取消后状态持久且不被后续信号复活** | `workflowCancel` 后 `status: "cancelled"`、`endedAt` 写入；随后对同一 Run 发 `Continue` 信号返回 `Kept until a run waits for it.`，600ms 后读回 `status` 仍为 `cancelled`、`endedAt` 不变（`statusStillUnchanged: true, endedAtUnchanged: true`） |
| **撤回与恢复读回** | ✅ **withdraw 干净停止、跨实例读回一致**；⚠️ `resume` 对非暂停 Run exit 0 空操作 | `workflowWithdraw` 后 `status: "stopped"`（按 `Option.None` 走 `stop` 分支）。全新适配器实例 `adapterB` 对 3 个 Run 独立读回 `status/result/endedAt` 与首次观测一致。`workflowResume` 对已取消 Run 返回 `ok:true`（exit 0），实测其后 `status` 仍 `cancelled`、`endedAt` 未变——**exit 0 不代表发生了恢复** |
| **双 Harness 能力** | ⚠️ **两个 Harness 实际二进制均可用，但与 `t3-version.lock` 有漂移**；模型调用受配额约束 | T3 `settings.json` 配置 4 个 provider 实例（`opencode`、`acpRegistry_kimicode`、`codex`、`claudeAgent`）。实际生效二进制：`opencode` = `D:\OpenCode\opencode-cli.exe`（`opencode v2.6.7`）✅、`kimi` = `D:\kimi-code\Scripts\kimi-cli.exe`（`1.49.0`）✅。**锁文件路径 `D:\OpenCode\resources\opencode-cli.exe` 已不存在、版本记 2.5.1，kimi lock 的 `model_slug` 为 `kimi-for-coding` 而现行执行使用 `k3.1-pro,thinking`**。按用户 Codex 周配额约束，本轮**未发起 Codex 模型调用**（记 `NOT_RUN`，不假签） |

**附加验证（跨 Run 缓冲信号泄漏测试）**：向已完成 Run 与已取消 Run 各投递一次返回 `Kept until a run waits for it.` 的信号后，启动全新 `m0_counter` Run（新 key）观察 2.5 秒不回答 → 新 Run 保持 `status: "waiting"`、`probe_gate` 步骤 `running`，**未被旧缓冲信号串答**（随后已 cancel 清理，见 `d01-cross-run-signal-leak.json`）。

## 2. 缺口表与归属任务

| 缺口编号 | 级别 | 缺口事实 | 影响的风险门 | 强制缓解措施 | 归属任务 |
|---|---|---|---|---|---|
| G-D01-01 | 高 | **同键异内容静默忽略**：`workflow start --key` 异 input 返回旧 runId；`signal --id` 异内容返回 `Already delivered.`，均 exit 0 | G04/G07/G08（版本错用、旧决定覆盖） | ASEF 本地账本在投递前持久化 `(key/id → payloadDigest)`；同键异 digest **隔离拒发**（不得依赖 T3 返回原回执代替内容校验） | D02 收件事务、I02 合同绑定 |
| G-D01-02 | 高 | **角色身份缺口**：`answeredBy` 只标通道不标人/角色；T3 signal 不校验角色、有效期、对象摘要 | G08（Chat/无权用户误批准=0） | 信号负载必须封装 `{ choice, decisionId, expectedRevision, expectedDigest, role, expiresAt }`；Run 消费时与账本 DecisionRecord 逐项比对，不符拒绝并留证 | I02、I04、U01 |
| G-D01-03 | 中 | **终态 Run 的 signal 返回 `"Kept until..."`**（适配器解析为 `"buffered"`、exit 0） | G07/G08（把暂存误当已批准） | 调用方将 `buffered` 严格视为「暂存未消费」，必须 `workflowShow` 读回确认该 Run 对应等待点已消费且状态推进；已对已完成/取消 Run 直接拒绝发送（本地前置检查） | D02 发件箱、I04 |
| G-D01-04 | 中 | **`resume` 非暂停 Run exit 0 no-op** | G07（虚假恢复报告） | `workflowResume` 后必须读回 `status` 与失败步骤重跑证据（步骤 attempts/status 变化），未变化按未恢复处理 | D02、I04 |
| G-D01-05 | 中 | **版本锁环境漂移**：opencode 实际二进制路径与版本（v2.6.7）不同于 M0 锁（2.5.1 路径已失效）；kimi 模型 slug 演进 | G01（环境可复现声明） | `asefd doctor` 已改为优先核对 T3 `settings.json` 的实际 `providerInstances.*.config.binaryPath` 并打印漂移；**`t3-version.lock` 未擅改**——重签版本锁需用户确认后另立任务 | 待用户确认重签锁；D02 doctor 完善 |
| G-D01-06 | 中 | **同步子进程与脆弱文本解析**：原 `spawnSync` 无超时；`workflowQuestions` 行对文本解析；signal 靠 `Delivered.`/`Kept until` 字符串匹配 | G07（守护进程被单一来源卡死） | 本轮已在 `t3adapter.ts` 增量交付：`timeoutMs`（默认 30s，超时抛 `T3_TIMEOUT`）、`createAsyncT3Runner`（非阻塞 `spawn`＋超时 kill）、`workflowQuestionsJson()`（对齐 `name/request`）、可选 `--id`；D02 常驻进程统一走异步路径 | D01（已完成增量）、D02 接入 |
| G-D01-07 | 低 | **CLI 无 provider 枚举子命令**（`t3 provider` 不存在），模型在线可用性不能仅凭配置推断 | G01（双 Harness 实时能力） | 配置由 `settings.json` `providerInstances` 核对；真实模型回合在不烧受限配额时另跑 LIVE 验证（单列证据） | D02 doctor、E04 |
| G-D01-08 | 计划内 | **Daemon 主循环未建**：`asefd run/status/stop` 显式返回 `NOT_IMPLEMENTED_IN_D01`（exit 3） | D02 验收项 | `asefd` 骨架与 `doctor` 已交付；D02 实现实例锁、SQLite 迁移、发件箱、启停握手后替换占位分支 | D02 |

## 3. 交付清单与检查

- 适配器增量：`packages/adapters/t3/src/t3adapter.ts`（向后兼容，`t3adapter.test.ts`/`m706` 全绿）
- 新增配置 Schema 与示例：`config/automation.config.schema.json`(+example)、`config/daemon.config.schema.json`(+example)
- 校验器：`scripts/validate-daemon-config.mjs`（Schema＋H1 并行批准引用、回环绑定、路由角色、source id 唯一性、来源类型必填引用）
- Daemon 入口：`scripts/asefd.mts`（`doctor` 实测 **8/8 PASS，exit 0**）
- 契约测试：`packages/adapters/t3/tests/d01-adapter-contract.test.ts`（6 例）、`scripts/tests/d01-config.test.mts`（5 例）
- 全量回归：`vitest` **685 passed + 4 skipped，EXIT=0**；`tsc`（adapters/t3、tsconfig.scripts）0 错；独立评审 **23/23，EXIT=0**
