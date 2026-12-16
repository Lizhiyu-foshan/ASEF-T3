# M2 阶段总结（summary）—— 部分签署

- 阶段: M2 六类项目输入渠道（docs/06 V3.2）｜ 报告日期: 2026-12-16
- 对象: main @ 见 05 交接卡 HEAD ｜ T3 v0.1.16（config/t3-version.lock verified=true）
- 签署状态: **部分签署（用户决定 DEV-011b，2026-12-16）**——模块级实现接受；M2-08 保持 BLOCKED，真实六源接入证据顺延 M4-05。**本签署不是发布授权。**
- 本版说明: 2026-12-16 对照 docs/04 的 AC 原文逐条复核后重写。**复核改变了此前账目对 M2 的七处判断**（§6）。DEV-011b 是依据复核前的账目作出的，请按本版重新确认。
- 分工: 实现 KimiCode v1.49.0（T3 ACP，隔离沙箱）；统筹／审查／集成 OpenCode；交叉审计 Codex v0.178.0（DEV-011a 限范围授权）

本轮 Codex 按用户要求本人直接修复，基线 91478f1。复现、命令和边界见 [本地复验](local-recheck.md)。§6 保留历史发现，当前覆盖见 §4。

## 1. 任务状态

| 任务 | 状态 | 报告与溯源 |
|---|---|---|
| M2-00 兼容性盘点＋AC-59 隔离副本回归 | DONE | compatibility.md |
| M2-01 IM/纪要接入＋signal v2 双读 | DONE（模块级） | M2-01/execution.md；thread `mcp:0035825b…` |
| M2-02 日志聚合＋Bug 生命周期 | DONE（模块级） | M2-02/execution.md；thread `mcp:29b5094c…` |
| M2-03 六源归并 | DONE（模块级，**FIX-1 修复后**） | M2-03/execution.md；thread `mcp:b7fdf68e…`；修复 thread `mcp:ba755f24…` |
| M2-04 修订/影响分析/撤回 | DONE（模块级） | M2-04/execution.md；thread `mcp:bb95282e…` |
| M2-05 决策校验/H2 | **WAITING**（2026-12-16 由 DONE 降级） | M2-05/execution.md |
| M2-06 需求文档解析/导入/版本差异 | DONE（模块级） | M2-06/execution.md；thread `mcp:0b550f16…` |
| M2-07 原型登记/脱敏/生命周期 | DONE（模块级，**统筹方亲做，未委派**——DEV-013 待裁定） | M2-07/execution.md |
| M2-08 M1 回归＋六源签署 | **BLOCKED**（回归部分已过；真实接入 NOT_RUN） | M2-08/execution.md |

模块级 DONE 共 7 项（复核前账目记 8 项）。

## 2. 建成物（模块级，均有测试）

| 包 | 能力 | 关键语义 |
|---|---|---|
| contracts | signal v2 Schema＋`validateSignalAuto` 双读 | `schema_version` 分发 v1／v2／unknown；source 枚举 6 值；document／prototype 互斥＋来源交叉检查；校验器为手写轻量实现，只覆盖所用 JSON Schema 关键字 |
| intake（接收） | `createIntake`、`extractClaims` | 投递键去重（同键同文 DUPLICATE、同键异文 QUARANTINED，比对 canonical 载荷指纹）；业务键版本序（数值感知、旧版迟到只入 history、同版本异文隔离）；DELETE 撤回；forwardLink 关联；按来源提取 Claim |
| intake（归并） | `mergeSignals` | 按 `(project_id, linkRef)` 分组；无链接信号按 `(project_id, source_instance, source_object_id)` 各自成案（FIX-1）；排序去重；冲突检测→`h1Required`；撤回信号保留引用但不参与冲突；原型恒 `referenceOnly` |
| intake（修订） | `computeImpact`、`withdrawAccess`、`isApprovalValid` | 受影响／不受影响提案；撤回记录不可变；旧 revision 审批失效 |
| intake（原型） | `sanitizeUrl`、`registerPrototype`、`markCaptured`、`markDead`、`diffSnapshotVersions` | 默认只登记不访问；URL 去凭据与查询串；原快照摘要不变 |
| adapters | `aggregateLogs`、`bugLifecycle` | `(service, version, fingerprint)` 滑窗聚合，1000 条同指纹→单窗口；bot 回声不改状态；重复投递计数；补采按时间归位 |
| docparse | `parseMarkdownDoc`、`importDoc`、`compareDocVersions` | 条款定位；APPROVED／DRAFT 门；缺项标记不放行；版本差异 |

主仓测试：**247 passed／0 failed／3 live skipped**（packages 210＋scripts/tests 37，独立 live 实测 3/3）。类型检查：9 个包级 tsconfig＋脚本级 tsconfig 全部 0 错（`npx tsc -p <pkg>/tsconfig.json --noEmit`、`npm run typecheck:scripts`）。

## 3. 六渠道覆盖——如实区分

