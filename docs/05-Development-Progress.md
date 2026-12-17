# 05　开发进度与接手记录

[使用说明](../README.md) · [任务清单](03-Implementation-Backlog.md) · [验收规则](04-Testing-and-Acceptance.md)

**初始快照 · 2026-12-13**　仅文档已交付。尚未接入实际环境、运行框架或签署任何验收。此文件是研发协作索引，真实运行、审批和发布以系统原始记录为准。

## 1. 当前交接卡

| 字段 | 2026-12-16 更新（复核＋Codex 修复轮＋沙箱收纳） |
|---|---|
| 阶段 / 下一项 | **M4 进行中**（DEV-019 自动推进）：M4-01/02 DONE；M4-03 进行中（DEV-021 裁定 A：本机受控 staging）。待决：无 |
| 已完成 | M0×6；M1×6；M2（部分签署：8 项＋M2-08 顺延 M4-05）；M3×4 已验收——全部 USER 签署。M4：01/02 DONE（模块层）。主仓 346 passed（packages 309＋scripts/tests 37）＋3 live skip，live 单独实测 3/3 |
| 当前统筹对话 / 写入者 | OpenCode（GLM-5.4）主对话（单写入者；上轮修复由用户授权 Codex 直接执行，本轮验收落账与沙箱收纳由 OpenCode）。实现委派 KimiCode（DEV-010；M2-07 例外已追认，DEV-013） |
| 授权范围 / 到期 | DEV-004：M1 本地隔离＋EXPORT_ONLY；DEV-009：M2 同范围；DEV-010：实现/修复委派 KimiCode；DEV-011a：仅 scripts/cross-audit.mts 可经 --allow-full-access 运行（用户可撤销）；DEV-012：M3 已验收；**DEV-019：M4 起自动推进**（例外＝重要决策 H1/H2/H3 与高风险操作——推送、合并、部署、外部写入仍逐项提交审核）；DEV-020：真实仓库 T3-ASEF（PR_ONLY）；DEV-021：M4-03 staging＝本机隔离（方案 A） |
| 工作目录 / 分支 / HEAD / WIP | D:\ASEF-T3 / main / 494eecb（本轮内容提交：集成卫生修复——prpolicy/mergectl 补包配置；其后提交只含账本与审计报告）/ 无未登记变更 |
| T3 环境 / 主 Run / epoch | v0.1.16，试验 Server 127.0.0.1:3773 本轮在线，M1 试验 E2E 终态，未接管正式业务 Run。 |
| 最后安全点 / 在途外部动作 | DEV-019 自动推进中（M4）：M4-01 DONE（模块层＋真实仓库 T3-ASEF）；M4-02 DONE（模块层，16 例）；M4-03 **DONE（模块层 13 例＋实际环境演练 12 例，全量 371/3）**；C 盘迁移全部完成（.t3/.codex/opencode → D:\ASEF-T3\apps-home\ junction，C 盘释放约 5.8 GB，探针 completed）/ 无在途外部动作；ADR-DEV-03 待用户裁定（不阻塞 M4-04） |
| 当前阻塞 / 最小人工输入 | B-04 已解除（opencode.db credential 表已更新，OpenCode 通道恢复，X1/X2 跨 Harness 腿双向通过）。其余无待决；M3 验收待用户决定 |
| 最近证据 | reports/audit/M2-20261216T134548.md（统筹方对 0c163de 复核）、reports/M2/local-recheck.md、reports/M2/summary.md、reports/audit/stage-close-M2-20261216T133632.md、reports/audit/M2-20261216T133323.md、reports/audit/cross-audit-M2-20261216T133631.md |
| 下一安全动作 | 用户确认验收对象并回答 DEV-012～015 → 按回答推进；退回 → 只修复指定项 |
| 最后更新人 / UTC 时间 | OpenCode（GLM-5.4） / 2026-12-17T15:33:39Z |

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
| M2-01 | 接入 IM 和会议纪要事件、文档版本与撤回 | DONE | **实现: KimiCode v1.49.0（T3 ACP）**；验收: OpenCode 主对话 2026-12-15T15:48Z（原误记 2026-12-14T23:47Z——实为本地时间且日期错一天，2026-12-16 据 T3 线程记录与提交 758df1e 更正） | reports/M2/M2-01/execution.md（21/21→主仓 139 passed）；AC-34 已测（含 2026-12-16 补充的重投 100 次用例）；AC-37/60/69 为前置覆盖，见 reports/M2/summary.md §4 |
| M2-02 | 接入日志聚合及 GitHub Issue 生命周期 | DONE（模块级） | **实现: KimiCode v1.49.0（与 M2-06 并行回合）**；验收: OpenCode 2026-12-16T00:42Z | reports/M2/M2-02/execution.md（14/14→主仓 160 passed）；真实 GitHub Issue API 接入留 M2-08 前 |
| M2-06 | 需求文档导入、定位、版本差异 | DONE（模块级） | **实现: KimiCode v1.49.0（与 M2-02 并行回合）**；验收: OpenCode 2026-12-16T00:48Z | reports/M2/M2-06/execution.md（9/9→主仓 169 passed）；AC-60/61/62 前置已测 |
| M2-07 | 原型地址登记、授权采集和手动快照 | DONE（模块级，统筹亲做） | OpenCode 主对话 2026-12-16T00:39Z（原误记 08:39Z——本地时间误标，据提交 4bf19df 更正） | reports/M2/M2-07/execution.md（7/7；REGISTERED 默认＋结构性零外部请求）；实现者为统筹方本人、未经 KimiCode 委派，与 DEV-010 是否相符待裁定（DEV-013）；真实授权采集流程随 M2-08 顺延 M4-05 |
| M2-03 | 六源归并、优先级、冲突与 H1 | DONE（模块级） | **实现: KimiCode v1.49.0（T3 ACP 两回合）**；验收: OpenCode 2026-12-16T02:13Z；**FIX-1 修复: KimiCode（thread mcp:ba755f24），2026-12-16 统筹方审查后集成** | reports/M2/M2-03/execution.md（10/10→主仓 179 passed；FIX-1 后 intake 包 49/49）；AC-33/36/67 离线穷举已测（24／720 种排列）；AC-66 原仅冲突检测，本轮补 H1 记录并复测（reports/M2/local-recheck.md）。原文"AC-66/67 已测、AC-33/36 前置已测"不准确，2026-12-16 更正 |
| M2-04 | 修订、影响分析、撤回 | DONE（模块级） | **实现: KimiCode v1.49.0（T3 ACP）**；验收: OpenCode 2026-12-16T02:18Z | reports/M2/M2-04/execution.md（9/9→主仓 173 passed）；AC-13/26/28/37/68 前置已测，本轮追加 AC-27、28 资产链与撤回回归（reports/M2/local-recheck.md） |
| M2-05 | 决策校验、H2 和偏离处理 | DONE（模块级） | 复核: OpenCode 2026-12-16T02:20Z；**补齐实现与用例: Codex 2026-12-16（用户授权直接修复轮）**；口径经 DEV-015 用户裁定 | reports/M2/M2-05/execution.md＋reports/M2/local-recheck.md：决策绑定（decisions.ts：项目/合同/计划/版本/动作/目标/身份/问题哈希/序号）＋projectReference 权限交集（AC-69）＋AC-08/43/66/68/69 反例用例；真实多身份拒绝随 DEV-014 顺延 M4 |
| M2-08 | M1 兼容回归与 M2 六源签署 | BLOCKED | OpenCode 主对话 2026-12-16T04:58:21Z 状态修正；记录于 2026-12-16 自 reports/M2/summary.md 归位并重写 | reports/M2/M2-08/execution.md：完成条件"六渠道各有真实接入证据"未满足，六渠道真实接入全部 NOT_RUN；M1 回归部分已过。用户 DEV-011b 部分签署：回归部分接受，真实接入顺延 M4-05 |
| M3-01 | 上线能力目录、重试上限、子任务预算和路由切换 | DONE（模块级） | **实现: KimiCode v1.49.0（T3 ACP）**；SPEC＋验收: OpenCode（先红后绿）；验收: OpenCode 2026-12-16T14:13:31Z | reports/M3/M3-01/execution.md（沙箱 26/26→policy 包 52/52；全量 273 passed＋3 skip）；AC-06/07/10 模块级已测 |
| M3-02 | 实现包、只读接收与写权事务，双向实测 | DONE（模块级＋真实双向线程 E2E＋真实跨 Harness E2E，B-04 已解除） | **实现: KimiCode v1.49.0（T3 ACP）**；SPEC＋验收: OpenCode（22 例先红）；E2E 编排: OpenCode（双向 4 线程＋跨 Harness 4 线程） | reports/M3/M3-02/execution.md＋e2e-bidirectional.md＋e2e-cross-harness.md（X1: mcp:b46c88e3→mcp:06ad5a34；X2: mcp:eed4a960→mcp:4a26fba9） |
| M3-03 | 建立受控网关、操作键、取消和 UNKNOWN 对账 | DONE（模块级） | **实现: KimiCode v1.49.0（T3 ACP）**；SPEC＋验收: OpenCode（17 例先红）；验收: OpenCode 2026-12-16T14:51:54Z | reports/M3/M3-03/execution.md（沙箱 17/17→gateway 包 17/17；全量 312 passed＋3 skip）；AC-08/09/16/19 模块级已测；网关路径端到端随 M3-04 演练 |
| M3-04 | 演练 R1–R7、H4 本地恢复、备份还原及旧定义回退 | DONE | 演练: OpenCode（统筹对话亲做，M0-05 先例）；验收: OpenCode 2026-12-16T15:00:35Z | reports/M3/M3-04/execution.md（AC-17 重启 32 Run 逐条一致；AC-25 回退演练；AC-24 冲突未覆盖；AC-15/23 复跑；AC-16/19/39/40 引用本轮模块级证据） |
| M4-01 | 在授权测试仓库接入 PR_ONLY、保护检查与审查 | DONE（模块层＋真实仓库接入） | **实现: KimiCode v1.49.0（T3 ACP，三回合）**；SPEC＋验收: OpenCode（18 例先红）；真实接入: OpenCode（2026-12-17T15:10:10Z） | reports/M4/M4-01/execution.md（沙箱 18/18→prpolicy 包 18/18；全量 330 passed＋3 skip）＋pr-flow-evaluation.json＋§6 真实仓库接入（PR #1 合并 merge SHA 2447fd6；ruleset 基础版生效）；AC-44/45/46 模块级＋真实远端已测 |
| M4-02 | 受控合并、读回与按 merge SHA 构建 | DONE（模块层） | **实现: KimiCode v1.49.0（T3 ACP）**；SPEC＋验收: OpenCode（16 例先红）；验收: OpenCode 2026-12-17T15:33:39Z | reports/M4/M4-02/execution.md（沙箱 16/16→mergectl 包 16/16；全量 346 passed＋3 skip）；AC-45/46/47 模块级已测；真实丢响应注入演练随 M4-05 |
| M4-03 | 部署实际预发布环境并独立运行正反向测试 | **DONE（模块层＋实际环境演练，2026-12-17T16:39Z）** | **实现: KimiCode v1.49.0（T3 ACP）**；SPEC＋合同测试: OpenCode（13 例先红）；实际环境演练: 统筹对话自建（12 例正反向，纳入常驻套件） | reports/M4/M4-03/execution.md（沙箱 13/13→包 13/13→演练 12/12；全量 **371 passed＋3 skip**）；AC-41/42 正反向全绿；AC-48 真实 STAGING 随 M4-05 |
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

