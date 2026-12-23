import { createHash, randomUUID } from "node:crypto";

export interface Claim {
  claimId: string;
  sourceRefs: string[];
  statement: string;
}

export interface AcceptanceCriterion {
  acId: string;
  given: string;
  when: string;
  then: string;
  sourceClaimIds: string[];
}

export interface DraftInput {
  projectId: string;
  authorHarness: string;
  at: string;
  claims: Claim[];
  acs: AcceptanceCriterion[];
}

export interface Draft {
  draftId: string;
  projectId: string;
  authorHarness: string;
  claims: Claim[];
  acs: AcceptanceCriterion[];
  createdAtUtc: string;
  contractDigest: string;
}

export type DraftResult =
  | { ok: true; draft: Draft }
  | { ok: false; code: "EMPTY_CLAIMS" | "AC_WITHOUT_CLAIM" | "UNKNOWN_CLAIM_REF" };

/** Deterministic JSON: object keys are sorted and array order is preserved. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }

  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${entries.join(",")}}`;
}

export function sha256(content: string): string {
  return `sha256:${createHash("sha256").update(content, "utf8").digest("hex")}`;
}

export function extractDraft(input: DraftInput): DraftResult {
  if (input.claims.length === 0) {
    return { ok: false, code: "EMPTY_CLAIMS" };
  }

  const claimIds = new Set(input.claims.map((claim) => claim.claimId));
  for (const ac of input.acs) {
    if (ac.sourceClaimIds.length === 0) {
      return { ok: false, code: "AC_WITHOUT_CLAIM" };
    }
    if (ac.sourceClaimIds.some((claimId) => !claimIds.has(claimId))) {
      return { ok: false, code: "UNKNOWN_CLAIM_REF" };
    }
  }

  const draftWithoutDigest: Omit<Draft, "contractDigest"> = {
    draftId: randomUUID(),
    projectId: input.projectId,
    authorHarness: input.authorHarness,
    claims: input.claims.map((claim) => ({
      ...claim,
      sourceRefs: [...claim.sourceRefs],
    })),
    acs: input.acs.map((ac) => ({
      ...ac,
      sourceClaimIds: [...ac.sourceClaimIds],
    })),
    createdAtUtc: input.at,
  };
  const contractDigest = sha256(canonicalJson(draftWithoutDigest));

  return { ok: true, draft: { ...draftWithoutDigest, contractDigest } };
}
