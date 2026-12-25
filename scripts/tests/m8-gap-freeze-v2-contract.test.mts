// M8-GAP-FREEZE 契约测试（统筹执笔 2026-12-25，M8-03 冻结对齐 TaskContract v2）——实现方不得修改。
// 直接调用 packages/contracts 的真实 Ajv validateTaskContract 与 RFC8785 verifyContractHash 验证，杜绝自造格式。
import { describe, it, expect } from "vitest";
import { extractDraft, type Draft } from "../../packages/drafting/src/draft";
import { reviewDraft, computeReviewDigest, type Finding } from "../../packages/drafting/src/review";
import { freezeDraft, type Resolution } from "../../packages/drafting/src/freeze";
import {
  freezeTaskContractV2, type FreezeV2Context, type FreezeV2Input,
} from "../../packages/drafting/src/freeze-v2";
import { validateTaskContract } from "../../packages/contracts/src/validate";
import { verifyContractHash } from "../../packages/contracts/src/digest";

const AT = "2026-12-25T15:00:00Z";

function setup() {
  const dr = extractDraft({
    projectId: "repair-demo",
    authorHarness: "kimi-code",
    at: AT,
    claims: [
      { claimId: "c1", sourceRefs: ["src-1"], statement: "重置链接有效期改为 10 分钟" },
      { claimId: "c2", sourceRefs: ["src-1"], statement: "保持一次性兑换" },
    ],
    acs: [
      { acId: "AC-1", given: "令牌在 t0 签发", when: "t0+599999ms 兑换", then: "成功", sourceClaimIds: ["c1"] },
      { acId: "AC-2", given: "令牌已使用", when: "再次兑换", then: "拒绝", sourceClaimIds: ["c2"] },
    ],
  });
  if (!dr.ok) throw new Error("extractDraft failed");
  const draft = dr.draft;
  const findings: Finding[] = [
    { findingId: "f1", draftDigest: draft.contractDigest, reviewerHarness: "opencode-b", kind: "COUNTEREXAMPLE", targetRef: "AC-1", statement: "恰 600000ms 是否失效需明确", at: AT },
  ];
  const rv = reviewDraft(draft, findings, { harness: "opencode-b", role: "reviewer" }, ["reviewer", "signer"]);
  if (!rv.ok) throw new Error("reviewDraft failed");
  const reviewDigest = rv.reviewDigest;
  const resolutions: Resolution[] = [{ findingId: "f1", resolution: "ACCEPTED", decidedBy: "user:owner", at: AT, note: "按 >= 600000 到期失效" }];

  const v2: FreezeV2Context = {
    task_id: "task-a2-10min",
    revision: 2,
    proposal_ref: "prop-a2@3",
    owner_ref: "user:owner",
    objective: "将重置链接有效期从 15 分钟改为 10 分钟并保持一次性",
    non_goals: ["不改登录 API", "不加依赖"],
    repository: { id: "repair-demo", base_ref: "main", base_sha: "f000647a630041c87fe4f0f93c5bca9b8ddc2e9b" },
    scope: { read_paths: ["src/**", "test/**"], write_paths: ["src/server.js"], network: "none", tools: ["edit", "runLocal"], data_class: "internal" },
    routing: { allowed_harnesses: ["acpRegistry_kimicode"] },
    risk: { ceiling: "L1", policy_ref: "rule:asef-policy-v1" },
    budget: { attempts: 3, handoffs: 2, fixes: 2, active_minutes: 45, cost_usd_cents: 500 },
    acceptance_mode: "RULE",
    delivery: { target: "EXPORT_ONLY", gateway_actions: ["export"] },
    checksByAcId: { "AC-1": ["a2-protected"], "AC-2": ["a2-protected"] },
  };

  const input: FreezeV2Input = {
    draft, findings, resolutions,
    signatory: { harness: "opencode-b", role: "signer" },
    authorizedRoles: ["reviewer", "signer"],
    reviewDigest,
    v2,
  };
  return { input, draft, findings, resolutions, reviewDigest };
}

