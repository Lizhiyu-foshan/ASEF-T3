import { createHash } from "node:crypto";

export interface SemanticCase {
  caseId: string;
  acId: string;
  kind: "NORMAL" | "BOUNDARY" | "REVERSE";
  action: string;
  params: Record<string, unknown>;
  expect: Record<string, unknown>;
}

export interface SemanticSuite {
  suiteId: string;
  contractDigest: string;
  cases: SemanticCase[];
  requiredCaseIds: string[];
  protectedDigest: string;
}

export interface SemanticContractAc {
  id: string;
  given: string;
  when: string;
  then: string;
  checks?: string[];
}

export type SemanticDriver = (step: {
  action: string;
  params: Record<string, unknown>;
}) => Promise<Record<string, unknown>> | Record<string, unknown>;

export interface JudgeInput {
  suite: SemanticSuite;
  expectedProtectedDigest: string;
  subjectSha?: string;
  executedCount?: number;
  observations?: Array<{
    caseId: string;
    observed: Record<string, unknown>;
    requests?: number;
  }>;
  casesObserved?: SemanticCase[];
}

export interface JudgeResult {
  accepted: boolean;
  reasons: string[];
  failedCaseIds: string[];
  uncoveredCaseIds: string[];
}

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

function sha256hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonicalDigest(value: unknown): string {
  return `sha256:${sha256hex(canonicalJson(value))}`;
}

function matchedNumber(text: string, pattern: RegExp): number | undefined {
  const value = pattern.exec(text)?.[1];
  return value === undefined ? undefined : Number(value);
}

function deadlineMsFor(text: string): number {
  const milliseconds = matchedNumber(text, /(\d+)\s*(?:毫秒|ms)/i);
  if (milliseconds !== undefined) return milliseconds;
  const seconds = matchedNumber(text, /(\d+)\s*秒/);
  return seconds === undefined ? 3000 : seconds * 1000;
}

function ttlMsFor(text: string): number {
  const minutes = matchedNumber(text, /(\d+)\s*分钟/);
  if (minutes !== undefined) return minutes * 60000;
  const milliseconds = matchedNumber(text, /(\d+)\s*毫秒/);
  return milliseconds === undefined ? 15 * 60000 : milliseconds;
}

function casesFor(ac: SemanticContractAc): SemanticCase[] {
  const text = `${ac.given}\n${ac.when}\n${ac.then}`;
  const cases: SemanticCase[] = [];
  const add = (
    kind: SemanticCase["kind"],
    action: string,
    params: Record<string, unknown>,
    expect: Record<string, unknown>,
    suffix = "",
  ): void => {
    cases.push({
      caseId: `${ac.id}::${cases.length}${suffix}`,
      acId: ac.id,
      kind,
      action,
      params,
      expect,
    });
  };

  // Login takes priority when an AC also mentions token/TTL terminology.
  if (/登录|login/i.test(text)) {
    const account = text.includes("过期") ? "expired@example.com" : "demo@example.com";
    add("NORMAL", "LOGIN_TAP", { account, tapCount: 1, viewportWidth: 375 }, { requests: 1 });

    const deadlineMs = deadlineMsFor(text);
    add(
      "BOUNDARY",
      "LOGIN_CLOCK_CHECK",
      { advanceMs: deadlineMs - 1, deadlineMs },
      { accepted: true },
      "-t-minus1",
    );
    add(
      "BOUNDARY",
      "LOGIN_CLOCK_CHECK",
      { advanceMs: deadlineMs, deadlineMs },
      { accepted: true },
      "-t-zero",
    );
    add(
      "BOUNDARY",
      "LOGIN_CLOCK_CHECK",
      { advanceMs: deadlineMs + 1, deadlineMs },
      { accepted: false },
      "-t-plus1",
    );
    add(
      "REVERSE",
      "LOGIN_EXPIRED_ACCOUNT",
      { account: "expired@example.com", password: "Passw0rd!", viewportWidth: 375 },
      { staysOnLogin: true, clearMessage: true },
    );
    return cases;
  }

  if (/有效|分钟|兑换|令牌|重置/.test(text)) {
    const ttlMs = ttlMsFor(text);
    add("BOUNDARY", "RESET_TTL_CHECK", { advanceMs: ttlMs - 1, ttlMs }, { valid: true });
    add("BOUNDARY", "RESET_TTL_CHECK", { advanceMs: ttlMs, ttlMs }, { valid: false });
    add("BOUNDARY", "RESET_TTL_CHECK", { advanceMs: ttlMs + 1, ttlMs }, { valid: false });
    add("REVERSE", "RESET_CONSUME_TWICE", { attempts: 2 }, { successCount: 1 });
    add("REVERSE", "RESET_CONSUME_RACE", { concurrency: 2 }, { successCount: 1 });
    return cases;
  }

  if (/工单|认领|处理人/.test(text)) {
    add("REVERSE", "TICKET_CLAIM_RACE", { concurrentClaimants: 2 }, { successCount: 1 });
    if (text.includes("重启")) {
      add("NORMAL", "TICKET_RESTART_READBACK", { restartCount: 1 }, { preserved: true });
    }
    return cases;
  }

  const scenarioHash = sha256hex(text).slice(0, 16);
  add("NORMAL", "GENERIC_SCENARIO", { scenarioHash, variant: 1 }, { satisfied: true });
  add("NORMAL", "GENERIC_SCENARIO", { scenarioHash, variant: 2 }, { satisfied: true });
  return cases;
}