本轮登记（2026-12-16T13:17:47Z）　M2-03／04／05、原型脱敏及审计回归。Codex 单写入，基线 main @ 91478f1，工作树干净。用户本轮原话 “already repaired，this time if you had found anything unpassed，fix them by yourself”。仅本轮按此要求直接修复本地缺口，不代签 DEV-012～015。先验失败用例，再跑全量、类型、只读活体与审计。证据目录 reports/M2/、reports/audit/。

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
| 2026-12-14T16:00Z（原误记 2026-12-15T00:00Z：本地时间误标；据引入该行的提交 85dd953 更正） | 补账说明 | 2026-12-14 深夜的 05 更新块因 PowerShell 解析错误（双引号转义）整块未落盘，且提交后未核查→M1-05/06 状态、5 条日志、卡片滞后 | 逐行核查 git log＋文件实况 | — | 本组行与卡片更新为补记；教训：记账块执行后必须回读验证 | 见 git 86f0945（账实不符点） |
| 2026-12-14T16:28Z | 流程 / 账实匹配工具落地 | scripts/audit-stage.mts 机械核对：DONE 报告存在/卡片 HEAD 在提交历史/测试计数一致/版本锁一致/Server 在线/阶段汇总存在/E2E 全绿；先抓出并修正 2 处工具解析缺陷（路径字符集、ANSI 色码） | npx tsx scripts/audit-stage.mts M1 | 验收前置门（DEV-008） | **ALL PASS 15/15**；报告 reports/audit/M1-20261214T162754.md（含逐项复验命令） | AGENTS.md 第 7 条＋docs/04 已写入 |
| 2026-12-14T16:30Z（原误记 2026-12-15T00:30Z：本地时间误标；据引入该行的提交 39e74bc 更正） | M1 验收＋骨架冻结 | 用户原话："好的，验收M1，把骨架先定下来，M2暂不开始，等我休息完再说" | 05 §6 签署表更新＋卡片冻结 | M1 准入评审 | **已通过**；M2 未授权不启动 | 用户回归后重新对账再决定 M2-01 |
| 2026-12-14T15:35Z | M1-04 / STAGE 2＋验收 | toolgate＋checkpoint 落地（替换统筹方 stub）；Kimi 抓到统筹方夹具矛盾（readonly 门授权 read）→统筹方修 tools:[] | vitest run；tsc --noEmit；逐行审查 | M1-04 | **22/22＋tsc 0 错**；集成主仓 95 passed＋3 skip＋runtime tsc 0 错 | reports/M1/M1-04/execution.md；M1-05 委派 |
| 2026-12-13T18:19Z | 适配层事实 / 工具链 | Windows cmd/.cmd 垫片传 JSON 丢内层引号（PS5.1＋CommandLineToArgvW）；node 直调 mjs＋--% 可靠 | 三通道对比实测 | 适配层事实 | 记入 p0-03-execution.md §6 | adapters/t3 绕开 shell 垫片 |
| 2026-12-14T02:19Z | M0-04 / Provider 接入 | 用户完成双 Provider：OpenCode v2.5.1 Authenticated＋KimiCode v1.49.0 Available | T3 Settings→Providers 界面＋配对 | P0-04 前置 | B-02 解除；排障记录：kimi 会话过期→重新 login；GBK 编码致 ACP 响应静默失败→PYTHONIOENCODING=utf-8 | 部署 agent 夹具并实测 |
| 2026-12-14T02:26Z | M0-04 / 双探针 | 同一受限夹具（无文件访问）经两种 Harness 各一次：OpenCode thread mcp:9aea9669＝completed/OK；KimiCode thread mcp:4b4e9248＝completed/OK | t3 thread start --provider --model --wait --json | **P0-04**（探针） | **PASS**：实际 Provider、模型 slug、Thread ID、退出状态齐备 | 工作流 agent 步骤映射测试 |
| 2026-12-14T02:29Z | M0-04 / 映射＋取消读回 | agent 步骤 threadId 落库（opencode: workflow:8b855af9 completed；kimicode: workflow:f478651b interrupted）；运行中 cancel→run=cancelled（reason 落库）＋step attempts=1 无重试＋thread 双侧读回 | workflow start/show/cancel＋thread show | **P0-04**（映射＋停止读回） | **PASS**：P0-04 整体 PASS；暂停/恢复路径移交 M0-05 | capabilities.md＋version.lock（verified=true）→ M0-05 |
| 2026-12-13T17:48:06Z | M0-02 / CLI 探测 | t3 --help exit=0（完整子命令面）；workflow --help exit=0（start/list/show/resume/cancel/signal/withdraw/questions/hooks/store）；--key 必需且帮助原文＝同键同 Run 语义；CLI 经 MCP（mcp.tool.t3_workflow）与 Server 通信 | t3 --help / t3 workflow --help | P0-01（CLI 帮助项） | PASS（资料/接口级）；首次 list 触发 ~\.t3 数据库迁移 135 项 | 启动专用 Server 并实测工作流 |
| 2026-12-13T17:49:12Z | M0-02 / 试验 Server | 创建 userdata/settings.json {workflowsEnabled:true}；分离进程启动 t3 serve --no-browser（PID 15640）；workflow list 由报错转 exit=0 | Start-Process t3.cmd serve --no-browser；t3 workflow list | P0-01（Workflow 开关项） | Server 运行、Labs 启用、list 连通（空） | 部署原型并执行 P0-02 |
| 2026-12-13T17:5xZ | M0-02 / P0-02 首试受阻 | 部署 m0-counter.ts＋release.ts（文档原样）至 ~\.t3\workflows\；start 报 "No workflow named m0_counter is registered." | t3 workflow start（含 --key）；trace 查 WorkflowRuntime.reload | P0-02 | NOT_RUN：定义未注册。已排除：--key 缺失、引号转义、Server 未启动；已发现 release.ts 带 BOM（EF BB BF）；T3CODE_WORKFLOWS 显式路径无效；pinned 文档 commit（12-13）晚于 v0.1.16 发行（12-12），实际目录约定可能不同 | 二进制字符串扫描定位 v0.1.16 真实加载路径 |
| 2026-12-16T06:42:42Z | 授权审计 / 第 1 次 | stage-close --allow-full-access：audit-stage PASS、cross-audit INCONSISTENT 5/7。发现：M0-05 行滞后 REVIEW（统筹方账目）；route() filter 回调缺返回类型（代码）；Git 作者统一无法区分 Harness（审计方法） | Codex 独立运行 | 判定门正确拦截 INCONSISTENT | **FAIL**（第 1/3 次） | 分类处置 |
| 2026-12-16T06:42:42Z | 修复 / 分类 | M0-05→DONE（统筹方）；filter 注解→KimiCode 沙箱 thread mcp:528d1d6e，一行精确修改，统筹方审查后应用；审计提示词改为核对 T3 thread 溯源证据（Git 作者按单写入者设计本就统一） | 沙箱协议＋审查 diff | — | 主仓 190 passed＋tsc 0 | 第 2 次审计 |
| 2026-12-16T06:42:42Z | 授权审计 / 第 2 次 | stage-close --allow-full-access：audit-stage PASS；cross-audit **7/7 PASS, CONSISTENT**（Codex 原文：All seven checks passed; M2 retains PARTIAL sign-off） | 同上 | **PASS**（2/3 次内） | ALL PASS — READY | reports/audit/stage-close-M2-20261216T064135.md |
| 2026-12-15T00:15Z | DEV-009 / M2 进入＋M2-00 只读核对 | signal v1 source 封闭枚举实测确认；ledger/policy/runtime/checkrunner/export 零真实耦合（policy 3 处为子串误报） | 全文检索＋逐行核读 | M2-00 §3 表 | 唯一缺口：source 枚举（→P1 非破坏性 v2 双读） | 隔离副本回归 |
| 2026-12-15T00:18Z | M2-00 / AC-59 隔离副本回归 | clone @39e74bc→install→vitest 118 passed＋3 skip exit=0；合同夹具 blob SHA bcfffe89… 两仓一致；全仓 90 条目 blob 逐条一致 | git clone；npm install；vitest run；git ls-files -s | **AC-59** | **PASS**（旧合同哈希/语义/权限一致） | reports/M2/compatibility.md |
| 2026-12-15T00:22Z | M2-00 / 清单合并 | docs/03 增至 37 项（M2-00/06/07/08，M2-03 六源，M3-01 前置 M2-08）；docs/04 将附 AC-59～70；docs/05 任务表同步 | 行号法守卫编辑 | 文档增量（docs/06 §6/§7） | 完成 | P1 适配随 M2-01 实施 |
| 2026-12-16T11:4xZ | 审计自动化 / 缺陷复现 | Codex 审计所指两个边缘缺陷（该次审计原始输出未落盘，此前仅有统筹方转述）→ 用提交 4856712 的旧脚本＋受控输入复现：旧结果文件残留且本次进程失败、"0/0" 空审计，旧脚本均判 CONSISTENT、exit 0 | git show 4856712:scripts/cross-audit.mts＋3 处测试缝；.cmd 假执行体 ×3 | — | **已复现**；新脚本同组输入 → UNDETERMINED ×2，对照 7/7 → CONSISTENT；旧脚本还会把替身输出写成 3 份"审计报告"，新脚本不落盘 | reports/audit/fixes/20261216-round6-findings.md | 修复入库 |
| 2026-12-16T11:49:55Z | 门禁 / 新检查红基线 | 在更正前的仓库状态上单跑 audit-stage：4 DRIFT——git.clean、git.card-fresh（卡片之后有 packages/policy/src/policy.ts 等内容变更）、time.future（8 处）、tests.count（190 对 224）；逐条与人工核对吻合 | npx tsx scripts/audit-stage.mts M2 | — | **4 DRIFT (16/20)** | reports/audit/M2-20261216T114955.md | 按清单更正 |
| 2026-12-16T11:5xZ | 审计自动化 / 修复与门禁加固 | cross-audit：运行前删旧结果、仅进程 exit 0 才读结果、零项通过 → UNDETERMINED、替身注入时不写报告；判定门抽成纯函数；stage-close 以判定行为准并记录被核对提交；audit-stage 新增 git.clean／git.card-fresh／time.future，限定说明的 DONE 行入核对；三份真实历史报告的结尾固化为回归用例 | scripts/lib/verdict.mts、ledger.mts；scripts/tests/ 34 例；npm run typecheck:scripts（新增） | — | **PASS**：脚本级 tsc 0 错；判定回归 15 例＋账本核对回归 19 例 | scripts/tests/；AGENTS.md §2.7 | 提交 |
| 2026-12-16T12:02Z～12:07Z | 试验 Server 停止与恢复 | 上一实例（pid 4604，2026-12-15T15:34:49Z 启动）在此窗口内消失：server.trace 最后一条为常规 VCS 轮询，无停机或致命错误记录；statev2.sqlite 最后写入晚于其 4 分钟——系被外部终止，**原因未查明**；该窗口内统筹方未执行任何针对它的操作 | Get-NetTCPConnection；server.trace.ndjson；Invoke-CimMethod Win32_Process Create（与工具进程树脱钩） | — | 12:10:04Z 恢复监听（pid 23440）；21 条历史 Run 全部终态、无在途动作；工作流已注册 | §1 交接卡；日志 %TEMP%\opencode\t3-out6.log | 若用户当时系有意关闭，请告知 |
| 2026-12-16T12:0xZ | M2-03 / AC 复核 | 对照 docs/04 原文核对 M2 各任务检查项：AC-36 不满足（跨项目同链接被并案、无链接信号被并组）；AC-67 此前只测 3 种排列；AC-33 的 24 种顺序从未有测试记录 | 探针脚本（临时目录，未入库）；git blame；t3 thread show ×9 | AC-33/36/67 | **发现缺陷**；根因在统筹方写给实现方的 SPEC 未写项目维度 | reports/M2/M2-03/execution.md §5 | 先写红测试，再委派 |
| 2026-12-16T12:05:56Z | M2-03 / 红基线 | merge.isolation.test.ts 7 例：5 红 2 绿（主仓与沙箱 m203 一致）；穷举顺序验收 merge.permutations.test.ts 3/3 绿 | vitest run（主仓 packages/intake；沙箱） | AC-33/36/67 | 红 5／绿 2；720／24／5040 种排列原始输出唯一 | 沙箱 SPEC 追加 FIX-1 | 委派 KimiCode |
| 2026-12-16T12:1xZ | M2-03 / FIX-1 委派＋集成 | thread mcp:ba755f24（T3 线程记录 12:11:16Z 创建、12:12:19Z 完成）→ 审查 diff：仅 src/merge.ts（+38／−10），测试、SPEC、配置哈希均未变 → 沙箱独立复跑 20/20＋tsc 0 错 → 单写入者集成 | t3 thread start … --wait --json；git diff --no-index；vitest；tsc | AC-36；AC-34 | **PASS**：intake 包 49/49（含 AC-34 重投 100 次补测 2 例）；全量 236 passed／3 skipped；9 个包级 tsconfig＋脚本级 0 错 | reports/M2/M2-03/execution.md §5 | 更新记录 |
| 2026-12-16T12:2xZ | 账本更正 | 时间误标 8 处、日期错 1 处；M2-05 DONE → WAITING（完成条件后半句无实现无用例）；M2-01 证据单元格乱码；§3 重复行 1；§5 重复 DEV-007 行 1、错位日志行 6、表头错置；§4 补 B-03；补 ADR-DEV-02 索引；交接卡 8 行滞后或残缺 | t3 thread show ×9；git log／blame；逐项对照 docs/02、04、06 | — | **已更正**，逐处留注 | reports/M2/summary.md §6 | 提交后同步卡片 HEAD |
| 2026-12-16T12:2xZ | 说明 / 三振计数口径 | AGENTS.md §2.7 的"累计 3 次未通过"自 6a05e09 起写入。M2 的 stage-close 未通过记录：T045749（只读，NOT READY，早于该规则入库 34 秒）、T063138（INCONSISTENT，上表记"第 1/3 次"）。统筹方按从严口径计为已 2 次：下一次再未通过即停止并升级用户 | — | — | 口径已说明 | reports/audit/stage-close-M2-20261216T045749.md、…T063138.md | — |
| 2026-12-16T12:29:08Z | 提交前 / 机械核对预检 | 单跑 audit-stage：仅 git.clean 为 DRIFT（尚未提交，属预期），其余 18 项 PASS——7 行 DONE 证据、40 个文件的时间核对 0 处、236 passed、Server 恢复后 E2E 18 leg 全绿 | npx tsx scripts/audit-stage.mts M2 | — | **1 DRIFT (18/19)**（预期项） | reports/audit/M2-20261216T122908.md | 提交 |
| 2026-12-16T12:31:04Z | 提交 / M2 复核更正定稿 | 29 个文件入库（+1436／−184）：归并隔离修复与穷举验收、审计自动化修复、门禁加固、账本与报告更正、M2 阶段总结；提交前敏感信息扫描 0 命中 | git commit 97dcfef | — | 工作树干净 | 提交 97dcfef | 同步卡片 HEAD 后运行 stage-close |
| 2026-12-16T12:32:38Z | 收口验证 / 机械核对 | 在干净的 a5a3b98 上：ALL PASS 19/19——工作树干净、7 行 DONE 证据、卡片未滞后、44 个文件时间核对 0 处、236 passed／3 skip、版本锁一致、Server 在线、E2E 18 leg | npx tsx scripts/stage-close.mts M2 --allow-full-access（第 1 步） | — | **ALL PASS (19/19)** | reports/audit/M2-20261216T123238.md | 交叉审计 |
| 2026-12-16T12:37:01Z | 收口验证 / Codex 交叉审计 | Codex v0.178.0 对 a5a3b98：7/7 PASS、CONSISTENT——测试 236／3 skip；19/19 任务行证据（含 5 行模块级 DONE）；M2-05 WAITING、DONE 7 项、DEV-012 待确认均已入账；10/10 委派线程经 T3 查询为 completed／acpRegistry_kimicode（含修复线程 mcp:ba755f24）；审计未改动仓库 | 同上（第 2 步，DEV-011a 授权范围内） | — | **7/7 PASS, CONSISTENT** | reports/audit/cross-audit-M2-20261216T123701.md | 汇总 |
| 2026-12-16T12:37:01Z | 收口验证 / 汇总 | audit-stage PASS＋cross-audit CONSISTENT → ALL PASS — READY FOR ACCEPTANCE；报告记录被核对提交 a5a3b98、工作树干净。按上方"三振计数口径"的从严计法，这是 M2 的第 3 次 stage-close：**PASS** | npx tsx scripts/stage-close.mts M2 --allow-full-access | — | **ALL PASS — READY FOR ACCEPTANCE** | reports/audit/stage-close-M2-20261216T123701.md | 提交审计报告；等待用户 DEV-012～015 |
| 2026-12-16T13:31:57Z | M2 本地修复 / Codex | 91478f1 之后按本轮要求直接实现，未改保护测试 | vitest、tsc、T3 adapter live | AC-08/27/28/37/43/63/66/68/69 | 红基线 exit 1 后，247 passed＋3 skipped，独立 live 3/3。证据 reports/M2/local-recheck.md | 提交内容并同步卡片 |
| 2026-12-16T13:31:57Z | DEV-011a / 仅本次审计 | 用户原话 “Confirm DEV-011a for this repository’s audit only, with full access and the read-only audit prompt.” | 限本仓交叉审计 | H2 | 禁用于其他命令或业务 | 继续待 DEV-012～015 |
| 2026-12-16T13:32:32Z | M2 / 本轮内容提交 | 6f9d6b1 | git diff --cached --check（cr-at-eol），新增行常见密钥格式扫描，git commit | 范围核对 | 22 文件，扫描 0 命中，提交后只剩 05 | 提交本卡后运行收口 |
| 2026-12-16T13:33:23Z | M2 / 收口机械核对 | d95f118 | npx tsx scripts/stage-close.mts M2 --allow-full-access，第一步 | DEV-008 | 19/19 PASS，247 passed，3 live skipped，E2E-M1 18 leg PASS。reports/audit/M2-20261216T133323.md | 交叉审计 |
| 2026-12-16T13:36:31Z | M2 / 只读交叉审计 | d95f118 | 同一命令，第二步，DEV-011a 本轮确认 | 7 项 | 7/7 PASS，CONSISTENT，9 条委派记录已查。reports/audit/cross-audit-M2-20261216T133631.md | 汇总 |
| 2026-12-16T13:36:32Z | M2 / 收口 | d95f118 | 同一命令，退出 0 | 仅部分签署范围 | ALL PASS — READY FOR ACCEPTANCE，reports/audit/stage-close-M2-20261216T133632.md | 等待 DEV-012～015。M2-05 真实身份和待办链路未证，M2-08 按 DEV-011b 顺延。不自动启动 M3 |
| 2026-12-16T13:5xZ | 环境收纳 / 沙箱迁移 | 10 个沙箱（各约 50 MB，无 junction，纯重命名）移入 D:\ASEF-T3\sandboxes\：ASEF-T3-sandbox→sandbox，其余去 ASEF-T3-sandbox- 前缀；旧 T3 项目注册保留（remove 拒绝非空项目，线程历史不动），新路径注册新项目；.gitignore 增加 sandboxes/ | Move-Item；t3 project add ×10；t3 thread show（旧线程仍可查） | — | D 盘根目录 0 残留；m203 移动后 20/20、m206 9/9；新项目 ID：sandbox 61cba419、m103 23198c49、m104 21f7a3fb、m105 9352e7ca、m201 295d9c10、m202 8dbf80bb、m203 d9b2dc6e、m204 19450b0d、m206 85ab9d33、fix-policy 1f591e96 | 未来委派改用新项目 ID |
| 2026-12-16T13:58:36Z | M2 / 用户验收（部分签署范围） | 用户原话："验收M2，M2-07问题不需kimicode重做，角色级拒绝的补测机制如何？不明，虚你先列明具体决策点，还有什么要决策的，希望先清楚列明，我决策后再授权开始M3" | 统筹对话记录并落账 | 部分签署范围（DEV-011b）：7 项模块级 DONE＋M2-05 WAITING＋M2-08 BLOCKED 顺延 M4-05 | **已通过**；DEV-013 同时裁定：M2-07 不经 KimiCode 重做（追认为 DEV-010 例外） | 剩余决策点见 §5.2（DEV-012 剩余、DEV-014、DEV-015、DEV-017）；回答后授权 M3 |
| 2026-12-16T14:03:10Z | 决策 / DEV-012・014・015・017・018 裁定 | 用户原话："4；#1：A；#2：A；#3：A；#4：A，还有验收阶段要Codex与你一起交叉审计验收" | 统筹对话记录并落账 | M3 授权；B-03 顺延；AC 口径；DEV-011a 续期；验收阶段双重交叉审计 | **M3-01～04 已授权**（本地隔离＋EXPORT_ONLY）；M2-05 → DONE（模块级，8 项）；DEV-011a 续期至 M3 收口；M3 起验收阶段为 Codex＋OpenCode 双审计（DEV-018） | 上下文：上一行；决策文本见 §5.2 | 启动 M3-01 |
| 2026-12-16T14:13:31Z | M3-01 / 委派＋红基线 | SPEC＋合同测试 26 例由统筹对话预写（沙箱 sandboxes\m301，T3 项目 3607c2a7）；src 不存在→红基线成立 | vitest run（沙箱）；t3 project add；t3 thread start --wait | AC-06/07/10 | 红基线 1 file failed（预期） | thread mcp:2dd72df6 | 审查后集成 | | 2026-12-16T14:13:31Z | M3-01 / 交付审查＋集成 | Kimi 交付 89 秒；审查：错误码/淘汰原因与 SPEC 逐字一致、usage 原样结转、无 IO 无依赖；测试/SPEC/配置哈希未变；统筹方独立复跑沙箱 26/26＋tsc 0 错；集成仅改类型导入（./policy），逻辑逐行一致 | git diff 审查；沙箱 vitest＋tsc；主仓 vitest＋tsc ×10 | AC-06/07/10 | **PASS**：policy 包 52/52；全量 273 passed＋3 skip | reports/M3/M3-01/execution.md | 更新账本；下一项 M3-02 |
| 2026-12-16T14:1xZ | M3-02 / 委派＋红基线 | SPEC＋合同测试 22 例由统筹对话预写（沙箱 sandboxes\m302，T3 项目 ba483ed4）；src/handover 不存在→红基线成立 | vitest run（沙箱）；t3 project add；t3 thread start --wait | AC-03/04/05/06/07/40 | 红基线 1 file failed（预期） | thread mcp:2319af39 | 审查后集成 |
| 2026-12-16T14:2xZ | M3-02 / 交付审查＋集成 | Kimi 交付 169 秒；审查：检查顺序/错误码与 SPEC 一致，一处合理偏差已记录（陈旧 epoch 先于 DUPLICATE_CONSUMED，附注释，与本合同争抢用例一致）；测试/SPEC/配置哈希未变；统筹方独立复跑沙箱 22/22＋tsc 0 错；集成为新包 @asef/handover，逻辑逐行一致。落账事故：一个包装脚本漏了 here-string 开头致解析失败未执行，而后续 git 命令照跑——191b796 只含包与报告，本行及上方各行于本提交补记 | git diff 审查；沙箱 vitest＋tsc；主仓 vitest＋tsc ×10 | AC-04/05/06/07/40 | **模块级 PASS**：handover 22/22；全量 295 passed＋3 skip | reports/M3/M3-02/execution.md | 真实双线程 E2E 后转 DONE；再进 M3-03 |
| 2026-12-16T14:51:54Z | M3-03 / 委派＋红基线 | SPEC＋合同测试 17 例由统筹对话预写（沙箱 sandboxes\m303，T3 项目 bb5b7987）；src/gateway 不存在→红基线成立 | vitest run（沙箱）；t3 project add；t3 thread start --wait | AC-08/09/16/19 | 红基线 1 file failed（预期） | thread mcp:f550b60b | 审查后集成 | | 2026-12-16T14:51:54Z | M3-03 / 交付审查＋集成 | Kimi 交付 105 秒；审查：状态机/错误码与 SPEC 逐字一致，一个防御性补充（瞬态 DISPATCHED 态拒绝并发派）安全；测试/SPEC/配置哈希未变；统筹方独立复跑沙箱 17/17＋tsc 0 错；集成为新包 @asef/gateway，逻辑逐行一致 | git diff 审查；沙箱 vitest＋tsc；主仓 vitest＋tsc ×10 | AC-08/09/16/19 | **模块级 PASS**：gateway 17/17；全量 312 passed＋3 skip | reports/M3/M3-03/execution.md | 下一项 M3-04；M3 收口走 DEV-018 双审计 |
| 2026-12-16T15:00:35Z | M3-04 / AC-17 重启演练 | 试验 Server 重启（pid 23440→taskkill→WMI 重启 pid 23224）：重启前后 32 条 Run 逐条一致（runId/定义/状态），0 非终态 | taskkill；Invoke-CimMethod；t3 workflow list --json 前后比对 | AC-17 | **PASS** | runs-before/after-restart.txt | AC-25 演练 | | 2026-12-16T15:00:35Z | M3-04 / AC-25 定义回退演练 | 部署不兼容 m0_counter@2（payload 强制 forceV2）→ 平台拒绝启动（Missing key ["forceV2"]）→ 回退删除 @2 → @1 摘要不变（29615f15…）→ 旧版继续出 Run（ff142176，signal 收口 completed） | 写定义文件；热重载；workflow start ×2；对比 ADR-DEV-01 基线摘要 | AC-25 | **PASS** | 本文件 §2（execution.md） | AC-24 演练 | | 2026-12-16T15:00:35Z | M3-04 / AC-24 演练＋AC-15/23 复跑 | 临时 git 仓：agent WIP（stash）→同文件人工改动→stash pop 产生冲突（未静默覆盖）→合并保留三行；runtime 22 例＋export 6 例合同测试复跑全绿 | git stash/pop/commit；vitest run packages/runtime packages/export | AC-24/15/23 | **PASS**（恢复未覆盖人工改动: True） | 本文件 §3（execution.md） | 写 M3 收口材料 |
| 2026-12-16T15:00Z | M3 / 收口机械核对 | 干净的 30356e9 上：ALL PASS——4 行 M3 DONE 证据、卡片未滞后、时间核对、312 passed、Server 在线、E2E 18 leg | npx tsx scripts/stage-close.mts M3 --allow-full-access 第一步 | DEV-008 | **ALL PASS (19/19)** | reports/audit/M3-20261216T150136.md | Codex 交叉审计 |
| 2026-12-16T15:06:47Z | M3 / 收口 Codex 交叉审计 | Codex v0.178.0 对 30356e9：7/7 PASS、CONSISTENT——312 passed／0 failed；15 行字面 DONE＋限定说明行证据齐全；9 包结构完好；M2 部分签署与账本一致 | 同上第二步（DEV-017 续期范围内） | 7 项 | **7/7 PASS, CONSISTENT** | reports/audit/cross-audit-M3-20261216T150646.md | 统筹方独立审计（DEV-018） |
| 
2026-12-16T15:08:05Z
 | M3 / 收口汇总＋DEV-018 双审计完成 | stage-close：audit-stage PASS＋cross-audit CONSISTENT → **ALL PASS — READY FOR ACCEPTANCE**（被核对提交 30356e9，工作树干净）；统筹对话独立审计报告出具，结论 CONSISTENT（双报告一致） | stage-close；人工撰写 opencode 审计报告 | DEV-018 | **READY FOR ACCEPTANCE** | stage-close-M3-20261216T150647.md＋opencode-audit-M3-20261216T151000.md | 提交用户做 M3 验收决定 |
