import type {
  EffectState,
  EffectStatus,
  EffectStore,
} from "./effects";

export type CheckStatus = "PASS" | "FAIL" | "UNKNOWN" | "NOT_RUN";

export interface CheckResult {
  checkId: string;
  status: CheckStatus;
  exitCode: number | null;
  durationMs: number;
  startedUtc: string;
  endedUtc: string;
  outputHash: string;
  errorDetail?: string;
  subjectSha?: string;
  round?: number;
  source?: string;
  reportRef?: string;
  testCounts?: { executed: number; passed: number };
}

export interface ExportContract {
  contractId: string;
  digest: string;
  target: "EXPORT_ONLY";
}

export interface ExportArtifact {
  artifactDigest: string;
}

export interface PipelineSteps {
  runChecks: () => CheckResult[];
  export: (
    action: string,
    target: string,
    paramsDigest: string,
  ) => ExportArtifact;
}

export interface PipelineInput {
  store: EffectStore;
  contract: ExportContract;
  steps: PipelineSteps;
  requiredChecks?: readonly string[];
  crashAfterStep?: string;
}

export interface CandidateDecision {
  candidate: boolean;
  missing: string[];
  failed: string[];
  reason: string;
}

export interface PipelineSuccess {
  ok: true;
  state: "EXECUTED";
  opKey: string;
  effectId: string;
  receiptRef: string;
  artifactDigest: string;
  evidence: EffectState;
  reused: boolean;
}

export interface PipelineFailure {
  ok: false;
  code: string;
  opKey: string;
  state?: EffectStatus;
  effectId?: string;
  error?: string;
}

export type PipelineResult = PipelineSuccess | PipelineFailure;

// M8-01 permits one explicit, versioned retry; unknown outcomes are never retried.
export const MAX_EXPORT_RETRIES = 1;

/**
 * Inline checkrunner candidate semantics. Without an explicit required list,
 * every returned check is required; an empty set is never sufficient evidence.
 */
export function determineCandidate(
  results: CheckResult[],
  requiredChecks?: readonly string[],
): CandidateDecision {
  const attemptsById = new Map<string, CheckResult[]>();
  for (const result of results) {
    const attempts = attemptsById.get(result.checkId);
    if (attempts) attempts.push(result);
    else attemptsById.set(result.checkId, [result]);
  }

  const required = requiredChecks ?? Array.from(attemptsById.keys());
  if (required.length === 0) {
    return {
      candidate: false,
      missing: [],
      failed: [],
      reason: "empty required check set",
    };
  }

  const missing: string[] = [];
  const failed: string[] = [];
  for (const checkId of required) {
    const attempts = attemptsById.get(checkId);
    if (!attempts) {
      missing.push(checkId);
      continue;
    }
    const statuses = new Set(attempts.map((attempt) => attempt.status));
    const hasConflict = statuses.size > 1;
    const hasNonPass = attempts.some((attempt) => attempt.status !== "PASS");
    const hasZeroTests = attempts.some(
      (attempt) => attempt.testCounts?.executed === 0,
    );
    if (hasConflict || hasNonPass || hasZeroTests) failed.push(checkId);
  }

  return missing.length === 0 && failed.length === 0
    ? {
        candidate: true,
        missing,
        failed,
        reason: "all required checks passed",
      }
    : {
        candidate: false,
        missing,
        failed,
        reason: `required checks not satisfied: ${[...missing, ...failed].join(", ")}`,
      };
}

function executedResult(
  store: EffectStore,
  opKey: string,
  reused: boolean,
): PipelineResult {
  const evidence = store.effectState(opKey);
  if (
    evidence?.state !== "EXECUTED" ||
    evidence.effectId === undefined ||
    evidence.receiptRef === undefined
  ) {
    return {
      ok: false,
      code: "EXECUTION_EVIDENCE_MISSING",
      opKey,
      state: evidence?.state,
      effectId: evidence?.effectId,
    };
  }
  return {
    ok: true,
    state: "EXECUTED",
    opKey,
    effectId: evidence.effectId,
    receiptRef: evidence.receiptRef,
    artifactDigest: evidence.receiptRef,
    evidence,
    reused,
  };
}

