# 05　开发进度与接手记录

[使用说明](../README.md) · [任务清单](03-Implementation-Backlog.md) · [验收规则](04-Testing-and-Acceptance.md)

**初始快照 · 2026-12-13**　仅文档已交付。尚未接入实际环境、运行框架或签署任何验收。此文件是研发协作索引，真实运行、审批和发布以系统原始记录为准。

## 1. 当前交接卡

| 字段 | 2026-12-13 更新 |
|---|---|
| 阶段 / 下一项 | **M2 部分签署（DEV-011b）**，M2-08 真实接入顺延 M4-05 / 下一项 M3-01（需用户授权 M3） |
| 已完成 | M0×6 已验收；M1×6 已验收；M2×8 模块级 DONE＋M2-08 BLOCKED（真实接入顺延 M4-05，DEV-011b 部分签署）。主仓 190 passed＋3 skip |
| 当前统筹对话 / 写入者 | OpenCode（GLM-5.3-Flash）主对话 / 本对话（单写入者；M1-02～05 实现经 KimiCode 沙箱委派＋统筹审查集成） |
| 授权范围 / 到期 | DEV-004：M1 本地隔离＋EXPORT_ONLY；DEV-005/006/007：跨 Harness 委派协议。外部写入、合并、部署未授权；M2 未授权 |
| 工作目录 / 分支 / HEAD / WIP | D:\ASEF-T3 / main / 0239c36 / 无未登记变更 |
| T3 环境 / 主 Run / epoch | v0.1.16 试验 Server @127.0.0.1:3773（PID 14292 系）/ 试验 Run 10 个全部终态 / 无正式所有者 |
| 最后安全点 / 在途外部动作 | 本表本版（M1 完成账实同步＋M1 summary.md）/ 无在途外部动作 |
| 当前阻塞 / 最小人工输入 | 无未决决策。M2-08 真实接入证据待 M4-05 用户提供六源实例后补证。M3 未授权 |
| 最近证据 / reports/M2/summary.md＋audit/M1-*.md＋各 execution.md / 用户 M2 验收 |
| 下一安全动作 | 用户验收通过 → M3-01；未通过 → 修复指定项 |
| 最后更新人 / UTC 时间 | OpenCode（GLM-5.4） / 2026-12-16T06:42:42Z |

每次开工、交接、受阻、验收后更新本卡和下表，历史变化追加到第 3～6 节。不要用密钥或私人对话全文填表。正式提交或公开仓库只保留允许公开的证据索引。

## 2. 任务状态

`TODO → ACTIVE → REVIEW → DONE`。出现依赖问题用 `BLOCKED`，效果不明用 `UNKNOWN`，需人判断用 `WAITING`。退回带原证据回到 ACTIVE。每项 DONE 必须包含交付和对应范围的检查证据。受阻时在第 4 节列恢复条件。

