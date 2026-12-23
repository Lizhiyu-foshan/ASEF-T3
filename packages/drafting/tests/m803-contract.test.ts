// M8-03 契约测试（统筹执笔 2026-12-23，backlog #M8-03＋评审 §四/§5.1）——实现方不得修改。
// 语义来源：评审 §四「生产与评审」行（"起草角色生成带出处的 AC。另一 Harness 只读复核原文、
// 冲突、反例和可测性"）＋backlog 验收（A 提取证据和 AC，B 独立找反例；每条 AC 可回查原句；
// 冲突未决不冻结；原型未被采纳不形成强制测试；无权人员的答复无效）。
import { describe, it, expect } from "vitest";
import { extractDraft } from "../src/draft";
import { reviewDraft } from "../src/review";
import { freezeDraft } from "../src/freeze";

const AT = "2026-12-23T00:00:00Z";
const digest = "sha256:" + "a".repeat(64);

function draftInput(over: Partial<Parameters<typeof extractDraft>[0]> = {}) {
  return {
    projectId: "proj-1",
    authorHarness: "kimi-code",
    claims: [
      { claimId: "C-1", sourceRefs: ["REQUIREMENT_DOC:docs:req#§1"], statement: "单击登录只发一次请求" },
      { claimId: "C-2", sourceRefs: ["BUG:tracker:bug-9#repro"], statement: "双击导致重复提交" },
    ],
    acs: [
      { acId: "AC-B1", given: "有效账号", when: "单击登录", then: "3 秒内成功页且仅一次请求", sourceClaimIds: ["C-1"] },
      { acId: "AC-B2", given: "双击登录", when: "请求在途", then: "不重复提交", sourceClaimIds: ["C-2"] },
    ],
    at: AT,
    ...over,
  };
}

const authorizedRoles = ["drafter", "reviewer", "signer"];