| 渠道 | 模块级测试 | 真实外部服务接入 |
|---|---|---|
| IM | ✓ | **NOT_RUN** |
| MINUTES | ✓ | **NOT_RUN** |
| LOG | ✓ | **NOT_RUN** |
| BUG | ✓ | **NOT_RUN**（GitHub API 层未接） |
| REQUIREMENT_DOC | ✓（Markdown 夹具） | **NOT_RUN**（真实文档未导入；DOCX／含文本层 PDF 解析器未实现） |
| REFERENCE_PROTOTYPE | ✓（登记/脱敏/状态机） | **NOT_RUN**（授权采集流程未实测） |

真实接入未以模拟替代。按 DEV-011b 顺延 M4-05，届时需用户提供六源实例、授权范围与负责人配置（01 §11.3）。

## 4. AC 对照（任务 × docs/06 §6 列出的检查项）

覆盖程度：**直接**＝有断言该 AC 所述行为的用例；**部分**＝只覆盖 AC 的一部分；**间接**＝由为其他 AC 写的用例或结构性检查映射而来，属统筹方判断；**无**＝没有实现或用例。

| 任务 | 检查项 | 程度 | 证据／缺口 |
|---|---|---|---|
| M2-00 | AC-59 | 直接 | compatibility.md：隔离副本 blob 逐条一致 |
| M2-01 | AC-33 | 直接（离线重放） | merge.permutations.test.ts 24 种顺序；"实测四类接入"NOT_RUN |
| | AC-34 | 直接 | intake.test.ts＋intake.redelivery.test.ts（重投 100 次：ACCEPTED 1／DUPLICATE 99；异文隔离 100 次） |
| | AC-37 | 部分 | 撤回标记＋history 保留；"运行中撤回并重新评估"未测 |
| M2-02 | AC-18 | 直接（模块级） | ledger.test "delivery dedup"、bugadapter.test "duplicate deliveryId counted once"；非真实 Webhook |
| | AC-35 | 直接（模块级） | 1000 条同指纹→单窗口；"没有变更 Attempt"未测 |
| | AC-38 | 部分 | 回声不改状态、补采归位、重开可区分；"私聊""同时发生无扩散无循环"未测 |
| M2-06 | AC-60／61／62 | 部分 | Markdown 夹具上的定位、状态门、缺项标记；真实文档、表格、扫描页未测 |
| M2-07 | AC-63／64／65 | 部分（模块级＋结构性自检） | 零访问依据是"源码不含网络 API"的结构性检查，非真实环境实证 |
| M2-03 | AC-33／67 | 直接（离线） | 24／720 种排列原始输出唯一 |
| | AC-36 | 直接（模块级，FIX-1 后） | merge.isolation.test.ts；修复前不满足 |
| | AC-66 | 直接（模块级） | 冲突检测、身份与快照绑定、四种 H1 选择和验收条款限制，见 decisions.test.ts |
| M2-04 | AC-13／26 | 直接（模块级） | revision.test.ts |
| | AC-28 | 部分 | assets.test.ts 覆盖基线及摘要、历史引用保留。未重放真实候选 |
| | AC-27 | 直接（模块级） | assets.test.ts 后继、撤回事件及 Attempt 拒用 |
| | AC-37／68 | 部分 | `withdrawAccess` 不可变、受影响提案区分；全链停写未测 |
| M2-05 | AC-08／09／43 | 部分 | 详见 M2-05/execution.md §1 |
| | AC-10 | 直接（模块级） | policy.test 升级用例 |
| | AC-69 | 部分 | reference.test.ts 覆盖权限交集、页面工具提示不扩权、ToolGate 实测拒绝，真实沙箱未测 |
| M2-08 | AC-59 | 直接 | 同 M2-00 |
| | AC-67 | 部分 | 离线部分 PASS；真实六源样例 NOT_RUN |
| | AC-70 | **无** | 需真实接入 |

## 5. 审计证据

| 审计 | 结果 | 报告 |
|---|---|---|
| 机械核对（audit-stage） | 每次运行各出一份报告 | `reports/audit/M2-*.md`（逐项附复验命令） |
| Codex 交叉审计 | 上一次：2026-12-16T06:41Z 7/7 PASS、CONSISTENT | `reports/audit/cross-audit-M2-20261216T064134.md` |
| 本次收口验证（stage-close） | 见 05 §3「stage-close」日志行所引报告 | 本总结先于该次运行定稿，无法预知文件名 |

上一次交叉审计跑在**未提交的工作树**上（报告自记 HEAD 91b0ec4，另有未跟踪的审计报告），被核对对象没能由提交哈希标识。自本次起门禁要求工作树干净，并在报告里记录被核对提交。

门禁自身在复核中查出并修复的问题（`scripts/`，统筹方维护）：

