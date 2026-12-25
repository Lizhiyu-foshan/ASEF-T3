import { createHash } from "node:crypto";

export type CaseKind = "NORMAL" | "REVERSE" | "BOUNDARY";

export interface AcceptanceCriterion {
  ac_id: string;
  given: string;
  when: string;
  then: string;
  source_claims: readonly string[];
}

export interface FrozenContract {
  contract_id?: string;
  contract_digest?: string;
  acceptance_criteria: readonly AcceptanceCriterion[];
  [key: string]: unknown;
}

export interface TestInvocation {
  calls: number[];
  expectedSent: number[];
}

export interface TestCase {
  caseId: string;
  acId: string;
  kind: CaseKind;
  given: string;
  when: string;
  then: string;
  assertion: string;
  invocation: TestInvocation;
}

export interface TestPlan {
  contractId?: string;
  contractDigest?: string;
  harness: string;
  at: string;
  cases: TestCase[];
  protectedDigest: string;
}

export type BuildTestPlanResult =
  | { ok: true; plan: TestPlan }
  | { ok: false; code: "INVALID_CONTRACT"; errors: string[] };

export interface CaseResult {
  caseId: string;
  acId: string;
  status: "PASS" | "FAIL";
  detail?: string;
}

export type CaseExecutor = (invocation: TestInvocation) => readonly number[];

export type DevLoopResult =
  | { accepted: true; attemptsUsed: number }
  | {
      accepted: false;
      code: "BUDGET_EXHAUSTED" | "EMPTY_PLAN";
      attemptsUsed: number;
    };

function canonicalJson(value: unknown): string {
  const normalize = (current: unknown): unknown => {
    if (Array.isArray(current)) return current.map(normalize);
    if (current !== null && typeof current === "object") {
      const source = current as Record<string, unknown>;
      const normalized: Record<string, unknown> = {};
      for (const key of Object.keys(source).sort()) {
        normalized[key] = normalize(source[key]);
      }
      return normalized;
    }
    return current;
  };

  return JSON.stringify(normalize(value));
}

function digestCases(cases: readonly TestCase[]): string {
  const hash = createHash("sha256").update(canonicalJson(cases), "utf8").digest("hex");
  return `sha256:${hash}`;
}

function validateContract(contract: FrozenContract): string[] {
  const errors: string[] = [];
  if (!contract || typeof contract !== "object" || !Array.isArray(contract.acceptance_criteria)) {
    return ["acceptance_criteria must be an array"];
  }

  if (contract.acceptance_criteria.length === 0) {
    errors.push("acceptance_criteria must not be empty");
  }

  const acIds = new Set<string>();
  contract.acceptance_criteria.forEach((ac, index) => {
    if (!ac || typeof ac !== "object") {
      errors.push(`acceptance_criteria[${index}] must be an object`);
      return;
    }
    for (const field of ["ac_id", "given", "when", "then"] as const) {
      if (typeof ac[field] !== "string" || ac[field].trim().length === 0) {
        errors.push(`acceptance_criteria[${index}].${field} must be a non-empty string`);
      }
    }
    if (!Array.isArray(ac.source_claims) || !ac.source_claims.every((claim: unknown) => typeof claim === "string")) {
      errors.push(`acceptance_criteria[${index}].source_claims must be a string array`);
    }
    if (typeof ac.ac_id === "string" && ac.ac_id.length > 0) {
      if (acIds.has(ac.ac_id)) errors.push(`duplicate ac_id: ${ac.ac_id}`);
      acIds.add(ac.ac_id);
    }
  });
  return errors;
}

function makeCase(
  ac: AcceptanceCriterion,
  kind: CaseKind,
  calls: number[],
  expectedSent: number[],
  assertion: string,
): TestCase {
  return {
    caseId: `${ac.ac_id}:${kind}`,
    acId: ac.ac_id,
    kind,
    given: ac.given,
    when: ac.when,
    then: ac.then,
    assertion,
    invocation: { calls, expectedSent },
  };
}