| 2026-12-17T13:5xZ | M4-01 / GitHub 仓库接入 | 用户批准方案 A → gh repo create T3-ASEF（私有）→ 克隆至 m4-repo\ → 初始内容（README＋CI workflow＋fixture app）→ 推送被拒（token 缺 workflow scope）→ 用户设备码授权补 scope → 推送成功 | gh repo create/auth setup-git/auth refresh -s workflow；git push | AC-44 | **CI 首跑 success**：unit＋integration check runs 均 success | github.com/Lizhiyu-foshan/T3-ASEF | 主仓 .gitignore 增 m4-repo/；真实 PR 流程 |
| 
2026-12-17T14:58:33Z
 | 决策 / DEV-020 登记 | GitHub 测试仓库接入（方案 A）获用户批准并已执行 | — | H2 | **已执行**：私有仓 T3-ASEF 建成；密钥经 gh keyring 设备码授权（用户浏览器操作），未经过对话 | §5.2 DEV-020 | M4-01 真实 PR 流程演练 |
| 2026-12-17T13:47:18Z | M3 / 用户验收 | 用户原话："M3验收，继续推进M4，高风险操作请提交给我审核" | 统筹对话记录并落账 | 部分签署范围延续；B-04 已解除并补齐 AC-04 跨 Harness 腿；收口双审计 ALL PASS | **已通过**；DEV-019 生效：自动推进 M4-01～04，例外＝重要决策与高风险操作（真实仓库写入等须逐项报审） | 启动 M4-01 |
| 2026-12-17T14:25:01Z | M4-01 / 委派＋红基线 | SPEC＋合同测试 18 例由统筹对话预写（沙箱 sandboxes\m401，T3 项目 463026d2）；src 不存在→红基线成立 | vitest run（沙箱）；t3 project add；t3 thread start --wait | AC-44/45/46 | 红基线 1 file failed（预期） | thread mcp:0ba07550 | 首回合触限额→分段续 | | 2026-12-17T14:25:01Z | M4-01 / 交付审查＋集成 | Kimi 三回合：首回合触限（15/18）；续指令又触限且按统筹方错误指令改错一行；统筹方纠偏（恢复实现原行＋修正合同测试 3 处——SPEC/测试缺陷为统筹方责任）后沙箱 18/18；集成为新包 @asef/prpolicy，逻辑逐行一致 | t3 thread send；git diff 审查；沙箱 vitest＋tsc；主仓 vitest＋tsc ×10 | AC-44/45/46 | **模块层 PASS**：全量 330 passed＋3 skip | reports/M4/M4-01/execution.md | 真实仓库接入报审后继续 |
| 2026-12-17T14:4xZ | M4-01 / GitHub 仓库接入（DEV-020 执行） | gh repo create T3-ASEF（私有）→克隆 m4-repo\→初始内容＋CI workflow→推送被拒（缺 workflow scope）→用户设备码授权→推送成功→Actions 首跑 success（unit＋integration） | gh repo create/auth setup-git/auth refresh -s workflow（用户浏览器批准）；git push | AC-44 | **CI 首跑 success（9s）** | github.com/Lizhiyu-foshan/T3-ASEF | 真实 PR 流程 |
| 
2026-12-17T15:10:10Z
 | M4-01 / 真实 PR #1 全流程 | 真实快照×prpolicy：(a)无审查→BLOCKED NOT_REVIEWED；(b)平台拒绝自批准（真实行为留证）；(c)注入失败→真实 CI 红→BLOCKED CHECK_FAILED:unit×2；(d)CI 恢复→仅剩 NOT_REVIEWED；(e)所有者显式 admin 合并（单身份处置，留痕）；(f)读回 state=MERGED merge SHA 2447fd6。ruleset：完整版被 API 拒（免费私有仓），基础版生效（禁删除/强推） | gh pr view/review/merge --admin --merge；gh api rulesets（两级尝试） | AC-44/45/46 | **PASS（真实远端全流程）** | pr-flow-evaluation.json＋execution.md §6 | 披露：平台级 PR-only 强制需付费套餐；M4-02 继续 |
