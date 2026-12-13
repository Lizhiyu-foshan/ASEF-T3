# 02　技术决策与验证计划

[返回使用说明](../README.md) · [需求原文](01-ASEF-T3-Requirements-V3.0.md) · [实施任务](03-Implementation-Backlog.md)

**状态**　下列“基线”源自 V3.0。“建议”用于减少首次实现的不确定性，尚未实测或由项目采纳。记录决策时保留被否决选项与理由，不能把候选版本写成已安装版本。

## 1. 模块边界

| 编号 | 决策与状态 | 首次验证及失败处理 |
|---|---|---|
| ADR-01 | **基线**　T3 主 Workflow 唯一推进。ASEF 以受控扩展和适配器接入，禁止直接写上游内部数据库 | M0-02～05 验证启动、问答、终止与恢复。不能控制的路径标 BLOCKED，不新增轮询调度器 |
| ADR-02 | **建议**　ASEF 独立仓库，TypeScript 严格模式。优先遵循现有锁文件。空仓库建议 Node.js 活跃 LTS、pnpm workspace、Vitest，T3 定义遵循锁定版本自身运行时 | M0 只建最小原型。核对工具链兼容性、版本、锁文件和干净安装证据。不要把 Node 代码直接假定为 T3 脚本 |
| ADR-03 | **建议**　契约使用 JSON Schema 2020-12，Ajv 校验。外层 I/O 严格检查，核心策略保持纯函数 | M1-01 用正反例、跨版本快照、规范化摘要验证。T3 Schema 与中立结构只在 Adapter 转换 |
| ADR-04 | **建议**　单机 SQLite、外键、WAL、本地事务和唯一约束，工件按 SHA-256 存储。运行资料位于受控主机数据目录 | M1-02 与 M3-04 验证并发认领和备份还原。禁止共享网络盘上多主写。跨机需求出现时再评估 PostgreSQL |
| ADR-05 | **基线**　业务代码使用独立工作副本，加进程或容器隔离。执行器只拿本步最小能力 | M1-04 证明工作区越界、非授权网络和其他任务资源均不可达。不能证明时禁用变更路由 |
| ADR-06 | **建议**　第一批尝试 Codex 与 Claude Code，以实际可用的两种独立 Harness 为准。模型 ID 不作为 Harness 身份 | M0-04 分别测线程映射、权限、暂停、取消、费用与数据域。缺一项明确标出替代条件 |
| ADR-07 | **建议**　GitHub App 最小仓库范围，Actions 负责检查和可信构建，现有 CD 负责指定环境动作，优先短时身份 | M0-06 只做只读能力调查。M4 起在明确许可的测试仓库实测。若原生保护或读回不足，关闭相应发布目标 |
| ADR-08 | **基线**　人工待办复用 T3 Question。平台必需审批在原生系统完成。通知通道默认只读 | M0-03 与 M2-05 核验回答者、角色、问题哈希、撤回和过期。身份不可核实时仅展示，不授予执行权 |
| ADR-09 | **建议**　单宿主内模块优先使用类型化调用。对外接口按 01 第 9.2 节逐步暴露 | 保留本机身份边界。开发默认不公开 Webhook。缺来源、身份或回读配置则仅离线夹具 |

## 2. 接入方式与版本锁

安装版本、来源提交、平台发行物和其 SHA-256 分别记录。01 第 15 章的 SHA 仅用于资料核对。没有目标环境时写 `config/t3-version.lock.draft`，真实探测通过后生成 `config/t3-version.lock`。锁中不得出现密钥。建议结构如下。

```yaml
schema_version: asef.t3-lock/v1
verified: false
source: https://github.com/pingdotgg/t3code
commit: null
release_version: null
artifact_sha256: null
platform: null
workflow_definition_sha256: null
adapter_revision: null
capability_matrix_ref: reports/M0/capabilities.md
harnesses: []
verified_at: null
```

每个 Harness 记录可执行文件来源、版本、模型、权限模式、配置摘要、证据引用和实测日期。缺关键字段保留草稿。升级并行保留未完成 Run 所需的旧定义，验证失败切回旧版本与兼容配置。禁止用空数组或 null 生成 verified=true。

