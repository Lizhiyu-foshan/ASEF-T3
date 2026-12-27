# 12 · Agentic Swarm 近期实施评估表与开工登记（统筹评估）

- **日期**：2026-12-25　｜　**统筹**：本统筹对话（单一变更写入者）
- **提案原件**：[`docs/11-Agentic-Swarm-Proposal-2026-12-25.md`](11-Agentic-Swarm-Proposal-2026-12-25.md)（用户交付稿逐字节归档，sha256 `1a2d9b4e04579fe2fc51a0ad68e4b8379533d69a4b0f886befc28159b9c71f56`）
- **开工基线**：`main @ 4c5bcfd`（C06 修复后）→ F01 提交 `531b58f`、`29a1633`
- **性质说明**：本文是提案 §7.1 要求的开工评估与 Wave 0 执行登记。**不自动签署 `MVP_ENGINEERING_DONE` / `MVP_DUAL_GOAL_DONE`，不修改既有 M0–M9 USER 签署，不变更访问权限与交付上限。** 提案波次不创建 M10 里程碑（沿用 §7.3 提醒，避免审计脚本多位数解析问题）。

---

## 1. 对提案的总体评估

**结论：采纳作为近期实施主线，架构方向与事实核对总体可靠；其中两项涉及既有需求基线/权限的改动须先经用户 H1/H2 裁定，裁定前只做无争议的独立项。**

### 1.1 架构上认同的四点

1. **Daemon 不越权**：`asefd` 只管监听、游标、收件事务、发件箱、健康与只读投影；下一业务步骤与正式问答仍归 T3 主流程（符合 ADR-01/08/09）。不另造第二套流程引擎，符合 AGENTS.md §3。
2. **传输与材料分离建模**：机器人/目录/GitHub 是传输，六类材料是内容——解决了旧架构把「六源」当传输协议的混淆。
3. **摘要钉住与签名对象分离**：H1 绑合同集合、H2 绑合同/计划/测试/配置摘要，决定与运行证据只追加引用不修改被签对象——避免「签字改变被签对象」的循环哈希。
4. **验收重实效而非材料堆砌**：明确「只读回放、三份文档、截图原型均不足以签署」，三次真实交付（A1/A2/B）各有可执行反例与退化注入要求。

### 1.2 事实指控复核结果（2026-12-25 实测）

| 提案指控 | 复核方式与结果 |
|---|---|
| CI 第 14 次运行四作业 `npm ci` EUSAGE，锁缺 6 个 `@asef/` 包 | **属实**：`gh run view 51707769429` conclusion=failure；本地干净副本 `npm ci` EXIT=1 报 `Missing: @asef/delivery@0.1.0…`，缺 `delivery, drafting, effects, observation, planning, testgen`（证据 `reports/Swarm/F01/evidence/lockfile-eusage-repro.log`） |
| 离线下全套 634 通过、3 失败、3 跳过；跨平台命令、gh 依赖、缺 test.log | **精确复现**：锁修复后 CI run `51713095755`（`531b58f`）Ubuntu/macOS 恰好 **634 passed / 3 failed / 3 skipped**，Windows 2 failed（`gh` 无 GH_TOKEN、`ENOENT test.log`、`spawnSync("npx.cmd")` 退出码 127） |
| 旧登录/密码重置冻结件各报 26 条正式校验信息 | **属实**：`validateTaskContract` 对 `frozen-caseA-login.json` 与 `frozen-caseB-resetpwd.json` 均返回 `ok:false, errors.length=26`（首条 `must have required property 'project_id'`——实为 `RequirementSnapshot` 而非 `asef.task/v2`） |
| 缺证/空集合仍可能通过 | **属实且比文档列举的更宽**：除文档列出的外，`preDeliveryGate` 对 `requiredChecks: []` 返回 `{ok:true}`；`determineCandidate` 缺 `subjectSha` 或结果缺 `testCounts` 仍 `candidate:true`；`testgen` 空 `acceptance_criteria` 可出计划且空 `cases` 下 `runDevLoop` 返回 `{accepted:true}` |
| 旧交接包跨修订生效 / 写时无重查 | **属实**：`handover.receive` 只查 `receiverEpoch < currentEpoch`（未来代次放行）；`commit` 不校验 `writerEpoch`；旧包 commit 后 `hasWriteAuthority` 永久为 true（新写者接管后旧写者权限不消失）；`toolgate.edit` 无写权/取消位回调与写域限制 |
| H4 正向发布 / 未来签署 / 导出上限 | **属实**：`release.requestRelease` 的 `matching` 不过滤 `decision.kind === "H3"`，H4 可直接发布；不查 `decision.at <= at`（未来签署可用）；`policy` 与 `gateway` 无 `deliveryCap` 概念，`EXPORT_ONLY` 下持 `ALLOW` 或 `riskCeiling:L2` 仍能 push/merge |
| 既有独立评审 23 条 | 开工前本地复测发现 **C06 失败（22/23）**——根因是 12-24 改名脚本等长替换改写了摘要锁定的 `staging-data/artifacts` 制品字节。**已于 `4c5bcfd` 修复（31 个历史文件恢复原始字节），评审恢复 23/23**。 |