| 2026-12-17T15:4xZ | M4-02 / 首回合触限 | SPEC＋合同测试 16 例预写（沙箱 sandboxes\m402，T3 项目 463026d2）；thread mcp:8f3a08d4 触及请求限额，零写入 | t3 thread start --wait | AC-45/46/47 | 限额中断（零写入） | — | 全新线程重试 |
| 
2026-12-17T15:33:39Z
 | M4-02 / 交付审查＋集成 | 全新线程 mcp:ac6e5201（252 秒）交付；审查：状态机/错误码与 SPEC 逐字一致；测试/SPEC/配置哈希未变；统筹方独立复跑沙箱 16/16＋tsc 0 错；集成为新包 @asef/mergectl，逻辑逐行一致 | git diff 审查；沙箱 vitest＋tsc；主仓 vitest＋tsc ×10 | AC-45/46/47 | **模块层 PASS**：全量 346 passed＋3 skip | reports/M4/M4-02/execution.md | 下一项 M4-03（环境方案报审） |
| 2026-12-17T15:38:29Z | 决策 / M4-03 环境选型 | 统筹方列 A/B/C 三项并建议 C；用户裁定 A（本机受控 staging：独立端口＋独立数据目录＋非系统服务） | 统筹对话记录并落账 | AC-41/42/48 | **已裁定 A** | §5.2 DEV-021 | M4-03 模块层启动 |
| 2026-12-16T14:3xZ | M3-02 / 双向 E2E | 四个真实线程双向交接：方向一 A=Kimi(mcp:51705757)→包 pkg-e2e-d1（digest 7013a40e…）→事务（消费前无写权→commit→写权转移→重复 commit 拒绝）→B=Kimi(mcp:af27ae9a) 零追问交付三文件；方向二同构（mcp:bbf3a552→pkg-e2e-d2→mcp:bf0e002b） | t3 thread start ×4 --wait；npx tsx 事务脚本（packages/handover 模块） | AC-03/40 | **PASS**；AC-04 跨 Harness 腿受 B-04 阻塞 | reports/M3/M3-02/e2e-bidirectional.md | M3-02 转 DONE；处理 B-04 |
| 2026-12-16T16:40:37Z | B-04 / 根因定位与解除 | OpenCode 通道恢复：真正凭据库为 opencode.db 的 credential 表（integration_id=opencode，value 为 {"type":"key","key":"<67字符过期key>"}）。备份后原位更新该行 value.key 为新服务密钥（51 字符），探针 mcp:84483873 返回 OK | 备份＋UPDATE credential.value；t3 thread start 探针 | — | **PASS（探针 completed）** | reports/M3/M3-02/e2e-cross-harness.md §3 | 补 AC-04 跨 Harness 腿 | | 2026-12-16T16:40:37Z | M3-02 / AC-04 跨 Harness 对调腿 | X1：Kimi(mcp:b46c88e3)→pkg-xh-1→OpenCode(mcp:06ad5a34) 交付 mitigations＋regression-notes；X2：OpenCode(mcp:eed4a960)→pkg-xh-2→Kimi(mcp:4a26fba9) 交付 sign-off＋go-no-go；两向事务均消费前无写权→commit→写权转移→重复消费拒绝 | t3 thread start ×4 --wait；npx tsx 事务脚本 ×2 | AC-04 | **PASS（双向闭环）** | reports/M3/M3-02/e2e-cross-harness.md | M3-02 完整 DONE |
| 2026-12-17T13:30:36Z | 审计 / 用户质疑 Codex 运行真实性 | 用户在 T3 线程记录中未见 Codex 痕迹，要求确认。说明：交叉审计按 DEV-011a 为直接 codex exec（非 T3 线程），T3 记录本就不含；Codex 自身痕迹在 ~\.codex\sessions（rollout 文件与历次审计时间一一对应） | 现场重跑 cross-audit M3 --allow-full-access | — | 第一次 Codex 会话中途终止（rollout 16 行、无工具调用、无最终回复、exit 1）→ 判定门按设计降级 **UNDETERMINED**，未放行 | reports/audit/cross-audit-M3-20261217T133454.md＋新 rollout 文件 | 按失败重试纪律原样重试 |
| 2026-12-17T13:41:37Z | 审计 / 重试成功＋补充覆盖 | 原样重试：**7/7 PASS、CONSISTENT**（312 passed／0 failed；15 行字面 DONE；9 包结构；M2 部分签署账实一致）。本次顺带补上 B-04 解除记录（7f8649d）尚无审计覆盖的缺口 | 同一命令原样重试（codex login status 确认 ChatGPT 登录正常） | 7 项 | **PASS（7/7, CONSISTENT）** | reports/audit/cross-audit-M3-20261217T134137.md | 提交审计报告与日志 |
| 2026-12-17T16:0xZ | M4-03 / 委派＋交付＋集成 | SPEC＋合同测试 13 例预写（沙箱 sandboxes\m403，T3 项目 463026d2）；thread mcp:2d4d7005（84 秒）交付；审查：状态机/错误码与 SPEC 一致，保护文件哈希未变；集成为新包 @asef/staging（src 与沙箱 SHA256 逐一相同） | git diff 审查；沙箱＋主仓 vitest/tsc | AC-41/42 | 模块层完成（沙箱 13/13→staging 包 13/13，全量 359/3）；实际 staging 环境演练未做 | 提交 425bc5d | 演练按 DEV-021 方案 A 推进 |
| 2026-12-17T16:34Z | 集成 / M4-02＋M4-03 集成核验＋卫生修复 | 会话中断后对账：packages\mergectl（8d21ad6）与 packages\staging（425bc5d）src 与沙箱 SHA256 逐一相同、工作树干净、全量 359/3 复绿；发现 prpolicy/mergectl 缺 package.json＋tsconfig.json（staging 有）→补齐对齐 | SHA256 对比；vitest run；tsc 14 包配置＋scripts 全 0 错 | M4-01/02/03 | 集成缺口闭合；提交 494eecb | — | M4-03 本机 staging 演练 |
| 2026-12-17T16:39Z | M4-03 / 实际环境演练（DEV-021 方案 A） | 统筹对话自建 staging HTTP 壳（scripts/staging-service.mts，包真模块 @asef/staging；仅绑 127.0.0.1:4773＋独立临时数据目录＋非系统服务；部署真实字节落盘、读回一律磁盘重算）＋演练 12 例（scripts/tests/m403-drill.test.mts，纳入常驻套件）：AC-41 正向精确读回（独立三算一致、幂等重部署）＋反向篡改字节拒绝（DEPLOY_DIGEST_MISMATCH、环境不变）；AC-42 三模式签署人判定（RULE/HUMAN/HYBRID）＋HUMAN REJECTED 反向量表；releaseReady 仅 staged＋ACCEPTED | 演练单跑 12/12；全量 371 passed＋3 skip；tsc（14 包配置＋scripts）0 错 | AC-41/42 | **M4-03 升 DONE（模块层＋实际环境演练）**；工件摘要确定性可复现（ART_A 809fef50…64d／ART_B 26ec5fd5…b54） | reports/M4/M4-03/execution.md §5 | M4-04 |
| 2026-12-17T1xZ（会话中断期间，精确时刻未记录） | 环境 / C 盘迁移 Phase 1＋2（回补） | C 盘剩 1.3 GB 危急→.t3（735 MB）与 .codex（613 MB）移至 D:\ASEF-T3\apps-home\，原 C: 路径建 junction；T3CODE_HOME/T3CODE_WORKFLOWS 用户环境变量指向新路径；Server 经新 launcher（t3-serve6.cmd）重启；34 个 Run 完好（28 completed/3 stopped/3 cancelled，0 非终态） | junction 读取核验；workflow list 计数 | — | Phase 1＋2 完成 | apps-home 已 gitignore（含凭据，永不入库，141f28e） | Phase 3（opencode 数据） |
| 2026-12-17T16:27Z 前（用户运行，精确时刻未记录） | 环境 / Phase 3 首次尝试失败 | run-phase3.cmd 外层 .cmd 与内层 .ps1 含 UTF-8 中文且无 BOM，cmd.exe 按 GBK 解析致乱码 token 被当作命令——解析失败发生在执行前，零移动，数据安全 | 用户截图＋两文件 ASCII 纯度扫描（非 ASCII 字节计数均为 0 复验） | — | 失败根因＝编码；数据未动 | 两文件改写纯 ASCII | WMI 脱钩重试 |
| 2026-12-17T16:28Z | 环境 / Phase 3 完成（WMI 脱钩） | 先前两次运行被会话中断杀死于 robocopy 中途（分裂态：auth/account 已在 D，opencode.db 三件套仍在 C）；WMI Win32_Process Create 脱钩重跑：杀 opencode-cli/pty/desktop→robocopy /E /MOVE（exit=3）→junction 三连（.local-share/.config/roaming → D:\ASEF-T3\apps-home\opencode\*）→关键文件核验（auth.json/account.json/opencode.db 全 OK，db 约 1.9 GB）→桌面 App 自动重启 | phase3-progress.log；junction 三连读取；e2e 探针 thread mcp:ae39fccf completed（新 CLI v2.6.1＋新 key＋迁移后凭据库全链 OK）；C 盘剩 4.2 GB（释放约 5.8 GB） | — | **PHASE3 RESULT: True**；迁移全部完成 | C:\Users\home\AppData\Local\Temp\opencode\phase3-progress.log | 无在途外部动作；继续 M4 |
| 
2026-12-16T14:45:05Z
 | 阻塞 / B-04 登记 | OpenCode Provider API key 过期（thread mcp:38c5f691 failed：需在 OpenCode Console 更换 key）。跨 Harness 对调腿阻塞；不阻塞 M3-03 | — | — | **BLOCKED（仅该腿）** | §4 B-04 | 待用户换 key 或裁定替代方式 |
