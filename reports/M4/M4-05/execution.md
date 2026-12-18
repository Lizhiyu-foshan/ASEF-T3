# M4-05 执行记录：ch.10 真实 STAGING 全链验证

- 任务：M4-05（前置 M4-04 DONE）；DEV-022 口径＝本机真实环境跑通全链（真实仓库 T3-ASEF＋本机真实实例）
- 完成条件：以真实仓库、四源、双 Harness 和独立读回证明门外零手操
- AC：AC-48（真实测试仓库窄授权运行 STAGING）、AC-55（评论回执丢失＋通知重启→恰一条）、AC-57（ch.10 正常路径整段回放，H 门外手工动作 0）
- 范围合成：M2-08 顺延的六渠道真实接入证据（DEV-011b；解除条件"用户提供六源实例"由 DEV-022 本机口径提供）
- 驱动：`scripts/e2e-m4.mts`（统筹对话亲做，e2e-m1 先例）——本驱动即链本身（AC-57 零手操口径）

## STAGE 1：六渠道真实接入＋归并（ch.10 步骤 1）——2026-12-18T00:02Z，9/9 PASS

| 渠道 | 真实实例（本机口径） | 实证 |
|---|---|---|
| IM | 本机真实 HTTP 服务（127.0.0.1:4901，真实网络 I/O） | 重投三次 ACCEPTED→DUPLICATE→DUPLICATE；有效版本保留 rev2 |
| MINUTES | 真实受控文档（instances/minutes/minutes-09.v3.md） | 重导入 ACCEPTED→DUPLICATE；决议入 excerpt（v2 规则：document 仅允许 REQUIREMENT_DOC） |
| LOG | 真实日志文件（782 行） | 滑窗聚合 60s：clicks=400/submits=382/**missing=18（4.5% 症状基线，未证明根因）**；信封 ACCEPTED |
| BUG | **真实 GitHub Issue T3-ASEF#2**（gh CLI） | lifecycle=open；信封 ACCEPTED；幂等复用（重跑不重开） |
| REQUIREMENT_DOC | 真实需求文档解析（docparse） | 4 条款全 accepted/unparsed=0；AC1 指标 3 秒（带指标须 GWT 验收结构）；两条业务 AC 信封 ACCEPTED |
| REFERENCE_PROTOTYPE | 真实本机 URL（可达性 HTTP=200 实证） | 登记＋脱敏（query/fragment 剥离）；模块结构性零外访 externalRequestCount=0 |

**归并（mergeSignals）**：1 提案／6 信封（IM,MINUTES,LOG,BUG,REQ-AC1,REQ-AC2）／requirementClauses=REQ-AC1+REQ-AC2（两业务 AC）／decisionClauses=1（非草稿——双击方案被否决即单决议，H1 不触发）／logWindows=1／bugRefs=1／h1Required=false。
**证据**：`evidence/stage1-intake.json`（receipts/基线/claims/提案全文＋逐项 PASS）。
**要点（首跑抓真缺陷，已修复）**：①v2 schema additionalProperties:false——ingest 信封必须 schema 净（bugRef/logWindow/clauseId 为 merge 侧富化）；②MINUTES 带即隔离；③docparse 带指标条款须 GWT（冒号语法）；④退出码竞态（libuv 断言）→connection:close＋exitCode 自然退出。

## STAGE 2：双 Harness 变更腿＋真实 PR/合并/构建/预发布（ch.10 步骤 3）——待做

计划：真实克隆 m4-repo/T3-ASEF（main@7def627）→ KimiCode 线程在分支产出变更（Harness A）→ OpenCode 线程只读核对＋接力补回归（Harness B，双 Harness 证据）→ 网关推分支＋gh 建真实 PR → CI 绿 → prpolicy 评估 → mergectl 受控合并（回执丢失→UNKNOWN→读回对账）→ 从实际 merge SHA 构建摘要 D（可信构建）→ staging 服务（:4773）部署＋精确读回 D。

## STAGE 3：验收签署＋观察回写＋AC-55 真实腿＋零手操对账（ch.10 步骤 4）——待做

计划：375px 正向＋桌面过期反向验收（CheckRunner 式规则签署，RULE 签署人）→ releaseReady → @asef/observe 通知（无新事实不发送）→ TicketBridge 经真实 gh 在 #2 仅评论"预发布已验证"＋证据链接（回执丢失演练＋重启等价＝恰一条）→ 反馈开单 0 → 生产部署次数 0 对账 → AC-57 零手操清单。

## 边界与说明

- "真实集成环境"＝DEV-022 本机口径；云端部署与一键部署配置＋指引（ENV-01）为 M4 后交付。
- AC-55 的"通知服务重启"在本机以进程级重启＋磁盘 store 等价演练（模块已证），真实云服务重启随 ENV-01/云端迁移。
