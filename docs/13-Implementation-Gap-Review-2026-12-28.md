# ASEF-T3 实施复核与下一轮开发建议

**2026 年 12 月 28 日 · 面向项目负责人和 Agentic Swarm · 仅评审，未改动远端仓库**

**建议保留本地试用验收，下一轮的目标是让一个未预先编写场景脚本的新任务，从自动接收到验收全程跑通。** 现有成果中，三次业务交付、四份正式合同、双通道签署、实际并行开发和干净环境 CI 都有证据。最重要的缺口集中在常驻服务与业务流程之间、测试生成与实际判定之间，以及控制台与真实运行状态之间。

| 给决策者的问题 | 复核判断 |
|---|---|
| 两个底线场景跑通了吗 | 在指定演练项目和本地导出范围内已跑通。A1 修 Bug、A2 在同一项目上迭代、B 从模糊需求到可运行原型，均有 H3 接受记录。我还从 B 的交付包独立重跑了 API 和浏览器测试 |
| 可以把新项目交给它持续自动处理了吗 | 建议先由工程师监督试用。样例之外的自动派单、长时间断线恢复、规格驱动测试和真实控制台仍缺一条可重复的完整路径 |
| 已经做好的部分还要重做吗 | 保留 T3、SQLite、现有领域包、签署引擎、Spec-Package、Wiki、隔离执行器与验收样例。把场景脚本的共同行为迁入同一条可配置流程 |
| 下一步优先投什么 | 先解决收件丢失、重复派发和执行入口，再补验收证据与任务控制。同时打通企业微信入口和真实 GitHub 状态变化。暂缓生产灰度、收益平台和新增大规模基础设施 |