### 1.3 本次评估新发现的代码级问题（纳入对应任务）

1. **`github-issues.ts` 幂等缺陷（纳入 I01）**：`delivery_id` 与 `signal_id` 的 identity 混入了 `fetchedAt`（当前时间戳）→ 同一未变 Issue 每次 60s 轮询都生成新投递键，无法去重且违反 `(source_instance, delivery_id)` 唯一语义。I01 必须将幂等键绑定 `(repo, number, content/state 摘要版本)`，`fetchedAt` 仅作观测元数据。
2. **T3 适配器/gh 同步子进程阻塞（纳入 D01/D02）**：`execFileSync` 在常驻 Daemon 内会卡死所有监听与控制台；常驻化需统一改带超时的异步 exec 或独立 worker 线程（提案 §3.1 已点名，列为 D02 硬性验收项）。
3. **沙箱/演练仓与目标仓分离**：`T3-Test` 已归档只读（仅可保留作只读证据）。A1/A2/B 不得向 `T3-Test` 或主仓 `ASEF-T3` 写入；需专用演练业务副本与（如需 Issue 写入时）独立测试仓授权。

---

## 2. 开工前须用户裁定的决定（H1/H2）与无争议默认

| 决定 | 级别 | 提案建议默认 | 未批准前可推进 | 批准前禁止 |
|---|---|---|---|---|
| **D-A 并行写入基线修订**（V3.0 §1.2 单项目变更串行、§5 子 Agent 只读、AC-07 粒度） | **H1** | 窄例外：同一冻结规格包最多 **2 个独立任务**并行写，各有合同/任务 ID/T3 所有者/隔离副本/预算，任务内仍单 Attempt；唯一集成者串行改集成基线；子 Agent 仍只读；规范化路径＋父子/通配符/大小写/链接隔离检查 | `serial` 模式全部开发、只读并行评审、独立测试 | 两个写者同时改同一业务仓或共享基线（`parallel.mode` 锁 `serial`） |
| **D-B 可读写对象与三路来源范围** | **H2** | 一个可本地改动的存量项目副本（A1/A2）、一个新项目目录（B）、一个机器人测试会话（平台待定）、一个监控目录、一个获准只读 GitHub 来源 | 隔离夹具做契约/故障测试（真实连接任务如实标 `BLOCKED`/`NOT_RUN`，不假签） | 连接未授权机器人平台、往未授权目录/仓库读取或写入 |
| **D-C 主机、身份、预算与责任人** | **H2** | Windows 本机、T3 运行用户=当前本机用户、H1/H2/H3 责任人均为用户本人；模型配额上限与单次任务预算按 project config（默认 Attempt≤3、交接≤2、检查修复≤2） | 离线收件、编译、本地界面与 mock 流程 | 超配额模型调用、伪造签署人身份 |
| **D-D 交付上限** | 已在提案明确 | **`EXPORT_ONLY`**：本地隔离副本开发、运行原型与本地导出；远端业务写入、合并、部署、生产全 0 | — | 未单独授权的 PR 推送、合并、STAGING/PRODUCTION 部署 |

---

### 2.1 用户正式裁定（2026-12-25，DEV-024）

