M8-06 执行记录 —— 同一效果键双案例验证（重跑＝同键新宿主 Run——AUD-01 更正措辞）（登录案例＋仅 PRD 全新任务；阶段级 E2E；宿主 Run ID 见 evidence/run-ids.json——AUD-01 更正 2026-12-23）

**任务**: M8-06（backlog docs/10a #M8-06）；**E2E RESULT: PASS（15 阶段全 OK——S1 1＋S2–S6 14；AUD-01 更正 2026-12-23）**
**执行**: 2026-12-23T02:3xZ ～ 02:4xZ（UTC）
**编排**: 统筹对话（M4-05/M6-02 先例）；驱动 `scripts/e2e-m8.mts`（S1）＋`scripts/e2e-m8b.mts`（S2–S6）
**授权**: 本地隔离段按 DEV-019 自动推进；外部写入（T3-ASEF 仅开 PR＋GitHub Issues 回写）经 **DEV-023** 预授权

## 1. 双案例

| 案例 | 来源 | 冻结契约 | 流水线 | 外部通道 |
|---|---|---|---|---|
| caseA-login（登录案例，六源形态） | PRD(已批准)＋纪要＋BUG＋LOG → 4 信封 | LOGIN-REQ-1 → TaskContract v2（contract_digest sha256） | T3 工作流 asef-export v1，5 步，completed | GitHub Issues 工单回写（**Issue #6**） |
| caseB-resetpwd（仅 PRD 全新任务） | 单源 PRD → 1 信封 | PWD-REQ-1 → TaskContract v2 | 同一工作流定义（同效果键新宿主 Run——Run ID 见 evidence/run-ids.json），completed | 分支推送＋**仅开 PR（PR #7，OPEN 未合并）** |

## 2. 全链阶段（15 项全 OK，含 S1（AUD-01 更正 2026-12-24））

| 阶段 | 验证 |
|---|---|
| S1-intake | 5 信封 ACCEPTED；PRD 重投 3 次＝DUPLICATE×3（恰一次）；R04 条款保留（LOGIN-REQ-1/PWD-REQ-1）；游标推进持久 |
| S2-legA-kimi-draft | 真实 KimiCode 腿：从条款提取 claims/ACs（结构契约内） |
| S2-extract | 统筹模块 extractDraft 受理真实腿产物 |
| S2-legB-opencode-review | 真实 OpenCode 腿：独立反例/缺口（opencode/glm-5.3-flash） |
| S2-freeze | 冻结门全过：评审摘要绑定＋签署授权（两案例 TaskContract v2 落盘） |
| S3-caseA/caseB | 实施计划（无环/写域门）＋受保护测试生成（verifyProtection）＋基线快照 |
| S4-run ×2 | **T3 工作流 asef-export v1 同键新宿主 Run 实跑**：completed＋5 步＋制品落盘（重跑经效果账原键查证恰一次）——AUD-01 更正措辞 |
| S4-rerun ×2 | 同键重跑：效果账 EXECUTED→导出文件不变（**外部效果恰一次**） |
| S5-issue / S5-push / S5-pr | Issue #6 回写 ✓；分支推送 ✓；PR #7 仅开 ✓ |
| S6-offline | 事件索引＋离线包（reports/M8/M8-06/offline/） |

## 3. 过程修复（统筹自查，非 Kimi 缺陷轮）

1. E2E 夹具哈希双前缀（"sha256:"+digestOf 双重包装）——5 处修正
2. 信封 schema-clean 化：MINUTES/BUG/LOG 的非 v2 传输字段（topic_tag/directive/fingerprint/repro_ref）
   移出信封（v2 additionalProperties:false）；MINUTES document 缺快照必填——改顶层 excerpt
3. Leg B OpenCode 模型显式化（opencode/glm-5.3-flash——默认模型解析失败）
4. **第 12 例统筹缺陷**：gh/git 经 shell:true 裸拼接，多词 title/body 被 cmd 拆坏——改直连 spawn
   （args 原样传递；t3.cmd/npx.cmd 保留 cmd-shim shell）

## 4. 证据

- `reports/M8/M8-06/evidence/`：stage-results.json（S1）、stage-results-b.json（S2–S6 全明细）、
  leg-a-draft-raw.txt／leg-b-review-raw.txt（真实腿原始答复）、frozen-caseA-login.json／
  frozen-caseB-resetpwd.json（TaskContract v2）、external-writes.json（DEV-023＋URL）、
  event-index.json（全链索引）、m86-effects.db（效果账：wf_effects/wf_outbox 表）
- 远端：T3-ASEF **PR #7**（OPEN）＋**Issue #6**（OPEN）；分支 m8-06/export-case-b
- 离线包：reports/M8/M8-06/offline/

## 5. 边界

- PR #7 保持 OPEN 不合并（backlog「最多到 PR」）；真实浏览器级 E2E（375px DOM 断言）未在本轮
  ——EXPORT_ONLY 制品为结构化导出＋证据包，浏览器验证随 M9-01
- 测试生成为确定性规则；真实 LLM 生成评估随后续