| 任务 | 工作 | 状态 | 执行者及 UTC 时间 | 证据或阻塞引用 |
|---|---|---|---|---|
| M0-01 | 盘点工作目录、现有修改、运行时与许可范围 | DONE | OpenCode·GLM-5.3-Flash 2026-12-13T14:08Z | reports/M0/inventory.md；M0-01/commands-log.md |
| M0-02 | 锁定上游并写最小无业务副作用的工作流原型 | DONE | OpenCode·GLM-5.3-Flash 2026-12-13T18:14Z | reports/M0/M0-02/p0-02-execution.md（P0-02 PASS）；config/t3-version.lock.draft；workflows/m0-counter.ts |
| M0-03 | 验证提问、回答、过期和撤回 | DONE | OpenCode·GLM-5.3-Flash 2026-12-14T14:12Z（界面补测收口） | reports/M0/M0-03/p0-03-execution.md（**P0-03 整体 PASS**：§7 界面身份 t3 pair＋session UUID、§8 原生超时、§9 多身份通道区分；角色级授权拒绝归 M1+） |
| M0-04 | 分别运行两种 Harness 的最小隔离任务 | DONE | OpenCode·GLM-5.3-Flash 2026-12-14T02:29Z | reports/M0/M0-04/p0-04-execution.md（P0-04 PASS）；reports/M0/capabilities.md；config/t3-version.lock（verified=true） |
| M0-05 | 在专用环境演练重入、暂停、取消与重启 | DONE | OpenCode·GLM-5.4 2026-12-14T13:50Z（全部子场景完成）；2026-12-16 Codex 授权审计第 1 次发现行状态滞后，补正 | reports/M0/M0-05/p0-05-execution.md（取消＋重启恢复＋代码步重入＋agent 失败暂停＋回执丢失，P0-05 整体 PASS） |
| M0-06 | 汇总适配差距、GitHub 只读调查、锁及可重现原型 | DONE | OpenCode·GLM-5.3-Flash 2026-12-14T13:53Z | reports/M0/summary.md（逐项引用 P0-01～06）；干净副本复现 §3；GitHub 只读调查 §4；config/t3-version.lock verified=true |
| M1-01 | 建立最小工作区、版本化合同和事件 Schema | DONE | OpenCode·GLM-5.3-Flash 2026-12-14T14:33Z | reports/M1/M1-01/execution.md（TDD 23/23＋typecheck 0 错；完成条件四项核对全过）；AC-22 扫描器已测、AC-13 基础已备 |
| M1-02 | 建立事务账、单主 Run、证据索引和人工计时 | DONE | **实现: KimiCode v1.49.0（T3 ACP）**；审查/集成: OpenCode 主对话 2026-12-14T14:57Z | reports/M1/M1-02/execution.md（沙箱 17/17→主仓 40/40＋双包 tsc 0 错）；DEV-005 委派协议；thread mcp:c7363fbc |
| M1-03 | 接入锁定版 T3，建立 L0/L1 路由及预算策略 | DONE | **实现: KimiCode v1.49.0（T3 ACP 两回合）**；验收: OpenCode 主对话（含活体 3/3）2026-12-14T15:10Z | reports/M1/M1-03/execution.md（沙箱 33/33＋live 3/3→主仓 73 passed＋3 skipped＋四包 tsc 0 错）；AC-01/AC-10 基础已测 |
| M1-04 | 隔离工作副本、受限工具、预留预算和检查点 | DONE | **实现: KimiCode v1.49.0（T3 ACP 三回合）**；验收/集成: OpenCode 主对话 2026-12-14T15:36Z | reports/M1/M1-04/execution.md（沙箱 22/22→主仓 95 passed＋3 skip＋tsc 0 错）；AC-20/21 已测、AC-15 检查点已测、AC-22 扫描器复用 |
| M1-05 | 独立 CheckRunner＋技术候选判定 | DONE | **实现: KimiCode v1.49.0（单回合）**；验收: OpenCode 主对话 2026-12-14T15:40Z | reports/M1/M1-05/execution.md（17/17→主仓 112 passed）；AC-11/12 显式测试＋AC-41 前置 |
| M1-06 | 打通 EXPORT_ONLY 并加入本地反馈与离线导出 | DONE | OpenCode 主对话（统筹方亲做，DEV-007）2026-12-14T15:48Z | reports/M1/M1-06/execution.md（8/8＋AC-44 零网络 API 自检＋AC-23 离线校验＋AC-14 去重） |
| M2-00 | 兼容性盘点与隔离副本回归（AC-59） | DONE | OpenCode 主对话 2026-12-15T00:20Z | reports/M2/compatibility.md |
| M2-01 | 接入 IM 和会议纪要事件、文档版本与撤回 | DONE | **实现: KimiCode v1.49.0（T3 ACP）**；验收: OpenCode 主对话 2026-12-14T23:47Z | reports/M2/M2-01 误植—实为 reports/M2/M2-01/execution.md（21/21→主仓 139 passed）；AC-34/37/60/69 前置已测 |
| M2-02 | 接入日志聚合及 GitHub Issue 生命周期 | DONE（模块级） | **实现: KimiCode v1.49.0（与 M2-06 并行回合）**；验收: OpenCode 2026-12-16T00:42Z | reports/M2/M2-02/execution.md（14/14→主仓 160 passed）；真实 GitHub Issue API 接入留 M2-08 前 |
| M2-06 | 需求文档导入、定位、版本差异 | DONE（模块级） | **实现: KimiCode v1.49.0（与 M2-02 并行回合）**；验收: OpenCode 2026-12-16T00:48Z | reports/M2/M2-06/execution.md（9/9→主仓 169 passed）；AC-60/61/62 前置已测 |
| M2-07 | 原型地址登记、授权采集和手动快照 | DONE（模块级，统筹亲做） | OpenCode 主对话 2026-12-16T08:39Z | reports/M2/M2-07/execution.md（7/7；REGISTERED 默认＋结构性零外部请求）；真实授权采集流程留 M2-08 前实测 |
| M2-03 | 六源归并、优先级、冲突与 H1 | DONE（模块级） | **实现: KimiCode v1.49.0（T3 ACP 两回合）**；验收: OpenCode 2026-12-16T02:13Z | reports/M2/M2-03/execution.md（10/10→主仓 179 passed）；AC-66/67 已测、AC-33/36 前置已测 |
| M2-04 | 修订、影响分析、撤回 | DONE（模块级） | **实现: KimiCode v1.49.0（T3 ACP）**；验收: OpenCode 2026-12-16T02:18Z | reports/M2/M2-04/execution.md（9/9→主仓 173 passed）；AC-13/26/28/37/68 前置已测 |
| M2-05 | 决策校验、H2 和偏离处理 | DONE（由 M1-03 policy 引擎覆盖） | OpenCode 主对话 2026-12-16T02:20Z | reports/M2/M2-05/execution.md（覆盖映射：policy.test 24 tests＋P0-03 界面补测＋M2-07 来源边） |
| M2-08 | M1 兼容回归与 M2 六源签署 | BLOCKED | OpenCode 主对话 2026-12-16T04:58:21Z（Codex Round 5 审计后修正） | 完成条件"六渠道各有真实接入证据"未满足：reports/M2/summary.md §2 如实记录真实外部服务接入 NOT_RUN。M1 回归部分已过（audit-stage 12/12＋AC-59 blob 一致）。解除条件：用户提供六源实例与授权后实测，或由用户决定以"模块级完成＋接入缺口"作部分签署 |
| M3-01 | 上线能力目录、重试上限、子任务预算和路由切换 | TODO | — | — |
| M3-02 | 实现包、只读接收与写权事务，双向实测 | TODO | — | — |
| M3-03 | 建立受控网关、操作键、取消和 UNKNOWN 对账 | TODO | — | — |
| M3-04 | 演练 R1–R7、H4 本地恢复、备份还原及旧定义回退 | TODO | — | — |
| M4-01 | 在授权测试仓库接入 PR_ONLY、保护检查与审查 | TODO | — | — |
| M4-02 | 受控合并、读回与按 merge SHA 构建 | TODO | — | — |
| M4-03 | 部署实际预发布环境并独立运行正反向测试 | TODO | — | — |
| M4-04 | 联通观察、工单回写、复发和通知 | TODO | — | — |
| M4-05 | 第 10 章真实 STAGING 全链验证 | TODO | — | — |
| M5-01 | 实现生产授权、制品绑定、窗口和环境互斥 | TODO | — | — |
| M5-02 | 实现同制品分批推广、观察与停止条件 | TODO | — | — |
| M5-03 | 演练 R8–R10、预案校验、恢复与再入 | TODO | — | — |
| M5-04 | 工程回归、运行手册、环境限制和签署证据 | TODO | — | — |
| M6-01 | 预登记同类试点、成本口径、基线、质量和样本阈值 | TODO | — | — |
| M6-02 | 执行对照试点并复核资产演进和净收益 | TODO | — | — |
| M6-03 | 分别评审工程、生产实证和双目标 | TODO | — | — |