function casesFor(ac: AcceptanceCriterion): TestCase[] {
  const text = `${ac.given}\n${ac.when}\n${ac.then}`;
  const singleRequest = /仅一次|只.{0,4}一次|exactly once|only one request|single request/i.test(text);
  const deduplicates = /不重复|去重|防连点|dedup|duplicate|idempoten/i.test(text);

  const normalCalls = deduplicates && !singleRequest ? [1, 2] : [1];
  const normalSent = deduplicates && !singleRequest ? [1, 0] : [1];
  const reverseCalls = deduplicates && !singleRequest ? [1, 2, 2] : [1, 2];
  const reverseSent = deduplicates && !singleRequest ? [1, 0, 0] : [1, 0];

  return [
    makeCase(
      ac,
      "NORMAL",
      normalCalls,
      normalSent,
      `NORMAL: Given ${ac.given}, when ${ac.when}, then ${ac.then}. Expected sent counts: [${normalSent.join(", ")}].`,
    ),
    makeCase(
      ac,
      "REVERSE",
      reverseCalls,
      reverseSent,
      `REVERSE: Emitting a duplicate request while the original is in flight violates "${ac.then}" and must FAIL. Expected sent counts: [${reverseSent.join(", ")}].`,
    ),
    makeCase(
      ac,
      "BOUNDARY",
      [],
      [],
      `BOUNDARY: No invocation must produce no request. Expected sent counts: [].`,
    ),
  ];
}

export function buildTestPlan({
  contract,
  harness,
  at,
}: {
  contract: FrozenContract;
  harness: string;
  at: string;
}): BuildTestPlanResult {
  const errors = validateContract(contract);
  if (errors.length > 0) return { ok: false, code: "INVALID_CONTRACT", errors };

  const cases = contract.acceptance_criteria.flatMap(casesFor);
  const plan: TestPlan = {
    ...(typeof contract.contract_id === "string" ? { contractId: contract.contract_id } : {}),
    ...(typeof contract.contract_digest === "string" ? { contractDigest: contract.contract_digest } : {}),
    harness,
    at,
    cases,
    protectedDigest: digestCases(cases),
  };
  return { ok: true, plan };
}

export function verifyProtection(plan: TestPlan, digest: string): boolean {
  try {
    return digestCases(plan.cases) === digest;
  } catch {
    return false;
  }
}

function failure(testCase: TestCase, detail: string): CaseResult {
  return { caseId: testCase.caseId, acId: testCase.acId, status: "FAIL", detail };
}

export function runCases(plan: TestPlan, executor: CaseExecutor): CaseResult[] {
  return plan.cases.map((testCase) => {
    let actual: unknown;
    try {
      actual = executor(testCase.invocation);
    } catch (error) {
      return failure(testCase, `Executor threw: ${error instanceof Error ? error.message : String(error)}`);
    }

    const expected = testCase.invocation.expectedSent;
    if (!Array.isArray(actual)) {
      return failure(testCase, `Expected sent sequence [${expected.join(", ")}], received a non-array output`);
    }
    if (actual.length !== expected.length) {
      return failure(
        testCase,
        `Expected sent sequence [${expected.join(", ")}], received [${actual.join(", ")}]`,
      );
    }
    const mismatch = expected.findIndex((sent, index) => actual[index] !== sent);
    if (mismatch >= 0) {
      return failure(
        testCase,
        `Expected sent sequence [${expected.join(", ")}], received [${actual.join(", ")}] (first mismatch at call ${mismatch})`,
      );
    }
    return { caseId: testCase.caseId, acId: testCase.acId, status: "PASS" };
  });
}

export function runDevLoop({
  plan,
  maxAttempts,
  run,
}: {
  plan: TestPlan;
  maxAttempts: number;
  run: (attemptNo: number) => CaseExecutor;
}): DevLoopResult {
  if (plan.cases.length === 0) {
    return { accepted: false, code: "EMPTY_PLAN", attemptsUsed: 0 };
  }

  const budget = Number.isFinite(maxAttempts) ? Math.max(0, Math.floor(maxAttempts)) : 0;

  for (let attemptNo = 1; attemptNo <= budget; attemptNo += 1) {
    const results = runCases(plan, run(attemptNo));
    if (results.length > 0 && results.every((result) => result.status === "PASS")) {
      return { accepted: true, attemptsUsed: attemptNo };
    }
  }

  return { accepted: false, code: "BUDGET_EXHAUSTED", attemptsUsed: budget };
}
