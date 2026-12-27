import type { CheckResult } from "./checkrunner";

export type { CheckResult } from "./checkrunner";

export interface CandidateInput {
  results: CheckResult[];
  requiredChecks: string[];
  subjectSha?: string;
  strict?: boolean;
  selfReport?: { success: boolean; claims?: string };
}

export interface CandidateDecision {
  candidate: boolean;
  missing: string[];
  failed: string[];
  reason: string;
}

/** 最终入口专用候选判定：强制 strict=true 且必须有非空 requiredChecks 与合法 subjectSha（F02/R2）。 */
export function determineFinalCandidate(input: Omit<CandidateInput, "strict">): CandidateDecision {
  return determineCandidate({ ...input, strict: true });
}

export function determineCandidate(input: CandidateInput): CandidateDecision {
  // selfReport is intentionally ignored: only CheckRunner results decide candidacy.
  const { results, requiredChecks, subjectSha } = input;
  const strict = input.strict === true;

  if (requiredChecks.length === 0) {
    return {
      candidate: false,
      missing: [],
      failed: [],
      reason: "empty required check set",
    };
  }

  if (strict && (typeof subjectSha !== "string" || subjectSha.trim().length === 0)) {
    return {
      candidate: false,
      missing: [],
      failed: [],
      reason: "missing subject sha",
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
    } else {
      if (attempts.some((result) => result.testCounts?.executed === 0)) {
        reasons.push("zero tests executed");
      }
      if (
        strict &&
        attempts.some((result) => {
          const executed = result.testCounts?.executed;
          return (
            executed !== 0 &&
            (typeof executed !== "number" || !Number.isInteger(executed) || executed < 0)
          );
        })
      ) {
        reasons.push("missing or invalid test counts");
      }
    }

    if (
      attempts.some((result) => {
        if (strict) {
          return (
            typeof result.subjectSha !== "string" ||
            result.subjectSha.trim().length === 0 ||
            result.subjectSha !== subjectSha
          );
        }
        return Boolean(
          subjectSha && result.subjectSha && result.subjectSha !== subjectSha,
        );
      })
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