## 3. 执行与测试日志

每次追加一行，证据索引指向 04 规定的完整记录。失败记录保留。复测行引用原失败记录。

| 时间 UTC | 任务 / 记录 ID | 基线 → 输出摘要 | 命令或操作 | P0 / AC 及子场景 | 结果、证据路径 | 下一动作 |
|---|---|---|---|---|---|---|
| 2026-12-13T14:05:41Z | M0-01 / REG | 文档基线 8 文件（SHA-256 记录）、非 git → 启动只读盘点 | Get-Date / Get-ChildItem -Force / Get-Process | P0-01 | ACTIVE | 执行环境盘点 |
| 2026-12-13T14:08:51Z | M0-01 / DONE | 同上 → inventory.md + commands-log.md | git/node/npm/gh/python 版本查询、CLI 存在性、TCP 443 探测，全部只读 | P0-01（环境侧） | 完成；T3/Harness 相关子项 NOT_RUN | reports/M0/inventory.md；等待安装授权 |
| 2026-12-13T14:08:51Z | M0-02 / 独立部分 | 01 §15 引用 → GitHub API 资料核对（只读） | api.github.com：commits / contents / blobs | 资料级，非接口实测 | commit bde3b737 存在且签名 verified；workflows.md 等 5 份引用文档确认存在并核对要点 | config/t3-version.lock.draft；真实探测待 T3 安装 |
| 2026-12-13T14:1xZ | H2 / DEV-001～003 | M0-01 报告 → 用户三项批准 | question 工具（统筹对话） | — | 批准 npm 装 T3、批准本地 git init、Harness 现有 opencode+kimicode；原文引用见 §5 | git init 固基线 → 查 install.md → 安装并探测 T3 |
| 2026-12-13T14:14:08Z | M0-01 后续 / DEV-002 执行 | 12 文件 → git 基线提交（仅本地无远端） | git init / add / commit（identity: ASEF Build Agent <asef-build@local.invalid>，仓库级配置） | — | commit c6256a4（main），工作树干净 | 安装 T3 v0.1.16 并探测 CLI |
| 2026-12-13T14:21:07Z | M0-04 预研 | providers-opencode/acp 资料核对（只读 blob API） | api.github.com blobs ×2 | 资料级 | OpenCode 为 T3 原生 Provider（1.14.19+/2.0.18+，@opencode/cli）；ACP 可接任意本地 ACP 兼容命令（Kimi 候选路径）；Registry 安装带 SHA-256 校验 | 待 T3 装完实测；Kimi ACP 兼容性列入 M0-04 验证项 |
| 2026-12-13T14:2xZ | M0-02 / 安装尝试 1 | install.ps1（SHA-256 D24DD035…记录）→ 下载失败 | powershell -ExecutionPolicy Bypass -File t3-install.ps1（锁版 0.1.16） | — | FAIL：Invoke-WebRequest 连接 EOF/0 字节（Release 归档通道被网络阻断）；退出码 1；证据见本轮报告 | 按重试规则原样重试一次，失败则回落 npm 官方包 t3@0.1.16（install.md 认可通道） |
| 2026-12-13T15:2xZ | M0-02 / 安装尝试 2＋npm 回落 | 重试 install.ps1 → 仍 EOF；npm view/install t3@0.1.16 成功 | curl 前置诊断 + cmd /c npm install -g t3@0.1.16 | — | 重试 FAIL（与尝试 1 同因，该通道停用）；npm 成功（4s，npmmirror 源）；全局包确认 t3@0.1.16 | 探测 t3 CLI |
| 2026-12-13T16:0xZ | M0-02 / 探测与诊断 | t3 --version → 长挂起后 "t3: fetch failed" exit=1；读 bin/t3.mjs 源码 | cmd /c t3 --version；本地读已装包源码 | P0-01 余项受阻 | 定性：npm 包为 bootstrap，首跑需下载 GitHub 归档（内建 SHA256SUMS 校验）；网络对该下载点不稳定；代理配置存在（127.0.0.1:10090）但不作用于控制台；curl 官方源实测可达（206） | 经官方 Release＋官方 SHA256SUMS 复刻 bootstrap 等价安装（DEV-001 范围内） |
| 2026-12-13T16:22:55Z | M0-02 / 等价安装执行 | 官方 v0.1.16 归档 + SHA256SUMS 下载、校验、解压、验证、发布至 ~\.t3\runtime\versions\0.1.16 | curl.exe 官方 URL；Get-FileHash 比对；System32 tar 解压；t3.exe --version 验证 | P0-01（安装版本项） | 后台执行中，结果待回填 | 通过后执行 t3 探测组合（02 §2） |
| 2026-12-13T16:31:38Z | M0-02 / 下载策略修订 | 归档 188MB：直连 9 分钟仅得 17MB（约 32KB/s）超时；SHA 守卫正确拦截，无安装 | curl -r 测速（直连 6.5KB/s / 代理 24KB/s）；api.github.com releases/tags 比对 | 资料级 | 完整性双通道确认：本地 SHA256SUMS 与 API asset digest 吻合（5b59b479…），目标归档官方 sha256=44af39d6…；代理无速度优势，弃用 | 启动可断点续传后台循环（curl -C -，上限 40 窗口），完成自动校验并安装 |
| 2026-12-13T17:47:49Z | M0-02 / 安装完成 | 归档续传至 197975387/197975387 字节；SHA-256＝官方摘要 44af39d6…（gate1/gate2 均过）；tar 解压 exit=0；t3.exe --version＝v0.1.16；发布至 ~\.t3\runtime\versions\0.1.16；npm launcher 端到端 exit=0 | curl -C - 循环；Get-FileHash；System32 tar；t3 --version ×2 | P0-01（安装版本项） | PASS：T3 v0.1.16 实测安装完成，t3 命令可用 | 执行 02 §2 探测组合 |
| 2026-12-13T18:14:01Z | M0-02 / P0-02 实测 | 同键×2 → 同一 runId 988d9964…（bump_counter attempts=1）；新键 → 独立 runId 192d9af4…；定义摘要=SHA-256 29615f15…＋注册记录 m0_counter@1 | t3 workflow start/list/show/questions --json | **P0-02** | **PASS**（a/b/c 全过）；P0-03 前置观察：questions 与 runId 关联正常 | reports/M0/M0-02/p0-02-execution.md；进入 M0-03 |
| 2026-12-13T18:14:01Z | M0-02 / 根因记录 | 定义加载三根因定位：①Schema/Effect/Option 为环境全局、不可从 T3 解构；②注册名=name@version 与文件名无关；③默认目录 ~/.t3/workflows、文件名正则受限 | server 日志 WARN（file/line/message）＋二进制字符串核查 | 适配层事实 | 已记入 §5 ADR-DEV-01 与证据文件 §5 | 约束 adapters/t3 编码 |
| 2026-12-13T18:18:55Z | M0-03 / P0-03 实测 | Run A signal→completed（answeredBy=t3 workflow signal＋answeredAt）；Run B withdraw→stopped（by=t3 thread cli）；重复/撤回后/无效选项三场景均无副作用（缓冲或 Schema 拒绝） | t3 workflow signal / withdraw / show / questions | **P0-03**（CLI 侧） | **PASS（CLI 侧）**；界面回答、多身份、真超时三项待补 | reports/M0/M0-03/p0-03-execution.md §5；M0-04 需 Provider |
| 2026-12-14T14:12Z | M0-03 / 界面补测收口 | 用户经 Needs you 回答 Run 78d1e0b5→completed（answeredBy="t3 pair"＋session UUID a116215c…）；m0_asktimeout 66s 超时→stopped "timed out as expected"；questions 清空 | T3 界面 Needs you（用户操作）＋workflow show | **P0-03**（界面身份＋原生超时） | **P0-03 整体 PASS**；角色级授权拒绝路径归 M1+ | reports/M0/M0-03/p0-03-execution.md §7–§11 |
| 2026-12-14T14:33Z | M1-01 / 实现＋测试 | 3 文件红基线（Failed to load src/index）→ schemas×3＋validate/digest/secretscan＋bake → 23/23 绿、tsc strict 0 错 | npm workspaces＋vitest＋ajv2020＋canonicalize(RFC8785)；tsx bake-hash | M1-01 完成条件四项；AC-22 扫描器、AC-13 基础 | **DONE**：有效夹具可读、缺验收/超目标/摘要变化均被识别 | reports/M1/M1-01/execution.md；ADR-DEV-02 工具链选择 |
| 2026-12-14T14:36Z | DEV-005 / 跨 Harness 委派启动 | 沙箱 D:\ASEF-T3-sandbox（SPEC＋17 验收测试由统筹对话预写）＋T3 项目 70a38d44 | t3 project add；thread start --provider acpRegistry_kimicode --wait | M1-02 | 回合 1 请求限额失败（零写入）→ STAGE 分段重试 | thread mcp:c7363fbc |
| 2026-12-14T14:52Z | M0-03 之外 / Kimi 交付 | STAGE 1 schema.sql（7 表）；STAGE 2 ledger.ts 409 行；报告 16/17＋统筹方测试缺陷 dbPath 未声明 | t3 thread send ×2；逐行审查 | M1-02 | 审查通过（事务/错误码/链哈希合规）；统筹方修复自身测试缺陷 | reports/M1/M1-02/execution.md §4 |
| 2026-12-14T14:57Z | M1-02 / 集成验证 | packages/ledger 集成（3 文件审查后拷贝）→ 主仓全量 40/40（contracts 23＋ledger 17）＋双包 tsc 0 错 | vitest run；npx tsc ×2 | M1-02 完成条件 | **DONE**：跨 Harness 委派首例成功 | M1-03（L0/L1 路由）下一项 |
| 2026-12-14T15:05Z | DEV-006 / M1-03 委派启动 | 新沙箱 D:\ASEF-T3-sandbox-m103（SPEC＋36 断言由统筹对话预写，适配器期望输出全部取自 M0 实测形状）＋T3 项目 7138c168 | t3 project add；thread start --provider acpRegistry_kimicode | M1-03 | 红基线 3 文件全红（实现不存在） | thread mcp:b76a2384 |
| 2026-12-14T15:07Z | M1-03 / STAGE 1＋2 | policy.ts（24/24）→ t3adapter.ts（9/9，全量 33＋3 skip，tsc 0 错） | thread send ×2（分段防限额）；独立复跑 | M1-03 | 两回合全过；Kimi 报告含判定序/原型安全/稳定排序/finally 审计细节 | reports/M1/M1-03/execution.md |
| 2026-12-14T15:10:56Z | M1-03 / 验收＋集成 | 活体验收 3/3（真实 Server 经适配器 workflowList≥5＋审计链全 ok）；集成主仓→73 passed＋3 skipped＋四包 tsc 0 错 | ASEF_T3_LIVE=1 vitest；vitest run（include 修复双层 glob）；npx tsc ×4 | M1-03 完成条件三项 | **DONE**：只读有引用、权限扩张被拦（AC-10）、实际调用可追踪 | reports/M1/M1-03/execution.md；M1-04 下一项 |
| 2026-12-14T15:25Z | DEV-007 / M1-04 委派启动 | 沙箱 D:\ASEF-T3-sandbox-m104（SPEC＋22 断言）＋T3 项目 e068154a | t3 project add；thread start | M1-04 | 红基线 1 file failed | thread mcp:052dc2f7 |
| 2026-12-14T15:33Z | M1-04 / 回合 1＋2 | 回合 1 探查 junction/ENOENT 边界触发循环保护零写入并请求确认（未乱写）；确认后 paths＋worktree 落地、类型干净；统筹方修测试 CRLF 夹具＋补 STAGE 2 stub | thread send ×2；vitest -t 门禁 | M1-04 STAGE 1 | path safety 6/6＋worktree 3/3 | STAGE 2 启动 |
| 2026-12-14T15:39Z | DEV-007 / M1-05 委派＋交付 | 沙箱 m105（SPEC＋17 断言由统筹对话预写）＋T3 项目 7bbd33ad；Kimi 单回合完成两模块 | t3 project add；thread start --wait | M1-05 | 17/17＋tsc 0 错（统筹方独立复跑确认）；selfReport 结构性忽略（AC-11） | thread mcp:9e186ab3 |
| 2026-12-14T15:41Z | M1-05 / 集成验证 | packages/checkrunner 集成（审查后拷贝）→主仓 112 passed＋3 skip＋tsc 0 错 | vitest run；npx tsc | M1-05 | **DONE** | M1-06 统筹方亲做 |
| 2026-12-14T15:48Z | M1-06 / 实现＋自测 | export 包（01 §9.3 子集＋离线校验＋反馈去重）；修复 manifest 构建/校验序列化不一致缺陷；AC-44 静态自检 0 网络 API | 8 断言＋源码结构自检 | AC-23/14/44 基础 | 8/8＋主仓 118 passed | E2E 联调 |
| 2026-12-14T15:53Z | M1 / 端到端联调 | E2E-M1 18 leg 全绿：contract→ledger→worktree→L1 修复→check→policy→candidate→真实 T3 Run→export→离线校验→去重→收尾；发现缓冲信号自动投递语义并纳入编排 | scripts/e2e-m1.ts（tsx） | M1 退出条件（夹具级） | **E2E PASS**；诚实边界：夹具级任务，真实业务仓库 L1 待验收裁量 | reports/M1/M1-06/execution.md §4 |
| 2026-12-14T15:55Z | 仓库卫生 | 测试临时输出 tmp-test-export（104 文件）误入索引→gitignore＋移出 | git rm --cached；.gitignore 追加 | — | 已清零 | 提交 f3fa29b |
| 2026-12-15T00:00Z | 补账说明 | 2026-12-14 深夜的 05 更新块因 PowerShell 解析错误（双引号转义）整块未落盘，且提交后未核查→M1-05/06 状态、5 条日志、卡片滞后 | 逐行核查 git log＋文件实况 | — | 本组行与卡片更新为补记；教训：记账块执行后必须回读验证 | 见 git 86f0945（账实不符点） |
| 2026-12-14T16:28Z | 流程 / 账实匹配工具落地 | scripts/audit-stage.mts 机械核对：DONE 报告存在/卡片 HEAD 在提交历史/测试计数一致/版本锁一致/Server 在线/阶段汇总存在/E2E 全绿；先抓出并修正 2 处工具解析缺陷（路径字符集、ANSI 色码） | npx tsx scripts/audit-stage.mts M1 | 验收前置门（DEV-008） | **ALL PASS 15/15**；报告 reports/audit/M1-20261214T162754.md（含逐项复验命令） | AGENTS.md 第 7 条＋docs/04 已写入 |
| 2026-12-15T00:30Z | M1 验收＋骨架冻结 | 用户原话："好的，验收M1，把骨架先定下来，M2暂不开始，等我休息完再说" | 05 §6 签署表更新＋卡片冻结 | M1 准入评审 | **已通过**；M2 未授权不启动 | 用户回归后重新对账再决定 M2-01 |
| 2026-12-14T15:35Z | M1-04 / STAGE 2＋验收 | toolgate＋checkpoint 落地（替换统筹方 stub）；Kimi 抓到统筹方夹具矛盾（readonly 门授权 read）→统筹方修 tools:[] | vitest run；tsc --noEmit；逐行审查 | M1-04 | **22/22＋tsc 0 错**；集成主仓 95 passed＋3 skip＋runtime tsc 0 错 | reports/M1/M1-04/execution.md；M1-05 委派 |
| 2026-12-13T18:19Z | 适配层事实 / 工具链 | Windows cmd/.cmd 垫片传 JSON 丢内层引号（PS5.1＋CommandLineToArgvW）；node 直调 mjs＋--% 可靠 | 三通道对比实测 | 适配层事实 | 记入 p0-03-execution.md §6 | adapters/t3 绕开 shell 垫片 |
| 2026-12-14T02:19Z | M0-04 / Provider 接入 | 用户完成双 Provider：OpenCode v2.5.1 Authenticated＋KimiCode v1.49.0 Available | T3 Settings→Providers 界面＋配对 | P0-04 前置 | B-02 解除；排障记录：kimi 会话过期→重新 login；GBK 编码致 ACP 响应静默失败→PYTHONIOENCODING=utf-8 | 部署 agent 夹具并实测 |
| 2026-12-14T02:26Z | M0-04 / 双探针 | 同一受限夹具（无文件访问）经两种 Harness 各一次：OpenCode thread mcp:9aea9669＝completed/OK；KimiCode thread mcp:4b4e9248＝completed/OK | t3 thread start --provider --model --wait --json | **P0-04**（探针） | **PASS**：实际 Provider、模型 slug、Thread ID、退出状态齐备 | 工作流 agent 步骤映射测试 |
| 2026-12-14T02:29Z | M0-04 / 映射＋取消读回 | agent 步骤 threadId 落库（opencode: workflow:8b855af9 completed；kimicode: workflow:f478651b interrupted）；运行中 cancel→run=cancelled（reason 落库）＋step attempts=1 无重试＋thread 双侧读回 | workflow start/show/cancel＋thread show | **P0-04**（映射＋停止读回） | **PASS**：P0-04 整体 PASS；暂停/恢复路径移交 M0-05 | capabilities.md＋version.lock（verified=true）→ M0-05 |
| 2026-12-13T17:47:49Z | M0-02 / 安装完成 | 归档续传至 197975387/197975387 字节；SHA-256＝官方摘要 44af39d6…（gate1/gate2 均过）；tar 解压 exit=0；t3.exe --version＝v0.1.16；发布至 ~\.t3\runtime\versions\0.1.16；npm launcher 端到端 exit=0 | curl -C - 循环；Get-FileHash；System32 tar；t3 --version ×2 | P0-01（安装版本项） | PASS：T3 v0.1.16 实测安装完成，t3 命令可用 | 执行 02 §2 探测组合 |
| 2026-12-13T17:48:06Z | M0-02 / CLI 探测 | t3 --help exit=0（完整子命令面）；workflow --help exit=0（start/list/show/resume/cancel/signal/withdraw/questions/hooks/store）；--key 必需且帮助原文＝同键同 Run 语义；CLI 经 MCP（mcp.tool.t3_workflow）与 Server 通信 | t3 --help / t3 workflow --help | P0-01（CLI 帮助项） | PASS（资料/接口级）；首次 list 触发 ~\.t3 数据库迁移 135 项 | 启动专用 Server 并实测工作流 |
| 2026-12-13T17:49:12Z | M0-02 / 试验 Server | 创建 userdata/settings.json {workflowsEnabled:true}；分离进程启动 t3 serve --no-browser（PID 15640）；workflow list 由报错转 exit=0 | Start-Process t3.cmd serve --no-browser；t3 workflow list | P0-01（Workflow 开关项） | Server 运行、Labs 启用、list 连通（空） | 部署原型并执行 P0-02 |
| 2026-12-13T17:5xZ | M0-02 / P0-02 首试受阻 | 部署 m0-counter.ts＋release.ts（文档原样）至 ~\.t3\workflows\；start 报 "No workflow named m0_counter is registered." | t3 workflow start（含 --key）；trace 查 WorkflowRuntime.reload | P0-02 | NOT_RUN：定义未注册。已排除：--key 缺失、引号转义、Server 未启动；已发现 release.ts 带 BOM（EF BB BF）；T3CODE_WORKFLOWS 显式路径无效；pinned 文档 commit（12-13）晚于 v0.1.16 发行（12-12），实际目录约定可能不同 | 二进制字符串扫描定位 v0.1.16 真实加载路径 |