describe("提取：每条 AC 可回查原句", () => {
  it("合法草稿：AC 全部带 claim 引用 → ok；产出含作者 Harness 与逐条出处", () => {
    const r = extractDraft(draftInput());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.draft.authorHarness).toBe("kimi-code");
      expect(r.draft.acs.every((a) => a.sourceClaimIds.length > 0)).toBe(true);
      expect(r.draft.contractDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });

  it("AC 无 claim 引用 → AC_WITHOUT_CLAIM（原型未被采纳不形成强制测试：未登记来源的 AC 拒绝）", () => {
    const r = extractDraft(draftInput({
      acs: [{ acId: "AC-X", given: "原型视觉", when: "查看原型", then: "有等待提示", sourceClaimIds: [] }],
    }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("AC_WITHOUT_CLAIM");
  });

  it("AC 引用未登记的 claim → UNKNOWN_CLAIM_REF（同原型未采纳语义）", () => {
    const r = extractDraft(draftInput({
      acs: [{ acId: "AC-Y", given: "g", when: "w", then: "t", sourceClaimIds: ["C-GHOST"] }],
    }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("UNKNOWN_CLAIM_REF");
  });

  it("零 claims → EMPTY_CLAIMS", () => {
    const r = extractDraft(draftInput({ claims: [], acs: [] }));
    expect(r.ok).toBe(false);
  });
});

describe("评审：跨 Harness 独立＋授权", () => {
  function findings(draftDigest: string) {
    return [
      { findingId: "F-1", draftDigest, reviewerHarness: "opencode", kind: "COUNTEREXAMPLE" as const, targetRef: "AC-B1", statement: "弱网 5 秒超时构成反例", at: AT },
      { findingId: "F-2", draftDigest, reviewerHarness: "opencode", kind: "CONFLICT" as const, targetRef: "C-1", statement: "与 BUG 渠道诉求冲突：防连点是否接受 5 秒", at: AT },
    ];
  }

  it("同 Harness 自审 → SELF_REVIEW 拒绝（独立复核非签署权）", () => {
    const d = extractDraft(draftInput()) as { ok: true; draft: Parameters<typeof reviewDraft>[0] };
    const r = reviewDraft(d.draft, findings(d.draft.contractDigest), { harness: "kimi-code", role: "reviewer" }, authorizedRoles);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("SELF_REVIEW");
  });

  it("无权角色 → UNAUTHORIZED_REVIEWER（无权人员的答复无效）", () => {
    const d = extractDraft(draftInput()) as { ok: true; draft: Parameters<typeof reviewDraft>[0] };
    const r = reviewDraft(d.draft, findings(d.draft.contractDigest), { harness: "opencode", role: "intern" }, authorizedRoles);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("UNAUTHORIZED_REVIEWER");
  });

  it("独立且授权的评审 → ok 并产出 reviewDigest", () => {
    const d = extractDraft(draftInput()) as { ok: true; draft: Parameters<typeof reviewDraft>[0] };
    const r = reviewDraft(d.draft, findings(d.draft.contractDigest), { harness: "opencode", role: "reviewer" }, authorizedRoles);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.reviewDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("发现绑定他稿 → FINDING_DRAFT_MISMATCH", () => {
    const d = extractDraft(draftInput()) as { ok: true; draft: Parameters<typeof reviewDraft>[0] };
    const r = reviewDraft(d.draft, findings("sha256:" + "b".repeat(64)), { harness: "opencode", role: "reviewer" }, authorizedRoles);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("FINDING_DRAFT_MISMATCH");
  });
});

describe("冻结：冲突未决不冻结；无权签署无效", () => {
  function frozenInput() {
    const d = extractDraft(draftInput()) as { ok: true; draft: Parameters<typeof reviewDraft>[0] };
    const fs_ = [
      { findingId: "F-1", draftDigest: d.draft.contractDigest, reviewerHarness: "opencode", kind: "COUNTEREXAMPLE" as const, targetRef: "AC-B1", statement: "弱网反例", at: AT },
      { findingId: "F-2", draftDigest: d.draft.contractDigest, reviewerHarness: "opencode", kind: "CONFLICT" as const, targetRef: "C-1", statement: "时限冲突", at: AT },
    ];
    const review = reviewDraft(d.draft, fs_, { harness: "opencode", role: "reviewer" }, authorizedRoles) as { ok: true; reviewDigest: string };
    return { draft: d.draft, findings: fs_, reviewDigest: review.reviewDigest };
  }

  it("冲突 H1_OPEN → 不冻结（CONFLICT_UNRESOLVED）", () => {
    const { draft, findings, reviewDigest } = frozenInput();
    const r = freezeDraft(draft, findings, [
      { findingId: "F-1", resolution: "ACCEPTED", decidedBy: "user", at: AT },
      { findingId: "F-2", resolution: "H1_OPEN", decidedBy: "user", at: AT },
    ], { harness: "opencode", role: "signer" }, authorizedRoles, reviewDigest);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CONFLICT_UNRESOLVED");
  });

  it("全部分析决议后冻结成功：TaskContract v2 形（snake 字段）＋含逐条 given/when/then＋出处与评审摘要", () => {
    const { draft, findings, reviewDigest } = frozenInput();
    const r = freezeDraft(draft, findings, [
      { findingId: "F-1", resolution: "ACCEPTED", decidedBy: "user", at: AT, note: "超时阈值另立 AC" },
      { findingId: "F-2", resolution: "ACCEPTED", decidedBy: "user", at: AT, note: "维持 3 秒，冲突记录归档" },
    ], { harness: "opencode", role: "signer" }, authorizedRoles, reviewDigest);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.frozenContract.schema_version).toBe("asef.task/v2");
    expect(r.frozenContract.contract_digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(r.frozenContract.review_digest).toBe(reviewDigest);
    expect(r.frozenContract.acceptance_criteria).toHaveLength(2);
    expect(r.frozenContract.acceptance_criteria[0]).toMatchObject({
      ac_id: "AC-B1", given: "有效账号", when: "单击登录", source_claims: ["C-1"],
    });
  });

  it("无权签署人 → UNAUTHORIZED_SIGNATORY", () => {
    const { draft, findings, reviewDigest } = frozenInput();
    const r = freezeDraft(draft, findings, [
      { findingId: "F-1", resolution: "ACCEPTED", decidedBy: "user", at: AT },
      { findingId: "F-2", resolution: "ACCEPTED", decidedBy: "user", at: AT },
    ], { harness: "kimi-code", role: "reviewer" }, authorizedRoles, reviewDigest);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("UNAUTHORIZED_SIGNATORY");
  });

  it("reviewDigest 与草稿＋发现不匹配 → REVIEW_DIGEST_MISMATCH（评审绑定：证明评审确实发生于该稿该发现集，M8-03 裁决采纳 Kimi 指出的绑定缺口）", () => {
    const { draft, findings } = frozenInput();
    const r = freezeDraft(draft, findings, [
      { findingId: "F-1", resolution: "ACCEPTED", decidedBy: "user", at: AT },
      { findingId: "F-2", resolution: "ACCEPTED", decidedBy: "user", at: AT },
    ], { harness: "opencode", role: "signer" }, authorizedRoles, "sha256:" + "e".repeat(64));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("REVIEW_DIGEST_MISMATCH");
  });

  it("未经评审的草稿不可冻结（NO_REVIEW）", () => {
    const d = extractDraft(draftInput()) as { ok: true; draft: Parameters<typeof freezeDraft>[0] };
    const r = freezeDraft(d.draft, [], [], { harness: "opencode", role: "signer" }, authorizedRoles, "sha256:" + "a".repeat(64));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("NO_REVIEW");
  });

  it("歧义未决 → AMBIGUITY_UNRESOLVED（M8-03 裁决：Kimi 指出统筹原稿沿用 F-1/F-2 摘要会先触发 REVIEW_DIGEST_MISMATCH——扩展发现集须重算评审摘要）", () => {
    const { draft, reviewDigest: _unused } = frozenInput();
    const extended = [
      { findingId: "F-1", draftDigest: draft.contractDigest, reviewerHarness: "opencode", kind: "COUNTEREXAMPLE" as const, targetRef: "AC-B1", statement: "弱网反例", at: AT },
      { findingId: "F-2", draftDigest: draft.contractDigest, reviewerHarness: "opencode", kind: "CONFLICT" as const, targetRef: "C-1", statement: "时限冲突", at: AT },
      { findingId: "F-3", draftDigest: draft.contractDigest, reviewerHarness: "opencode", kind: "AMBIGUITY" as const, targetRef: "C-2", statement: "双击间隔未定义", at: AT },
    ];
    const review = reviewDraft(draft, extended, { harness: "opencode", role: "reviewer" }, authorizedRoles) as { ok: true; reviewDigest: string };
    const r = freezeDraft(draft, extended, [
      { findingId: "F-1", resolution: "ACCEPTED", decidedBy: "user", at: AT },
      { findingId: "F-2", resolution: "ACCEPTED", decidedBy: "user", at: AT },
      { findingId: "F-3", resolution: "H1_OPEN", decidedBy: "user", at: AT },
    ], { harness: "opencode", role: "signer" }, authorizedRoles, review.reviewDigest);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("AMBIGUITY_UNRESOLVED");
  });
});
