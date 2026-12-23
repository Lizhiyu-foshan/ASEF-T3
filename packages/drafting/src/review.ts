import { canonicalJson, sha256 } from "./draft";
import type { Draft } from "./draft";

export type FindingKind = "COUNTEREXAMPLE" | "CONFLICT" | "AMBIGUITY" | "GAP";

export interface Finding {
  findingId: string;
  draftDigest: string;
  reviewerHarness: string;
  kind: FindingKind;
  targetRef: string;
  statement: string;
  at: string;
}

export interface ReviewerIdentity {
  harness: string;
  role: string;
}

export type ReviewResult =
  | { ok: true; reviewDigest: string }
  | {
      ok: false;
      code:
        | "SELF_REVIEW"
        | "UNAUTHORIZED_REVIEWER"
        | "FINDING_DRAFT_MISMATCH"
        | "NO_FINDINGS";
    };

export function computeReviewDigest(
  draftDigest: string,
  findings: Finding[],
): string {
  return sha256(draftDigest + canonicalJson(findings));
}

export function reviewDraft(
  draft: Draft,
  findings: Finding[],
  identity: ReviewerIdentity,
  authorizedRoles: readonly string[],
): ReviewResult {
  if (identity.harness === draft.authorHarness) {
    return { ok: false, code: "SELF_REVIEW" };
  }
  if (!authorizedRoles.includes(identity.role)) {
    return { ok: false, code: "UNAUTHORIZED_REVIEWER" };
  }
  if (findings.some((finding) => finding.draftDigest !== draft.contractDigest)) {
    return { ok: false, code: "FINDING_DRAFT_MISMATCH" };
  }
  if (findings.length === 0) {
    return { ok: false, code: "NO_FINDINGS" };
  }

  return {
    ok: true,
    reviewDigest: computeReviewDigest(draft.contractDigest, findings),
  };
}