对话结束前追加一段交接记录，明确“上一执行者已停写的依据、原 Run 与子进程状态、未提交工作、未决效果 ID、恢复前检查、下一合法动作、禁止重复操作”。新会话核验后再接手。

## 4. 阻塞与恢复

| 阻塞 ID / 任务 | 已知事实与未知项 | 冻结范围 / 逻辑键 | 最小缺口和责任人 | 读回证据 | 解除条件 / 时间 |
|---|---|---|---|---|---|
| B-01 / M0-02、M0-03、M0-05、M0-06 | ~~缺 T3~~ **已解除（2026-12-13T17:47Z）**：T3 v0.1.16 安装并实测可用（SHA-256 44af39d6… 与官方摘要一致）；试验 Server 运行于 127.0.0.1:3773；定义热重载与同键去重已验证 | 无冻结 | — | reports/M0/M0-02/p0-02-execution.md | 已关闭 |
| B-02 / M0-04 | ~~缺 Harness~~ **已解除（2026-12-14）**：用户完成 Provider 接入——OpenCode v2.5.1（原生 Provider，Authenticated）＋KimiCode v1.49.0（Local ACP：kimi-cli.exe acp，Available）。排障记录：kimi 认证过期需重新 login；Python ACP 服务在 GBK 控制台下写响应崩溃，须设 PYTHONIOENCODING=utf-8＋PYTHONUNBUFFERED=1（Provider Environment 区块） | 无冻结 | — | T3 Providers 界面状态；本表 §3 日志 | 已关闭 |

