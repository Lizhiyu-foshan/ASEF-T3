import type { CheckResult } from "./checkrunner";

export type { CheckResult } from "./checkrunner";

export interface CandidateInput {
  results: CheckResult[];
  requiredChecks: string[];
  subjectSha?: string;
  selfReport?: { success: boolean; claims?: string };
}

export interface CandidateDecision {
  candidate: boolean;
  missing: string[];
  failed: string[];
  reason: string;
}

export function determineCandidate(input: CandidateInput): CandidateDecision {
  // selfReport is intentionally ignored: only CheckRunner results decide candidacy.
  const { results, requiredChecks } = input;

  if (requiredChecks.length === 0) {
    return {
      candidate: false,
      missing: [],
      failed: [],
      reason: "empty required check set",
    };
  }

  const attemptsById = new Map<string, CheckResult[]>();
  for (const result of results) {
    const attempts = attemptsById.get(result.checkId);
    if (attempts) {
      attempts.push(result);
    } else {
      attemptsById.set(result.checkId, [result]);
    }
  }

  const missing: string[] = [];
  const failed: string[] = [];
  const failureReasons = new Map<string, string[]>();

  for (const checkId of requiredChecks) {
    const attempts = attemptsById.get(checkId);
    if (!attempts) {
      missing.push(checkId);
      continue;
    }

    const statuses = new Set(attempts.map((result) => result.status));
    const reasons: string[] = [];
    if (statuses.size > 1) {
      reasons.push(`conflict: ${Array.from(statuses).join("/")}`);
    } else if (attempts[0]?.status !== "PASS") {
      reasons.push(`status: ${attempts[0]?.status ?? "UNKNOWN"}`);
    } else if (attempts.some((result) => result.testCounts?.executed === 0)) {
      reasons.push("zero tests executed");
    }

    if (
      input.subjectSha !== undefined &&
      attempts.some(
        (result) =>
          result.subjectSha !== undefined && result.subjectSha !== input.subjectSha,
      )
    ) {
      reasons.push("subject sha mismatch");
    }

    if (reasons.length > 0) {
      failed.push(checkId);
      failureReasons.set(checkId, reasons);
    }
  }

  if (missing.length === 0 && failed.length === 0) {
    return {
      candidate: true,
      missing,
      failed,
      reason: "all required checks passed",
    };
  }

  const parts: string[] = ["required checks not satisfied"];
  if (failed.length > 0) {
    parts.push(`failed/unknown: ${failed.join(", ")}`);
  }
  if (missing.length > 0) {
    parts.push(`missing: ${missing.join(", ")}`);
  }
  for (const [checkId, reasons] of failureReasons) {
    parts.push(`${checkId}: ${reasons.join("; ")}`);
  }

  return {
    candidate: false,
    missing,
    failed,
    reason: parts.join("; "),
  };
}