export function buildSemanticSuite(
  contract: {
    contract_id?: string;
    contract_digest?: string;
    acceptance_criteria: SemanticContractAc[];
  },
  context?: { suiteId?: string; baseUrl?: string },
): SemanticSuite {
  const contractDigest = contract.contract_digest ?? canonicalDigest(contract);
  const cases = contract.acceptance_criteria.flatMap(casesFor);
  return {
    suiteId: context?.suiteId ?? `suite-${sha256hex(contractDigest).slice(0, 12)}`,
    contractDigest,
    cases,
    requiredCaseIds: cases.map((testCase) => testCase.caseId),
    protectedDigest: canonicalDigest(cases),
  };
}

function cloneCase(testCase: SemanticCase): SemanticCase {
  if (typeof structuredClone === "function") return structuredClone(testCase);
  return JSON.parse(JSON.stringify(testCase)) as SemanticCase;
}

export async function runSemanticDriver(
  suite: SemanticSuite,
  driver: SemanticDriver,
): Promise<{
  observations: Array<{ caseId: string; observed: Record<string, unknown> }>;
  casesObserved: SemanticCase[];
}> {
  const observations: Array<{ caseId: string; observed: Record<string, unknown> }> = [];
  for (const testCase of suite.cases) {
    let observed: Record<string, unknown>;
    try {
      observed = await driver({
        action: testCase.action,
        params: { ...testCase.params },
      });
    } catch (error) {
      observed = {
        __driverError: error instanceof Error ? error.message : String(error),
      };
    }
    observations.push({ caseId: testCase.caseId, observed });
  }
  return { observations, casesObserved: suite.cases.map(cloneCase) };
}

function digestMatches(value: unknown, expectedDigest: string): boolean {
  try {
    return canonicalDigest(value) === expectedDigest;
  } catch {
    return false;
  }
}

function oracleMatches(
  expected: Record<string, unknown>,
  observed: Record<string, unknown>,
): boolean {
  if (expected === null || typeof expected !== "object" || Array.isArray(expected)) return false;
  if (observed === null || typeof observed !== "object" || Array.isArray(observed)) return false;

  return Object.keys(expected).every((key) => {
    if (!Object.prototype.hasOwnProperty.call(observed, key)) return false;
    const expectedValue = expected[key];
    const observedValue = observed[key];
    if (Object.is(expectedValue, observedValue)) return true;
    try {
      return canonicalJson(expectedValue) === canonicalJson(observedValue);
    } catch {
      return false;
    }
  });
}

export function judgeSuite(input: JudgeInput): JudgeResult {
  const reasons: string[] = [];
  const failedCaseIds: string[] = [];
  const uncoveredCaseIds: string[] = [];
  const addReason = (reason: string): void => {
    if (!reasons.includes(reason)) reasons.push(reason);
  };

  const requiredCaseIds = Array.isArray(input.suite.requiredCaseIds)
    ? input.suite.requiredCaseIds
    : [];
  const suiteCases = Array.isArray(input.suite.cases) ? input.suite.cases : [];
  const observations = Array.isArray(input.observations) ? input.observations : [];
  const casesObserved = input.casesObserved;

  if (typeof input.subjectSha !== "string" || input.subjectSha.trim().length === 0) {
    addReason("SHA: subjectSha must be a non-blank string");
  }

  const executedCount = input.executedCount;
  if (
    typeof executedCount !== "number" ||
    !Number.isFinite(executedCount) ||
    !Number.isInteger(executedCount) ||
    executedCount <= 0 ||
    executedCount < requiredCaseIds.length
  ) {
    addReason("EXECUTED: executedCount must be a finite positive integer covering all required cases");
  }

  if (!Array.isArray(input.suite.requiredCaseIds) || requiredCaseIds.length === 0) {
    addReason("REQUIRED_EMPTY: requiredCaseIds must be a non-empty array");
  }

  if (!Array.isArray(casesObserved) || casesObserved.length === 0 || suiteCases.length === 0) {
    addReason("CASES_EMPTY: both generated and observed cases must be non-empty");
  }

  if (
    !Array.isArray(casesObserved) ||
    !digestMatches(casesObserved, input.expectedProtectedDigest) ||
    input.suite.protectedDigest !== input.expectedProtectedDigest ||
    !digestMatches(suiteCases, input.expectedProtectedDigest)
  ) {
    addReason("PROTECTED: protected cases do not match the independently held digest");
  }

  for (const caseId of requiredCaseIds) {
    const observation = observations.find((item) => item.caseId === caseId);
    if (observation === undefined) {
      uncoveredCaseIds.push(caseId);
      continue;
    }
    const testCase = suiteCases.find((item) => item.caseId === caseId);
    if (testCase === undefined || !oracleMatches(testCase.expect, observation.observed)) {
      failedCaseIds.push(caseId);
    }
  }

  if (uncoveredCaseIds.length > 0) {
    addReason(`UNCOVERED: missing observations for ${uncoveredCaseIds.join(", ")}`);
  }
  if (failedCaseIds.length > 0) {
    addReason(`ASSERTION: failed required cases ${failedCaseIds.join(", ")}`);
  }
  if (observations.some((item) => item.requests === 0)) {
    addReason("ZERO_REQUESTS: an observation explicitly reported zero requests");
  }

  return {
    accepted: reasons.length === 0 && failedCaseIds.length === 0 && uncoveredCaseIds.length === 0,
    reasons,
    failedCaseIds,
    uncoveredCaseIds,
  };
}
