# M8-02 执行报告 — 持久接入六类来源并统一字段（关 R04）

**任务**: M8-02（backlog docs/10a #M8-02）；评审 R04＋§6
**执行**: 2026-12-23T01:0xZ ～ 01:1xZ（UTC）
**角色**: SPEC＋契约＋裁决 = OpenCode 统筹；实现 = KimiCode（thread `mcp:303e06d5-e03e-47a1-9614-bc554f83c4b7`，kimi-code/k3.1-pro,thinking）

## 1. 交付摘要（集成提交 c002b04）

| 项 | 交付 |
|---|---|
| R04 · AC-60/67（根因修复） | v2 信封 `document.clause_id`（snake）与 merge 读取 `clauseId`（camel）断裂——ingest 入口经 `normalizeEnvelopeForIntake` 双形态化：transport（snake）供 schema 校验与内容指纹；stored（camel）供 merge 读取。`ingest → getCurrent → mergeSignals` 后 `requirementClauses[].clauseId` 完整保留（评审 R04 场景 'REQ-217'） |
| NormalizedClaim 映射器 | `normalize.ts`：六源（REQUIREMENT_DOC/MINUTES/LOG/BUG/CHAT/PROTOTYPE＋IM/REFERENCE_PROTOTYPE 别名）显式映射 clause/fingerprint/reproRef/topicTag/directive/linkRefs；`readAlias` 双键形（camel 优先 snake 回退）；对已规范化声明再映射幂等 |
| 来源游标 | `cursor.ts`：文件型 SQLite（createRequire 模式）；advance 只前进（REGRESSION 拒绝、同值幂等）；跨 close/reopen 持久；all() 读回 |
| 重投幂等 | 同键同内容 100 次 → 1 ACCEPTED＋99 DUPLICATE（精确计数断言）；指纹以规范化 transport 形态计算——同键形等价输入指纹一致 |

## 2. 先红后绿

| 阶段 | 结果 |
|---|---|
| 沙箱 m802 基线 | 既有 49 例全绿＋契约 7 例（src/normalize、src/cursor 缺失＝套件红） |
| KimiCode 交付＋统筹裁决修订后 | **56/56 全绿**＋tsc 0 |
| 主仓集成 | **537 passed＋3 skip 零回归**（530→537＝+7 契约例） |
| 评审用例 | **21/23**（R04 转绿；余红 R05/R06＝M8-04 范围） |
| 类型检查 | intake 包＋scripts tsc 0 错 |

## 3. 协作与裁决记录（Kimi 抓统筹测试缺陷第 7 例——归因核实成立）

1. **统筹误设每实例隔离**：我的契约测试假设每个 `createIntake()` 实例独立——实际 intake 自 M2-01
   起为进程级共享存储多门面设计（`sharedStore`，tests/intake.test.ts 的 sequential multi-facade 契约）。
   Kimi 上报跨测试键冲突且各测试独立运行通过——统筹核实 `sharedStore` 为**既有设计而非实现缺陷**，
   修订测试改用唯一投递/业务键。
2. **重投用例未验证真幂等**：统筹原稿逐次变 signal_id＝同键**异**文 → QUARANTINED（非 DUPLICATE），
   宽松断言掩盖了这一点。Kimi 指出后改为恒定 signal_id＋精确断言 99 DUPLICATE。
3. SPEC 计数笔误（8 例实为 7 例）——一并修正。

## 4. 边界

- 真实渠道适配器（IM/纪要/日志/GitHub Issue 推送等）随 M8-03+ 渠道层；本任务交付映射器＋游标＋R04 修复
- e2e-m4.mts 手工补字段（演练脚本）随 M8-06 重跑时移除——生产链路已不需要
- 六源真实接入证据沿 M4-05 口径（本机实例形态），云端后延

---

## 补记（2026-12-25 UTC 2026-12-25T16:11:12.986Z）：DEV-026 渠道与幂等剩余缺口关闭（不改写上文 2026-12-23 历史正文）

- **历史边界说明**：上文 §4「真实渠道适配器随 M8-03+ 渠道层」系 2026-12-23 当时记录，后续未同步——12-24 提交 `c7d173e`（M8-02r）已补 5 个文件适配器＋GitHub Issues 适配器与 `replaySixSources`。Codex 2026-12-25 M8 审计据此报告正文判 FAIL（原报告 `cross-audit-M8-20261225T150205.md` 保留不改）。
- **本轮真修（M8-GAP-INTAKE，KimiCode 线程 `mcp:63238b51…`）**：
  1. 修复实测确认的 `github-issues.ts` 轮询幂等 bug：原把 `nowUtc()` 写入 `occurred_at/received_at`，同一 Issue 二次轮询因同 `delivery_id` 不同信封被真实 `intake` 判 `QUARANTINED`；改用上游 `updatedAt`（`--json` 增取）作确定时间与毫秒数字 `source_revision`，缺时间戳用固定哨兵。`createGitHubIssuesAdapter` 重投 100% 幂等。
  2. 新增 `packages/intake/src/im-channel.ts`：IM 消息适配器（Bot 回声 `BOT_ECHO`、自激 `SELF_LOOP`、默认私聊 `PRIVATE_DM_EXCLUDED`、非法记录分流；`delivery_id` 身份含有效 `projectId` 保证跨项目同消息 ID 隔离不合并）；`classifyChannelEnvelope`（LOG/参考原型/DRAFT 纪要/非批准 PRD 不进提案；全部来源 `codeChangePermittedWithoutHumanGate=false`）；`computeChangeAttemptBudget`（AC-35 纯 LOG 输入 `maxAttempts=0`）。
- **验证**：新契约测试 7/7；intake 包旧测试 81 过 1 跳；intake tsc 0；全量 847 过 5 跳 EXIT=0；**LIVE 真实 GitHub**（`Lizhiyu-foshan/T3-Test`）连续 3 次 fetch ingest：2 ACCEPTED＋4 DUPLICATE＋0 QUARANTINED（`reports/Swarm/M8-gap-closure/live-github-idempotency.json`）。