| ASEF 需要的接口 | T3 参考能力 | 必须补证 |
|---|---|---|
| startWorkflow / getWorkflowRun | `workflow start --key`、`list`、`show` | 同键是否返回同一逻辑运行，异常返回后能否定位外部 ID |
| signalDecision | `ask`、`questions`、`signal`、`withdraw` | 问题 ID、真实身份、撤销与并发回答，不能信任聊天文本 |
| startAttempt / readThread | 原生 agent 步骤、关联 Thread | 返回结构、工作区、Harness 版本及实际权限。若原生步骤会暂停，验证受控一次性提交加查询方案 |
| stopAttempt / cancelWorkflow | `cancel` 及平台状态 | 对账子进程、后台动作和停止后的实际写入。取消 Run 不证明所有外部作业已停 |
| listWorkflowEvents | 锁定版本公开读接口或快照差异 | 游标恢复、去重、来源缺口标记。缺事件流时不能虚构精确时间顺序 |

原生接口名称须按实际版本核实。可先用下列只读命令探测，逐项记录实际可用性。先确认连接到专用测试 Server，输出中敏感字段必须脱敏。

```sh
t3 --help
t3 workflow --help
t3 workflow list
t3 workflow questions
```

## 3. 从模块到执行链

1. `packages/intake` 将四源变成 Signal、Claim 和 Proposal。事件按接收键和业务版本去重，保留访问边界。H1 通过后将冻结合同交到主启动入口。
2. `workflows/task-main` 决定下一步。`packages/policy` 读冻结快照，返回允许、拒绝、需重规划或需人工。`packages/adapters/t3` 处理平台类型、线程映射与读回。
3. `packages/runtime` 以受限能力执行。`packages/handoff` 原子切换写权。独立检查器从受保护定义重跑，结果绑定被测 SHA。
4. `packages/evidence` 保存事件、索引和待投递消息。`packages/projections` 输出脱敏视图与计量。反馈进程无业务启动、审批、恢复权限。
5. 外部写动作进入 SideEffectGateway，经平台保护、目标版本、幂等检查后派发。接收事件只更新事实或唤醒所有者。下一次合并、推广或恢复仍由主 Workflow 决定。

### 建议的数据不变量

| 持久对象 | 强制约束 | 故障时如何判定 |
|---|---|---|
| contract / plan / decision | 合同唯一键为任务和 revision，决定绑定主体摘要及过期时间 | 冻结后不原地修改。新事实生成后继版本 |
| owner / attempt | 每任务一个活动主 Run、至多一个活动变更 Attempt，epoch 递增 | 超时也先核验旧进程。外部写前再次校验 epoch |
| bundle / reception | 每包至多一次成功消费，拒收保留原检查点 | 同事务写 A 退出、B 激活、消费记录和新 epoch，提交后再授予能力 |
| inbox / evidence / outbox | 来源键唯一、流内序号唯一，状态、事件和待发消息同事务 | 断电重建投影，已发结果不明先读回。Outbox 不承担流程编排 |
| effect / deployment | 逻辑键唯一，同键参数摘要不符即拒绝，项目与环境的发布权互斥 | 可能已发即 UNKNOWN。结果不能判定时不允许自动重发 |
| artifact / acceptance | 受控目录、不可变摘要、受保护检查来源、环境配置摘要 | 哈希不符、撤回、基线漂移均阻止复用 |

## 4. 决策记录与项目提供项

M0 输出矩阵每行填写“能力 / 锁定版本 / 实测入口 / 期望 / 观察 / 证据 / 限制 / 结论”。保留真实失败。把对方案的调整写入 05 技术决策表。触及目标、权限或验收的变更须另走对应决定。

| 最晚阶段 | 需要落实的项目输入 | 未具备时仍可做 |
|---|---|---|
| M0 | 可读上游、受控试验环境、测试仓库、两种 Harness 的授权引用和测试预算 | 资料核对、离线协议夹具和校验器 |
| M2 | 每类来源一个允许接入的实例、授权范围、负责人、数据域及留存期 | 四源合成回放，真实接入仍未通过 |
| M4 | 允许写入的测试仓库、受保护检查、环境、可观察指标及允许回写的测试 Issue | 契约测试与模拟，不可签 STAGING_DONE |
| M5 | 等价发布环境、恢复目标、观察规则、角色与有效授权 | 状态机和异常演练设计，生产保持关闭 |
| M6 | 在开始采样前冻结对照组、失败口径、质量容差和样本门槛 | 验证公式，收益保持 UNPROVEN |

所有路径均是将要创建或核实的实现约定。若已有仓库结构等价，记录映射并复用，不重复搭建。