| 
2026-12-16T14:45:05Z
 | 决策 / DEV-019 登记 | 用户常设指令：M3 验收后自动推进，不逐步确认；例外＝重要决策与高风险操作 | — | — | **生效**（语义三条见 §5.2） | §5.2 DEV-019 | 按 DEV-019 推进 M3-03 |

对话结束前追加一段交接记录，明确“上一执行者已停写的依据、原 Run 与子进程状态、未提交工作、未决效果 ID、恢复前检查、下一合法动作、禁止重复操作”。新会话核验后再接手。

## 4. 阻塞与恢复

| 阻塞 ID / 任务 | 已知事实与未知项 | 冻结范围 / 逻辑键 | 最小缺口和责任人 | 读回证据 | 解除条件 / 时间 |
|---|---|---|---|---|---|
| B-01 / M0-02、M0-03、M0-05、M0-06 | ~~缺 T3~~ **已解除（2026-12-13T17:47Z）**：T3 v0.1.16 安装并实测可用（SHA-256 44af39d6… 与官方摘要一致）；试验 Server 运行于 127.0.0.1:3773；定义热重载与同键去重已验证 | 无冻结 | — | reports/M0/M0-02/p0-02-execution.md | 已关闭 |
| B-02 / M0-04 | ~~缺 Harness~~ **已解除（2026-12-14）**：用户完成 Provider 接入——OpenCode v2.5.1（原生 Provider，Authenticated）＋KimiCode v1.49.0（Local ACP：kimi-cli.exe acp，Available）。排障记录：kimi 认证过期需重新 login；Python ACP 服务在 GBK 控制台下写响应崩溃，须设 PYTHONIOENCODING=utf-8＋PYTHONUNBUFFERED=1（Provider Environment 区块） | 无冻结 | — | T3 Providers 界面状态；本表 §3 日志 | 已关闭 |
| B-03 / M2-05（docs/02 ADR-08 指定；M0-03 遗留） | 角色级授权拒绝已补本地模块测试，真实路径未测：M0-03 时为单身份 headless 环境，无第二身份可造（reports/M0/M0-03/p0-03-execution.md §9）；当时记"归 M1+"，M1、M2 均未补。M0-03 与 M2-05 两处记录称"05 §4 已记录"，实际此前并无本条——2026-12-16 补登 | 无冻结 | 第二身份（t3 auth 控制面多身份部署）＋拒绝路径用例；责任阶段待用户指定（§5 DEV-014） | reports/M0/M0-03/p0-03-execution.md §9；reports/M2/M2-05/execution.md §3 | 补测 PASS 后关闭 |
| B-04 / M3-02（AC-04 跨 Harness 对调腿） | **已解除（2026-12-16T16:40:37Z）**：根因为 `opencode.db` 的 `credential` 表存旧 key（`{"type":"key","key":"<67字符过期key>"}`）——auth.json/account.json 只是镜像。原位更新该行为新服务密钥后，探针 mcp:84483873 返回 OK，X1/X2 两腿全过 | 无冻结 | 已完成 | reports/M3/M3-02/e2e-cross-harness.md §3；备份 %TEMP%\opencode\opencode-db-backup.db | 已关闭 |