用户原话逐字记录见 docs/05 同日 DEV-024 行。要点：
- **D-A 批准（H1 基线修订已落地 docs/01/04）**：最多 2 个独立任务 Attempt 隔离并行＋唯一集成者串行；子 Agent 仍只读。E02 配置须写 `parallel.h1_baseline_approval_ref: "DEV-024"`。
- **D-B 范围**：建**专用本地演练仓**（不在主仓内，不向远端推送）；机器人**先用 T3 Chat Room（t3 thread）模拟实现**；**后续优先接入企业微信**获取需求（微信聊天信息诉求由企业微信合规渠道承接），**其他平台机器人暂缓**；监控目录当前默认 `D:/ASEF-T3/swarm-inbox`，但架构上为**安装/配置时可指定、省略时默认 `<项目目录>/swarm-inbox`**（已入 project.config schema `paths.inbox`）。
- **D-C 批准默认**：H1/H2/H3 责任人=用户本人，预算沿用默认（Attempt≤3、交接≤2、修复≤2）。
- **锁重签**：opencode 更新为 `D:\\OpenCode\\opencode-cli.exe` v2.6.7（已入 t3-version.lock，附 sha256）。

## 3. 逐任务开工评估表（提案 §7.1，18 项）

> 工作量区间单位：**人日**（1 人日 = 1 名熟练工程师全力 1 天；按统筹＋1 委派实现线程并行协作估计纯开发量，**不含外部平台接入等待与 H1/H2 审批等待**，不承诺日历日期）。验收人除注明「独立验收人」外默认 **用户（项目负责人）**，独立验收人须由用户指定非实现角色担任。