| 问题 | 依据 | 修复 |
|---|---|---|
| 交叉审计把上次留下的成功结果文件当成本次结果；`0/0 PASS` 被放行 | 用提交 4856712 的旧脚本＋受控输入复现：两种情形均给出 CONSISTENT、exit 0 | 运行前先删旧文件、仅进程 exit 0 才读结果；零项通过→UNDETERMINED。判定门抽成纯函数，`scripts/tests/verdict.test.mts` 15 例 |
| 脚本内联判定与 Codex 正文不一致：5/7 INCONSISTENT 被标 CONSISTENT；0/7 UNDETERMINED 被标 PARTIAL | `cross-audit-M2-20261216T041737.md`、`…T045749.md` 的报告头与正文 | 同上；两份报告的结尾原文已固化为回归用例 |
| stage-close 自行用子串重判，把 PARTIAL 标成 UNDETERMINED | `stage-close-M2-20261216T045749.md` | 以 cross-audit 打印的判定行为准 |
| 机械核对只查精确 `\| DONE \|` 行，"DONE（模块级）"的证据从未被核对 | 旧脚本正则；`M2-20261216T062738.md`、`…T063641.md` 均只列 2 行 DONE | 限定说明的 DONE 行一并核对（M2 现为 7 行；WAITING／BLOCKED 不计） |
| 交接卡 HEAD 滞后多个提交仍 ALL PASS | 同上两份报告：卡片记 0239c36，实际 HEAD 已是 6a05e09／91b0ec4，其间含 `packages/policy/src/policy.ts` 等内容变更 | 新增 `git.card-fresh`：卡片之后只允许账本与审计报告变化 |
| 审计跑在有未提交改动的工作树上 | 同上两份报告运行时 docs/05 等有未提交改动（随后进入 91b0ec4、4856712） | 新增 `git.clean` |
| 本地时间被写成 UTC，账本与报告累计 8 处 | 新增检查在复核前的状态上跑出 `M2-20261216T114955.md`（4 DRIFT，含这 8 处） | 新增 `time.future`：时间不得晚于写入它的提交；8 处已更正（§6） |

## 6. 复核对此前账目的更正

| # | 复核前的账目 | 复核结论 | 处置 |
|---|---|---|---|
| 1 | M2-03「AC-66/67 已测、AC-33/36 前置已测」 | **AC-36 不满足**：另一项目同链接的信号被并入同一提案；无链接信号被并成一组。根因是统筹方的 SPEC 未写项目维度 | 验收测试先红（5 红 2 绿）→ KimiCode 修复（thread `mcp:ba755f24…`）→ 统筹方审查 diff 并独立复跑 → 集成。单项目输出 SHA-256 与修复前一致 |
| 2 | 同上 | AC-67 只测过 3 种排列；AC-33 的 24 种顺序从未有测试记录 | 补穷举验收：720／24／5040 种排列原始输出唯一（PASS） |
| 3 | M2-05「DONE，证据链完整」 | 完成条件后半句与 AC-69 的权限交集**无实现、无用例** | 降为 WAITING；口径待裁定（DEV-015） |
| 4 | M2-07「DONE（模块级，统筹亲做）」 | 代码由统筹方本人编写，未经 KimiCode 委派，与 DEV-010 的关系未记录 | 如实标注；待裁定（DEV-013） |
| 5 | 两次「机械核对 ALL PASS」（`M2-20261216T062738.md`、`…T063641.md`） | 是在交接卡滞后、工作树有未提交改动、限定说明的 DONE 行未核对的状态下给出 | 门禁加固（§5） |
| 6 | 账本与报告中的 UTC 时间 | 8 处把本地时间标成 UTC（多 8 小时），1 处日期错一天 | 据服务端线程记录与提交历史更正，逐处留注 |
| 7 | M2-08 记录的"真实接入证据"列 | 格内填的是模块级测试方法；结论曾标 DONE | 归位为 M2-08/execution.md，逐行标 NOT_RUN |

## 7. 已知限制与顺延义务

1. **M2-08 真实接入证据 → M4-05**（DEV-011b）：AC-70 及各 AC 的真实环境部分
2. **M2-05**（WAITING）：已补 AC-69 权限交集、AC-08 按范围越界拒绝等本地用例，待真实身份链路及证据裁定
3. **AC-66 后半句**（采用或排除有记录）、**AC-27**（资产后继及撤回）均已补本地证据，口径待裁定（DEV-015）
4. **intake 存储是模块级共享**：`createIntake()` 的多个实例共用一个存储（`packages/intake/src/intake.ts` 的 `sharedStore`）。这是实现方为满足验收测试里跨用例的状态累积而作的取舍（M2-01/execution.md §2），实例之间不隔离
5. **M2-07 由统筹方亲做**（DEV-013 待裁定）
6. 角色级授权拒绝未测（05 §4 B-03；责任阶段待指定，DEV-014）
7. 溯源证据来自 T3 线程记录；单写入者设计下 Git 作者统一，不能区分 Harness
8. 交叉审计依赖 `--allow-full-access`（DEV-011a）；撤销后自动化交叉审计回到 UNDETERMINED
9. 需求文档解析只支持 Markdown；AC-62 的表格、扫描页未覆盖

## 8. M3 准入

M3-01 的前置为 M2-08（docs/06 §6）。M2-08 为 BLOCKED，进入 M3 需要用户明确授权并携带该依赖例外与接入义务——不由统筹方自行启动。待用户决定的事项见 05 §5 DEV-012～DEV-015。