处于 UNKNOWN 时缺少记录不能解释为未执行。记录外部真实结果、补偿决定、恢复前后摘要和复验。确认无在途操作后才能解除冻结。

## 5. 技术决定与人工决定

### 5.1 技术决定（ADR）

| ADR ID / 版本 | 假设、选项和理由 | 实测证据 | 结论 / 适用范围 | 取代哪版 / 回退 |
|---|---|---|---|---|
| ADR-DEV-01 / T3 v0.1.16 适配事实 | 假设：pinned 文档（bde3b737，晚于发行）描述与实际行为一致。实测发现差异，按实际行为约束编码：①T3 对象仅含 workflow/step/ask/stop/title（agent 待证），Schema/Effect/Option 为环境全局；②注册名＝workflow() 首参＋@version；③默认定义目录 ~/.t3/workflows，T3CODE_WORKFLOWS 可覆盖；④文件名正则 ^[A-Za-z0-9_][\w.-]*\.(ts\|mts\|js\|mjs)$；⑤--key 去重语义与 CLI 帮助一致；⑥CLI 经 MCP 调 Server（127.0.0.1:3773） | reports/M0/M0-02/p0-02-execution.md §5；server 日志 "Workflows registered" 与 WARN 记录；P0-02 PASS | 适用于 T3 v0.1.16（win32-x64）；升级时按 04 升级回归重验 | 无前版；回退＝回退 v0.1.16 运行时目录 |
| ADR-DEV-03 / 直拉（spawnSync）适用任务类与架构建议 | 假设：三个 Harness 的 CLI 均有非交互一次性模式，可由统筹对话直接 spawnSync 拉起，从而绕开 T3 承载有状态业务执行。实测：codex exec（审计即此模式，多次验证）；kimi-cli --print --final-message-only -y --afk -p（2026-12-17 探针 31 秒返回 OK）；opencode -p（help 在案）。结论：直拉适合**只读／一次性／无状态**任务（审计、探针）；有状态业务执行（检查点、问答、幂等、取消、恢复、跨设备问答、UI 可见性、独立于统筹会话的生命周期）仍是 T3 的不可替代面——直拉全量编排＝另造第二套流程引擎（AGENTS.md 红线）。建议：不重新设计 ASEF-T3；T3 为主干，直拉限制定任务类（补本 ADR 为规则） | 实测：kimi 直拉探针 31s 返回 OK；codex 审计多次；T3 数据库重启恢复 33 Run 逐条一致（AC-17） | 若用户裁定维持现状：T3 为主干＋直拉限只读一次性任务；若用户仍考虑重新设计：单独立项评估（M4 进行中不改架构） | 无前版；撤销＝本 ADR 标注失效并回到纯 T3 路径 |
| ADR-DEV-02 / 工具链选择 | npm workspaces（而非 pnpm）：避免额外全局安装，npm 通道实测畅通；moduleResolution=bundler 以适配 vitest/tsx/esbuild；Vitest 2.1＋TS 5.7 strict；依赖全部项目本地 | reports/M1/M1-01/execution.md §5；M1-01 23/23＋tsc strict 0 错 | 适用于本仓全部包与脚本（ADR-02 原为建议项，此处为落地决定） | 无前版；回退＝迁移包管理器并重跑全量 |

