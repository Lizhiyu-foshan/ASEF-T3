export type DeliveryMode = "EXPORT_ONLY" | "PR_ONLY" | "STAGING" | "PRODUCTION";

export interface BranchProtection {
  mode: DeliveryMode;
  allowedSourceBranches: readonly string[];
  targetBranch: string;
  requiredChecks: readonly string[];
}

export interface CheckResult {
  name: string;
  status: "pass" | "fail" | "skipped";
}

export interface PullRequestSnapshot {
  prId: string;
  headBranch: string;
  headSha: string;
  baseBranch: string;
  baseSha: string;
  checks: readonly CheckResult[];
  review?: {
    reviewer: string;
    reviewedHeadSha: string;
    reviewedBaseSha: string;
  };
}

export type MergeDecision =
  | { decision: "MERGE_ALLOWED"; prId: string }
  | { decision: "BLOCKED"; prId: string; reasons: readonly string[] };

export function evaluateMerge(
  mode: DeliveryMode,
  config: BranchProtection,
  pr: PullRequestSnapshot,
): MergeDecision {
  const reasons: string[] = [];

  if (mode === "EXPORT_ONLY") {
    reasons.push("EXPORT_ONLY_MODE_NO_MERGE");
  }
  if (mode === "PR_ONLY") {
    reasons.push("PR_ONLY_MODE_NO_MERGE");
  }
  if (pr.baseBranch !== config.targetBranch) {
    reasons.push("TARGET_BRANCH_NOT_ALLOWED");
  }
  if (!config.allowedSourceBranches.includes(pr.headBranch)) {
    reasons.push("SOURCE_BRANCH_NOT_ALLOWED");
  }
  if (pr.checks.length === 0) {
    reasons.push("NO_CHECKS");
  }
  for (const check of pr.checks) {
    if (check.status === "fail") {
      reasons.push(`CHECK_FAILED:${check.name}`);
    }
  }
  for (const check of pr.checks) {
    if (check.status === "skipped") {
      reasons.push(`CHECK_SKIPPED:${check.name}`);
    }
  }
  const presentChecks = new Set(pr.checks.map((check) => check.name));
  for (const required of config.requiredChecks) {
    if (!presentChecks.has(required)) {
      reasons.push(`MISSING_CHECK:${required}`);
    }
  }
  if (!pr.review) {
    reasons.push("NOT_REVIEWED");
  } else {
    if (pr.review.reviewedHeadSha !== pr.headSha) {
      reasons.push("STALE_REVIEW_HEAD_CHANGED");
    }
    if (pr.review.reviewedBaseSha !== pr.baseSha) {
      reasons.push("STALE_REVIEW_BASE_CHANGED");
    }
  }

  if (reasons.length > 0) {
    return { decision: "BLOCKED", prId: pr.prId, reasons };
  }
  return { decision: "MERGE_ALLOWED", prId: pr.prId };
}

export type RemoteWriteOp = "push" | "open_pr" | "merge";

export function assertRemoteWriteAllowed(
  mode: DeliveryMode,
  op: RemoteWriteOp,
): { allowed: true } | { allowed: false; code: string } {
  if (mode === "EXPORT_ONLY") {
    return { allowed: false, code: "EXPORT_ONLY_NO_REMOTE_WRITE" };
  }
  if ((mode === "STAGING" || mode === "PRODUCTION") && op === "merge") {
    return { allowed: true };
  }
  switch (op) {
    case "push":
      return { allowed: false, code: "PR_ONLY_NO_DIRECT_PUSH" };
    case "open_pr":
      return { allowed: true };
    case "merge":
      return { allowed: false, code: "MERGE_REQUIRES_EVALUATION" };
  }
}

export function evaluateMergeQueueEntry(
  mode: DeliveryMode,
  config: BranchProtection,
  pr: PullRequestSnapshot,
  queueTargetSha: string,
): MergeDecision {
  const decision = evaluateMerge(mode, config, pr);
  if (decision.decision === "BLOCKED") {
    return decision;
  }
  if (pr.baseSha !== queueTargetSha) {
    return { decision: "BLOCKED", prId: pr.prId, reasons: ["QUEUE_TARGET_MOVED"] };
  }
  return decision;
}