**比较基线**　[12 月 25 日交接稿](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/docs/11-Agentic-Swarm-Proposal-2026-12-25.md)与此前交付的 Markdown 逐字节一致。[两次快照之间](https://github.com/Lizhiyu-foshan/ASEF-T3/compare/a3bcc87579e01889dbed758bca8d5df8e170c7e8...6c681294e18d8198c4a97c6837bba09d6852c018)，主分支从 `a3bcc87` 推进到 [`6c68129`](https://github.com/Lizhiyu-foshan/ASEF-T3/tree/6c681294e18d8198c4a97c6837bba09d6852c018)，新增 64 个提交，变更 671 个文件，其中 `reports/Swarm/` 下有大量验收资料。文件量不能用于推算功能完成率。

**口径**　下文把“仓内签署”“仓内实测”“本次复跑”“代码核对”分开。按北京时间，项目负责人在 12 月 28 日 00:02 签署了[本地试用验收](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/G-matrix/LOCAL-TRIAL-ACCEPTANCE.md)。我复算了[机器矩阵](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/G-matrix/g01-g09-matrix.json)的 SHA-256，与[签署记录](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/G-matrix/local-trial-acceptance-record.json)一致。签署覆盖 `EXPORT_ONLY`。框架的 `MVP_ENGINEERING_DONE`、`MVP_DUAL_GOAL_DONE` 未签，`PROD_VERIFIED=false`。下列差距用于确定下一轮范围，保留既有签署。

## 1. 先看三次交付究竟做了什么

### A1　已有项目修复登录缺陷

- **已交付。** 在本地 `repair-demo@10bb2cf` 上修复移动登录，补丁只涉及 `web/app.js`。T3 与 OpenCode 完成 H1、H2、H3。仓内记录显示干净副本验证 5/5，导出后重验 5/5。Edge 375×812 下有效账号单击一次只发 1 次请求，过期账号留在登录页并显示失效提示。双请求、去掉失效提示两个退化均被检出。[验收记录](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A1-formal/ACCEPTANCE.md) · [浏览器证据](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A1-formal/evidence-for-h3.json)
- **与原建议的差别。** [正式输入](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A1-formal/spec-package/r1/sources.json)是 T3 Chat 和目录材料。GitHub Issue 真实变化在 G02 单独验证，尚缺同一 Issue 自动触发 A1、最终生成补丁的贯通记录。
- **时间边界仍需补测。** 原题要求 ≤3000 ms。[冻结 AC](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A1-formal/spec-package/r1/acceptance.json)没有写入这个时限。[证据脚本](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/a1-final-evidence.mts#L123-L176)点击后固定等待 1 秒取样，2999、3000、3001 分别做常量比较。实际 `#success` 与脚本里的 `success` 比较不一致，归档明确记录了事后判定修正。保留单次请求和成功状态的证据，另用可控响应延迟和页面首次可见时间重验门限，并修正脚本。
- **隔离事故须保留为回归。** [早期执行记录](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A1-formal/containment-incident/incident.json)披露开发代理曾写到演练源仓，已留证并恢复。后续 B 在隔离克隆中移除 origin。建议把源仓只读、保护测试只读和执行前后源仓快照比对设为所有执行入口的共同要求。

### A2　沿用 A1 基线做需求迭代

- **已交付。** A1 补丁在本地集成为 `f000647`。将密码重置有效期由 15 分钟改为 10 分钟，原实现测试 3 过 2 败。修复后边界 599999、600000、600001 ms、重复兑换、并发兑换共 5/5 通过，A1 登录回归 4/4。旧时限和允许重复兑换两个退化均被检出。另有[独立复验](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/G-matrix/a2-independent-recheck.json)及 [H3 接受记录](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A2-run/ACCEPTANCE.md)。
- **确实做了变更控制。** 目录更新产生新修订，影响分析识别业务变化，旧 WRITE、H2、HANDOVER 许可撤销，旧写许可被拒。但是[准备脚本](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/a2-prepare-sign.mts#L76-L145)中先构造旧许可，再改文件和判定失效。[编码执行](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/a2-execute-verify.mts#L43-L79)在新版批准后启动。尚需证明真实旧版本编码进程进行到一半时，能停写、对账、拒收迟到补丁并重启新版本。
- **交接能力与业务验收分开看。** [双向交接](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A2-handover/evidence.json)使用 Kimi → OpenCode → Kimi，完成加、减、乘接力，验证旧写者失效。下一次把交接放到同一业务修复中，安排一次 H3 退回、修改、重新签署。目前三次 H3 正常接受不能覆盖这条分支。

### B　从一句话到可以运行的工单 MVP

- **已交付。** 入口用 T3 Chat 模拟群聊机器人，经过[澄清](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/B-run/clarification-rounds-verbatim.json)、OpenCode 甄别、Codex 设计，生成[规格 Wiki](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/specs/b-ticket-mvp/wiki/index.md)和机器可读规格包。两个 Kimi Code 执行实例分别在独立副本修改 `src/**`、`web/**`，仓内记录运行交叠 207.294 秒，再由唯一集成者合并。已证明同一种 Harness 的两个实例能够并行。不同 Harness 之间另有交接实测。[B 验收](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/B-run/ACCEPTANCE.md) · [执行记录](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/B-run/b-execution-summary.json)
- **本次独立复跑。** 从 [B 的 Git bundle](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/B-run/delivery/b-ticket-mvp.bundle) 解到新目录，核对空白骨架 `47d2d36`、候选 `8124160`、交付包摘要和两份 H2 测试摘要。6 个 API 测试全过。用交付包原生的 `EDGE_EXE` 参数指定 Linux 无头 Chromium，未修改测试代码，8 步全过。仓内原验收使用 Windows Edge。
- **实际操作覆盖。** 空列表、空标题拒绝、正常登记、甲认领、乙认领冲突、非处理人不能完成、处理人完成、重启后工单与处理人仍保留。接口测试另覆盖并发冲突、未知工单及多单正常处理。
- **复用仍需验证。** [设计脚本](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/b-design-codex-final.mts#L104-L121)已给定 HTTP 契约并读取预先准备好的保护测试，[开发脚本](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/b-execute-verify.mts#L39-L89)含固定模型、文件布局和业务提示。此次原型有真实代码和可运行制品。换一个业务题目能否自动形成可执行验收套件，仍是下一轮的核心考题。

## 2. 测试结果和证明范围

### 2.1 我的独立复核

| 检查项 | 本次结果 | 可得出的结论 |
|---|---|---|
| [GitHub Actions #63](https://github.com/Lizhiyu-foshan/ASEF-T3/actions/runs/52134975270) | [Linux](https://github.com/Lizhiyu-foshan/ASEF-T3/actions/runs/52134975270/job/161210305320)、[macOS](https://github.com/Lizhiyu-foshan/ASEF-T3/actions/runs/52134975270/job/161210305517)、[Windows](https://github.com/Lizhiyu-foshan/ASEF-T3/actions/runs/52134975270/job/161210305050)各 873 过、5 跳过、0 失败，[类型与独立检查](https://github.com/Lizhiyu-foshan/ASEF-T3/actions/runs/52134975270/job/161210305383)通过 | 上次锁文件缺少六个工作区包的问题已经修复。三平台跑同一套用例，数量不相加 |
| Linux 单独检出 `6c68129` | Node 24.24.0、npm 11.21.3，`npm ci --ignore-scripts --no-audit --no-fund` 成功，`npm test` 为 873 过、5 跳过，原 23 项独立断言 23/23 | 复现默认测试结果。GitHub CI 用 Node 22 和正常安装步骤 |
| 跳过 5 项 | T3 适配器 3 项，GitHub 实读 1 项，Daemon 连接 T3 1 项 | [仓内独立实时作业](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/G-matrix/g01-live-ci-results.json)列出相应套件 3/3、9/9、2/2，通过记录对应 `584a47e`。本次未再操作远端 Issue、T3 或付费模型 |
| 正式合同 | 用当前校验器及摘要函数重验 A1、A2、B-API、B-WEB，4/4 通过 | 已解决旧冻结件不能直接当合同使用的问题。合同结构和自身摘要通过，仍需核验关联资产 |
| 交付与追溯 | A1、A2 补丁摘要与记录相符，B 包及两份保护测试与记录一致。B API 6/6、浏览器 8/8 | A1、A2 使用[本地演练仓](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/drill-repo-baseline.json)，当前 GitHub 快照未包含其完整基线。本次没有独立重跑两者的业务应用 |
| TypeScript 扩展检查 | 现行 `tsconfig.scripts.json` 为 0 条诊断。按实际编译依赖计算，另有 21 个脚本未纳入。沿用现有选项加检后，8 个文件有 32 条诊断 | 当前 CI 是绿的。新增驱动的类型风险仍在，其中 `g-offline-and-scenario-matrix.mts` 占 21 条。这些是静态诊断，不能换算成 32 个运行失败 |

### 2.2 G01–G09 逐项核对

[仓库验收矩阵](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/specs/G01-G09.md)记录 9/9 PASS。下表按原建议检查各项证据能支持多大的使用范围，避免将演练验收扩大为任意项目的自动化保证。

| 编号 | 已有证据 | 还需补的证据 |
|---|---|---|
| G01 干净环境 | 三系统和类型检查 4/4，独立用例 23/23 | 扩展脚本全量类型检查，收口时核验 23 个指定 ID 和跳过数 |
| G02 真实采集 | [T3 消息、目录和真实 Issue 标题变化](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/G-matrix/g02-live-results.json)，重复投递 100 次只接受 1 次，演练仓已恢复归档 | 企业微信群真实 @、编辑撤回、分页和关闭重开。相同业务修订换投递 ID 也应只产生一次有效动作 |
| G03 归并与规格 | [四源 24、六源 720 种排列](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/G-matrix/phase1-offline-results.json)，得到一致归并结果，缺源和单来源另测 | 多通道分时到达同一业务键时，旧 Run 被唤醒，不能因多条事件重复派工 |
| G04 合同与变更 | 两个旧件迁移，新合同可校验，旧授权撤销 | 追溯到逐条 AC 对应的真实结果。A1、A2 的规格和执行测试摘要需要统一 |
| G05 测试可信度 | 七类缺证或错误判定有拒绝测试，三次交付共 6 个退化被检出 | 未知业务自动生成测试的语义正确性，以及未能自动判定时转人工的明确路径 |
| G06 写权与并行 | 双向交接、隔离并发与单点集成真实可见 | 同一业务任务切换执行者、执行中换版、旧进程停止和跨目录写入拦截的连续证据 |
| G07 常驻与恢复 | 关页面后继续采集、隔离 T3 停机、重复启动拒绝、重启后 4 个不同 Run | 修复发件箱读回，改用实际业务工作流，对比事件、任务、最终回执与制品 |
| G08 控制与权限 | 控制台 API 13 项契约测试，签署通道冲突冻结、选项一致性、聊天与批准分离 | 真实页面操作和 T3 停止读回。Daemon 进程停止与业务 Attempt 停写要分别验证 |
| G09 真实交付 | 三份 H3 和独立复验记录，B 本次可独立复跑 | A1/A2 可移交基线、过程中的人工干预记录、未决业务动作清单及真实退回流程 |

## 3. 最影响下一轮的六个缺口

### 3.1 默认 Daemon 还没有接到完整业务流程

我按正常接口写入一条隔离事件，读到的发件箱顶层包含 `sourceInstance、deliveryId、objectId、revision、operation、payload`。[投递器](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/runtime/src/daemon/outbox.ts#L9-L21)直接把它作为工作流输入。[示例配置](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/config/daemon.config.example.json#L9-L13)选择 `asef-export`，该[工作流](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/workflows/asef-export-v1.ts#L20-L45)需要 `storePath、exportDir、contractId、digest`。两个接口在顶层所需字段上匹配 **0/4**。在仓内没有找到负责完成从原始事件到有效合同的默认接入工作流。

G07 的[演练配置](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/g02-g07-topup.mts#L110-L125)指定 `m0_counter`。它可以证明通知能抵达 T3。当前 [Daemon](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/asefd.mts#L255-L285)收到 `runId` 即可登记送达，业务接收确认和实际完成仍需另外跟踪。也不能把四次启动推断为四次开发成功。

**改进。** 新增版本化的 T3 接入工作流，只接收已持久化的事件引用。按项目、来源对象、业务键、提案修订查找活动所有者。新任务申请一次启动，已有任务追加证据或发起变更。交付分支在 H2、执行、独立验证通过后调用导出。分开记录已排队、已投递、业务已消费、待人决策、已交付和已接受。保留 T3 唯一推进权。

### 3.2 采集仍存在漏收、重复通知和状态缺失

以下为本次调用真实模块的隔离试验。本次复核没有写入任何远端业务仓。

| 试验 | 实际观察 | 为什么要修 |
|---|---|---|
| 目录扫描后模拟在写入 Inbox 前中断，再以原游标文件新建监听器 | 首次发出 1 条，重建后相同文件发出 0 条，此时 Inbox 尚未持久化 | [监听器](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/intake/src/listeners/directory.ts#L166-L217)先写[文件游标](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/intake/src/listeners/store.ts#L31-L38)，[运行循环](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/runtime/src/daemon/runner.ts#L142-L157)稍后才提交数据库。中断窗口可能造成永久漏收 |
| 同一对象按 `v2/d1、v2/d1、v2/d2、v1/d3` 送达 | 当前版本正确留在 v2，待发通知总数依次为 1、1、2、3 | [去重键](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/runtime/src/daemon/inbox-db.ts#L307-L355)依赖投递 ID。换投递 ID 的同版以及迟到旧版仍入发件箱。此处实测的是通知数，未声称已发生三次编码 |
| 模拟开放 Issue 列表依次有该项、消失、原样重现 | 发出事件数 1、0、0 | [GitHub 轮询](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/intake/src/listeners/github-poll.ts#L32-L108)默认取 50 项，只读编号、标题、正文、状态。没有分页、全状态历史或关闭与重开事件补读 |

**改进。** 监听器返回事件和待提交的下一游标。持久收件成功再确认游标，或先写可靠的本地暂存队列。按“投递唯一”和“业务版本唯一”分层处理，迟到项只留历史。补齐 Issue 评论、标签、关闭和重开，PR 新提交、检查状态和分支基线变化。让 `branch、intake_label` 与各源周期在[运行入口](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/asefd.mts#L173-L263)实际生效。统一 PRD 权威状态，[旧文件适配器](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/intake/src/adapters.ts#L187-L202)未指定时仍默认 APPROVED，目录监听却默认 DRAFT。

### 3.3 真实业务测试通过了，自动生成器仍会选错测试

我将[已签 B 规格中的 8 条 AC](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/specs/b-ticket-mvp/acceptance.json)原样传入 [buildSemanticSuite](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/testgen/src/semantic.ts#L118-L194)。这项独立试验和交付包的实际测试使用不同入口。

| 条款 | 应验证的行为 | 当前自动生成结果 |
|---|---|---|
| AC-01 | 初始查询成功且列表为空 | 两个通用 `GENERIC_SCENARIO`，期望仅为 `satisfied=true` |
| AC-02 | 空标题返回 400，工单数不变 | 并发认领 |
| AC-03 | 两次有效登记生成不同 ID | 重置链接时限、重复兑换和并发兑换 |
| AC-04 | 两人认领，只有一人成功 | 生成了并发认领，仍需验证失败方 409 和双方回读一致 |
| AC-05 | 无权完成、合法完成、重复完成 | 并发认领 |
| AC-06 | 重启后工单状态与负责人保留 | 含重启回读，也附带认领竞争 |
| AC-07 | 浏览器登记、认领冲突与完成 | 仅并发认领 |
| AC-08 | 安装、启动、停止与测试 | 重置链接时限、重复兑换和并发兑换 |

“有效登记”的“有效”和“重置数据”的“重置”都命中了密码逻辑。**不能把受保护测试的通过率当成从自然语言自动产出正确用例的成功率。** 建议由模型输出结构化的前置数据、操作、可观察预期和判定方式。程序校验驱动能力并编译真实测试。找不到执行器时标 `NOT_RUN` 或转人工量表。把 B 八条、两个此前未见的业务领域以及典型误分类词加入回归。每条强制 AC 都要能用一个针对性的错误变体证明它真的能判错。

### 3.4 个别验收数字比底层证据更强

**G04 的 100% 追溯率。** [报告生成逻辑](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/g-offline-and-scenario-matrix.mts#L132-L163)检查引用、任务、判定者和命令是否存在。场景共用日志存在且长度超过 50 个字符即可计入证据。缺少逐条匹配的实测测试 ID、候选 SHA、结果与保护摘要。按文件字节复算后的差异如下。

| 场景 | acceptance.json 的 protectedDigest 对比实际保护测试 | 执行侧交叉核对 |
|---|---|---|
| [A1](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A1-formal/spec-package/r1/acceptance.json) | 两条值分别为 60 和 62 位，均不等于归档测试摘要 | [执行元数据](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A1-formal/formal-meta.json)记录的摘要与实际文件相符 |
| [A2](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A2-run/spec-packages/repair-demo/a2-reset-10min/r2/acceptance.json) | 4 条均为 `e3b0c442…`，对应空内容。实际文件为 `d3f5029a…` | [执行元数据](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/A2-run/a2-meta.json)记录的摘要与实际文件相符 |
| [B](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/specs/b-ticket-mvp/acceptance.json) | 8/8 对应实际 API 或浏览器测试文件 | [H2 包](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/B-run/b-h2-bundle.json)、归档和解包后的测试文件一致 |

这里发现的是**规格与执行证据不一致**。A1、A2 有独立执行凭据。建议沿用 B 中计算真实文件摘要的做法，在签署前固化，用 `AC → check_id → suite_digest → candidate_sha → result_id` 逐条核对。保留旧签署，追加更正说明，不覆盖历史。

**G07 的停机恢复。** [实际记录](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/G-matrix/g07-live-drill.json#L27-L45)有 4 个不同 Run，停止前后两次数据库查询均报 `no such column: state`。表定义用 [`status`](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/runtime/src/daemon/inbox-db.ts#L205-L214)，[演练查询](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/g02-g07-topup.mts#L150-L161)用 `state`，且[通过判定](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/g02-g07-topup.mts#L263-L284)没有纳入读回错误。修复后逐一匹配事件、意图、Run 和消费回执，缺记录即阻断。另给[旧导出工作流](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/workflows/asef-export-v1.ts#L98-L139)补写前、写后回执前、回执后故障测试，避免重入生成新时间或用 `already-executed` 覆盖首张回执。

**G09 的人工动作和未决操作。** [当前生成器](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/g-matrix-report.mts#L101-L125)以 T3 待答列表为空判未决操作为零，以补丁路径和写域检查支持 Agent 实现结论。这些检查有用，但无法排除手工启动脚本或缺回执操作。下一轮只需在流程日志记录触发来源、发起者、动作、授权和回执。已批准的人类决定单独列示，不需要先建效率指标平台。

### 3.5 有签署引擎和控制 API，尚缺真正可用的操控页面

已经有[多通道签署](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/policy/src/signing/engine.ts)、选项一致性、冲突仲裁、过期票拒绝、[挂起与修改意见](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/sign-session.mts#L111-L151)及五页 Wiki。它们值得继续使用。[控制台 API](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/gateway/src/console/api.ts#L61-L150)提供内存状态和 Chat 处理，[服务器](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/gateway/src/console/http-server.ts)返回 JSON。我检索到的控制台启动调用在契约测试中。主仓未见整套前端与持久化任务、真实 T3 控制的连接。B 的工单网页属于交付的业务产品。

**先上线三个视图。** 第一屏配置项目、来源、角色模型及交付上限，显示最近同步、积压和缺口。第二屏展示收件、依据、规格差异、Wiki 和项目 Chat，正式批准继续使用原签署引擎。第三屏展示运行依赖、写者、预算余量、暂停或取消的实际读回、逐 AC 证据及 H3 退回。页面关闭、服务重启后从持久记录恢复。仅当执行端确认停写才显示已暂停。

### 3.6 跨 Harness 的能力已经实测，配置驱动还需完成

[已裁定的规则](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/docs/12-Agentic-Swarm-Assessment.md)允许两个隔离任务并行和唯一集成者，早先的串行限制已按 DEV-024 修订。后续重点在执行入口。现有 [automation 配置](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/config/automation.config.example.json)可填 `route_by_step`，但 B 的开发驱动直接指定 Kimi 模型，A1、A2 和 B 的运行路径仍有本机目录与场景常量。建议执行时从批准的计划解析实际角色、模型、允许写域、预算和回退链，生成可读的路由记录。先证明只改配置能够替换一个执行角色，再验证两种不同 Harness 的并行协作。

## 4. 原交接稿 18 项任务对照

“已验证”限于表中明确的对象。“部分”表示已有代码或试验，但原建议仍有可点验的缺项。此表供开发分工，区别于项目负责人的本地验收记录。

| ID | 当前判断 | 已落地的工作 | 下一步开发或复核 |
|---|---|---|---|
| F01 | 原阻断已解除 | 安装、三系统 CI、原 23 项、旧 M8 脚本纳入检查 | 新增场景驱动全量纳入，清理 32 条诊断 |
| F02 | 部分 | [严格候选检查](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/checkrunner/src/candidate.ts)与交付版本校验、保护测试 | 严格判定用于全部最终入口。统一旧阶段规则及多位里程碑解析 |
| F03 | 本地范围已验证 | [H3 发布和 H4 恢复分离](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/release/src/release.ts)，本地导出上限 | 保持现有范围。只有上调交付档位时才另验真实环境写入和恢复 |
| F04 | 部分 | [账本交接](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/ledger/src/ledger.ts)、旧代次拒绝、工具写权与隔离副本 | 对所有实际执行器验证进程退出、目录边界和撤权，不只检查补丁 |
| D01 | 已有探测与配置 | T3 版本锁、[探测](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/d01-t3-probe.mts)、配置校验、异步 T3 命令 | 安装后测试实际主机路径和接入流程兼容性，来源独立超时 |
| D02 | 部分 | 进程启停、单实例锁、SQLite Inbox/Outbox、断线积压和补投 | 统一监听游标与收件，加入业务接收确认和启动后的在途核对 |
| I01 | 部分 | T3 Chat、目录、GitHub 监听及[多消息上下文实测](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/reports/Swarm/context-collector/live-multiturn-context-proof.json) | 优先企业微信。补 GitHub 历史事件、权限撤回及关联键 |
| S01 | 部分 | [模型提取](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/drafting/src/extract.ts)、设计路由、Spec-Package、短路径 Wiki、独立意见 | 新业务自动澄清、缺项阻断、驳回后产生新版本 |
| I02 | 合同已验证，恢复待补 | [合同编译](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/contracts/src/compile.ts)、H1/H2 绑定、补丁与包读回 | 规格摘要一致性及真实导出在三个中断点恢复 |
| U01 | 部分 | 本机 HTTP、控制 API、Chat 不代签、签署 Wiki | 实际页面接持久收件、提案、差异和配置 |
| S02 | 部分 | 针对既有样例的语义测试、独立判定和六个错误变体 | 修复真实 B 条款误分类。新领域先出可审阅测试再派开发 |
| I03 | 部分 | [影响比较](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/planning/src/impact.ts)、[传播](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/planning/src/propagation.ts)、旧许可失效 | 在真实在途任务验证停止、晚到结果处理和重验 |
| I04 | 部分 | [执行循环](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/checkrunner/src/pipeline.ts)、预算内重试、真实实现与独立复验 | 统一 T3 入口，从获准配置解析执行角色、路由、预算和权限 |
| U02 | 未见完整交付 | 已有控制请求、签署与报告能力 | 运行画面、事件续传、真实暂停、取消、退回及重签 |
| E01 | 指定场景已签 | A1 和 A2 连续本地交付，均有独立复验 | 补可移交基线或可重复初始化器，用实际 Issue 驱动整条链 |
| E02 | 已验证同类实例并行 | [隔离执行器](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/packages/runtime/src/parallel.ts)、实际时间交叠、冲突降级和串行集成 | 不同 Harness 同时执行两个独立开发任务，验证只改配置即可切换 |
| E03 | 指定场景已签且可复跑 | B 从需求到工单 MVP，交付可解包运行 | 第二种业务从空白模板启动，无须新写场景专用脚本 |
| E04 | 已签本地试用，证据需补强 | 9 项矩阵、项目负责人签署、B 运行说明 | 修正报告检查逻辑，补部署到新机器的操作手册和独立移交验证 |

**同步文档。** [README](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/README.md#L55-L80)还写 640 例，[开工评估](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/docs/12-Agentic-Swarm-Assessment.md#L137-L144)仍写 B 未开工，[进度交接卡](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/docs/05-Development-Progress.md#L7-L17)同时出现已签与等待设计。建议把历史评估标注为当时快照，首页显示最近验收提交、当前 HEAD、运行链接、缺口和下一动作。此前 M3–M9 的交叉审计有历史不一致记录，按 DEV-026 保留已披露限制和后续修复证据，避免将历史审计直接套作当前判定。

### 开发复验入口

以下可在固定提交的干净副本中使用。前两行验证框架，后面的只读检查把 B 的 8 条验收标准交回通用生成器，观察输出的测试动作。运行前依照仓库锁文件安装依赖。

```bash
npm test
node --import tsx --test scripts/review/asef-review.test.mjs
node --import tsx -e '
const { buildSemanticSuite } = require("./packages/testgen/src/semantic.ts")
const acs = require("./specs/b-ticket-mvp/acceptance.json")
const { cases } = buildSemanticSuite({ acceptance_criteria: acs })
for (const ac of acs) {
  const actions = cases.filter(c => c.acId === ac.id).map(c => c.action)
  console.log(ac.id, ac.then, actions)
}
'
```

要复验 B 成品，另用 Node 24 及以上环境，从仓内 `reports/Swarm/B-run/delivery/b-ticket-mvp.bundle` 克隆到新目录，依次执行 `npm ci`、`npm test`、`npm run test:e2e`。浏览器测试默认找 Windows Edge，其他环境通过 `EDGE_EXE` 指定兼容浏览器。本次 Linux 环境自带的 Chromium 启动器缺少实际二进制文件，首次连接未成功，另在独立目录准备 Chromium 138 后原测试通过。无须修改交付包。

## 5. 下一轮建议按三个交付批次实施

**建议继续采用单机轻量 Daemon + T3 + SQLite。** 当前瓶颈是现有环节之间缺少可复验的交接，不需要先更换数据库或增加第二套流程引擎。以验收结果排期，允许下一批提前做接口设计和只读调研。

### 第一批　P0　先让自动收件可靠，让验收可复算

| 开发单及责任 | 修改内容 | 完成条件 |
|---|---|---|
| R1 运行时与接入 | 监听器延迟确认游标，加入业务唯一键，区分乱序、冲突、撤回和补证。维护活动任务映射 | 在扫描后、提交后、通知后各中断一次并恢复。事件不丢，同版有效派单 1 次，旧版可审计且不产生新变更任务 |
| R2 验收与账本 | 修正 G07 数据库查询、G04 逐条证据校验、G09 未决项核对及 A1 取时和 hash 判断 | 任一数据库读错、错误 SHA、替换测试、缺结果或空回执均不能通过。用已签 B 回归，旧 A1/A2 附更正记录 |
| R3 工程维护 | [脚本编译范围](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/tsconfig.scripts.json)改为自动覆盖并明示例外。统一[收口脚本](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/scripts/audit-stage.mts#L154-L168)对指定断言 ID 的要求 | 8 个文件 32 条诊断清零，三系统 CI 4/4，独立 23/23。20 项通过或跳过必需项均不得判绿 |

### 第二批　P0　从真实来源跑一个没有专用脚本的新任务

| 开发单及责任 | 修改内容 | 完成条件 |
|---|---|---|
| R4 T3 与执行框架 | 建共享接入工作流和任务主流程。把 A1/A2/B 驱动内可复用步骤抽出，计划决定模型、写域、预算和检查 | 一个正常任务和一个中断恢复任务均从真实来源走到 H3。人工只参与澄清及正式决定，无手工拼接、搬运或重新派工 |
| R5 需求与测试 | 从 AC 编译动作与预期，测试角色单独维护套件。为未知操作生成待补证项，禁止通用布尔值代替真实观测 | B 的 8 项逐条对准，误分到密码测试 0 项。新题至少检出两个针对性退化，测试与产品实现分开授权 |
| R6 接入与交互 | 按 [DEV-024 至 DEV-032](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/6c681294e18d8198c4a97c6837bba09d6852c018/docs/05-Development-Progress.md#L370-L381)的方向，优先接一个获准企业微信群，补 GitHub 生命周期。上线项目配置、收件评审、运行验收三个视图 | 同一需求跨群聊、目录和 Issue 只形成一个提案。授权撤回后停用。用户可从页面查看版本、改动与结果，拒绝无意见时挂起，有意见时重审 |

### 第三批　P1　换项目、换人、换执行者

1. **存量项目。** 在获准的实际业务副本上，选一次新缺陷和一次需求迭代。让旧执行者运行中收到变更，再切换 Harness。强制提交一次过时结果以验证拒收。保留原始基线或受控获取方法、环境锁和复验命令。
2. **从零到一。** 由业务方临场给题。举例可用“希望大家借设备时知道有没有被占用”。先澄清预约时间、冲突、取消和权限，再自动生成规格包。验证同一设备重叠预约只能成功一次、取消后可重订、重启后保留。开发前不添加以该题命名的驱动或固定答案。
3. **独立交接。** 由未参与开发的工程师在新目录按手册接入，只改配置。实际演示一次拒绝、修改、重新批准、Daemon 重启和跨 Harness 并行。在同一任务报告中展示授权、操作、测试结果和交付读回。已解决的事项按新证据关闭。

**建议下一次评审只问一个问题**　给出一项事前没有为它写过脚本的新需求，决策者能否只在关键节点作决定，随后拿到另一位工程师也能启动、测试和验收的软件？在此之前，保留本地交付上限，生产灰度、收益平台和多机调度后置。