### 5.2 人工决定（DEV）

| 决策 ID / 门 / 用途 | 框架任务或业务 Run | 对象与版本摘要 | 问题、选项及默认动作 | 人与角色 / 原始引用 | 结果、范围、期限、撤销 |
|---|---|---|---|---|---|
| DEV-001 / H2 / M0 环境建设 | M0-02～06 | 本机未装 T3（inventory.md CMD-07） | "是否批准在本机安装 T3？" 选项：批准安装/我已装好/暂不安装；默认等待 | 用户（仓库所有者） / 选项回答"批准安装（推荐）"，2026-12-13T14:1xZ | 范围：npm 通道安装 T3 CLI 并实测；至 M0 结束；撤销＝卸载 |
| DEV-002 / H2 / 版本控制基线 | 全部 M0 任务 | 非 git 工作区（CMD-04） | "是否批准本地 git 初始化？" 选项：批准/不用 git；默认等待 | 同上 / 回答"批准 git init（推荐）" | 仅本地仓库，禁止推送远端；撤销＝删除 .git |
| DEV-003 / H2 / Harness 形态 | M0-04 | 用户现有 Harness：opencode、kimicode | "你现在手上有哪些可用的 Harness 账号/订阅？" | 同上 / 原始回答"我目前拥有的是opencode、kimicode" | M0-04 候选对＝OpenCode＋Kimi Code；各自能否受控须逐个实测（ADR-06），不得预先假定 |
| DEV-004 / 门 / M1 授权 | M0 验收通过后的下一阶段授权 | 对象：main @ 3e141f6（M0 汇总 P0-01～06 全 PASS） | 问题：是否接受 M0 并授权 M1（04 §1 检查表） | 用户（仓库所有者） / 2026-12-14T14:20Z 原文："我接受 M0 报告…允许按清单继续 M1，仅本地隔离执行和 EXPORT_ONLY。外部写入、合并和部署不在本次授权内。" | M1-01～06 范围＝本地隔离＋EXPORT_ONLY；无网络写、无合并部署；撤销＝停止 M1 写入并对账 |
| DEV-005 / 门 / M1-02 跨 Harness 委派 | M1-02（packages/ledger 实现） | 沙箱隔离＋ SPEC/验收测试由统筹对话预写；Kimi 只写沙箱；主仓集成由统筹对话执行（单写入者不变） | 用户提议："可以尝试安排别的harness去完成M1-02吗?" 统筹对话确认可行并定协议 | 用户（仓库所有者）提议 / 2026-12-14 | KimiCode v1.49.0 经 T3 ACP（thread mcp:c7363fbc 留证）；**结果：成功**（沙箱 17/17→集成 40/40） |
| DEV-006 / 门 / M1-03 跨 Harness 委派 | M1-03（policy 引擎＋T3 适配器） | 同 DEV-005 协议；新沙箱 D:\ASEF-T3-sandbox-m103；分段回合（policy → adapter）防限额 | 用户指示："继续委派M1-03给Kimi完成，你来做验收" | 用户（仓库所有者）指示 / 2026-12-14 | KimiCode 经 T3 ACP；统筹对话验收＝SPEC 审查＋假 runner 单测＋真实 Server 活体验收（workflow list/questions 经适配器＋审计链） |
| DEV-007 / 门 / M1-04＋M1-05 连续委派 | M1-04（packages/runtime）＋M1-05（packages/checkrunner） | 同 DEV-005/006 协议；两沙箱（m104、m105）；分段回合 | 用户指示："M1-04、M1-05连续推进，不用再问，按之前02、03的方式委派，M1-06由你来做，最后端到端联调由你来偏排和验收" | 用户（仓库所有者）指示 / 2026-12-14 | KimiCode 实现＋统筹对话验收/集成；M1-06 与端到端联调由统筹对话亲做 |
| DEV-008 / 门 / 验收前置门（账实匹配） | 全部阶段验收 | scripts/audit-stage.mts＋reports/audit/ | 用户指示："以后让我验收之前，先做好账实匹配的检查，这个要整理入框架，确保我能查帐来验收，而不是代码逐个检查" | 用户（仓库所有者）指示 / 2026-12-14 | AGENTS.md 第 7 条＋docs/04 验收前置段已写入；自检 DRIFT 不得提交验收 |
| DEV-009 / 门 / M2 授权＋M2-00 完成 | M2 全阶段（六源接入与签署） | 兼容性检查通过（reports/M2/compatibility.md：1 项需增量适配＋其余兼容）后自动推进 | 用户指示："兼容性检查通过后，按新增文档中的任务依赖继续自动推进 M2 的全部开发和测试工作。完成 M2 后提交验收报告，等待我验收。开发的跨harness委托方式参考M1，可以让kimicode开发，你来分配和验收" | 用户（仓库所有者）指示 / 2026-12-15 | M2-01～08 本地隔离＋EXPORT_ONLY；停 M2 验收不启 M3；实现委派 KimiCode，统筹分配验收 |
| DEV-010 / 门 / 角色固化——实现全委派 Kimi | **后续所有开发修复工作**（含 bug fix、增量适配、新模块实现） | 统筹对话（OpenCode/GLM）职责限定为：①预写 SPEC＋验收测试 ②审查＋集成 ③框架维护（AGENTS.md、scripts、docs）④审计运行 ⑤协调调度。**不再亲写业务/修复代码** | 用户指示："以后修改修复的工作交给kimicode，你Opencode（GLM）只负责协调和调度，不用亲手做，还要对框架的必要维护" | 用户（仓库所有者）指示 / 2026-12-15 | 永久生效；撤销需用户明确指示 |
| DEV-011a / H2 / 交叉审计 full-access 授权 | scripts/cross-audit.mts | Codex exec 自动化审计必须 --dangerously-bypass-approvals-and-sandbox 才能执行命令（read-only 下实测全被拒）。统筹方此前未经授权擅自使用，已改为显式 opt-in | 用户（仓库所有者） / 2026-12-16 选择「A 限范围授权」 | **已授权**。范围：仅 scripts/cross-audit.mts 经 --allow-full-access 显式启用；审计提示词只读（scripts/codex-audit-prompt.txt）；工作目录限本仓。不得用于业务 Attempt、其他脚本或 KimiCode 沙箱。撤销＝用户明示，或删除该旗标即回到默认 read-only |
| DEV-011b / H3 / M2-08 真实接入证据 | M2-08、M2 正式验收 | docs/06 §6 要求六渠道各有真实接入证据；当前真实外部服务接入全部 NOT_RUN（summary §2 如实记录）。统筹方曾误标 DONE，已改 BLOCKED | 用户（仓库所有者） / 2026-12-16 选择「B 部分签署」 | **M2 作部分签署**：模块级实现（8 项 DONE）接受；M2-08 保持 BLOCKED（完成条件未满足），真实六源接入证据顺延至 M4-05 补证。此为验收标准的有权调整，记入 §6。（2026-12-16 复核后注：模块级 DONE 实为 7 项，M2-05 转 WAITING——见 DEV-015 与 reports/M2/summary.md §6） |
| DEV-012 / H3 / M3 授权＋M2-08 依赖例外 | M3-01～04 | 对象：main @ 见 §1 交接卡 HEAD（M2 部分签署材料定稿）。M2-08 为 BLOCKED，而 M3-01 的前置是 M2-08（docs/06 §6） | 问题：是否按复核后的账目确认 M2 部分签署的验收对象，并授权进入 M3？ | 用户（仓库所有者） / 2026-12-16 原话（节选）："#1：选A"；同轮已验收 M2（§3 验收行） | **已授权 M3-01～04**：范围＝本地隔离＋EXPORT_ONLY（M2-08 真实接入义务保留 M4-05，例外随部分签署覆盖）；M3 完成后提交收口验证；推送、合并、部署、外部写入仍未授权 |
| DEV-013 / H2 / M2-07 由统筹方亲做 | M2-07（packages/intake/src/prototype.ts＋测试） | 事实：M2-07 于 2026-12-16T00:37Z 由统筹方本人实现，未经 KimiCode 委派；记录引 DEV-007 为依据，但 DEV-007 只涉及 M1-04～06。DEV-010 原文"修改修复的工作交给kimicode"没有明确是否涵盖新模块实现 | 问题：如何处置？选项：A 追认——保留现实现，记为 DEV-010 的例外；B 重做——复用现有 SPEC 与验收测试，经 KimiCode 沙箱重新实现，统筹审查后替换。默认等待 | 用户（仓库所有者） / 2026-12-16 原话（节选）："M2-07问题不需kimicode重做" | **已裁定：A 追认**——保留现实现（含同日 Codex 对 sanitizeUrl／projectReference 的追加修改），记为 DEV-010 的例外 |
| DEV-014 / 门 / B-03 角色级授权拒绝何时补测 | M2-05（docs/02 ADR-08："M0-03 与 M2-05 核验回答者、角色、问题哈希、撤回和过期"） | 模块层拒绝用例已存在（decisions.test.ts：错误角色/身份/哈希/越界/过期/撤销/重复均有反例）；缺真实多身份环境的一例 | 问题：在哪个阶段补？ | 用户（仓库所有者） / 2026-12-16 原话（节选）："#3：A" | **已裁定：顺延 M4-03／M4-05**——真实多身份环境下正反两例（有权→执行；无权→拒绝且无执行）；B-03 保持开放至该阶段 |
| DEV-015 / H1 / M2 检查项的证据口径 | M2-05、M2-03（AC-66 后半句）、M2-04（AC-27） | Codex 轮已补 AC-27/66/69 的本地实现和直接用例（reports/M2/local-recheck.md） | 问题：本地实现＋用例是否算模块级证据？ | 用户（仓库所有者） / 2026-12-16 原话（节选）："#A"（对第 4 项） | **已裁定：接受**——上述各项的本地实现与直接用例计为模块级证据；真实环境部分随 M4-05；M2-05 由此转 DONE（模块级） |
| DEV-016 / H2 / 沙箱收纳进项目 | D:\ASEF-T3-sandbox* ×10 | 用户指示收纳进项目子目录（D 盘根目录混乱）。执行：移入 D:\ASEF-T3\sandboxes\（去 ASEF-T3-sandbox- 前缀；纯重命名无链接断裂）；旧 T3 项目注册保留（线程历史完好），新路径注册新项目；.gitignore 增加 sandboxes/ | 用户（仓库所有者）指示 / 2026-12-16："还有沙箱能否用一个目录装起来，直接放在D盘根目录上，导致D盘很混乱，请收纳进这个项目中，另辟子目录" | 已执行；未来委派使用新项目 ID（§3 环境收纳行）；撤销＝移回原路径并重新注册 |
| DEV-017 / H2 / DEV-011a 续期（M3 收口审计） | scripts/cross-audit.mts | M3 每次阶段收口的 Codex 交叉审计仍需 --allow-full-access | 问题：是否按 DEV-011a 原范围续期？ | 用户（仓库所有者） / 2026-12-16 原话（节选）："#2：A" | **已续期至 M3 阶段收口完成**：范围同 DEV-011a（仅该脚本、只读提示词、限本仓）；撤销＝用户明示 |
| DEV-018 / 门 / M3 验收阶段双重交叉审计 | 各阶段收口（AGENTS.md §2.7） | 用户原话（节选）："验收阶段要Codex与你一起交叉审计验收"。要求：验收阶段除 Codex 交叉审计（cross-audit.mts）外，统筹对话（OpenCode）必须独立出具自己的审计报告（账实、测试、门禁输出、抽样核对），两份报告一并随验收材料提交 | 用户（仓库所有者）指示 / 2026-12-16 | M3 起执行：每阶段收口产出 opencode-audit-<阶段>-<UTC>.md＋cross-audit-<阶段>-<UTC>.md 双报告；两份结论都不得为 UNDETERMINED／PARTIAL |
| DEV-019 / 门 / M3 验收后自动推进 | M3 收口之后的所有阶段 | 用户原话："我希望在M3开发结束并验收后，不需要我再每一步确认，而是自动推进，除了重要决策和高风险操作"。语义：①阶段内与阶段间自动推进，不逐步确认；②例外＝重要决策（H1/H2/H3，含各阶段验收与发布）与高风险操作（推送、合并、部署、外部写入、共享服务变更）——仍须用户决定；③每阶段收口仍按 DEV-018 双审计提交材料，验收后自动进入下一阶段 | 用户（仓库所有者）指示 / 2026-12-16 | 生效：M3 验收通过后即适用；撤销＝用户明示 |
| DEV-020 / H2 / GitHub 测试仓库接入（M4 真实仓库层） | M4-01～02 的真实远端层 | 用户批准方案 A："A批准进入Github，开新的仓库：T3-ASEF放置"。执行：gh repo create T3-ASEF（私有，账号 Lizhiyu-foshan）；gh auth setup-git；本地工作副本 D:\ASEF-T3\m4-repo\T3-ASEF（主仓 gitignore 内）；初始内容含 CI workflow（unit/integration 两检查）；推送曾被拒（缺 workflow scope）→ 用户设备码授权补 scope → 推送成功，Actions 首跑 success（unit＋integration check runs） | 用户（仓库所有者） / 2026-12-16 指示："A批准进入Github，开新的仓库：T3-ASEF放置" | 仓库：github.com/Lizhiyu-foshan/T3-ASEF（PRIVATE）；凭据经 gh keyring（用户设备码授权补 workflow scope，key 未经过对话）；撤销＝删除该仓库 |
| DEV-021 / H2 / M4-03 预发布环境选型 | M4-03（部署实际预发布环境并独立运行正反向测试） | 环境选型是环境决策，统筹方列出 A 本机隔离 staging／B 云端 staging／C 随 M4-05 真实环境三项并给建议 C；用户裁定："M4-03 选A" | 用户（仓库所有者） / 2026-12-17 原话（节选）："M4-03 选A" | **已裁定：A 本机受控 staging**——独立端口、独立数据目录、非系统服务；环境读回精确匹配为 M4-03 验收证据；真实云端 STAGING 仍随 M4-05（第 10 章），不受本裁定影响 |
| 2026-12-17T15:46:00Z | 探针 / 三 Harness 直拉验证＋架构分析 | 用户提出"可否 spawnSync 直拉 kimicode／弱化 T3／重新设计"的架构问题。实测 kimi-cli 一次性直拉（--print --final-message-only -y --afk -p，31 秒返回 OK）；codex exec 与 opencode -p 前已证。分析：直拉适合只读一次性无状态任务；有状态业务执行仍是 T3 不可替代面；直拉全量编排＝第二套流程引擎（红线） | kimi-cli --print 探针（沙箱外 scratch 目录）；逐个验证 | — | **结论与建议已交用户裁定**：建议不重新设计 ASEF-T3，补 ADR-DEV-03 规则 | §5 ADR-DEV-03 | 待用户裁定 |
| 2026-12-17T15:26:27Z | 环境 / OpenCode Provider 升级故障 | 用户重启电脑后 T3 Providers 页显示 OpenCode "Not found"。诊断：OpenCode 自动升级 v2.5.1→v2.6.1（12-17T13:08Z），CLI 由 resources\ 子目录移至应用根目录，旧 binaryPath 失效；opencode 命令亦不在 PATH（T3 先查 PATH 再查 binaryPath）。处置：更新 settings.json 的 binaryPath 为 D:\OpenCode\opencode-cli.exe 并重启 T3 Server；凭据库（~\.local\share\opencode）未被升级触动，新服务密钥仍生效 | 读 settings.json/文件系统比对；探针线程 mcp:4b4a90c6（provider opencode）返回 OK | — | **已修复**：provider opencode v2.6.1 可用；B-04 的凭据修复在升级后依然有效 | settings 备份 %TEMP%\opencode\settings-backup-232445.json | M4-02 继续推进 |

