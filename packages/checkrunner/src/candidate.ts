import type { CheckResult } from "./checkrunner";

export type { CheckResult } from "./checkrunner";

export interface CandidateInput {
  results: CheckResult[];
  requiredChecks: string[];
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

  const resultById = new Map<string, CheckResult>();
  for (const result of results) {
    if (!resultById.has(result.checkId)) {
      resultById.set(result.checkId, result);
    }
  }

  const missing: string[] = [];
  const failed: string[] = [];

  for (const checkId of requiredChecks) {
    const result = resultById.get(checkId);
    if (!result) {
      missing.push(checkId);
    } else if (result.status === "FAIL" || result.status === "UNKNOWN") {
      failed.push(checkId);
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

  return {
    candidate: false,
    missing,
    failed,
    reason: parts.join("; "),
  };
}