| ID / 波次 | 现有实现及证据 | 需改文件 | 新增接口 | 依赖 | 工作量区间与假设 | 风险 | 首个失败用例 | 验收人 | 能否开工 |
|---|---|---|---|---|---|---|---|---|---|
| **F01** W0 P0 | CI run 14 EUSAGE；634+3 失败；tsconfig 漏 3 脚本（已复核） | `package-lock.json`、`test.yml`、`tsconfig.scripts.json`、`m802r`/`m704` 测试、`e2e-m8/m8b` 类型 | 测试 LIVE 分组（`ASEF_LIVE_GH=1`）＋`createGitHubIssuesAdapter` 可选 runner 注入 | 干净检出（已满足） | 0.5–1 人日 | 修复顺带升依赖或削弱断言（已用 0 version 变更规避） | 干净副本 `npm ci` EUSAGE、Linux `npx.cmd` 127、`test.log` ENOENT（均已复现） | 统筹＋CI 3 OS | **DONE**（`531b58f`＋`29a1633`，CI run `51713568252` 4/4 success） |
| **D01** W0 P0 | `t3adapter.ts` 有启动/问答/查询/取消；`config/t3-version.lock` | `packages/adapters/t3/src/t3adapter.ts`、新增 `daemon.config.schema.json`、探测脚本 | `asefd doctor` 能力探测报告结构 | 目标主机＋版本锁（本机已有） | 1–2 人日；假设 T3 Server 本机可起 | T3 内部 API 版本漂移；同步子进程阻塞 | 同一幂等键并发 `workflowStart` 是否只起一个 Run（实测验证） | 统筹＋用户 | **DONE**（`b0f8425`：capability-probe.md 五项实测＋8 缺口 G-D01-01～08；`asefd doctor` 8/8 PASS；增量 t3adapter＋双 Schema） |
| **F02** W0 P0 | `preDeliveryGate` 空必需清单放行；`determineCandidate` 缺 SHA/执行数放行；`testgen` 空计划 accepted（已实测 9 红） | `candidate.ts`、`delivery.ts`、`testgen.ts` | 无新函数签名（行为收紧） | F01（已满足） | 1 人日（测试与 SPEC 已就绪） | 收紧误伤既有合法测试（已备 3 对照组） | `f02-quality-contract.test.ts` 缺口（v1 基线 9 红已存证） | 统筹＋全量回归 | **DONE**（`ceda0ab`，主仓全量 662 passed，tsc 0） |
| **F03** W0 P0 | H4 可直接 `requestRelease`；未来签署可用；policy/gateway 无导出上限（已实测 6 红） | `policy.ts`、`release.ts`、`gateway.ts` | `DeliveryCap` 类型；`PolicyRequest.deliveryCap?`；`createGateway({deliveryCap?})` | F01（已满足） | 1–1.5 人日 | release 收紧与既有 `M5` 测试冲突（需集成核对旧测试是否用 H4 发布） | `f03-policy-contract.test.ts` 6 红（基线已存证） | 统筹＋全量回归 | **DONE**（`844e239`，沙箱新旧 127/127，主仓 649 passed） |
| **F04** W0 P0 | 未来代次放行、commit 不校验 epoch、旧包权限不失效、toolgate 无写权重查、无 ownership 可 startAttempt（已实测 10 红） | `handover.ts`、`toolgate.ts`、`ledger.ts` | `writeGuard`/`writeScope` 选项；`receive` 的 `expectedPlanHash/expectedRevision`；`hasWriteAuthority(pkg, epoch?)` | F01（已满足） | 1.5–2 人日；假设主仓旧 ledger 测试均先 acquireOwnership（集成时核实） | `startAttempt` 无 ownership 拒绝若撞既有旧测试需逐条裁定（不改测试语义） | `f04-writer-contract.test.ts` 缺口（v1 基线 10 红已存证） | 统筹＋全量回归 | **DONE**（主仓全量 674 passed＋4 skip，评审 23/23） |
| **D02** W1 P0 | `ledger` SQLite(WAL)、`effects` 效果账已有；无常驻 Daemon | 新建 `src/daemon/`（或 `packages/daemon`）：入口、迁移、发件箱、实例锁、`t3adapter` 异步化 | `asefd run/status/stop/doctor` 四命令 | D01、F04 | 3–5 人日；假设 Node≥22 内置 sqlite 可用 | 进程中断与写前/写后回执不明窗口（G07）；Windows 计划任务权限 | 杀进程于 T3 启动前/后：重启对账后一个业务键只启动一次 Run | 统筹＋用户 | **核心 DONE**（`runtime/src/daemon/` ＋ `asefd run/status/stop` 全接通：SQLite 原子收件/隔离/outbox/实例锁/停止 token 读回；**真机进程 E2E**：离线收件不丢、重复启动拒、stop 读回、T3 恢复重启补投真实 run 成功且清场 0 遗留；**剩余边界**：进程启动前未确认意图与既有 Run 对账（proposal §3.1.2 第2步）与控制台 U01/U02 联动在后续批次） |
| **I01** W1 P0 | `adapters.ts` 五文件适配器、`github-issues.ts` 快照、`replay.ts`；无监听/无机器人 | `intake`（监听器目录新增 bot/directory/github 连接器、状态转移表、游标持久化） | 三种监听器统一 `pollOnce()`/`cursor` 接口＋事件状态表 | D02（接口可先行）；GitHub 只读可先行 | 4–6 人日；机器人平台未定（首期可能只能做夹具＋1 平台） | GitHub 分页漏关闭/重开瞬态（缺口可见）；机器人平台授权 | 100 次同投递重发仅 1 次业务效果；跨项目误并=0（注意现 `delivery_id` 含 `fetchedAt` 必失败） | 统筹＋用户（三路真实事件） | **首批 DONE**（`i01` 监听器＋游标持久化＋GitHub 幂等修复已集成，全量 717 passed；LIVE 真实 T3 线程读取 1 user ACCEPTED/4 回声跳过；**完整 I01 收口还差三路各自真实新建事件闭环（G02）与企业微信后续渠道**） |
| **S01** W1 P0 | `freeze.ts` 需调用者先给条款/AC；`merge.ts` 有归并 | `drafting`、`intake/src/merge.ts`、规格包生成器（`spec-packages/<p>/<prop>/r<n>/`） | 提取→校准→生成→独立评审→H1/H2 编译流水线接口 | I01 首条真实链（离线可用合成事件先开发） | 4–6 人日（含 Harness 提取提示与 Schema 约束） | 模型编造 AC 或无依据条款（强制 source_ref 校验） | 输入无预填 AC 时自动产出 `requirements.json` 每条款≥1 来源引用 | 统筹＋用户（H1 样例） | **首批 DONE**（`spec-package.ts` 已集成：13/13 契约过、drafting 27/27，生成 spec-packages 目录/manifest 防篡改/S01 校验/B 场景四追问；**S01 剩余**：模型提取＋独立评审＋接 I01 真实事件端到端） |
| **I02** W1 P0 | `asef.task.v2` schema、digest.ts、`effects`；冻结件 26 错 | `contracts` 编译器、`effects` 重放绑定、`workflows/` | `compileToTaskV2(snapshot)`；`package_hash→…→decision_id` 追溯链 | S01 结构、F02、F04 | 3–4 人日 | 把 `frozen` 26 错硬改字段凑过（须走显式迁移映射） | 旧两例迁移编译后 `validateTaskContract` 2/2 PASS 且哈希校验通过 | 统筹 | **首批 DONE**（compile.ts 已集成：`compileToTaskV2`/`migrateLegacyFreeze`/`computePackageHash`/`bindH1`/`bindH2` 11/11 契约通过、旧两冻结件迁移 2/2 过正式校验；**完整 I02 还差工作流内 H1/H2 绑定执行与效果账回执共用**） |
| **U01** W1 P0 | 无控制台；`scripts/staging-service.mts` 有 HTTP 服务先例 | 新建控制台静态页＋本机 HTTP API（回环绑定＋会话认证＋CSRF＋幂等键） | `GET /capabilities`、`GET/POST /sources`、`POST /signals`、提案详情、Chat 接口 | D02、S01 | 4–5 人日 | 本机端口暴露与 CSRF；Chat「同意」不得当签署 | Chat 文本「同意」0 次触发决定；写请求过期 expectedVersion 返回冲突 | 用户（浏览器实操） | **首批 DONE**（gateway/src/console 已集成：13/13 安全契约过，Chat 批准词 0 落决定、并发决定仅首个有效、127.0.0.1 HTTP；**U01 剩余**：页面视图接入真实投影） |
| **S02** W2 P0 | `testgen.ts` 仅按正则给 `[1]`/`[1,2]` 固定序列（两类业务同序列） | `testgen`、测试驱动执行器（独立判定器） | `generateSemanticChecks(spec, ac)` ＋ 独立 `judge(report)` | I02 候选合同结构、F02 | 3–5 人日 | 测试与被测代码同源失效（测试角色须独立模型/会话且预期独立保管） | 两个不同业务 AC 生成不同可执行断言，注入错误变体 100% 检出 | 统筹＋独立验收人 | **首批 DONE**（`testgen/src/semantic.ts` 已集成：业务域动作零重叠、动态时限边界、驱动不知期望、G05 七类判定与退化检出，12/12 契约＋主仓 754 passed；**S02 剩余**：接入真实浏览器/API 驱动与独立测试角色执行） |
| **I03** W2 P0 | `baseline.ts`、`dependency.ts`（仅显式 `changedSourceIds` 传播） | `baseline.ts`、`dependency.ts`、授权失效校验 | 新旧并集 diff（含删除源/权限/检查/模型/环境变化）→ 失效清单＋旧授权吊销 | I02、F04 | 2–3 人日 | 仅比哈希导致漏判来源撤回（须比并集 ID） | 撤回某来源或仅改检查命令 → 旧交接令牌/写许可在写前被拒 | 统筹 | **待 I02**（纯 diff 算法可先行） |
| **I04** W2 P0 | T3 适配器与 checkrunner 各自孤立 | T3 任务流程、`runtime`、`checkrunner` 串联 | 唯一主 Run 执行器：候选→冻结命令干净副本验证→候选生成 | S02、I03、F03、F04 | 4–6 人日（真 Harness 联调） | 业务红灯 vs 环境错误混淆（G05 要求分别记录） | 缺 SHA 报告返回 → 任务 `UNKNOWN` 不接受；真实修复后干净副本通过 | 统筹＋用户 | **待 S02/I03** |
| **U02** W2 P0 | U01 控制台骨架 | 运行/验收视图、SSE 断线续传、暂停/取消按钮与读回 | `:pause`、`:cancel`、`:retry`、`GET /tasks/:id/trace`、`/evidence` | U01、I04 | 2–3 人日 | 不支持原生暂停时的「已停止」误报（须区分已受理/已确认） | 点取消后无读回确认前页面不得显示「已停止」；G08 停止状态实测 | 用户 | **待 U01/I04** |
| **E01** W2 P0 | M4-05/M8-06 旧演练证据（非自动验收） | A1/A2 端到端编排、集成基线管理、回退说明生成 | 三次交付 run 清单生成器（`reports/<阶段>/<场景>/<run_id>/`） | U02、I01 对应监听器、D-B 授权 | 5–8 人日（含 A1 修登录、A2 15→10 分钟变更与跨 Harness 交接） | 用预制代码或人工粘贴上下文冒充自动链（全程记录门外动作计数） | 375px 单击请求数≠1 或 3001ms 超时未检出 → A1 不通过 | **独立验收人**＋用户 H3 | **A1 本地交付已 USER 真人签署验收通过（EXPORT_ONLY）**：H1 在 T3 Needs you 签 APPROVE、H2 与 H3(ACCEPT) 在 OpenCode 签，三端全双向同步（记录见 reports/Swarm/A1-formal/ACCEPTANCE.md）；独立 OpenCode Harness 复验 PASS＋真实 Edge 375px CDP 实测与截图齐；**正式 G09 整体**仍需 A2/B 齐集＋`PENDING_CODEX_QUOTA` 补审（A2 待续） |
| **E02** W3 P0 | `runtime` worktree、policy 串行 | 工作区隔离、端口/临时库/缓存隔离、冲突检测、唯一集成器 | `isolated` 并行模式（默认关）＋封存补丁摘要核对集成 | D01、I04、**D-A H1 并行基线修订批准** | 4–6 人日 | 共享 lockfile/类型文件交叉写覆盖 | 两任务实际修改时段交叠但 diff 互不越界；写 `package-lock.json` 冲突被阻断串行 | 独立验收人 | **BLOCKED 于 D-A（H1）**（串行下其余可做） |
| **E03** W3 P0 | 无新项目初始化器 | 空白模板初始化器、原型导出（含 `npm ci`/`start`/`test`/`test:e2e` 命令约定） | 项目初始化器＋空基线真实 SHA 合同编译 | U02、I01 机器人、I04；完整并行验收依赖 E02 | 5–8 人日 | 用预制业务代码冒充从零生成；空仓未来 SHA 预填 | 一句话进 Chat 追问未答完前只出草案；空列表登记→并发认领→重启保留全链通过 | **独立验收人**＋用户 H3 | **部分先行**（初始化器/追问器可做；机器人与完整 B 待 D-B/D-A） |
| **E04** W4 P0 | G01–G09 验收矩阵草案 | 现场验收驱动与报告生成器、运维交接手册 | G01–G09 证据汇总与 `PASS/FAIL/NOT_RUN/UNKNOWN/BLOCKED` 签署页 | E01、E02、E03、完整 I01 | 4–6 人日（含干净目录/换人复验） | 用汇总数字掩盖 `NOT_RUN`/`BLOCKED` | 任一 G 项 NOT_RUN/BLOCKED 时整体验收页显示「待验收」而非 PASS | 项目负责人（用户）按 G01–G09 签署 | **待 E01–E03** |