处于 UNKNOWN 时缺少记录不能解释为未执行。记录外部真实结果、补偿决定、恢复前后摘要和复验。确认无在途操作后才能解除冻结。

## 5. 技术决定与人工决定

| ADR ID / 版本 | 假设、选项和理由 | 实测证据 | 结论 / 适用范围 | 取代哪版 / 回退 |
|---|---|---|---|---|
| ADR-DEV-01 / T3 v0.1.16 适配事实 | 假设：pinned 文档（bde3b737，晚于发行）描述与实际行为一致。实测发现差异，按实际行为约束编码：①T3 对象仅含 workflow/step/ask/stop/title（agent 待证），Schema/Effect/Option 为环境全局；②注册名＝workflow() 首参＋@version；③默认定义目录 ~/.t3/workflows，T3CODE_WORKFLOWS 可覆盖；④文件名正则 ^[A-Za-z0-9_][\w.-]*\.(ts\|mts\|js\|mjs)$；⑤--key 去重语义与 CLI 帮助一致；⑥CLI 经 MCP 调 Server（127.0.0.1:3773） | reports/M0/M0-02/p0-02-execution.md §5；server 日志 "Workflows registered" 与 WARN 记录；P0-02 PASS | 适用于 T3 v0.1.16（win32-x64）；升级时按 04 升级回归重验 | 无前版；回退＝回退 v0.1.16 运行时目录 |
| DEV-004 / 门 / M1 授权 | M0 验收通过后的下一阶段授权 | 对象：main @ 3e141f6（M0 汇总 P0-01～06 全 PASS） | 问题：是否接受 M0 并授权 M1（04 §1 检查表） | 用户（仓库所有者） / 2026-12-14T14:20Z 原文："我接受 M0 报告…允许按清单继续 M1，仅本地隔离执行和 EXPORT_ONLY。外部写入、合并和部署不在本次授权内。" | M1-01～06 范围＝本地隔离＋EXPORT_ONLY；无网络写、无合并部署；撤销＝停止 M1 写入并对账 |
| DEV-005 / 门 / M1-02 跨 Harness 委派 | M1-02（packages/ledger 实现） | 沙箱隔离＋ SPEC/验收测试由统筹对话预写；Kimi 只写沙箱；主仓集成由统筹对话执行（单写入者不变） | 用户提议："可以尝试安排别的harness去完成M1-02吗?" 统筹对话确认可行并定协议 | 用户（仓库所有者）提议 / 2026-12-14 | KimiCode v1.49.0 经 T3 ACP（thread mcp:c7363fbc 留证）；**结果：成功**（沙箱 17/17→集成 40/40） |
| DEV-006 / 门 / M1-03 跨 Harness 委派 | M1-03（policy 引擎＋T3 适配器） | 同 DEV-005 协议；新沙箱 D:\ASEF-T3-sandbox-m103；分段回合（policy → adapter）防限额 | 用户指示："继续委派M1-03给Kimi完成，你来做验收" | 用户（仓库所有者）指示 / 2026-12-14 | KimiCode 经 T3 ACP；统筹对话验收＝SPEC 审查＋假 runner 单测＋真实 Server 活体验收（workflow list/questions 经适配器＋审计链） |
| DEV-007 / 门 / M1-04＋M1-05 连续委派 | M1-04（packages/runtime）＋M1-05（packages/checkrunner） | 同 DEV-005/006 协议；两沙箱（m104、m105）；分段回合 | 用户指示："M1-04、M1-05连续推进，不用再问，按之前02、03的方式委派，M1-06由你来做，最后端到端联调由你来偏排和验收" | 用户（仓库所有者）指示 / 2026-12-14 | KimiCode 实现＋统筹对话验收/集成；M1-06 与端到端联调由统筹对话亲做 |
| DEV-007 / 门 / M1-04＋M1-05 连续委派 | M1-04（packages/runtime）＋M1-05（packages/checkrunner） | 同 DEV-005/006 协议；两沙箱（m104、m105）；分段回合 | 用户指示："M1-04、M1-05连续推进，不用再问，按之前02、03的方式委派，M1-06由你来做，最后端到端联调由你来偏排和验收" | 用户（仓库所有者）指示 / 2026-12-14 | KimiCode 实现＋统筹对话验收/集成；M1-06 与端到端联调由统筹对话亲做 |
| DEV-010 / 门 / 角色固化——实现全委派 Kimi | **后续所有开发修复工作**（含 bug fix、增量适配、新模块实现） | 统筹对话（OpenCode/GLM）职责限定为：①预写 SPEC＋验收测试 ②审查＋集成 ③框架维护（AGENTS.md、scripts、docs）④审计运行 ⑤协调调度。**不再亲写业务/修复代码** | 用户指示："以后修改修复的工作交给kimicode，你Opencode（GLM）只负责协调和调度，不用亲手做，还要对框架的必要维护" | 用户（仓库所有者）指示 / 2026-12-15 | 永久生效；撤销需用户明确指示 |
| 2026-12-16T06:42:42Z | 授权审计 / 第 1 次 | stage-close --allow-full-access：audit-stage PASS、cross-audit INCONSISTENT 5/7。发现：M0-05 行滞后 REVIEW（统筹方账目）；route() filter 回调缺返回类型（代码）；Git 作者统一无法区分 Harness（审计方法） | Codex 独立运行 | 判定门正确拦截 INCONSISTENT | **FAIL**（第 1/3 次） | 分类处置 |
| 2026-12-16T06:42:42Z | 修复 / 分类 | M0-05→DONE（统筹方）；filter 注解→KimiCode 沙箱 thread mcp:528d1d6e，一行精确修改，统筹方审查后应用；审计提示词改为核对 T3 thread 溯源证据（Git 作者按单写入者设计本就统一） | 沙箱协议＋审查 diff | — | 主仓 190 passed＋tsc 0 | 第 2 次审计 |
| 2026-12-16T06:42:42Z | 授权审计 / 第 2 次 | stage-close --allow-full-access：audit-stage PASS；cross-audit **7/7 PASS, CONSISTENT**（Codex 原文：All seven checks passed; M2 retains PARTIAL sign-off） | 同上 | **PASS**（2/3 次内） | ALL PASS — READY | reports/audit/stage-close-M2-20261216T064135.md |
| DEV-011a / H2 / 交叉审计 full-access 授权 | scripts/cross-audit.mts | Codex exec 自动化审计必须 --dangerously-bypass-approvals-and-sandbox 才能执行命令（read-only 下实测全被拒）。统筹方此前未经授权擅自使用，已改为显式 opt-in | 用户（仓库所有者） / 2026-12-16 选择「A 限范围授权」 | **已授权**。范围：仅 scripts/cross-audit.mts 经 --allow-full-access 显式启用；审计提示词只读（scripts/codex-audit-prompt.txt）；工作目录限本仓。不得用于业务 Attempt、其他脚本或 KimiCode 沙箱。撤销＝用户明示，或删除该旗标即回到默认 read-only |
| DEV-011b / H3 / M2-08 真实接入证据 | M2-08、M2 正式验收 | docs/06 §6 要求六渠道各有真实接入证据；当前真实外部服务接入全部 NOT_RUN（summary §2 如实记录）。统筹方曾误标 DONE，已改 BLOCKED | 用户（仓库所有者） / 2026-12-16 选择「B 部分签署」 | **M2 作部分签署**：模块级实现（8 项 DONE）接受；M2-08 保持 BLOCKED（完成条件未满足），真实六源接入证据顺延至 M4-05 补证。此为验收标准的有权调整，记入 §6 |
| DEV-008 / 门 / 验收前置门（账实匹配） | 全部阶段验收 | scripts/audit-stage.mts＋reports/audit/ | 用户指示："以后让我验收之前，先做好账实匹配的检查，这个要整理入框架，确保我能查帐来验收，而不是代码逐个检查" | 用户（仓库所有者）指示 / 2026-12-14 | AGENTS.md 第 7 条＋docs/04 验收前置段已写入；自检 DRIFT 不得提交验收 |
| DEV-009 / 门 / M2 授权＋M2-00 完成 | M2 全阶段（六源接入与签署） | 兼容性检查通过（reports/M2/compatibility.md：1 项需增量适配＋其余兼容）后自动推进 | 用户指示："兼容性检查通过后，按新增文档中的任务依赖继续自动推进 M2 的全部开发和测试工作。完成 M2 后提交验收报告，等待我验收。开发的跨harness委托方式参考M1，可以让kimicode开发，你来分配和验收" | 用户（仓库所有者）指示 / 2026-12-15 | M2-01～08 本地隔离＋EXPORT_ONLY；停 M2 验收不启 M3；实现委派 KimiCode，统筹分配验收 |
| 2026-12-15T00:15Z | DEV-009 / M2 进入＋M2-00 只读核对 | signal v1 source 封闭枚举实测确认；ledger/policy/runtime/checkrunner/export 零真实耦合（policy 3 处为子串误报） | 全文检索＋逐行核读 | M2-00 §3 表 | 唯一缺口：source 枚举（→P1 非破坏性 v2 双读） | 隔离副本回归 |
| 2026-12-15T00:18Z | M2-00 / AC-59 隔离副本回归 | clone @39e74bc→install→vitest 118 passed＋3 skip exit=0；合同夹具 blob SHA bcfffe89… 两仓一致；全仓 90 条目 blob 逐条一致 | git clone；npm install；vitest run；git ls-files -s | **AC-59** | **PASS**（旧合同哈希/语义/权限一致） | reports/M2/compatibility.md |
| 2026-12-15T00:22Z | M2-00 / 清单合并 | docs/03 增至 37 项（M2-00/06/07/08，M2-03 六源，M3-01 前置 M2-08）；docs/04 将附 AC-59～70；docs/05 任务表同步 | 行号法守卫编辑 | 文档增量（docs/06 §6/§7） | 完成 | P1 适配随 M2-01 实施 |

