import type { CheckResult } from "./checkrunner";
import { determineCandidate } from "./candidate";

export interface ExecutionRoundReport {
  results: CheckResult[];
  environmentError?: boolean;
  candidateSha?: string;
}

export interface AttemptContext {
  attemptNo: number;
  feedback: string[];
  budgetRemainingAttempts: number;
}

export interface ExecutionPipelineOptions {
  taskId: string;
  requiredChecks: string[];
  maxAttempts?: number;
  maxFixCycles?: number;
  expectedBaseSha?: string;
  runAttempt: (ctx: AttemptContext) => Promise<unknown>;
  runChecks: (attemptNo: number) => Promise<ExecutionRoundReport>;
  nowUtc?: () => string;
}

export interface RoundFailureRecord {
  attemptNo: number;
  checkIds: string[];
  reasons: string[];
  report: ExecutionRoundReport;
}

export type PipelineOutcome = "CANDIDATE" | "UNKNOWN" | "BUDGET_EXHAUSTED";

export interface ExecutionPipelineResult {
  outcome: PipelineOutcome;
  gate?: "H2'" | "H4";
  attemptsUsed: number;
  fixCyclesUsed: number;
  failures: RoundFailureRecord[];
  candidateDecision?: {
    candidate: boolean;
    reason: string;
    missing: string[];
    failed: string[];
  };
  lastReport?: ExecutionRoundReport;
  reason: string;
}