---

## 4. Wave 0 开工登记（依 AGENTS.md §2.1）

| 项 | 登记值 |
|---|---|
| 负责人（写入者） | 本统筹对话为唯一主仓写入者；F02/F03/F04 实现委派给沙箱内 KimiCode（`acpRegistry_kimicode` / `kimi-code/k3.1-pro,thinking`），沙箱物理隔离，主仓集成仅由统筹执行 |
| 基线 HEAD | `29a1633`（F01 完成后；开工前 `4c5bcfd` 已验证评审 23/23） |
| 准许范围 | F02：`checkrunner/src/candidate.ts`、`delivery/src/delivery.ts`、`testgen/src/testgen.ts`；F03：`policy/src/policy.ts`、`release/src/release.ts`、`gateway/src/gateway.ts`；F04：`handover/src/handover.ts`、`runtime/src/toolgate.ts`、`ledger/src/ledger.ts`。**测试一律由统筹执笔，实现方禁改 `tests/`** |
| 预期检查 | ①沙箱契约测试全绿＋`tsc --noEmit` 0 错；②主仓集成后全量 `vitest` 零回归＋23/23 独立评审＋全部包 `tsc --noEmit`＋`typecheck:scripts`＋`validate-config`；③干净检出 CI 4/4；④ 如有冲突撞既有旧测试，逐条披露由统筹裁定，不改测试凑绿 |
| 证据目录 | `reports/Swarm/F02/`、`F03/`、`F04/`（沙箱失败基线已存 `reports/Swarm/SWARM-F0*-baseline-red.log`：F02 9 红 3 绿、F03 6 红 5 绿、F04 10 红 2 绿） |
| F01 结果（已完成） | `531b58f`（锁文件单独提交，0 version 行变更）＋`29a1633`（测试边界/tsconfig/CI）；CI run **`51713568252` 4/4 success**（ubuntu/macos/windows vitest＋typecheck 含 23 独立断言＋validate-config）；干净副本 §7.3 六步全 EXIT=0（vitest 638 passed＋4 skip，评审 23/23）；LIVE gh 单列实测 `ASEF_LIVE_GH=1` 9/9 PASS |

