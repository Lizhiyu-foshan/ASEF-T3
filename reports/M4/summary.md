<!-- AUD-01 更正二（2026-12-23，统筹对话）：本文件历史内容保留原样。涉及：staging-data/artifacts 目录已跟踪入库（116b64a，git ls-files 在案）且本地存在，内含 PR #4 制品且 SHA-256 与报告摘要一致（Codex 复核）——部署证据部分在案。
详见 reports/M4/AUD01-addendum.md（Git 留痕）。 -->

<!-- AUD-01 更正（2026-12-23，统筹对话）：本文件历史内容保留原样；其中涉及的下述声明已经
统筹回溯更正——详见 reports/M4/AUD01-addendum.md（原始声明与更正对照均在案，Git 留痕）。
涉及：Stage 2 计数与部署证据引用（同上）；「完整阶段证据」声明降级为「部分保留＋差异已披露」 -->

# M4 阶段汇总（交付与外部交付集成）

- 阶段范围：M4-01～05（docs/03）；授权：DEV-019 自动推进（M3 验收后）＋DEV-020 真实仓库＋DEV-021 本机 staging＋DEV-022 环境口径与 ENV-01
- 验收对象：HEAD（见交接卡；其后仅账本与审计报告）＋本报告
- 全量测试：**391 passed ＋ 3 skipped**（packages 342 ＋ scripts/tests 49，含 live 门控跳过）；scripts tsc（15 包配置＋scripts）0 错

## 1. 任务与交付物

| 任务 | 状态 | 交付物 | 测试 | AC |
|---|---|---|---|---|
| M4-01 PR_ONLY 交付策略 | DONE（模块层＋真实仓库接入） | `@asef/prpolicy`（`packages/prpolicy`） | 18 例 | AC-44/45/46（2026-12-25 更正：原误写 AC-27/66/69，据提交 `0ccc4eb` 标题及 `M4-01/execution.md` §4 核准，与 05 账本一致） |
| M4-02 受控合并事务 | DONE（模块层） | `@asef/mergectl`（`packages/mergectl`） | 16 例 | AC-45/46/47 |
| M4-03 预发布登记簿 | DONE（模块层＋实际环境演练） | `@asef/staging`＋`scripts/staging-service.mts`（DEV-021-A 本机 staging，:4773） | 13＋12 例 | AC-41/42（AC-48 随 M4-05） |
| M4-04 观察与工单 | DONE（模块级） | `@asef/observe` | 20 例 | AC-14/38/55/56 |
| M4-05 ch.10 真实 STAGING 全链 | DONE | `scripts/e2e-m4.mts`（三段驱动）＋真实仓库交付（PR #4／Issue #2） | STAGE 1：9/9；STAGE 2：10 执行／7 留证（3 项未录——AUD-01 更正 2026-12-23，原声明按当时全绿口径，证据 JSON 仅含 7 项）；STAGE 3：10/10 | AC-48/55/57 |
| ENV-01（DEV-022 新增，M4 后） | TODO | 一键部署环境配置＋部署指引（含云端迁移要点） | — | 用户加项，非 docs/03 基线 |

集成卫生：prpolicy/mergectl 补齐 package.json＋tsconfig.json（494eecb）；全部 15 包 tsconfig＋scripts typecheck 0 错。

## 2. 真实环境证据（DEV-022 本机口径；真实仓库 Lizhiyu-foshan/T3-ASEF）

- **PR_ONLY**：真实 PR #3/#4 全流程；平台自批准两次真实被拒（负向证据）；PR_ONLY 下直接 push 被策略拒绝
- **受控合并**：PR #4 门禁强制（MERGE_ALLOWED 才合并）→ merge `23ee37fc`
- **可信构建**：Contents API 直读合并提交 → 摘要 **D=sha256:674f469a1…**（确定性 D==D′；recordBuild 绑定真实 merge SHA）
- **预发布**：本机 staging（DEV-021-A）登记/部署/双重精确读回＝D；规则签署 RULE ACCEPTED → releaseReady=true
- **受控点击**：120 次有效点击＝120 请求（缺失 0，基线 4.5%→0%）；并发连点仅 +1；过期账号 20/20 显式提示
- **工单回写**：真实 gh 评论于 **Issue #2**；回执丢失→UNKNOWN→读回复核收尾；重启等价零重发；反馈开单 0
- **六渠道真实接入**（M2-08 顺延件）：IM（本机 HTTP 实例，重投三次去重）／MINUTES（真实文件）／LOG（真实 782 行日志，400/382/18 症状基线）／BUG（真实 Issue）／REQUIREMENT_DOC（真实解析）／REFERENCE_PROTOTYPE（真实 URL＋零外访）
- **零生产动作**：deployments=0／releases=0（GitHub API 对账）；**零手操**：H1 未触发／H2=DEV-022／H3=RULE 签署，门外人工动作 0（AC-57）

## 3. 链上事故（如实记录，均已补救）

1. **PR #3 门禁绕过**：初版驱动评了门未执行门，CI 未完成即合并（integration 红：`node --test test/` 目录形式 runner 亦败）。补救：ci 改显式路径＋驱动门禁强制（BLOCKED 不合并）＋PR #4 干净交付。门禁绕过由链本身暴露（prpolicy BLOCKED 与真实合并状态冲突）。
2. **工单重发竞态**：演练仓磁盘 store 异步写未等待→同键评论重发一次（Issue #2 留存 2 条，不删）。根因＝演练仓违背 observe 同步 store 契约，非模块缺陷；修复＝writeFileSync。
3. **Kimi 通道**：K3.1 Pro 平台强制 thinking——委派模型 id 须带 `,thinking` 后缀（已入 T3 fallback；config 备份留存）。
4. **传输适配**：github.com DNS 污染（TCP 全断）→git 原生 push/fetch 挂起，分支同步/提交/合并/构建读全走 gh REST/GraphQL（api.github.com 可用）。恢复后可切回。

## 4. 决定与遗留

- 决定：DEV-020（真实仓库）／DEV-021（本机 staging 方案 A）／DEV-022（本机口径＋ENV-01 加项）。
- 遗留：**ENV-01**（一键部署配置＋指引，M4 后第一项）；真实云端 STAGING 与厂商渠道接入随 M5；`.cache\.local\state\co.anomaly.opencode` 等兄弟目录经用户确认**保持 C 盘原位不迁移**（B-05 排查：桌面应用 12-17 21:08 自更新换包 ai.opencode.desktop→co.anomaly.opencode，"项目丢失"为换包新 profile 效应，**零数据丢失**，用户已确认找回）。
- STAGING_DONE 复核条件：四源证据 ✓／真实双 Harness ✓／业务验收（RULE）✓／观察与工单回写 ✓／门外手工 0 ✓／零生产动作 ✓。

## 5. 证据索引

- 任务记录：`reports/M4/M4-01..M4-05/execution.md`
- 链证据：`reports/M4/M4-05/evidence/stage1-intake.json`／`stage2-delivery.json`／`stage3-acceptance.json`／`ticket-store.json`／`M4-05/staging-data/`（含 PR #4 制品，SHA-256 与部署摘要一致——Codex 复核；116b64a 入库跟踪，非未跟踪——AUD-01 更正 2026-12-23）
- 真实仓库：PR #3/#4、Issue #2（github.com/Lizhiyu-foshan/T3-ASEF）
- 账本：docs/05 §3（M4 各行）＋§5.2（DEV-020/021/022）