describe("freezeTaskContractV2：M8-03 冻结门 + 完整 TaskContract v2 Schema/自哈希", () => {
  it("1. 输出通过真实 Ajv validateTaskContract 与真实 RFC8785 verifyContractHash", () => {
    const { input, reviewDigest } = setup();
    const r = freezeTaskContractV2(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const v = validateTaskContract(r.contract);
    expect(v.ok, "Ajv errors: " + v.errors.join(" | ")).toBe(true);
    expect(verifyContractHash(r.contract)).toBe(true);
    expect(r.contract["project_id"]).toBe("repair-demo");
    expect(r.trace.reviewDigest).toBe(reviewDigest);
    expect(r.trace.draftDigest).toBe(input.draft.contractDigest);
  });

  it("2. AC 映射 v2 字段（id/claim_refs/checks/stage/judge）且零 v1 私有额外键；stage/judge 可覆盖；delivery 透传", () => {
    const { input } = setup();
    input.v2.stageByAcId = { "AC-1": "CANDIDATE", "AC-2": "STAGING" };
    input.v2.judgeByAcId = { "AC-1": "RULE", "AC-2": "HUMAN" };
    input.v2.delivery = { target: "STAGING", gateway_actions: ["deploy_staging"], environment_ref: "local-stg" };
    const r = freezeTaskContractV2(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const acs = r.contract["acceptance_criteria"] as Array<Record<string, unknown>>;
    expect(acs).toHaveLength(2);
    expect(acs[0]).toMatchObject({ id: "AC-1", given: "令牌在 t0 签发", checks: ["a2-protected"], stage: "CANDIDATE", judge: "RULE", claim_refs: ["c1"] });
    expect(acs[1]).toMatchObject({ id: "AC-2", stage: "STAGING", judge: "HUMAN" });
    for (const ac of acs) {
      expect(ac).not.toHaveProperty("ac_id");
      expect(ac).not.toHaveProperty("source_claims");
    }
    for (const bad of ["review_digest", "contract_digest", "contract_id", "findings_resolved"]) {
      expect(r.contract).not.toHaveProperty(bad);
    }
    expect((r.contract["delivery"] as Record<string, unknown>)["target"]).toBe("STAGING");
    expect((r.contract["delivery"] as Record<string, unknown>)["environment_ref"]).toBe("local-stg");
  });

  it("3. M8-03 全部既有冻结门按原优先级保留（NO_REVIEW/FINDING_DRAFT_MISMATCH/REVIEW_DIGEST_MISMATCH/CONFLICT_UNRESOLVED/UNAUTHORIZED_SIGNATORY）", () => {
    // NO_REVIEW
    const s1 = setup();
    s1.input.findings = [];
    expect(freezeTaskContractV2(s1.input)).toMatchObject({ ok: false, code: "NO_REVIEW" });

    // FINDING_DRAFT_MISMATCH（门在 reviewDigest 之前）
    const s2 = setup();
    s2.input.findings = [{ ...s2.input.findings[0]!, draftDigest: "sha256:other-draft" }];
    s2.input.reviewDigest = computeReviewDigest(s2.input.draft.contractDigest, s2.input.findings);
    expect(freezeTaskContractV2(s2.input)).toMatchObject({ ok: false, code: "FINDING_DRAFT_MISMATCH" });

    // REVIEW_DIGEST_MISMATCH
    const s3 = setup();
    s3.input.reviewDigest = "sha256:" + "0".repeat(64);
    expect(freezeTaskContractV2(s3.input)).toMatchObject({ ok: false, code: "REVIEW_DIGEST_MISMATCH" });

    // CONFLICT_UNRESOLVED（H1_OPEN）
    const s4 = setup();
    s4.input.findings = [{ ...s4.input.findings[0]!, kind: "CONFLICT" }];
    s4.input.reviewDigest = computeReviewDigest(s4.input.draft.contractDigest, s4.input.findings);
    s4.input.resolutions = [{ findingId: "f1", resolution: "H1_OPEN", decidedBy: "u", at: AT }];
    expect(freezeTaskContractV2(s4.input)).toMatchObject({ ok: false, code: "CONFLICT_UNRESOLVED" });

    // UNAUTHORIZED_SIGNATORY
    const s5 = setup();
    s5.input.signatory = { harness: "x", role: "reviewer" };
    expect(freezeTaskContractV2(s5.input)).toMatchObject({ ok: false, code: "UNAUTHORIZED_SIGNATORY" });
  });

  it("4. v2 必填字段格式不合法（proposal_ref/base_sha/revision/risk）一律 INVALID_V2_FIELD 且不出半成品", () => {
    const cases: Array<(v: FreezeV2Context) => void> = [
      (v) => { v.proposal_ref = "no-version-at-sign"; },
      (v) => { v.repository.base_sha = "abc123"; },
      (v) => { v.revision = 0; },
      (v) => { (v.risk as { ceiling: string }).ceiling = "L9"; },
      (v) => { v.scope.write_paths = []; },
    ];
    for (const mutate of cases) {
      const { input } = setup();
      mutate(input.v2);
      const r = freezeTaskContractV2(input);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("INVALID_V2_FIELD");
    }
  });

  it("5. 每条 AC 必须有非空 checks（checksByAcId 或 defaultChecks），否则 CHECKS_REQUIRED", () => {
    const s1 = setup();
    s1.input.v2.checksByAcId = { "AC-1": ["only-one"] }; // AC-2 无 checks
    s1.input.v2.defaultChecks = undefined;
    expect(freezeTaskContractV2(s1.input)).toMatchObject({ ok: false, code: "CHECKS_REQUIRED" });

    const s2 = setup();
    s2.input.v2.checksByAcId = { "AC-1": ["only-one"] };
    s2.input.v2.defaultChecks = ["default-suite"];
    const r = freezeTaskContractV2(s2.input);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect((r.contract["acceptance_criteria"] as Array<{ checks: string[] }>)[1]!.checks).toEqual(["default-suite"]);
      expect(validateTaskContract(r.contract).ok).toBe(true);
    }
  });

  it("6. AC 来源追溯硬门：sourceClaimIds 为空 → AC_WITHOUT_CLAIM；引用未登记 claim → UNKNOWN_CLAIM_REF", () => {
    const s1 = setup();
    const badDraft1: Draft = { ...s1.draft, acs: [{ ...s1.draft.acs[0]!, sourceClaimIds: [] }] };
    s1.input.draft = badDraft1;
    s1.input.findings = s1.input.findings.map((f) => ({ ...f, draftDigest: badDraft1.contractDigest }));
    s1.input.reviewDigest = computeReviewDigest(badDraft1.contractDigest, s1.input.findings);
    expect(freezeTaskContractV2(s1.input)).toMatchObject({ ok: false, code: "AC_WITHOUT_CLAIM" });

    const s2 = setup();
    const badDraft2: Draft = { ...s2.draft, acs: [{ ...s2.draft.acs[0]!, sourceClaimIds: ["ghost-claim"] }] };
    s2.input.draft = badDraft2;
    s2.input.findings = s2.input.findings.map((f) => ({ ...f, draftDigest: badDraft2.contractDigest }));
    s2.input.reviewDigest = computeReviewDigest(badDraft2.contractDigest, s2.input.findings);
    expect(freezeTaskContractV2(s2.input)).toMatchObject({ ok: false, code: "UNKNOWN_CLAIM_REF" });
  });

  it("7. 与旧 freezeDraft 关系：旧函数保持原样（向后兼容），新函数 trace 记录旧冻结摘要且两者共享同一 reviewDigest", () => {
    const { input, draft, findings, resolutions, reviewDigest } = setup();
    const legacy = freezeDraft(draft, findings, resolutions, input.signatory, input.authorizedRoles, reviewDigest);
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    expect(legacy.frozenContract).toHaveProperty("contract_id"); // 旧格式保持原字段不动
    expect(legacy.frozenContract).not.toHaveProperty("contract_hash");

    const r = freezeTaskContractV2(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.trace.legacyContractDigest).toBe(legacy.frozenContract.contract_digest);
    expect(r.trace.findingsResolved.length).toBe(1);
  });
});
