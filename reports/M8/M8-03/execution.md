# M8-03 执行报告 — 需求起草与跨 Harness 独立评审

**任务**: M8-03（backlog docs/10a #M8-03）；评审 §四「生产与评审」＋backlog 验收
**执行**: 2026-12-23T01:1xZ ～ 01:2xZ（UTC）
**角色**: SPEC＋契约＋裁决 = OpenCode 统筹；实现 = KimiCode（thread `mcp:3640ed60-69da-46cb-9a7c-495e7720efd3`，两轮）

## 1. 交付摘要（集成提交 dea04e8，新包 @asef/drafting）

| 模块 | 交付 |
|---|---|
| `src/draft.ts` | 起草提取：claims＋acs 每条 AC 可回查已登记 claim（AC_WITHOUT_CLAIM／UNKNOWN_CLAIM_REF）——**原型未被采纳不形成强制测试**由此结构保证；contractDigest（草稿内容 sha256） |
| `src/review.ts` | 独立评审：SELF_REVIEW（同 Harness 拒）＋UNAUTHORIZED_REVIEWER（无权答复无效）＋FINDING_DRAFT_MISMATCH（发现绑定草稿摘要）；reviewDigest 确定性输出 |
| `src/freeze.ts` | 冻结门（按序）：NO_REVIEW → FINDING_DRAFT_MISMATCH → **REVIEW_DIGEST_MISMATCH** → CONFLICT_UNRESOLVED / AMBIGUITY_UNRESOLVED（H1 门：未决不冻结）→ UNAUTHORIZED_SIGNATORY（role=signer 且在授权集）；产出 TaskContract v2 形（snake 字段＋逐条 given/when/then＋source_claims＋已决议发现） |

## 2. 先红后绿

| 阶段 | 结果 |
|---|---|
| 沙箱 m803 基线 | 契约套件加载失败（src 缺失＝红） |
| 首轮交付 | 13/13＋tsc 0（缺绑定——见 §3.2） |
| 统筹修订契约＋追加轮 | **14/14 全绿**（新增 REVIEW_DIGEST_MISMATCH 用例）＋tsc 0 |
| 主仓集成 | **551 passed＋3 skip 零回归**（537→551＝+14） |
| 类型检查 | drafting 包 tsc 0 错 |

## 3. 协作与裁决记录

1. **Kimi 指出 freeze 未绑定评审（采纳，追加轮补绑定）**：原 API 可在评审从未发生时伪造
   findings＋resolutions 冻结——违背「B 独立找反例」的本意。第 6 参 reviewDigest（reviewDraft
   产出）入 freeze，重算比对，失配 → REVIEW_DIGEST_MISMATCH。M8-04/05 的计划与测试生成将以此
   摘要为冻结凭据。
2. **Kimi 指出歧义用例摘要陈旧**（统筹测试缺陷第 8 例）：扩展 F-3 后沿用旧摘要会先触发
   REVIEW_DIGEST_MISMATCH 而非 AMBIGUITY_UNRESOLVED——按门序统筹重算扩展集摘要。
3. **签署授权措辞不精**（SPEC「role ∉ authorizedRoles」与测试意图矛盾）：Kimi 按「须 role=signer
   且在授权集」实现并通过测试——统筹确认此为正确语义（reviewer 可评审不可签署），记为 SPEC
   措辞缺陷（第 9 例性质）。
4. SPEC 计数笔误（14 例实为 13 例）——修正。

## 4. 边界

- 真实 LLM 提取与双 Harness 实评随 M8-06 集成验收（本任务交付结构层：提取/评审/冻结契约）
- ledger DecisionRecord 绑定（H1 决定版本化）随集成 E2E；本任务授权门为声明式角色校验

---

## 补记（2026-12-26 UTC 2026-12-25T16:11:12.986Z）：freeze 输出升级为完整 TaskContract v2（DEV-026，旧函数保持兼容）

- **缺口**：旧 `freezeDraft`（上文）产出的 `FrozenContract` 为 `asef.task/v2` 名义 schema_version 但仅含子集字段（`contract_id`/`contract_digest`/`ac_id`），缺 17 个 v2 必填字段中的 14 个，且 AC 键名非 v2 的 `id`。M8-06 归档冻结件亦属该历史形态（归档证据不改写）。
- **修复（M8-GAP-FREEZE，KimiCode 线程 `mcp:a2dc24b5…`）**：新建 `packages/drafting/src/freeze-v2.ts` 导出 `freezeTaskContractV2`（旧 `freeze.ts` 一行未改，`m803` 14 例原样全绿）：
  - 先原序执行 `freezeDraft` 全部门（NO_REVIEW/FINDING_DRAFT_MISMATCH/REVIEW_DIGEST_MISMATCH/CONFLICT/AMBIGUITY_UNRESOLVED/UNAUTHORIZED_SIGNATORY）；
  - 再执行 AC claim 追溯（AC_WITHOUT_CLAIM/UNKNOWN_CLAIM_REF）、v2 字段格式（INVALID_V2_FIELD）与每 AC 检查非空（CHECKS_REQUIRED）；
  - 显式挑选 schema 允许键（根与 AC 均满足 `additionalProperties: false`），以 JCS canonical JSON 计算 `contract_hash`；评审摘要/旧冻结摘要/决议存于 `trace` 伴随返回。
- **验证**：新契约测试 7/7，其中直接调用 `packages/contracts` 真 Ajv `validateTaskContract` 与真 `verifyContractHash` 均返回通过；drafting 包 35 例全绿；drafting tsc 0。后续正式 v2 冻结统一使用 `freezeTaskContractV2`（或 I02 `compileToTaskV2`）；旧 `freezeDraft` 仅作历史兼容保留。
