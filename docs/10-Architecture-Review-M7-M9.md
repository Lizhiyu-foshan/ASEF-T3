# ASEF-T3 架构评审与改进路线

**2026-12-22 · [Lizhiyu-foshan/ASEF-T3](https://github.com/Lizhiyu-foshan/ASEF-T3/tree/e82b04a3def093dda61d0d8920d84755af56fd97) · main @ e82b04a**

## 一、先做哪一件事

**先让一个业务任务从输入到验收只由一个 T3 主 Run 推进，并证明在换 Harness、断电、改需求、丢回执时仍能作出正确决定。** 这比继续增加模型或接入渠道更能决定 ASEF 能否承担日常交付。保留 T3 作为唯一流程引擎，沿用 ASEF 的合同、权限、证据与适配层。

现有仓库已经给出了有价值的基础。[ADR-01](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/02-Technical-Decisions.md#L11) 明确了推进权，[TaskContract v2](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/contracts/src/schemas/asef.task.v2.schema.json#L48) 可以承载 Given/When/Then 和分阶段检查，SQLite 账本有单活动 Attempt 约束，[M3 的补测记录](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/M3/M3-02/e2e-cross-harness.md#L6)展示了 KimiCode 与 OpenCode 的双向接力。M4 有测试仓库 PR、合并 SHA、清单落盘及回写记录。建议继续复用这些成果。

能否自动交付，要看哪些组件在同一条真实链上生效。[workflows](https://github.com/Lizhiyu-foshan/ASEF-T3/tree/e82b04a3def093dda61d0d8920d84755af56fd97/workflows) 里只有 4 个 M0 探针。[M1](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m1.ts#L97) 在形成 Candidate 后才启动 m0_counter。[M4](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L390) 从两个已完成的线程和固定分支接续，分三次调用脚本。[Gateway](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/gateway/src/gateway.ts#L72) 由调用者传入结果并模拟状态转换。当前快照中未见将这几段串成可供任意业务仓库调用的正式主流程。此判断限于仓库内可复查的实现，外部 T3 Server 可能另有部署定义。

**近期使用建议**　继续本地试验和受控导出。先修复权限、验证和状态一致性，再试点自动 PR。真实合并、灰度和生产推广应保留独立授权，沿用 [PROD_VERIFIED=false](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/M5/production-limits.md#L1)。本评审不改变过往的用户验收记录。

### 审阅范围与可信度

| 工作 | 核对结果 |
|---|---|
| 快照 | GitHub ZIP 注释为完整提交 e82b04a3def093dda61d0d8920d84755af56fd97。334 个文件全部纳入清点和文本扫描，含 124 个包内文件、28 个脚本区文件、154 份报告及样例、9 份文档、4 份配置、4 个 Workflow、1 个 Actions 文件与 10 个根文件。共 19 个包清单，含嵌套 T3 适配器。对 37 个包内 TS 源文件建立索引，重点人工复核业务路径、关键测试和签署依据。未逐提交复核 Git 历史。 |
| 需求口径 | [主基线](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/01-ASEF-T3-Requirements-V3.0.md#L691) FR-01 至 34、AC-01 至 58，另含 [六源增补](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/06-M2-Input-Channels-V3.2.md#L149) FR-35 至 37、AC-59 至 70。对照 [实施清单](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/03-Implementation-Backlog.md#L38) 和 [验收矩阵](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/04-Testing-and-Acceptance.md#L58)。 |
| 原有测试 | Linux，Node 24.24.0，按锁文件安装并关闭安装脚本。Vitest 2.1.9 运行 42 个测试文件，458 项通过，3 项 T3 LIVE 跳过。另查到 [GitHub Actions 第 6 次运行](https://github.com/Lizhiyu-foshan/ASEF-T3/actions/runs/50856777199) 对应该提交且成功，工作流指定 Node 22。 |
| 额外验证 | 17 个顶层包配置、1 个嵌套 T3 配置和脚本配置分别 tsc 通过。扩大脚本检查范围后得到 11 条诊断。独立用例 23 项中 6 项对照通过，17 项建议断言未通过。它们是当前接口在特定输入下的行为，不能据此宣称发生过 17 次生产事故。 |
| 证据复算 | M4 清单、实际归档字节和阶段三摘要一致。M6 回放输出与仓库账本逐字节一致。Linux 配置脚本直接执行失败，单独用 Ajv 校验示例数据通过。 |
| 范围边界 | 未连接用户的 T3 服务和真实 Harness，未重新运行会写 GitHub 的 M4 链、完整 M5 演练或真实生产。未修改仓库、发起 PR、重启服务或部署。历史执行沿用仓库记录，并与本次复测分列。 |

## 二、按用户目标核对能力

| 目标 | 已有依据 | 建议补齐的可验收结果 |
|---|---|---|
| 获取需求 | [接入、版本与撤回](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/intake/src/intake.ts#L90)，[Bug 生命周期](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/adapters/src/bugadapter.ts#L53)，[日志聚合](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/adapters/src/logadapter.ts#L47)，[Markdown 解析](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/docparse/src/docparse.ts#L49)，[原型登记](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/intake/src/prototype.ts#L45) | 每种实际来源有持久游标、补采与撤回。中断重启后重投 100 次，业务效果仍为一次。 |
| 需求生产、评审 | [冲突检测](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/intake/src/merge.ts#L270) 依赖已填入的 topicTag 和 directive，[H1/H2](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/ledger/src/decisions.ts#L48) 支持版本绑定 | A 提取原子主张，B 单独核对证据、反例和歧义。只有可追溯且冲突已处理的 AC 能冻结。 |
| 实施清单 | 现有 docs/03 管理框架自身建设，[策略模块](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/policy/src/orchestration.ts#L80) 有路由与子预算 | 业务合同自动形成可校验的任务依赖图，记录每步写域、测试、预算和恢复点。 |
| 自动开发和跨 Harness | T3 探针、[worktree](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/runtime/src/worktree.ts#L20)、[交接包](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/handover/src/handover.ts#L110)、真实线程演练 | 正式 Workflow 绑定 Run 与 Attempt。接收方先只读，提交交接事务后才获写权。 |
| 生成测试和独立执行 | [命令执行器](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/checkrunner/src/checkrunner.ts#L73)、候选判定、M4 固定场景的回归脚本 | 从 AC 生成独立测试计划和可执行测试，失败能追溯到条款。第二个业务需求无需手改驱动。 |
| 基线校准 | [条款影响](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/intake/src/revision.ts#L17)、[资产版本](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/ledger/src/ledger.ts#L296)、T3 版本锁 | 比较需求、代码和运行环境三种基线。局部变更自动失效相关授权、用例与证据，保留不受影响项。 |
| 约束控制和审计 | [风险策略](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/policy/src/policy.ts#L119)、[工具门](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/runtime/src/toolgate.ts#L35)、账本证据流、CLI 调用记录 | 把每次允许、拒绝、交接、外部写入和读回落到同一条脱敏事件链。审计者可离线复核。 |
| CI/CD、灰度 | 三系统 CI、本机预发布服务、[发布门](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/release/src/release.ts#L91)、[灰度状态](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/promote/src/promote.ts#L86)、[工单回写](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/observe/src/observe.ts#L206) | 业务仓库按实际合并 SHA 构建可运行制品，逐批核对制品、流量和指标。失联可冻结，恢复可复验。 |

## 三、17 个可复现的边界行为

R 编号对应随附的本地测试。表中“建议”是修复后的期望。部分期望需要升级接口或补齐调用方约束，尤其是 R02、R04、R11、R14 至 R16。先列影响放行的行为。

### 3.1 首先消除错误放行

| 编号 | 本次观察 | 建议 |
|---|---|---|
| R01 · AC-12 | [判定器](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/checkrunner/src/candidate.ts#L41) 仅排除 FAIL 和 UNKNOWN，明确给出 NOT_RUN 仍返回候选。[原测试](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/checkrunner/tests/candidate.test.ts#L46)覆盖的是缺项。 | 必需项逐条要求 PASS，并校验执行次数、受测对象、来源和报告。 |
| R02 | 同一 checkId 先 PASS 后 FAIL 会通过，倒置顺序会阻断。[首条记录](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/checkrunner/src/candidate.ts#L31)决定结果。 | 保存所有尝试。无明确有效轮次且结果冲突时阻断，禁止挑选有利结果。 |
| R03 | [工作区不存在](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/checkrunner/src/checkrunner.ts#L45)时退回当前目录，测试命令仍可能成功。subjectSha 未进入结果。 | 目录缺失立即返回 UNKNOWN。执行前后核对快照，结果绑定实际 SHA、补丁摘要与测试版本。 |
| R10 · AC-44 | [PR_ONLY](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/prpolicy/src/prpolicy.ts#L33) 遇到全绿时返回 MERGE_ALLOWED，[现有测试](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/prpolicy/tests/prpolicy.test.ts#L127)也期待此结果。[M4](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L526) 用此结果进入合并分支。 | 区分“检查满足”与“有权合并”。按 [基线 §7](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/01-ASEF-T3-Requirements-V3.0.md#L396)，PR_ONLY 到 PR 为止。M4 如需合并，传入已授权 STAGING 合同。原测试与基线冲突应显式裁决，保留旧测试历史。 |
| R11 · AC-41/42 | [验收汇总](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/staging/src/staging.ts#L126) 使用 some。规则通过、人工拒绝仍得 releaseReady=true。合同用 MIXED，预发布模块用 HYBRID。 | 统一枚举，按每条 AC 的 judge 汇总。全部必要机器项和人工项通过才 ACCEPT，另行核验 RELEASE。 |
| R12 · AC-51 | [releaseMutex](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/release/src/release.ts#L251) 只核对持有者。进入 UNKNOWN 后同一持有者仍能普通解锁。 | 对账事务持有并解除未知状态，普通解锁只能处理已确认的允许终态。 |
| R13 · AC-50 | [读回](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/promote/src/promote.ts#L137) 没有为当前批次保存有效凭据。观测传入 500 和两个 true，即可在未读回时推进。 | 每个批次必须有对应制品、配置、流量和完整观察窗口的证据。切换批次时清空前批的放行依据。 |
| R17 | [本机演练服务](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/staging-service.mts#L61) 先覆盖磁盘，再校验候选。第二次上传被拒时，磁盘读回已变。原测试仅查内存状态。 | 新数据写临时区，验证登记、摘要和授权后原子切换。拒绝路径同时断言磁盘、运行实例和登记状态均不变。 |

### 3.2 使接力、基线和审计经得住重放

| 编号 | 本次观察 | 建议 |
|---|---|---|
| R04 · AC-60/67 | 合法 v2 文档通过 ingest 后直接归并，[读取 clauseId](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/intake/src/merge.ts#L182) 得到空串，信封为 clause_id。[演练脚本](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L309) 手工补字段。 | 单独定义规范化函数和内部类型。外部信封到归并模型只转换一次，含 snapshot_sha256、纪要决定、原型快照及其授权引用。 |
| R05 · AC-37/68 | 正文不变，APPROVED 变为 DRAFT，[影响分析](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/intake/src/revision.ts#L34) 的受影响提案为空。 | 把权威状态、撤回、可见范围与内容分开比较。新草稿不自动覆盖已批准版本，原权威被撤销时冻结依赖它的工作。 |
| R06 · AC-26 | [文档差异](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/docparse/src/docparse.ts#L187) 只看 excerpt，仅把 Then 从 3 秒改到 2 秒未检测到变化。 | 比较结构化的条件、阈值、单位、对象和判断方式。生成重跑检查与失效决定清单。 |
| R07 · AC-07 | owner 已是 epoch 2，[startAttempt](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/ledger/src/ledger.ts#L316) 仍可登记 epoch 1。唯一活动索引只能防止同时存在两行。 | 同一事务核对项目、任务、revision、run、epoch 和当前状态。每次工具写入也再次校验。 |
| R08 · AC-40 | [全局唯一 consumed_utc](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/ledger/src/schema.sql#L35) 使两个独立任务在同一时刻消费不同交接包时触发 SQL 唯一约束。 | 去除时间唯一约束，保留 bundle_id 主键和 consumed_utc IS NULL 条件更新。迁移前后做同刻并发测试。 |
| R09 · AC-40 | [commit](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/handover/src/handover.ts#L161) 忽略接收者。B 只读接收后，以 C 的标识提交仍成功。 | 持久化接收身份、计划摘要和旧 epoch。由账本计算新 epoch，将消费、交权和事件追加作为同一事务。 |
| R14 · AC-30/31 | [样本判定](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/meter/src/meter.ts#L338) 对一个任务累计三次 ACCEPTED 就可得到 ACHIEVED。 | 试点按不同任务计数，旧 revision 与失败尝试仅贡献成本。任务和试点组分别提供计算接口。 |
| R15 · AC-29 | [recordAttempt](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/meter/src/meter.ts#L231) 校验 modelWaitMinutes 后未计入等待总量。填 4 得 0。另有单独的 recordModelWait。 | 确定唯一计入入口，加事件去重。模型等待单列，继续排除在人工分钟之外。 |
| R16 · AC-22/69 | [T3 调用轨迹](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/adapters/t3/src/t3adapter.ts#L131) 保存完整参数。将合成受限文本传入 signal，在内存轨迹可见原文。 | 普通轨迹只保留受控引用、摘要、版本和结果。落库前脱敏。此项验证的是数据保留行为，未发现或断言真实凭据外泄。 |

## 四、用登录案例检验整条链

选用仓库已有的 synthetic_login@2。它同时涉及多源归并、交接、业务预期、真实浏览器、灰度和复发，能用一条需求检验多个模块之间的边界。

### 已归档的事实与证据缺口

1. **六种渠道，五种来源进入提案。** [Stage 1](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/M4/M4-05/evidence/stage1-intake.json#L78) 的六条 sourceRefs 分别来自 IM、纪要、日志、Bug 和两条 PRD。原型有单独登记，[归并入参](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L325)没有原型。六源排列的单元测试依然有价值。真实链还应断言六种类型都出现，原型保留为参考，业务 AC 仍为两条。
2. **合并产物与验收对象需要对齐。** [Stage 2](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L586) 从合并提交取四个文件并生成 521 字节的 JSON 清单。C06 复核了归档摘要。[Stage 3](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L684) 另取 login.js，注入 fetchImpl，对控制器调用 120 次，并检查并发点击和 20 次过期账号。它证明了部分控制器逻辑。总耗时上限 600 秒无法证明每次 3 秒，代码中也未打开 375px 页面。下一次应真实启动同一摘要对应的应用，检查 DOM、网络请求次数和每次完成时间。
3. **业务检查失败必须阻止签署。** [业务断言](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L709)只把 pass 写入结果集，[签署请求](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L738)仍直接传 ACCEPTED。M5 的 [恢复分支](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m5.mts#L118)也在发出 HTTP 请求后才检验 validRollback.ok。把判定提前至不可跳过的适配器入口，用拒绝时的外部调用数为零作测试。
4. **零增长与恰好一次需分开记账。** [M4 记录了同键重复评论事故](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/M4/summary.md#L34)，后续读回为 2→2。[重启见证](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L821)证明这次没有新增。[M5](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/M5/M5-03/evidence/r8-r10-drills.json#L98) 的“恰一条”仍允许两条。新建隔离工单和新业务键，区分期初数、有效写入数、重放增量和期末数，验收要求 0→1→1。历史事故保留。
5. **零手操要能重算。** [AC-57](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L841) 的判断传入 true，manualActions 固定写 0，归档缺少所提到的 actions 明细。把启动、人工命令、复制、手动重试、平台审批、脚本调度分别记账。无法证明事件连续时输出 UNKNOWN。
6. **阶段收口和生产实证分开。** [audit-stage](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/audit-stage.mts#L151) 的端到端项固定执行 M1，[M6 的第 14 项](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/audit/M6-20261221T002827.md#L22)也记录 E2E-M1。[stage-close](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/stage-close.mts#L49) 汇总机械检查和一份交叉审计。独立报告文件存在，程序仍应按阶段核对两份报告的对象、身份、提交和检查项。涉及真实写入的阶段只校验已有已授权证据，缺失就标未测，不要在每次收口重跑外部动作。

### 一条业务需求如何真正跑完

| 环节 | 自动动作 | 必须留下的证据与阻断条件 |
|---|---|---|
| 1．采集 | 读 Issue、纪要、聊天、日志、PRD 和批准的原型快照。对每份材料维护来源版本。 | IM 指向同一文档时保留转发关系，只算一份事实。日志 400 次点击缺 18 次提交是现象，不能直接推断根因。 |
| 2．生产与评审 | 起草角色生成带出处的 AC。另一 Harness 只读复核原文、冲突、反例和可测性。 | 单击与双击要求冲突交 H1。原型里的等待提示若未采纳，不自动增加强制 AC。 |
| 3．冻结与拆解 | 固定合同、代码基线、检查目录、授权和预算。生成计划，检测依赖环、遗漏 AC 和写路径冲突。 | 只有批准 PRD 的功能也能启动。只有网址或异常日志时保留为调研提案。 |
| 4．独立生成测试 | 测试角色读取冻结 AC 与公开接口，先生成结构化用例，再生成 Vitest、API 或浏览器测试。登记测试摘要。 | Bug 用例在原版复现相应失败。无法稳定复现时标记待补证。新功能可用明确的缺失行为验证，不能把环境报错计作有效红灯。 |
| 5．开发与交接 | 实施者在独立 worktree 修改代码。失败回送 check_id、断言差异和复现输入。必要时按预算交接。 | 实施者无权改受保护断言。失败最多进行合同允许的修复轮次，超预算或范围变更触发 H2′。 |
| 6．候选与交付 | 独立 runner 按干净快照复验。EXPORT_ONLY 出包，PR_ONLY 停在 PR，获准 STAGING 才进入合并和构建。 | PR 检查来自指定发布者，绑定本轮 head 或队列 SHA。构建后以同一摘要部署并重新验收。 |
| 7．观察与反馈 | 真实流量逐批观察，异常停量，按有效 H4 预案恢复。将读回结果幂等写回。 | 复发生成新的事件，携带 recurrence_of 引用旧发布。历史验收保持原对象。 |

### 自动生成测试的验收样例

以下案例将仓库的登录预期转成执行前能复核的判据。编号为业务例子，与框架 AC-01 至 AC-70 分开。

| 测试 ID | 给定与操作 | 判定和证据 |
|---|---|---|
| LOGIN-01 | 375px 视口、有效账号、点击一次 | 实际请求一次，3 秒内出现成功页。保留导航时间、请求记录、页面跟踪和制品摘要。 |
| LOGIN-02 | 请求仍在途时再次点击 | 在冻结需求接受防连点后，断言同一次在途操作没有重复提交。故意移除去重逻辑时用例应失败。 |
| LOGIN-03 | 已过期账号发起登录 | 页面停留在登录状态并展示明确的失效提示。文案未冻结时按可访问语义判定，避免强制比对临时措辞。 |
| LOGIN-04 | 虚拟时钟下模拟 2999、3000、3001 毫秒 | 先冻结“3 秒内”的边界和超时预期。用组件测试稳定覆盖边界，浏览器另测真实端到端时延。 |
| LOGIN-05 | 仅把可接受时限从 3 秒改到 2 秒 | 定位受影响的条款、计划、测试和审批，重跑时间相关项。过期提示可复用需有未受影响证明。 |
| LOGIN-06 | 候选检查被跳过、测试报告为空或浏览器未启动 | 分别输出 NOT_RUN、无有效测试和环境错误。三者都不能进入下一阶段。 |

**测试生成的质量标准**　每项强制 AC 有独立可判定的检查或指定签署人。正例、反例和适用边界都有可定位的预期。生成的测试先审后锁，失败修复只能改被测实现。用故意去掉关键逻辑、放宽阈值或清空错误提示的变体检验测试是否真正识别回归。冻结前发现的歧义回到 H1，冻结后改变预期走新 revision。

## 五、建议的实现边界

### 5.1 保留 T3 的流程所有权

建议新增一个版本化业务 Workflow，先支持单机和 EXPORT_ONLY。T3 负责步骤推进、暂停、提问和恢复。ASEF 的小型服务只执行有版本的领域操作，写入证据，并为 T3 返回结构化结果。它没有独立推进任务的定时器。外部事件先入持久收件箱，向匹配的 Run 发送事实，发布端只转发事务已确认的动作。

```mermaid
flowchart TD
  S["六类来源"] --> I["收件箱与来源快照"]
  I --> R["起草与独立评审"]
  R --> Q{"歧义已解决"}
  Q -->|"否"| H["H1 决定或补证"]
  H --> R
  Q -->|"是"| T["冻结合同与唯一 T3 主 Run"]
  T --> P["计划、约束与测试基线"]
  P --> W["单写者实施与只读复核"]
  W --> V{"独立检查"}
  V -->|"可修复且有预算"| W
  V -->|"证据不明"| U["冻结与对账"]
  V -->|"通过"| D{"合同目标"}
  D -->|"导出或仅 PR"| E["读回交付对象并收尾"]
  D -->|"允许部署"| A["保护合并、构建与预发布"]
  A --> B{"目标与发布授权"}
  B -->|"仅预发布"| E
  B -->|"生产获批"| C["分批观察、停止或恢复"]
  C --> E
```

**跨 Harness 的最小交换物**

| 对象 | 最小内容 | 约束 |
|---|---|---|
| RequirementDraft / ReviewFinding | 来源快照、条款定位、原句与推断、目标、非目标、可测 AC、冲突双方和建议修订 | 评审者不修改来源。独立复核不等于有权签署。 |
| ImplementationPlan | step_id、depends_on、ac_ids、允许读写范围、能力、预算、输入输出摘要、check_ids、恢复点 | 编译时判定无环、引用完整、预算可用、写域无冲突。普通清单由结构化数据生成。 |
| BaselineSnapshot | 来源及采纳版本、contract_hash、plan_hash、base/head 与补丁、检查规则、环境配置、T3 定义及 Harness 版本 | 真实值改变就计算影响。旧结果标 superseded 并保留历史，未知影响扩大复验范围。 |
| HandoffBundle | 对齐 [原 §5](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/01-ASEF-T3-Requirements-V3.0.md#L339) 的任务、版本、前后执行者、剩余工作、未决问题、工件、权限上限、预算和时效 | 接收方读实际工件和 HEAD。摘要正确只证明包内容一致，仍要核对当前计划和工件。 |
| CheckResult / AcceptanceRecord | 受测对象、AC 和检查版本、来源、轮次、用例数、四态结果、证据引用、规则或人工决定 | 缺项拒绝。候选、业务接受、发布授权、实际部署分别记录。 |
| Effect / Observation | 操作键、动作、目标、参数摘要、授权引用、平台 ID、查询版本、窗口、水位、样本和读回 | 回执丢失先按原键查证。只有确认没有生效且仍有授权时才允许有限重试。 |

### 5.2 单写、事务与重启

- **先聚合再启动。** 来源事件按来源实例与 delivery_id 去重，业务对象按项目、实例、对象、版本和操作追踪。主流程按项目、task_id 和 revision 登记稳定启动键。变更 revision 时先冻结旧写者并清点所有在途动作，确保同一任务只有一个活动推进者。
- **复用 SQLite。** 现有 [7 张表](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/ledger/src/schema.sql#L4) 可继续使用。增加合同版本、步骤运行、接收回执、检查结果、外部操作、事务发件箱、部署与观察记录。样例中的进程内 Map 只做缓存和测试替身。先做版本化迁移和双连接故障测试，有跨机多写需求再评估集中式数据库。
- **交接只有一次提交。** A 停止写入并完成检查点，B 只读检查。事务内校验 owner、revision、epoch、接收者、包摘要和未消费状态，同时写入 A 已交接、B 活动、新 epoch、消费凭据与事件。失败时不给 B 写权，A 保持冻结。跨进程或外部平台操作走持久回执，不假设能和 SQLite 原子提交。
- **副作用先记后发。** 事务内先写效果意图与 outbox。投递器只执行目标、摘要和授权均匹配的动作。稳定键绑定业务动作与版本，不能包含重试次数或切换后的 Harness 名。丢回执标 UNKNOWN，区分查到结果、确认不存在、暂不可知。后两种不能混用。无法保证平台侧幂等时保留人工对账入口。
- **断点测试。** 分别在交接提交前后、PR 已创建但未记账、发布已执行但未回执、工单已写入但响应中断时终止进程。重新打开同一账本检查写者数、资源数、执行次数和事件连续性。单测里的重复函数调用不能代替进程级试验。

### 5.3 约束、审计和自动校准

当前 [ToolGate](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/runtime/src/toolgate.ts#L35) 具备工具白名单和 worktree 根路径约束。接下来应按合同里的具体 read_paths、write_paths、网络端点、角色和数据许可取交集。命令使用批准的参数模板、精简环境和隔离执行环境。能力不足时降低任务范围或请求 H2′，禁止自动升级权限。切换提供方时重新核实独立性、数据域和预算，避免评审回退到同一实施身份。

**审计要回答谁对哪个版本做了什么，依据是什么，结果如何。** 将 T3 的 run、step、thread、工具调用和问答映射到 task、revision、attempt、epoch。追加 actor、provider、模型版本、输入引用、输出摘要、授权、成本、时间、退出码和读回。外部内容按数据处理。受限原文存于有访问控制的证据区，普通日志只存引用。审计导出记录可观察的输入、输出、工具调用与决定理由，无需模型内部思维内容。

[账本事件](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/ledger/src/ledger.ts#L235)与 [对外证据契约](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/contracts/src/schemas/asef.evidence-event.v1.schema.json#L8)的字段不同。补显式映射，导出时重放序号、前序关联与对象引用。[patchApplies](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/export/src/verify.ts#L41) 目前只检查 diff 头或空文件，建议在指定基线的临时副本做 git apply --check。将密钥与敏感字段扫描嵌入交接、导出和 CI 的必经路径，扫描失败时阻断。公开报告另做脱敏，排除本机路径、原始参数和用户身份细节。

| 漂移 | 自动动作 | 人工决定 |
|---|---|---|
| PRD 改时限、权威决议撤回 | 标记受影响 Claim、AC、任务、测试及历史决定，冻结受影响写入 | 目标或标准冲突进入 H1 |
| 仓库 head、base、队列 SHA 或必需检查变化 | 作废相关测试和审查结论，重建隔离快照并复验 | 计划变更或扩大写域进入 H2′ |
| Harness、工作流、依赖锁或配置变化 | 更新能力探针，重测路由、取消、交接和恢复。留存旧定义供在途任务使用 | 涉及新角色、数据域或费用的变化重新授权 |
| 发布环境版本、流量或回执未知 | 保持锁，冻结扩量，只读核实 | 超时、人工改动或不可逆迁移进入 H4 |

## 六、自动接入如何落地

先选两个足以形成真实任务的来源。建议从 GitHub Issue 和已批准的 PRD 开始，沿用已有测试仓和文档夹具，随后再接项目实际使用的协作平台。下列为适配器建设次序，并未假定你已经使用某家 IM 或设计平台。

| 来源 | 采集与定位 | 信任规则 |
|---|---|---|
| Bug | 事件推送加周期补采。保留仓库、编号、更新时间、复现步骤、期望与实际、版本和重开关系。 | 不把机器人评论重新解释为新需求。复发关联上次发布。 |
| 需求文档 | 首先支持已有 Markdown。再加 DOCX 段落和表格、PDF 页码与摘录。扫描件标记待 OCR。 | 上传者与批准者分开。不能确认单位或缺页时标注缺项。已批准的单文档允许独立成案。 |
| 纪要 | 订阅获准目录或会议结束事件，按文档版本提取决定、否决项、责任人和待决问题。 | 区分提议和最终决议，冲突同时保留原句与出处。 |
| 聊天 | 只同步授权频道和线程。捕获编辑、撤回和转发关系，尽量只保留最小必要片段。 | 口头反馈作为线索，不能代替正式批准。私聊不自动进入共享任务。 |
| 参考原型 | 先登记净化地址。经批准后独立只读采集截图、视口、角色、交互状态和版本。 | 观察与推断分栏，参考不自动升格为功能。采集权限不得传入开发沙箱。 |
| 日志 | 按服务、版本、指纹和时间窗聚合，保留分母、样本和查询版本。 | 只发现异常时先调研。存在明确目标、可测标准和授权后再进入变更。 |

把 [Signal v2](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/contracts/src/schemas/asef.signal.v2.schema.json#L24) 保留为传输格式，在 ingress 和 merge 之间增加一个显式、可测试的 NormalizedClaim 映射。现有 [校验](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/intake/src/validate.ts#L125) 对 MINUTES 不接受 document，归并却依赖 document.status 才能判断已批准。内部决定对象应由受信来源索引生成。不能只把演练样例里的 APPROVED 或其他富化字段搬进生产。

## 七、把 CI 和 CD 分成两条可核对的路径

**框架自己的 CI** 负责验证 ASEF 代码和交付模板。**业务仓库的 CI/CD** 负责验证和部署被开发的应用。[当前 Actions](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/.github/workflows/test.yml#L1) 主要覆盖前者。[Linux 安装脚本](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/deploy/production.sh#L116)配置 T3 服务，业务制品发布还需独立流水线。

### 7.1 框架工程优先修复

| 本次验证 | 修复和验收 |
|---|---|
| [production.sh](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/deploy/production.sh#L110) 在 Vitest 失败后执行 true，随后检查的退出码变为 0。单独取出第 110–114 行，以本地函数模拟 npx 返回 5，仍打印 ALL PASS 并返回 0。fail 只累加计数。 | 删除吞错逻辑，安装、检查、健康验证失败均立即返回非零。运行服务前断言所有前置条件，禁止先启动再报告。分别测试依赖失败、类型失败、用例失败与启动失败。 |
| [CI 枚举](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/.github/workflows/test.yml#L47)只匹配第一层包配置。[脚本配置](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/tsconfig.scripts.json#L8) 没有包含三份 E2E 入口。根 npm run typecheck 只查 contracts。 | 统一根命令并递归发现适配器与脚本。依赖 T3 注入全局量的 Workflow 单独用锁定运行时校验。禁止把实际会写远端的演练放进普通 PR 测试。 |
| 扩大检查得到 [M1 1 条](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m1.ts#L80)、[M4 7 条](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L660)、[M5 3 条](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m5.mts#L66)。分别涉及不存在的 cwd、错误的关闭回调和联合类型未收窄。 | 删去多余 cwd，统一使用 context.workspace。将第 660 行改为 `await svc.close()`。该方法返回 Promise 并忽略回调，隔离试验中回调未被调用。其余先按 ok 或 code 收窄分支再读属性。 |
| [配置校验](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/validate-config.mjs#L4) 固定读取 D 盘示例，Linux 返回 ENOENT。独立用 Ajv 校验相同示例通过。[项目配置](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/config/project.config.schema.json#L103) 只有两种 mode，合同有四种 target。 | 按显式参数或项目根读取实际配置，执行完整 Schema 和跨字段语义检查。用 allowed_targets 表示项目上限，合同只选一个 target。autoRollback 仅表示功能可用，不能代替 H4。 |
| [锁文件](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/config/t3-version.lock#L5) 标为 0.1.17，[能力证据](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/M0/capabilities.md#L12)、[M6 审计](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/audit/cross-audit-M6-20261221T003116.md#L33)仍对应 0.1.16。锁中的 m0-agent 定义摘要与本次文件相符。 | 按版本新建不可变证据目录，重新绑定发行制品、Workflow、适配器、模型和双 Harness 探针。当前仅能确认指向的证据偏旧，未核验 0.1.17 发行包本身。 |
| [README](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/README.md#L3) 停在 M0，[交接卡](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/05-Development-Progress.md#L10) 同时出现 M4 进行中与 M6 完成，[两行 M6 签署](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/05-Development-Progress.md#L294) 时间不同，后面仍有未签署项。[M6 收口对象](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/audit/stage-close-M6-20261221T003117.md#L4) 为 82779b2。 | 从带对象摘要的决定事件生成一份状态视图。保留历史记录和补正关系。首页显示已签署对象、当前 HEAD 相对变化、实证环境与复验缺口，避免用旧状态驱动下一次任务。 |

### 7.2 业务交付规则

| 合同目标 | 最大自动动作 | 完成证据 |
|---|---|---|
| EXPORT_ONLY | 隔离执行、测试和导出 | 包清单、指定基线的补丁验证、AC 证据与决定，远端写入为零 |
| PR_ONLY | 更新获准任务分支、创建或更新 PR | 当前 head、检查及适用验收，合并和部署为零 |
| STAGING | 受保护合并、可信构建一次、部署到指定预发布环境 | merge SHA、制品来源、运行摘要、浏览器验证、必要 H3 ACCEPT、观察与回写 |
| PRODUCTION | 在前述条件之上，独立 H3 RELEASE 授权后分批推广同一制品 | 每批实际版本、配置、流量和指标，末批完整窗口、回写及恢复记录 |

1. **PR 侧。** 读取实际 Review、分支规则、检查发布者、工作流、执行轮次、SHA 和测试报告。[当前检查类型](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/prpolicy/src/prpolicy.ts#L9)仅有名称和状态。[演练中的评审者](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m4.mts#L520)手工构造，不能代替平台要求的独立审批。若启用 Merge Queue，按 [GitHub 事件文档](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#merge_group) 为必需检查配置 merge_group 并校验其提交。
2. **构建侧。** 可信流水线对实际合并提交构建可运行包或镜像，固定依赖锁、构建定义、来源、测试报告和不可变摘要。可用 [GitHub 制品证明](https://docs.github.com/en/actions/concepts/security/artifact-attestations) 核验出处。部署阶段按摘要取用，重新构建产生新摘要就重新验收。
3. **发布侧。** 只有发布适配器持有环境能力。优先接既有 CD。按仓库方案确认 [GitHub Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) 支持的保护规则，按条件使用 [OIDC](https://docs.github.com/en/actions/concepts/security/openid-connect) 短时身份。[现有匹配逻辑](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/packages/release/src/release.ts#L191)偏重环境与摘要。增加动作方向、获授权主体、生效时间、目标当前版本、批次策略和可用次数。H4 恢复只授权从特定当前版本到特定健康版本。
4. **灰度侧。** 若已有 Kubernetes，可以将执行与分析委托给 [Argo Rollouts](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/)。其他环境可用双实例或发布平台的分流接口。ASEF 存储决定、目标和读回，避免再造流量控制器。单纯启用功能开关只能验证功能暴露范围，仍要记录应用版本与实际人群。

### 7.3 灰度演练的通过条件

沿用 [§7.3](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/docs/01-ASEF-T3-Requirements-V3.0.md#L435) 的**隔离示例**，按 5%、25%、100% 分批，每批至少 10 分钟和 500 次有效请求。5xx 不高于 0.5%，P95 不超过 800 毫秒，原故障复发为零，数据延迟不超过 2 分钟，最长等待 30 分钟。生产参数要由服务方按实际流量和 SLO 另行确认。[现有演练](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/scripts/e2e-m5.mts#L104) 的 target 为 10、100、500，未表达单位，接口建议分别定义 traffic_percent、cohort_size 和 min_samples，避免混用。

- **通过**　核实运行摘要、实际流量、环境配置、查询版本、对照组、观察窗口与有效样本，并重查授权。末批通过后才完成。
- **证据不足**　499/500、指标迟到或不可用均暂停。缺数据不等于业务恶化，到期转 H4 评估。
- **明确恶化**　关键告警或故障复现立即停止扩量。仅在有效预案、当前版本一致且数据兼容时恢复旧制品，并读回复验。
- **效果未知**　部署回执不明时保留锁，按平台资源 ID 和原操作键查证。人工更新或不可逆迁移时先冻结，禁止覆盖。

## 八、实施路线与验证方法

M7 至 M9 是本评审建议的增量编号，全部为待评审事项。随附 JSON 中 16 个任务带依赖、代码位置、验收正反例、证据和 AC 引用。

| 批次 | 建议交付 | 退出条件 |
|---|---|---|
| M7 · 可靠性 | 01–07 修复候选、验收、发布、安装、交接、审计与度量 | R01–R03、R07–R17 经确认后全部满足或由等效的契约测试替代。原有测试与基线冲突的条目按变更决定更新，严禁静默删测。扩大后的类型检查零错误，拒绝分支零非预期外部效果。 |
| M8 · 业务自动化 | 01–06 正式 Workflow、接入、评审、清单、测试生成、跨 Harness 开发 | 补齐 R04–R06。用登录 Bug 和一个只有 PRD 的新功能各跑一次，不能手改脚本中的任务 ID 或分支。一个中途换 Harness，另一个中途修改 AC。可从输入反查到检查和交付，重启无重复效果。 |
| M9 · 交付与观察 | 01–03 可信构建、真实预发布、分批演练和试点准入 | 在获准测试环境展示真实页面、运行版本、指标和受控恢复。生产实证独立签署。 |

### 重新校准价值度量

[M6 基线](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/M6/pre-registration-draft.md#L32) 每项 480 分钟，三个工具类增量合计 1440 分钟，对照记录 21 分钟，差额 1419 分钟。本次复算与归档一致。样本来自脚本和工具类任务，基线含估算，[组级回放](https://github.com/Lizhiyu-foshan/ASEF-T3/blob/e82b04a3def093dda61d0d8920d84755af56fd97/reports/M6/M6-02/evidence/meter-replay.mts#L59)按数组长度填入已验收数与无干预数。该差额适用于冻结口径下的初步比较，无法证明需求到生产的普遍节省率。回放中三个成功 Attempt 还传入 4、1、2 分钟模型等待，归档均显示 0。更正该列本身不改变人工分钟差额。

后续用相近复杂度的真实历史任务作对照，预登记任务清单、基线出处、质量容差和排除规则。按唯一任务统计已验收与实际交付，计入失败、返工、恢复与框架维护。模型等待、模型成本和 CI 成本单列。除人时外，同时报告交付周期、缺陷复发、回滚、手动补救和缺证比例。用事件生成结果，保留每个数字的原始依据。

### 复测

在隔离副本的仓库根执行。第二条命令运行原套件。第三条运行随附的独立测试文件，示例假设测试文件放在仓库根目录，也可替换为绝对路径。初始红灯是预期结果。

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm test
node --import tsx --test --test-reporter=spec asef-review.test.mjs
```

扩大检查使用以下临时配置，在隔离副本根目录保存后使用本地 tsc 加 `-p` 指定。它仅用于复现 11 条诊断。T3 宿主注入的 Workflow 和 packages 内的测试文件未纳入该次扩展检查。

```json
{
  "extends": "./tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "types": ["node"]
  },
  "include": [
    "packages/**/src/**/*.ts",
    "scripts/**/*.mts",
    "scripts/**/*.ts",
    "vitest.config.ts"
  ]
}
```

配套 JSON 的 acceptance_index 收录 70 条原始 AC 及其固定提交链接。53 个编号在测试文本中找到精确引用，含注释且不展开范围。这个数字仅用于查找测试，不能作为覆盖率。是否满足一项 AC 仍取决于受测对象、环境、正反向结果和独立证据。