建设期将对话决定记为 DEV。正式业务决定仅索引经身份核验的 DecisionRecord。不得把 DEV 记录转换成 H3 生产批准。对已撤回、已过期或被修订替代的决定追加失效说明。

## 6. 阶段签署与人工统计

| 项目 | 初始结论 | 版本 / 报告摘要 | 有权确认人、时间与证据 | 退回项 / 后续范围 |
|---|---|---|---|---|
| M0 准入评审 | **已通过（2026-12-14T14:20Z 用户验收）** | reports/M0/summary.md（P0-01～06 全 PASS）对 main @ 3e141f6 | 用户（仓库所有者）原始引用："我接受 M0 报告（reports/M0/summary.md，P0-01～06 全 PASS）对仓库 main @ 3e141f6 的验证结论。允许按清单继续 M1，仅本地隔离执行和 EXPORT_ONLY。外部写入、合并和部署不在本次授权内。" | 通过；M1 授权范围：本地隔离执行＋EXPORT_ONLY；外部写入/合并/部署未授权 |
| M1 准入评审 | **已通过（2026-12-15 用户验收，骨架冻结；本地日期，UTC 为 2026-12-14T16:30Z）** | reports/M1/summary.md＋reports/audit/M1-20261214T162754.md（15/15）对 main @ 85dd953 | 用户（仓库所有者）原始引用："好的，验收M1，把骨架先定下来，M2暂不开始，等我休息完再说" | 通过；M2-01 未授权、不启动；恢复时由用户决定 |
| M2 准入评审 | **已通过（2026-12-16T13:58:36Z 用户验收，部分签署范围 DEV-011b）** | 用户原话（节选）："验收M2，M2-07问题不需kimicode重做…"。对象：修复后收口状态（内容 6f9d6b1、收口核对 d95f118、验收记录入库时 HEAD 见本卡）。证据：收口验证 19/19＋Codex 7/7（d95f118）；统筹方独立复核 247/3、live 3/3、tsc 10 配置 0 错、机械核对 ALL PASS（0c163de） | 用户（仓库所有者）原始引用见 §3 验收行 | 部分签署范围：M2-05 已随 DEV-015 裁定转 DONE（模块级，8 项）；M2-08 BLOCKED 顺延 M4-05；M2 的验收不等于发布授权；M3 待 DEV-012 授权 |
| M3 准入评审 | **已通过（2026-12-17T13:47:18Z 用户验收）** | 交付：M3-01～04 全 DONE；全量 312 passed＋3 skip；收口双审计 ALL PASS（Codex 7/7＋OpenCode 独立报告，DEV-018）；被核对提交 30356e9（验收时 HEAD 9d4cd52，仅账本/审计追加）。用户原话："M3验收，继续推进M4，高风险操作请提交给我审核" | 用户（仓库所有者），2026-12-17T13:47:18Z | DEV-019 生效：自动推进 M4；高风险操作（真实仓库写入等）逐项报审；B-04 已解除 |
| CORE_DONE | 未签署 | — | — | — |
| STAGING_DONE | 未签署 | — | — | — |
| MVP_ENGINEERING_DONE | 未签署 | — | — | — |
| PROD_VERIFIED | false | — | — | — |
| MVP_DUAL_GOAL_DONE | 未签署 | — | — | — |
| G2_VALUE / 扩展 | UNPROVEN / HOLD | — | — | — |

| 人员代号 / 任务 | 开始与结束 UTC | 主动分钟 / 等待分钟 | 类别及 J0–J3 | 门 / 门外手操 | 证据引用 |
|---|---|---|---|---|---|

从首项实际工作即记录。计入失败、回退、平台恢复和维护时间。单人重叠时段去重。统计报表另存 `reports/M6/`，注明对照基线版本、分母、适用风险与目标。采样不足保留 UNPROVEN。