function stateFailure(opKey: string, current: EffectState): PipelineFailure {
  const base = {
    ok: false as const,
    opKey,
    state: current.state,
    effectId: current.effectId,
  };
  if (current.state === "FROZEN_H4") {
    return { ...base, code: "EFFECT_FROZEN" };
  }
  if (current.state === "RECEIPT_UNKNOWN") {
    return { ...base, code: "RECONCILIATION_REQUIRED" };
  }
  return { ...base, code: "INVALID_STATE" };
}

export function runExportPipeline(input: PipelineInput): PipelineResult {
  const { store, contract, steps } = input;
  const baseOpKey = `export.write/${contract.contractId}/${contract.digest}`;
  const authorizationRef = `${contract.contractId}/${contract.target}`;

  // Resolve any existing receipt, including a retry, before running new checks.
  let opKey = baseOpKey;
  let current = store.effectState(baseOpKey);
  if (current?.state === "EXECUTED") {
    return executedResult(store, baseOpKey, true);
  }
  if (current?.state === "FAILED") {
    if (current.attempts >= MAX_EXPORT_RETRIES) {
      return { ...stateFailure(opKey, current), code: "RETRY_LIMIT_EXCEEDED" };
    }
    opKey = `${baseOpKey}/retry-${current.attempts + 1}`;
    current = store.effectState(opKey);
    if (current?.state === "FAILED") {
      return { ...stateFailure(opKey, current), code: "RETRY_LIMIT_EXCEEDED" };
    }
  }
  if (current?.state === "EXECUTED") {
    return executedResult(store, opKey, true);
  }
  if (
    current?.state === "RECEIPT_UNKNOWN" ||
    current?.state === "FROZEN_H4"
  ) {
    return stateFailure(opKey, current);
  }
  if (
    current !== null &&
    current.state !== "INTENT" &&
    current.state !== "OUTBOX_CONFIRMED"
  ) {
    return stateFailure(opKey, current);
  }

  let checks: CheckResult[];
  try {
    checks = steps.runChecks();
  } catch (error) {
    return {
      ok: false,
      code: "CANDIDATE_REJECTED",
      opKey,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  const decision = determineCandidate(checks, input.requiredChecks);
  if (!decision.candidate) {
    return {
      ok: false,
      code: "CANDIDATE_REJECTED",
      opKey,
      error: decision.reason,
    };
  }

  const reused = current !== null;
  if (current === null) {
    const created = store.recordIntent({
      opKey,
      action: "export.write",
      target: contract.target,
      paramsDigest: contract.digest,
      authorizationRef,
    });
    if (!created.ok) {
      return {
        ok: false,
        code: created.code,
        opKey,
        error: created.error,
      };
    }
    current = {
      state: created.state,
      effectId: created.effectId,
      attempts: created.attempts,
    };
  }

  const effectId = current.effectId;
  if (effectId === undefined) {
    return { ok: false, code: "EFFECT_NOT_FOUND", opKey };
  }

  if (current.state === "INTENT") {
    if (input.crashAfterStep === "export.intent") {
      return {
        ok: false,
        code: "CRASH_SIMULATED",
        opKey,
        effectId,
        state: current.state,
      };
    }
    const confirmed = store.confirmOutbox(effectId);
    if (!confirmed.ok) {
      return {
        ok: false,
        code: confirmed.code,
        opKey,
        effectId,
        state: confirmed.state,
        error: confirmed.error,
      };
    }
    if (input.crashAfterStep === "export.confirm") {
      return {
        ok: false,
        code: "CRASH_SIMULATED",
        opKey,
        effectId,
        state: confirmed.state,
      };
    }
  }

  const dispatched = store.dispatch(effectId, (action, target, paramsDigest) => {
    const artifact = steps.export(action, target, paramsDigest);
    return { receiptRef: artifact.artifactDigest };
  });
  if (!dispatched.ok) {
    return {
      ok: false,
      code: dispatched.code,
      opKey,
      effectId,
      state: dispatched.state,
      error: dispatched.error,
    };
  }
  return executedResult(store, opKey, reused);
}
