import { canonicalJson, sha256 } from "./draft";
import type { Draft } from "./draft";
import { computeReviewDigest } from "./review";
import type { Finding } from "./review";

export type ResolutionValue = "ACCEPTED" | "REJECTED" | "H1_OPEN";

export interface Resolution {
  findingId: string;
  resolution: ResolutionValue;
  decidedBy: string;
  at: string;
  note?: string;
}

export interface Signatory {
  harness: string;
  role: string;
}

export interface ResolvedFinding {
  finding_id: string;
  resolution: ResolutionValue;
  decided_by: string;
  at: string;
  note?: string;
}

export interface FrozenContract {
  schema_version: "asef.task/v2";
  contract_id: string;
  contract_digest: string;
  review_digest: string;
  created_utc: string;
  acceptance_criteria: Array<{
    ac_id: string;
    given: string;
    when: string;
    then: string;
    source_claims: string[];
  }>;
  findings_resolved: ResolvedFinding[];
}

export type FreezeResult =
  | { ok: true; frozenContract: FrozenContract }
  | {
      ok: false;
      code:
        | "NO_REVIEW"
        | "REVIEW_DIGEST_MISMATCH"
        | "CONFLICT_UNRESOLVED"
        | "AMBIGUITY_UNRESOLVED"
        | "UNAUTHORIZED_SIGNATORY"
        | "FINDING_DRAFT_MISMATCH";
    };

export function freezeDraft(
  draft: Draft,
  findings: Finding[],
  resolutions: Resolution[],
  signatory: Signatory,
  authorizedRoles: readonly string[],
  reviewDigest: string,
): FreezeResult {
  if (findings.length === 0) {
    return { ok: false, code: "NO_REVIEW" };
  }
  if (findings.some((finding) => finding.draftDigest !== draft.contractDigest)) {
    return { ok: false, code: "FINDING_DRAFT_MISMATCH" };
  }
  const expectedReviewDigest = computeReviewDigest(draft.contractDigest, findings);
  if (reviewDigest !== expectedReviewDigest) {
    return { ok: false, code: "REVIEW_DIGEST_MISMATCH" };
  }

  const resolutionsByFinding = new Map(
    resolutions.map((resolution) => [resolution.findingId, resolution]),
  );
  for (const finding of findings) {
    const resolution = resolutionsByFinding.get(finding.findingId);
    const unresolved = resolution === undefined || resolution.resolution === "H1_OPEN";
    if (finding.kind === "CONFLICT" && unresolved) {
      return { ok: false, code: "CONFLICT_UNRESOLVED" };
    }
    if (finding.kind === "AMBIGUITY" && unresolved) {
      return { ok: false, code: "AMBIGUITY_UNRESOLVED" };
    }
  }

  if (signatory.role !== "signer" || !authorizedRoles.includes(signatory.role)) {
    return { ok: false, code: "UNAUTHORIZED_SIGNATORY" };
  }

  const findingsResolved = findings.flatMap((finding) => {
    const resolution = resolutionsByFinding.get(finding.findingId);
    if (resolution === undefined) return [];
    return [{
      finding_id: resolution.findingId,
      resolution: resolution.resolution,
      decided_by: resolution.decidedBy,
      at: resolution.at,
      ...(resolution.note === undefined ? {} : { note: resolution.note }),
    }];
  });
  const unsignedContract: Omit<FrozenContract, "contract_digest"> = {
    schema_version: "asef.task/v2",
    contract_id: draft.draftId,
    review_digest: reviewDigest,
    created_utc: draft.createdAtUtc,
    acceptance_criteria: draft.acs.map((ac) => ({
      ac_id: ac.acId,
      given: ac.given,
      when: ac.when,
      then: ac.then,
      source_claims: [...ac.sourceClaimIds],
    })),
    findings_resolved: findingsResolved,
  };
  const contractDigest = sha256(canonicalJson(unsignedContract));

  return {
    ok: true,
    frozenContract: { ...unsignedContract, contract_digest: contractDigest },
  };
}