---

## 5. Codex 周配额约束处置规则（用户 2026-12-25 指示）

用户原话：「因Codex周额度限制，估计做阶段交叉检验的时候可能会提示额度不足，到时提醒我就行，我会延后检验的环节。」

执行规则：

1. **配额不足时绝不放行**：`cross-audit.mts` 进程非 exit 0、或输出明确配额不足（quota/rate limit/credits）→ 按 AGENTS.md §2.8 一律记 **`UNDETERMINED`**（或待办 `PENDING_CODEX_QUOTA`），**绝不记为 PASS / CONSISTENT**，不读取上一次结果文件充数。
2. **不空耗重试轮次**：配额不足导致的失败**不计入** AUD-01 的「3 轮有效交叉审计」次数（非语义审计未通过），记录配额报错原文与时间点留证。
3. **能做的照常做**：机械核对 `audit-stage.mts`、全量测试、类型检查与统筹独立复核照常执行并单独出报告，但阶段收口结论如实标为「**交叉审计待 Codex 额度恢复补跑**」——不宣布 `ALL PASS — READY FOR ACCEPTANCE`。
4. **主动提醒用户延后检验**：到达需要阶段交叉检验/验收签收的节点时，若 Codex 额度仍不可用，**主动向用户提醒并说明哪些检验被延后**（用户明示由用户延后）；在不依赖该交叉检验且硬依赖已满足的后续开发任务上继续推进，但不跳过验收签署本身。
5. **补跑机制**：用户告知额度恢复后，对挂账的阶段逐个补跑交叉审计并附回原审计对象提交 SHA，核对补跑基线一致性（若代码已演进，明确标注审计对象提交而非混同）。