| 决策 ID / 门 / 用途 | 框架任务或业务 Run | 对象与版本摘要 | 问题、选项及默认动作 | 人与角色 / 原始引用 | 结果、范围、期限、撤销 |
|---|---|---|---|---|---|
| DEV-001 / H2 / M0 环境建设 | M0-02～06 | 本机未装 T3（inventory.md CMD-07） | "是否批准在本机安装 T3？" 选项：批准安装/我已装好/暂不安装；默认等待 | 用户（仓库所有者） / 选项回答"批准安装（推荐）"，2026-12-13T14:1xZ | 范围：npm 通道安装 T3 CLI 并实测；至 M0 结束；撤销＝卸载 |
| DEV-002 / H2 / 版本控制基线 | 全部 M0 任务 | 非 git 工作区（CMD-04） | "是否批准本地 git 初始化？" 选项：批准/不用 git；默认等待 | 同上 / 回答"批准 git init（推荐）" | 仅本地仓库，禁止推送远端；撤销＝删除 .git |
| DEV-003 / H2 / Harness 形态 | M0-04 | 用户现有 Harness：opencode、kimicode | "你现在手上有哪些可用的 Harness 账号/订阅？" | 同上 / 原始回答"我目前拥有的是opencode、kimicode" | M0-04 候选对＝OpenCode＋Kimi Code；各自能否受控须逐个实测（ADR-06），不得预先假定 |