const VALID_CHECK_STATUSES: ReadonlySet<string> = new Set([
  "PASS",
  "FAIL",
  "UNKNOWN",
  "NOT_RUN",
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runExecutionPipeline(
  opts: ExecutionPipelineOptions,
): Promise<ExecutionPipelineResult> {
  if (!Array.isArray(opts.requiredChecks) || opts.requiredChecks.length === 0) {
    throw new Error("requiredChecks must be a non-empty array");
  }

  const maxAttempts = opts.maxAttempts ?? 3;
  const maxFixCycles = opts.maxFixCycles ?? 2;
  const failures: RoundFailureRecord[] = [];

  let attemptNo = 1;
  let attemptsUsed = 0;
  let fixCyclesUsed = 0;
  let prevFeedback: string[] = [];
  let lastReport: ExecutionRoundReport | undefined;

  const unknownResult = (reason: string): ExecutionPipelineResult => ({
    outcome: "UNKNOWN",
    gate: "H4",
    attemptsUsed,
    fixCyclesUsed,
    failures,
    ...(lastReport === undefined ? {} : { lastReport }),
    reason,
  });

  const budgetExhaustedResult = (reason: string): ExecutionPipelineResult => ({
    outcome: "BUDGET_EXHAUSTED",
    gate: "H2'",
    attemptsUsed,
    fixCyclesUsed: Math.min(fixCyclesUsed, maxFixCycles),
    failures,
    ...(lastReport === undefined ? {} : { lastReport }),
    reason,
  });

  while (true) {
    if (attemptsUsed >= maxAttempts || fixCyclesUsed > maxFixCycles) {
      return budgetExhaustedResult(
        `BUDGET_EXHAUSTED: attempts=${attemptsUsed}/${maxAttempts}, fixCycles=${fixCyclesUsed}/${maxFixCycles}`,
      );
    }

    attemptsUsed += 1;
    let report: ExecutionRoundReport;
    try {
      await opts.runAttempt({
        attemptNo,
        feedback: prevFeedback,
        budgetRemainingAttempts: Math.max(0, maxAttempts - attemptNo),
      });
      report = await opts.runChecks(attemptNo);
    } catch (error) {
      return unknownResult(
        `EXECUTION_ERROR: attempt ${attemptNo} threw: ${errorDetail(error)}`,
      );
    }

    lastReport = report;

    if (report.environmentError === true) {
      return unknownResult(
        `ENVIRONMENT_ERROR: attempt ${attemptNo} could not produce trustworthy business results`,
      );
    }

    const rawResults: unknown = report.results;
    if (!Array.isArray(rawResults) || rawResults.length === 0) {
      const reason =
        "INVALID_CHECK_RESULTS: results must be a non-empty array; missing evidence stops automatic retries";
      failures.push({
        attemptNo,
        checkIds: [],
        reasons: [reason],
        report,
      });
      return unknownResult(reason);
    }

    const invalidCheckIds: string[] = [];
    let hasInvalidStatus = false;
    for (const entry of rawResults) {
      const result = entry as Partial<CheckResult> | null | undefined;
      if (
        result === null ||
        result === undefined ||
        typeof result.status !== "string" ||
        !VALID_CHECK_STATUSES.has(result.status)
      ) {
        hasInvalidStatus = true;
        if (typeof result?.checkId === "string") {
          invalidCheckIds.push(result.checkId);
        }
      }
    }

    if (hasInvalidStatus) {
      const reason =
        "INVALID_CHECK_RESULTS: every result must have status PASS, FAIL, UNKNOWN, or NOT_RUN";
      failures.push({
        attemptNo,
        checkIds: invalidCheckIds,
        reasons: [reason],
        report,
      });
      return unknownResult(reason);
    }

    const results = rawResults as CheckResult[];
    const subjectSha: unknown =
      opts.expectedBaseSha ?? report.candidateSha ?? results[0]?.subjectSha;
    if (!isNonEmptyString(subjectSha)) {
      const reason =
        "MISSING_EVIDENCE: missing or invalid subject sha; automatic retries stopped";
      failures.push({
        attemptNo,
        checkIds: [],
        reasons: [reason],
        report,
      });
      return unknownResult(reason);
    }

    const decision = determineCandidate({
      results,
      requiredChecks: opts.requiredChecks,
      subjectSha,
      strict: true,
    });

    if (decision.candidate) {
      return {
        outcome: "CANDIDATE",
        attemptsUsed,
        fixCyclesUsed,
        failures,
        candidateDecision: {
          candidate: true,
          reason: decision.reason,
          missing: decision.missing,
          failed: decision.failed,
        },
        lastReport: report,
        reason: "all required checks passed",
      };
    }

    const hasPassWithoutTestCounts = results.some((result) => {
      if (result.status !== "PASS") {
        return false;
      }
      const executed = result.testCounts?.executed;
      return (
        typeof executed !== "number" ||
        !Number.isInteger(executed) ||
        executed <= 0
      );
    });
    const hasPassWithoutSha = results.some(
      (result) =>
        result.status === "PASS" && !isNonEmptyString(result.subjectSha),
    );
    const hasMissingShaEvidence =
      decision.reason.toLowerCase().includes("sha") && hasPassWithoutSha;
    const hasMissingEvidence =
      decision.missing.length > 0 ||
      hasPassWithoutTestCounts ||
      hasMissingShaEvidence;

    if (hasMissingEvidence) {
      const reason = `MISSING_EVIDENCE: ${decision.reason}; automatic retries stopped`;
      failures.push({
        attemptNo,
        checkIds: [...new Set([...decision.missing, ...decision.failed])],
        reasons: [decision.reason],
        report,
      });
      return unknownResult(reason);
    }

    failures.push({
      attemptNo,
      checkIds: decision.failed,
      reasons: [decision.reason],
      report,
    });
    prevFeedback = decision.failed;
    fixCyclesUsed += 1;

    if (fixCyclesUsed > maxFixCycles || attemptsUsed >= maxAttempts) {
      return budgetExhaustedResult(
        `BUDGET_EXHAUSTED: business checks still failing after attempts=${attemptsUsed}/${maxAttempts}, fixCycles=${Math.min(fixCyclesUsed, maxFixCycles)}/${maxFixCycles}`,
      );
    }

    attemptNo += 1;
  }
}