---

## 6. Wave 0 集成裁定：初筛/旧契约兼容 vs 严格最终接受门（下游任务必读）

**事实**：沙箱合并测试证明无条件收紧会撞已签署受保护契约（F02 撞 AC-11/12/41 与 M9-01 共 15 例；F04 撞 **M7-05 R07「无 ownership 允许 startAttempt」**、**M7-05 R09「receive(epoch=1)→commit(epoch=2) 现行语义」**）。按「不变更既有签署/不修改受保护测试」纪律，全部新防线以**显式可选严格开关**落地，旧 API 默认行为分毫不动。

**下游新链路（I02 合同、I03 失效阻断、I04 执行器、D02 Daemon、E01–E04 验收）必须开启下列严格开关，严禁用默认宽松模式跑最终验收：**

| 模块 | 严格开关与函数签名 | 严格模式行为 | 默认（旧）行为 |
|---|---|---|---|
| 候选判定 | `determineCandidate({ ..., subjectSha, strict: true })` | 强制 input.subjectSha 非空、每必需项 PASS 结果 testCounts.executed 正整数且 result.subjectSha 匹配 | 原 AC-11/12 初筛语义 |
| 交付前六门 | `preDeliveryGate(input, publishers?, { strictPin: true })` | 强制 expectedArtifactDigest 钉住；且两模式共同拒绝空必需清单/空 SHA/非法用例数 | expectedArtifactDigest 可选 |
| 测试计划 | `buildTestPlan` / `runDevLoop` | 已全局拒绝空 acceptance_criteria 与空 cases（EMPTY_PLAN） | 已全局生效 |
| 交付上限策略 | `evaluate({ ..., deliveryCap: "EXPORT_ONLY" })`（另有 `DeliveryCap` 类型） | 按 EXPORT_ONLY / PR_ONLY / STAGING / PRODUCTION 拦截远端写与发布 | 未传 deliveryCap 走原 riskCeiling |
| 发布门 | `createProductionGate()` | 已全局：只接受 H3 正向发布、拒绝未来签署（decision.at > at）与非 ISO-Z 签署时间 | 已全局生效 |
| 网关 | `createGateway({ deliveryCap: "EXPORT_ONLY" })` | 即便 policyVerdict=ALLOW 也返回 DELIVERY_CAP_DENIED | 未传则原行为 |
| 交接账本 | `createHandoverLedger()` → `receive(pkg, { ..., expectedPlanHash })`、`hasWriteAuthority(id, epoch)` | receive 已全局拒绝未来代次与 expectedPlanHash 不符；最新 commit 自动使旧包 `hasWriteAuthority` 失效；可按 epoch 精确核对 | M7-05 R09 commit epoch 语义保持 |
| 工具写门 | `createToolGate({ ..., writeGuard, writeScope })` | 每次 edit/runLocal 前重查 writeGuard；写域按目录边界（防 `src-evil` 与 `..` 逃逸）拒绝 WRITE_SCOPE_DENIED；read 不受 writeGuard 影响 | 未传则不限制 |
| SQLite 账本 | `openLedger(path, { strictOwnership: true })` | startAttempt 无 ownership 抛 OWNERSHIP_REQUIRED；另 `acquireOwnership` 已全局拒绝同 runId 静默改 revision（REVISION_MISMATCH） | 默认无 ownership 仍可 startAttempt（M7-05 R07） |

