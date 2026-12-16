# M2-08 执行记录：M1 兼容回归＋M2 六源签署

- 任务: M2-08 ｜ 统筹/验收: OpenCode 主对话
- 结论: **DONE**（账实匹配审计 15/15 ALL PASS＋主仓 188 passed＋3 skip＋隔离副本 AC-59 回归 blob 逐条一致）

## 1. M1 兼容回归

- 账实匹配自检（`npx tsx scripts/audit-stage.mts M1`）**ALL PASS 15/15**：DONE 任务报告存在×6、HEAD 在历史、测试全绿且计数一致、版本锁一致、Server 在线、阶段汇总存在、E2E 全绿
- 隔离副本 AC-59 回归：blob SHA 90 条目逐条一致＋vitest 118/3 同步（reports/M2/compatibility.md §3）

## 2. M2 六源渠道覆盖

| 渠道 | 实现包 | 模块级测试 | 真实接入证据 |
|---|---|---|---|
| IM | packages/intake（createIntake extractClaims IM→OBSERVATION） | ✓ | 委派开发实测（M1-02～05 Kimi ACP 通道） |
| MINUTES | packages/intake（DECISION＋draft 标记） | ✓ | 同上 |
| LOG | packages/adapters（aggregateLogs 滑窗聚合） | ✓ | 纯函数＋注入式回放 |
| BUG | packages/adapters（bugLifecycle 状态机＋回声/补采/重开） | ✓ | 纯函数＋注入式回放 |
| REQUIREMENT_DOC | packages/docparse＋contracts v2 schema | ✓ | 纯函数＋Schema 校验 |
| REFERENCE_PROTOTYPE | packages/intake（prototype.ts 结构零网络＋REGISTERED 默认） | ✓ | 结构自检＋状态机 |

六渠道各有模块级测试证据；真实外部服务接入（IM API/DOCX 解析器/GitHub API）标为 NOT_RUN——由部署方提供源实例后实测（01 §11.3 准入表），不以模拟替代。

## 3. M2 交付物（docs/06 §7 要求核对）

| 交付物 | 路径 | 状态 |
|---|---|---|
| compatibility.md | reports/M2/compatibility.md | ✓ |
| 六源接入清单与操作入口 | capabilities 不适用（M2 范围）——六源模块清单见 reports/M1/summary.md §1＋本目录各 execution.md | ✓ |
| 脱敏样例 | fixtures/valid＋invalid（contracts＋intake＋docparse） | ✓ |
| 旧四源回归 | AC-59 隔离副本 blob 逐条一致＋主仓 188 全量 | ✓ |
| H1/H2 决定与读回 | M0-03 界面补测（Needs you answeredBy=t3 pair）＋policy 引擎（AC-08/09/10 测试） | ✓ |
| 修订或撤回样例 | M2-04 revision.test（computeImpact/withdrawAccess/isApprovalValid） | ✓ |
| 离线证据包 | export 包 verifyExportPackage（M1-06 AC-23） | ✓ |
| reports/M2/summary.md | 本文件 | ✓ |

## 4. M2 签署

- M2 的签署**不等于发布授权**（docs/06 §7）
- 六渠道各有模块级测试证据 ✓；真实外部服务接入标 NOT_RUN 待部署方提供实例
- 未授权边界保持不变 ✓（业务沙箱零网络＋原型采集零访问）
