# M2-08 执行记录：M1 兼容回归＋M2 六源签署

- 任务: M2-08 ｜ 统筹/验收: OpenCode 主对话
- 结论: **BLOCKED**——完成条件「六渠道各有真实接入证据」（docs/06 §6）未满足。2026-12-16 用户决定 DEV-011b 部分签署：下列 M1 兼容回归部分接受，真实接入证据顺延 M4-05。**部分签署不使本任务转为 DONE。**
- 文件沿革: 本记录最初误放在 `reports/M2/summary.md`（占用了阶段总结的位置）并曾标 DONE；2026-12-16 移到本路径并更正，逐项见 §5

## 1. M1 兼容回归（已完成）

- 账实匹配自检：当时 `npx tsx scripts/audit-stage.mts M1` ALL PASS 15/15（DONE 任务报告存在×6、HEAD 在历史、测试全绿且计数一致、版本锁一致、Server 在线、阶段汇总存在、E2E 全绿）。此后每次阶段机械核对都重跑同一组检查，最近一次结果见 `reports/audit/M2-*.md`
- 隔离副本 AC-59 回归：blob SHA 90 条目逐条一致＋隔离副本 vitest 118 passed＋3 skip（`reports/M2/compatibility.md` §3）
- 主仓全量：227 passed／3 live skipped（packages 193＋scripts/tests 34；2026-12-16 修订当日实测，逐次结果见 `reports/audit/M2-*.md`「全量测试」两行，与 05 交接卡一致）

## 2. M2 六源渠道覆盖

| 渠道 | 实现包 | 模块级测试 | 真实外部服务接入 |
|---|---|---|---|
| IM | packages/intake（createIntake、extractClaims：IM→OBSERVATION） | ✓ | **NOT_RUN**（IM API 未接） |
| MINUTES | packages/intake（DECISION＋draft 标记） | ✓ | **NOT_RUN**（纪要来源 API 未接） |
| LOG | packages/adapters（aggregateLogs 滑窗聚合） | ✓ | **NOT_RUN**（现为纯函数＋注入式回放） |
| BUG | packages/adapters（bugLifecycle 状态机＋回声/补采/重开） | ✓ | **NOT_RUN**（GitHub Issue API 层未接） |
| REQUIREMENT_DOC | packages/docparse＋contracts v2 schema | ✓（Markdown 夹具） | **NOT_RUN**（真实文档未导入；DOCX/含文本层 PDF 解析器未实现） |
| REFERENCE_PROTOTYPE | packages/intake（prototype.ts：登记/脱敏/状态机） | ✓ | **NOT_RUN**（授权采集流程未实测） |

六渠道各有模块级测试证据；**真实外部服务接入全部 NOT_RUN**，不以模拟替代。解除条件：用户提供六源实例、授权范围与负责人配置（01 §11.3）后实测。

## 3. M2 交付物（docs/06 §7：逐项列 PASS／FAIL／NOT_RUN／UNKNOWN，实测与模拟分开）

| 交付物 | 证据 | 状态 |
|---|---|---|
| `reports/M2/compatibility.md` | 存在；AC-59 隔离副本回放 | **PASS** |
| 六源接入清单与**实际操作入口** | 模块清单见各 execution.md §1 与 summary §2；真实渠道的操作入口未提供 | 清单 **PASS**；实际入口 **NOT_RUN** |
| 脱敏样例 | contracts 有合成合同夹具（valid 4＋invalid 2）；六源真实材料的脱敏样例未提供 | 合成夹具 **PASS**；六源脱敏样例 **NOT_RUN** |
| 旧四源回归 | AC-59 blob 逐条一致；24 种顺序重放原始输出唯一（merge.permutations.test.ts） | **PASS**（离线） |
| 新六源回归 | 720 种顺序重放原始输出唯一（同上）；真实六源样例 | 离线 **PASS**；真实样例 **NOT_RUN** |
| H1/H2 决定与读回 | H2：T3 Needs you 回答身份（P0-03 §7）；H1：冲突检测 h1Required（M2-03，模块级）；真实冲突的界面读回 | H2 **PASS**；H1 模块级 **PASS**，全链 **NOT_RUN** |
| 修订或撤回样例 | M2-04 revision.test（computeImpact／withdrawAccess／isApprovalValid） | **PASS**（模块级） |
| 离线证据包 | export 包 verifyExportPackage（M1-06 AC-23） | **PASS** |
| `reports/M2/summary.md` | 存在（2026-12-16 另立为阶段总结） | **PASS** |

## 4. M2 签署

- M2 的签署**不等于发布授权**（docs/06 §7）
- 部分签署（DEV-011b）：模块级实现接受；M2-08 保持 BLOCKED；真实接入 → M4-05
- 未授权边界：业务沙箱零网络＋原型采集零访问——依据是结构性自检，不是真实环境实证

## 5. 修订记录（2026-12-16，Round 6 审计后）

| 原文 | 更正 | 依据 |
|---|---|---|
| 结论标 DONE、主仓 189 passed | 结论 BLOCKED；回归部分以实测计数为准 | 完成条件未满足（docs/06 §6）；reports/audit/cross-audit-M2-20261216T064134.md §1 |
| 末列标题「真实接入证据」，格内填的是"委派开发实测""纯函数＋注入式回放"等模块级测试方法 | 列名改为「真实外部服务接入」，逐行如实标 NOT_RUN | 真实外部服务从未接入 |
| 「旧四源回归…主仓 188 全量」「→ 188 passed」类过时计数 | 改引实测计数 | 188 为过时值 |
| 「reports/M2/summary.md｜本文件」 | 另立 `reports/M2/summary.md` 为阶段总结 | 本文件是任务记录，不是阶段总结 |
| 「六源接入清单…见 reports/M1/summary.md §1」 | 改指各任务 execution.md 与 M2 summary §2 | M1 summary §1 是 M1 建成物，不含 M2 六源清单 |
| 「脱敏样例 fixtures/valid＋invalid（contracts＋intake＋docparse）」 | 如实区分合成夹具与六源脱敏样例 | `git ls-files` 显示 fixtures/valid、invalid 只在 contracts |
| 交付物一律打 ✓ | 按 docs/06 §7 逐项 PASS／NOT_RUN | 「未授权或未接入的渠道标明缺口」 |
