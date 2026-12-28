# ASEF × T3 Code

**多 Harness AI 编排开发框架　｜　24 个 TypeScript 包　｜　923 passed / 5 skipped / 0 failed　｜　Swarm A1/A2/B 本地交付与本地试用验收（G01–G09）均已签（EXPORT_ONLY）**

> ASEF（AI Software Engineering Framework）运行在 [T3 Code](https://github.com/pingdotgg/t3code) 之上：把散落在六个渠道的需求信号，编排成**有证据链、有人工决策门、恰好一次外部效果**的可验收交付。

---

## 1. 这是什么框架，解决什么问题

### 1.1 一句话定位

ASEF 是一个**受控的 AI 开发流水线编排框架**：多个 AI 编码 Harness（实现者／评审者／审计者／统筹者）在合同、预算与决策门的约束下接力干活，人类只在关键节点作决定，其余全程留证可回溯。

### 1.2 它解决的问题

| 痛点 | ASEF 的答案 |
|---|---|
| 需求散落各处：PRD、会议纪要、日志、Bug 单、原型、GitHub Issues 各说各话，冲突无人仲裁 | **六源摄入**：统一信封化 → 冲突检测 → 人工 H1 裁定 → 唯一提案 |
| AI Agent 乱写：改了什么、谁批的、能不能回滚说不清 | **全程证据链**：每步落盘 evidence JSON＋digest，提交、审计、签署全部入账本 |
| 多 Harness 协作失控：配额耗尽、模型故障、重启丢状态、外部效果重复执行 | **合同化接力**：角色回退链（quota_exhausted 等触发）、重启按原键查证、效果账恰好一次、FROZEN_H4 冻结转人工 |
| AI 越权：自动合并、自动部署、自动发外部消息 | **四档交付门**：EXPORT_ONLY（默认）→ PR_ONLY → STAGING → PRODUCTION，逐档人工授权；合并/发布/生产各有独立签署 |
| 需求变更后不知道哪些东西要重测 | **依赖图传递失效**：源变更 → 直接绑定资产失效 → 递归传播下游，TEST 类进重验队列 |
| 验收靠嘴说「做完了」 | **三腿收口**：机械核对（audit-stage）＋跨 Harness 交叉审计（Codex）＋统筹独立审计，ALL PASS 才提交验收 |

### 1.3 核心管线

```
六源摄入 intake ──→ 归一/隔离 normalize ──→ 规划 planning（依赖图/传递失效）
     │                                            │
     └── docparse / testgen / drafting ←──────────┘
                        │
                 checkrunner（双 Harness 验证）
                        │
        prpolicy 四档门 ──→ mergectl ──→ delivery ──→ promote / staging
                        │
        observation / observe（指标·回声抑制）──→ effects 效果账（恰好一次）
                        │
        ledger 账本 ──→ handover 交接 ──→ gateway / runtime / meter / policy
```

### 1.4 包清单（npm workspaces，24 个）

| 分组 | 包 |
|---|---|
| 接入 | `intake`（六源＋渠道适配器＋GitHub Issues）· `docparse` · `adapters` |
| 处理 | `normalize`（在 intake 内）· `planning`（依赖图＋传递失效）· `drafting` · `testgen` |
| 验证 | `checkrunner` · `prpolicy` · `mergectl` · `contracts`（draft-07 schema） |
| 交付 | `delivery` · `export` · `staging` · `promote` · `release` |
| 运行 | `runtime` · `gateway` · `effects`（效果账）· `handover` |
| 观测治理 | `observe` · `observation` · `meter` · `ledger` · `policy` |

---

## 2. 目前进展（最新更新 2026-12-28）

> **最新状态卡（2026-12-28，按时间序覆盖下方历史快照）**
> - **已签范围**：A1、A2、B 三个业务场景本地交付均已获项目负责人 H3 签署；本地试用验收（G01–G09）已于 2026-12-27T16:02Z 由项目负责人签署 `approve`（记录：[LOCAL-TRIAL-ACCEPTANCE.md](reports/Swarm/G-matrix/LOCAL-TRIAL-ACCEPTANCE.md)，签署绑定原矩阵 `reports/Swarm/G-matrix/g01-g09-matrix.json` 原字节保留未改）。
> - **未签边界（保持不变）**：`PROD_VERIFIED = false`；框架自身 `MVP_ENGINEERING_DONE` 与 `MVP_DUAL_GOAL_DONE` 未签署；交付上限仍为 `EXPORT_ONLY`（不推送业务远端、不合并、不部署）。
> - **当前主线**：落实最新差距复核报告 [docs/13-Implementation-Gap-Review-2026-12-28.md](docs/13-Implementation-Gap-Review-2026-12-28.md) 的修复建议（用户授权 **DEV-033**）：第一批 P0（R1 收件可靠、R2 验收与账本复算、R3 工程与收口检查）→ 第二批 P0（R5 规格驱动测试、R4 共享主流程与配置驱动执行、R6 接入与三视图）→ 第三批 P1（换项目/换执行者/独立交接）。
> - **复核更正记录（追加不覆盖）**：A1/A2 原 `protectedDigest` 与保护测试不符、A1 取时脚本缺陷已用 dated 附录更正（[A1 更正附录](reports/Swarm/A1-formal/CORRECTION-ADDENDUM-2026-12-28.md)｜[A2 更正附录](reports/Swarm/A2-run/CORRECTION-ADDENDUM-2026-12-28.md)）；严格重算报告见 [specs/G01-G09-Recheck.md](specs/G01-G09-Recheck.md)（原 `specs/G01-G09.md` 未动）。
> - **A1/A2 可移交基线**：仓内已附 [repair-demo 基线 bundle](reports/Swarm/baselines/repair-demo-baseline-10bb2cf.bundle)（基线 `10bb2cf`）与初始化器 `npx tsx scripts/init-repair-demo-baseline.mts --target <新目录>`，脱离本机 `D:/ASEF-drill` 也能重建并自测通过。
> - 下表里程碑表与历史小节保留当时记录；最新逐日进展与提交哈希以 [docs/05-Development-Progress.md](docs/05-Development-Progress.md) 和 `git rev-parse HEAD` 为准。


### 2.1 里程碑

| 里程碑 | 内容（依 docs/01 基线） | 状态 |
|---|---|---|
| M0 | 技术验证：T3 版本锁、双 Harness 矩阵、同键幂等、重启安全 | ✅ USER 签署（2026-12-14） |
| M1 | 基础管线：Schema、策略、事务账、单主流程、沙箱、检查器与导出——L1 真实任务从固定夹具到可复现包 | ✅ USER 签署（2026-12-15） |
| M2 | 需求合成：四源接入、提案、冲突与修订、H1/H2、回声过滤——把输入合成一项需求 | ✅ USER 签署（2026-12-16） |
| M3 | 编排与韧性：Router、双向交接、故障恢复、幂等网关与 H4——两种真实 Harness | ✅ USER 签署（2026-12-17） |
| M4 | 真实集成：GitHub PR、CI、合并、制品、预发布、H3、观察和回写——真实测试仓库跑到 STAGING | ✅ USER 签署（2026-12-18） |
| M5 | 生产准备：生产适配器、灰度与恢复、R8–R10 演练、运行手册——等价环境正反路径 | ✅ USER 签署（2026-12-18） |
| M6 | 计量与试点：反馈、资产复用、时间账本分析、试点报告（M4 起持续计量） | ✅ USER 签署（2026-12-21） |
| M7 | 扩展·评审强化：交叉审计基建、评审门模板、外部评审 23 项闭环 | ✅ USER 签署（2026-12-23） |
| M8 | 扩展·多通道交付：渠道适配、效果账流水线、E2E 双通道 EXPORT_ONLY→PR_ONLY | ✅ USER 签署（2026-12-23） |
| M9 | 扩展·交付与观察：preDeliveryGate 六门、观察四件套、试点准入评审 | ✅ USER 签署（2026-12-23） |

### 2.2 质量数字（2026-12-25 历史快照，最新见上方 2026-12-28 状态卡）

- **测试（2026-12-28 实测）**：928 例＝**923 passed＋5 skipped（LIVE 预留项，均另单列实测）＋0 failed**，`EXIT=0`；评审独立断言 **23/23**；全量脚本 `tsconfig.scripts.json` 自动覆盖 `.mts/.ts` 类型检查 **0 诊断**
- **类型**：`tsc --noEmit` 0 错（contracts/scripts 及各包）
- **审计**：AUD-01 审计事故已彻底处置——动态阶段提示词强制、七阶段交叉重测、23/23 评审用例关闭；不可回溯历史缺口以 dated 注记披露（用户裁定终态）

### 2.3 最新能力（2026-12-24）

- **渠道适配器**（`packages/intake`）：PRD Markdown／纪要 JSON／日志文本／Bug JSON／原型 JSON 五类文件适配器＋GitHub Issues 真实适配器（gh CLI）＋六源回放
- **传递失效**（`packages/planning`）：`buildDependencyGraph`（环拒绝）＋`propagateInvalidation`（源变更→直接资产→递归下游）

### 2.4 待决事项

| 事项 | 状态 |
|---|---|
| **真实试点准入（M9-03）** | HOLD——等三项前置：①试点项目与范围授权 ②SLO 红线 ③真实读回源与目标仓 |
| PROD_VERIFIED | **false**（纪律：独立批准的真实生产试点前不翻 true） |
| 净收益实证 | 初步（M6 时点 3 样本净省约 1419 分钟）；任务级样本待试点补齐 |

---

## 3. 怎么使用

### 3.1 前置依赖

| 依赖 | 要求 | 用途 | 安装 |
|---|---|---|---|
| Node.js | ≥ 22.x | npm workspaces、tsx、vitest | [nodejs.org](https://nodejs.org) 或 nvm-windows |
| npm | 随 Node | 依赖安装 | 随 Node |
| git | 任意近期版 | 仓库操作 | [git-scm.com](https://git-scm.com) |
| gh CLI | 已登录（repo scope） | GitHub 远程操作（PR/Issue 适配器） | [cli.github.com](https://cli.github.com)，`gh auth login` |
| T3 Code | Workflows 已启用（Settings → Labs → Workflows） | 多 Harness 编排运行时（建设期外为可选） | 上游安装 |
| AI Harness | 按角色配置 provider/model | 实现（KimiCode）／评审（OpenCode）／审计（Codex）／统筹 | 见 `config/project.example.json` 的 `harness.roles` |

### 3.2 安装与验证（3 条命令）

```bash
npm install          # 安装 24 个 workspace 包依赖
npm test             # vitest 全量（当前 928 例：923 passed / 5 skipped / 0 failed）
npm run typecheck    # contracts schema 包类型检查
```

### 3.3 入口在哪

| 你想做什么 | 入口 |
|---|---|
| **接入一个业务项目** | 复制 [`config/project.example.json`](config/project.example.json) 为 `project.config.json`（schema 见 [`config/project.config.schema.json`](config/project.config.schema.json)），填 stack/paths/environments/harness/delivery——`delivery.mode` 默认 `EXPORT_ONLY`，逐档升级需人工授权 |
| **跑 E2E 演练** | `npx tsx scripts/e2e-m4.mts stage1|stage2|stage3`、`scripts/e2e-m5.mts`、`scripts/e2e-m8.mts`／`e2e-m8b.mts`（演练目标仓：`Lizhiyu-foshan/T3-Test`，已归档只读；新演练需专用仓） |
| **本机守护进程 `asefd`** | `npx tsx scripts/asefd.mts doctor [--config <path>]`（只读体检）／`run [--config <path>]`（持久收件＋outbox 投递循环）／`status`／`stop`（停止读回确认） |
| **业务项目 CI** | 模板 [`templates/business-ci-template.yml`](templates/business-ci-template.yml) |
| **开发 ASEF 框架本身** | 读 [`AGENTS.md`](AGENTS.md)（执行约束）→ 在统筹对话发 [`START.md`](START.md) 中的启动指令；阶段收口跑 `npx tsx scripts/stage-close.mts <阶段>` |
| **配置/环境校验** | `node scripts/validate-config.mjs`；部署按 [`docs/07-Deployment-Guide.md`](docs/07-Deployment-Guide.md)，运维按 [`docs/08-Runbook.md`](docs/08-Runbook.md) |

### 3.4 治理与决策入口（浓缩版）

- **建设期**：框架开发的范围、方案、阶段验收都在**唯一统筹对话**决定；需要审批时 Agent 给出决策 ID、对象版本、证据、选项、影响、默认动作
- **运行期（业务任务已被 ASEF 接管后）**：H1 需求冲突／H2 计划授权／H3 验收发布／H4 恢复四类决定走 T3 命令面板 → `Open workflows` → `Needs you` 对应待办；普通聊天回复不构成批准
- **多通道签署协调（框架内置）**：`packages/policy/src/signing/`（通道接口抽象＋注册表按当前主控 Harness provider 自动匹配；bot 入口配置切换不写死；多通道 CAS 首签、同步窗口异票冲突自动冻结＋冲突仲裁、收敛后迟到票留痕不翻案）
- **GitHub 原生门**：必需审查进 PR → `Files changed` → Review changes；环境审批进 Actions → Review deployments；T3 只读回原生结果
- **验收方法**：全部 58 个 AC 的检查方法见 [`docs/04-Testing-and-Acceptance.md`](docs/04-Testing-and-Acceptance.md)；里程碑三腿收口材料见 `reports/audit/`

---

## 4. 文件导航

| 文件 | 什么时候读 |
|---|---|
| [START.md](START.md) | 首次开工、换会话恢复、进入下一阶段时，复制其中指令到统筹对话 |
| [AGENTS.md](AGENTS.md) | 开发 Agent 接手前必读的执行约束（工作循环、决策边界、审计纪律） |
| [01 需求基线](docs/01-ASEF-T3-Requirements-V3.0.md) | V3.0 原文：交付边界、硬约束、58 个 AC 编号 |
| [02 技术决策](docs/02-Technical-Decisions.md) | 实现方案、上游适配、已验证假设 |
| [03 实施清单](docs/03-Implementation-Backlog.md) | 任务依赖、交付物、完成条件 |
| [04 测试与验收](docs/04-Testing-and-Acceptance.md) | 每个 AC 的实测方法与验收标准 |
| [05 开发进度](docs/05-Development-Progress.md) | 当前状态、全部决策记录、证据路径、签署 |
| [06 输入渠道](docs/06-M2-Input-Channels-V3.2.md) | 六源接入的渠道契约 |
| [07 部署指南](docs/07-Deployment-Guide.md) | ENV-01 跨机部署（Linux 迁移要点） |
| [08 Runbook](docs/08-Runbook.md) | 运维手册：恢复时限、故障处置 |
| [09 部署 Wiki](docs/09-Deployment-Wiki.md) | 部署知识库 |
| [10 架构评审](docs/10-Architecture-Review-M7-M9.md) | M7–M9 评审路线图与拓扑 |
| [11 Swarm 提案原件](docs/11-Agentic-Swarm-Proposal-2026-12-25.md) | 2026-12-25 用户交付的近期实施与架构演进提案（逐字归档，波次 0–4 验收题 A1/A2/B 与 G01–G09） |
| [12 Swarm 开工评估](docs/12-Agentic-Swarm-Assessment.md) | 提案事实复核、18 任务开工评估表、H1/H2 待裁定项、Wave 0 登记与 Codex 配额处置规则 |
| [13 实施差距复核（12-28）](docs/13-Implementation-Gap-Review-2026-12-28.md) | 2026-12-28 差距复核报告逐字存档（DEV-033 修复依据） |
| [14 本地试用运维与独立交接手册](docs/14-Local-Trial-Operations-Manual.md) | 新机/新目录安装、隔离 T3、Daemon、三视图控制台、H1/H2/H3 亲签规则、配置换人、中断恢复与排错（P1-c 依据） |

---

## 5. 仓库布局

```
packages/      24 个框架包（npm workspaces）
scripts/       e2e 演练、审计（stage-close/cross-audit/audit-stage）、探针、推送
workflows/     T3 workflow 定义（asef-export-v1 等）
templates/     业务项目 CI 模板
config/        项目配置 schema＋示例＋T3 版本锁
docs/          01–10 全套文档（需求/决策/清单/验收/进度/部署/运维）
reports/       各里程碑执行报告与证据（M0–M9）＋审计报告（reports/audit/）
sandboxes/     开发期沙箱（不入库内容见 .gitignore）
```

## 6. 纪律红线（摘要，全文见 AGENTS.md）

- 初始交付上限 **EXPORT_ONLY**：未经明确授权不推送、不合并、不部署、不发外部消息
- 不伪造证据：拟议命令不得记成已运行；失败证据不删除；验收只认已验证结果
- 外部效果恰好一次：重启按原键查证；未知效果冻结转人工（H4），不盲目重试
- 审计独立：交叉审计只读边界强制；判定 `X≠Y 记 PARTIAL，X 或 Y=0 记 UNDETERMINED`

---

*需求基线 V3.0　·　启动包 V3.1　·　本 README：2026-12-25 全面改版（原「开发启动包」版本已退役，其 M0 时代操作指引由本文 §3–§4 取代）*
