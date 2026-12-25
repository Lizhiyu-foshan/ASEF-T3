export type RequiredCheckStatus = "pass" | "fail" | "skipped";

export interface RequiredCheck {
  name: string;
  publisher: string;
  status: RequiredCheckStatus;
  cases: number;
}

export interface PreDeliveryGateInput {
  requiredChecks: RequiredCheck[];
  headSha: string;
  reviewedHeadSha: string;
  baseSha: string;
  queueTargetSha: string;
  artifactDigest: string;
  expectedArtifactDigest?: string;
}

export type PreDeliveryGateResult = { ok: true } | { ok: false; reasons: string[] };

export function preDeliveryGate(
  input: PreDeliveryGateInput,
  authorizedPublishers: readonly string[] = ["github-actions"],
  options?: { strictPin?: boolean },
): PreDeliveryGateResult {
  const reasons: string[] = [];

  if (input.requiredChecks.length === 0) reasons.push("REQUIRED_CHECKS_EMPTY");

  for (const check of input.requiredChecks) {
    if (check.status !== "pass") reasons.push(`CHECK_FAILED:${check.name}`);
  }
  for (const check of input.requiredChecks) {
    if (!authorizedPublishers.includes(check.publisher)) reasons.push("CHECK_PUBLISHER");
  }
  for (const check of input.requiredChecks) {
    if (check.cases === 0) {
      reasons.push("ZERO_CASES");
    } else if (
      !Number.isFinite(check.cases) ||
      !Number.isInteger(check.cases) ||
      check.cases < 0
    ) {
      reasons.push(`CASES_INVALID:${check.name}`);
    }
  }

  const shaFields = {
    headSha: input.headSha,
    baseSha: input.baseSha,
    queueTargetSha: input.queueTargetSha,
    reviewedHeadSha: input.reviewedHeadSha,
  };
  for (const [field, sha] of Object.entries(shaFields)) {
    if (typeof sha !== "string" || sha.trim().length === 0) {
      reasons.push(`SHA_MISSING:${field}`);
    }
  }

  if (input.reviewedHeadSha !== input.headSha) reasons.push("STALE_HEAD");
  if (input.queueTargetSha !== input.baseSha) reasons.push("QUEUE_TARGET_MOVED");
  const hasArtifactDigest =
    typeof input.artifactDigest === "string" && input.artifactDigest.trim().length > 0;
  const hasExpectedArtifactDigest =
    typeof input.expectedArtifactDigest === "string" &&
    input.expectedArtifactDigest.trim().length > 0;

  if (!hasArtifactDigest) reasons.push("ARTIFACT_DIGEST_REQUIRED");
  if (options?.strictPin === true) {
    if (!hasExpectedArtifactDigest) {
      reasons.push("EXPECTED_DIGEST_REQUIRED");
    } else if (hasArtifactDigest && input.expectedArtifactDigest !== input.artifactDigest) {
      reasons.push("ARTIFACT_DRIFT");
    }
  } else if (
    input.expectedArtifactDigest !== undefined &&
    input.expectedArtifactDigest !== input.artifactDigest
  ) {
    reasons.push("ARTIFACT_DRIFT");
  }

  return reasons.length === 0 ? { ok: true } : { ok: false, reasons };
}

export type BrowserCaseKind = "valid_click" | "expired_account";

export interface BrowserAcceptanceCase {
  caseId: string;
  kind: BrowserCaseKind;
}

export interface BrowserAcceptanceSpec {
  viewportWidth: number;
  deadlineMs: number;
  maxRequests: number;
  cases: BrowserAcceptanceCase[];
}

export interface BrowserExecutionResult {
  viewportMatch: boolean;
  requests: number;
  elapsedMs: number;
  expiredShown: boolean;
}

export interface BrowserCaseVerdict {
  caseId: string;
  passed: boolean;
  reasons: string[];
}

export interface BrowserAcceptanceResult {
  passed: boolean;
  verdicts: BrowserCaseVerdict[];
}

export function runBrowserAcceptance(
  spec: BrowserAcceptanceSpec,
  executor: (c: { caseId: string; kind: string }) => BrowserExecutionResult,
): BrowserAcceptanceResult {
  const verdicts = spec.cases.map((testCase): BrowserCaseVerdict => {
    const result = executor({ caseId: testCase.caseId, kind: testCase.kind });
    const reasons: string[] = [];

    if (!result.viewportMatch) reasons.push("VIEWPORT");
    if (result.requests > spec.maxRequests) reasons.push("MAX_REQUESTS");
    if (result.elapsedMs > spec.deadlineMs) reasons.push("DEADLINE");
    if (testCase.kind === "expired_account" && !result.expiredShown) {
      reasons.push("EXPIRED_NOT_SHOWN");
    }

    return { caseId: testCase.caseId, passed: reasons.length === 0, reasons };
  });

  return { passed: verdicts.every((verdict) => verdict.passed), verdicts };
}