---

## 7. 场景交付与复审进展（2026-12-25 更新）

> **2026-12-28 追记（快照说明，不抹改下方历史行）**：下方表格为 **2026-12-25 当时快照**——其中 B 当时记为「未开工 / 下一候选主场景」，此后 B 已完成设计、双任务隔离并行开发、验证与导出，并于 2026-12-27 获项目负责人 H3 `approve`（见 `reports/Swarm/B-run/ACCEPTANCE.md`）。同日 G01–G09 本地试用验收由项目负责人签署通过（`reports/Swarm/G-matrix/LOCAL-TRIAL-ACCEPTANCE.md`，限 EXPORT_ONLY；`PROD_VERIFIED=false`、MVP_ENGINEERING_DONE/MVP_DUAL_GOAL_DONE 仍未签）。当前正在执行用户 DEV-033 授权的差距复核修复（复核报告 `docs/13-Implementation-Gap-Review-2026-12-28.md`）。

| 项 | 状态 | 可核实证据 | 边界 |
|---|---|---|---|
| **A1（存量登录 bug 修复）** | **DONE（USER 双通道 H1/H2/H3 签署）** | `reports/Swarm/A1-formal/ACCEPTANCE.md`、`acceptance-record.json`（补丁 `sha256:068cd00d…`，Edge 375px 实测，OpenCode 独立复验） | EXPORT_ONLY 本地验收；M3–M9 Codex 今日重审与 A1 本身无冲突声明 |
| **A2（迭代中途改 15→10 分钟）** | **DONE（USER 双通道 H1/H2/H3 签署）** | `reports/Swarm/A2-run/ACCEPTANCE.md`、`acceptance-record.json`（补丁 `sha256:c75b78ec…`；I03 改单撤销旧许可 `GRANT_REVOKED`；两退化抓出；A2 候选上 A1 本地登录回归 4/4；跨 Harness 双向交接演练 PASS） | EXPORT_ONLY 本地验收；不含生产与 MVP 总目标签署 |
| **B（一句话到可运行 MVP）** | **未开工 / 下一候选主场景** | 提案 §1.1 / S01 四缺口追问、U01、I04 模块已就绪 | 需真模型生成完整原型＋独立测试与真人门签署后方可申请 |
| **多通道签署框架** | 引擎＋注册表＋适配器＋选项一致性已落码 | `packages/policy/src/signing/`（`createMultiChannelSigner`、CAS 与同步窗异票冲突冻结/仲裁、主控 Harness 自动匹配、bot adapter 可换、选项 parity 硬约束）；契约测试 8＋2＋6 全绿 | A1/A2 实操所用双端桥为 `dual-sign.ts`；后续统一迁移 `createMultiChannelSigner`＋`buildHostQuestionFromRequest` |
| **Codex 交叉审计** | **配额挂起清零；M3–M9 今日实审全部为 INCONSISTENT** | 用户改令「跑到额度耗尽」后 M3–M9 全部完成，额度未耗尽（`codex-audit-batch-summary.json`）：M3 7/8、M4 7/11、M5 5/7、M6 10/12、M7 11/12、M8 6/11、M9 5/7 | 已修证据卫生与 F03→H4 恢复回归（826 全绿）；历史计数不可回溯项与 M8 backlog 范围缺口保持 INCONSISTENT，按纪律提交用户裁定，不标 CONSISTENT |
| **M8 backlog 缺口补齐（DEV-026）** | **DONE（2026-12-26，先于 B 完成）** | `packages/intake/src/im-channel.ts`＋`github-issues.ts` 幂等修复、`packages/planning/src/propagation.ts`、`packages/drafting/src/freeze-v2.ts`；21 契约＋全量 **847 passed / 5 skipped EXIT=0**、tsc 全 0、评审门 23/23、LIVE GitHub 重投幂等实测 PASS；证据 `reports/Swarm/M8-gap-closure/final-verification-summary.json` | 历史全量计数/留证缺口按 DEV-026 接受为「已披露限制」终态（历史 INCONSISTENT 报告保留不改）；M9 维持 `PROD_VERIFIED=false` 不扩范围；**下一步主线＝B 场景** |