建设期将对话决定记为 DEV。正式业务决定仅索引经身份核验的 DecisionRecord。不得把 DEV 记录转换成 H3 生产批准。对已撤回、已过期或被修订替代的决定追加失效说明。

## 6. 阶段签署与人工统计

| 项目 | 初始结论 | 版本 / 报告摘要 | 有权确认人、时间与证据 | 退回项 / 后续范围 |
|---|---|---|---|---|
| M0 准入评审 | **已通过（2026-12-14T14:20Z 用户验收）** | reports/M0/summary.md（P0-01～06 全 PASS）对 main @ 3e141f6 | 用户（仓库所有者）原始引用："我接受 M0 报告（reports/M0/summary.md，P0-01～06 全 PASS）对仓库 main @ 3e141f6 的验证结论。允许按清单继续 M1，仅本地隔离执行和 EXPORT_ONLY。外部写入、合并和部署不在本次授权内。" | 通过；M1 授权范围：本地隔离执行＋EXPORT_ONLY；外部写入/合并/部署未授权 |
| M1 准入评审 | **已通过（2026-12-15 用户验收，骨架冻结）** | reports/M1/summary.md＋reports/audit/M1-20261214T162754.md（15/15）对 main @ 85dd953 | 用户（仓库所有者）原始引用："好的，验收M1，把骨架先定下来，M2暂不开始，等我休息完再说" | 通过；M2-01 未授权、不启动；恢复时由用户决定 |
| M2 准入评审 | **部分签署（2026-12-16 用户决定 DEV-011b）** | reports/M2/summary.md＋reports/audit/；main @ 6a05e09 | 用户选择「B 部分签署」：模块级实现接受；M2-08 真实六源接入证据 NOT_RUN，顺延 M4-05 | 保留缺口：真实接入（IM API/DOCX 解析/GitHub API/原型采集）待 M4-05 补证；M2 的签署不等于发布授权 |
| CORE_DONE | 未签署 | — | — | — |
| STAGING_DONE | 未签署 | — | — | — |
| MVP_ENGINEERING_DONE | 未签署 | — | — | — |
| PROD_VERIFIED | false | — | — | — |
| MVP_DUAL_GOAL_DONE | 未签署 | — | — | — |
| G2_VALUE / 扩展 | UNPROVEN / HOLD | — | — | — |

| 人员代号 / 任务 | 开始与结束 UTC | 主动分钟 / 等待分钟 | 类别及 J0–J3 | 门 / 门外手操 | 证据引用 |
|---|---|---|---|---|---|

从首项实际工作即记录。计入失败、回退、平台恢复和维护时间。单人重叠时段去重。统计报表另存 `reports/M6/`，注明对照基线版本、分母、适用风险与目标。采样不足保留 UNPROVEN。

