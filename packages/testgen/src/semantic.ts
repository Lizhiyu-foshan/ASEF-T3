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

  // DEV-033 / R5：密码/令牌域只在显式密码、口令、令牌、兑换或重置密码/链接上下文命中；
  // 去掉泛词「有效」「分钟」「重置」单独触发——避免「有效登记」「重置统计/数据」被误分为密码有效期测试。
  if (/重置(?:密码|口令|链接|令牌)|密码重置|密码|口令|令牌|兑换|reset[_\s-]*(?:token|password)|password[_\s-]*reset|redeem/i.test(text)) {
    const ttlMs = ttlMsFor(text);
    add("BOUNDARY", "RESET_TTL_CHECK", { advanceMs: ttlMs - 1, ttlMs }, { valid: true });
    add("BOUNDARY", "RESET_TTL_CHECK", { advanceMs: ttlMs, ttlMs }, { valid: false });
    add("BOUNDARY", "RESET_TTL_CHECK", { advanceMs: ttlMs + 1, ttlMs }, { valid: false });
    add("REVERSE", "RESET_CONSUME_TWICE", { attempts: 2 }, { successCount: 1 });
    add("REVERSE", "RESET_CONSUME_RACE", { concurrency: 2 }, { successCount: 1 });
    return cases;
  }

  const routeMatch = /(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/[^\s，。、）)"']+)/i.exec(text);
  const routeMethod = routeMatch?.[1]?.toUpperCase() ?? "";
  const routePath = routeMatch?.[2] ?? "/api/tickets";

  // 以下按「具体业务动作/可观察预期」细分，顺序体现特异性（浏览器/生命周期/重启/权限状态流优先于泛化认领）
  if (/浏览器|单页工作台|页面可辨识/i.test(text)) {
    add("NORMAL", "TICKET_BROWSER_E2E", {
      driverKind: "browser", flow: ["register_ui", "claim_ui", "conflict_claim_ui", "complete_ui"], path: "/",
    }, { pageShowsMemberAndControls: true, listShowsRequiredColumns: true, failureShowsConcreteReason: true });
    return cases;
  }

  if (/npm ci|npm start|安装成功|正常停止|启停说明/i.test(text)) {
    add("NORMAL", "APP_INSTALL_START_STOP", {
      driverKind: "command", commands: ["npm ci", "npm start", "http_reachability_then_stop", "npm test", "npm run test:e2e"],
    }, { installExitCode: 0, startReachable: true, stoppedCleanly: true, testCommandsExitZero: true });
    return cases;
  }

  if (/重启|停止服务后.*重启/i.test(text)) {
    add("NORMAL", "TICKET_RESTART_READBACK", {
      restartCount: 1, method: "GET", path: routePath, preservedFields: ["id", "title", "creator", "status", "assignee"],
    }, { preserved: true, fieldsPreserved: ["id", "title", "creator", "status", "assignee"] });
    return cases;
  }

  if (/完成/.test(text) && /complete|403|依次返回/i.test(text)) {
    add("REVERSE", "TICKET_COMPLETE_AUTH_FLOW", {
      method: "POST", pathTemplate: routePath, sequenceStatuses: [403, 200, 409],
    }, { statuses: [403, 200, 409], finalStatus: "已完成", assigneeUnchanged: true });
    return cases;
  }

  if (/空字符串|纯空白|空标题|标题.*为空/.test(text)) {
    add("REVERSE", "TICKET_CREATE_INVALID_REJECT", {
      method: routeMethod || "POST", path: routePath, invalidTitles: ["", "   "],
    }, { status: 400, countUnchanged: true });
    return cases;
  }

  if (/认领|claim/i.test(text) && /并发|同时|仅一方|409/i.test(text)) {
    add("REVERSE", "TICKET_CLAIM_RACE", {
      concurrentClaimants: 2, method: "POST", pathTemplate: routePath,
    }, { successCount: 1, loserStatus: 409, loserCode: "CLAIM_CONFLICT", bothSeeSameAssignee: true, statusAfter: "处理中" });
    return cases;
  }

  if (/两次|工单号不同|不同的工单号/i.test(text) || (/登记|创建/.test(text) && (routeMethod === "POST" || /POST/i.test(text)))) {
    add("NORMAL", "TICKET_CREATE_DISTINCT", {
      method: "POST", path: routeMethod === "POST" ? routePath : "/api/tickets", count: 2,
    }, { statuses: [200, 200], distinctIds: true, initialStatus: "待处理", assigneeIsNull: true });
    return cases;
  }

  if (routeMethod === "GET" || /GET\s+\/api\//i.test(text)) {
    add("NORMAL", "TICKET_LIST_QUERY", {
      method: "GET", path: routeMatch?.[2] ?? routePath,
    }, { status: 200, ok: true, tickets: [] });
    return cases;
  }

  if (/\/api\//.test(text)) {
    const explicitStatus = /(?:返回|状态码)\s*(\d{3})/.exec(text)?.[1];
    if (explicitStatus) {
      add("NORMAL", "HTTP_ENDPOINT_CHECK", { method: routeMethod || "POST", path: routePath }, { status: Number(explicitStatus) });
      return cases;
    }
  }

  // 找不到可判定的结构化执行器：诚实标 NOT_RUN 与转人工量表，绝不发 GENERIC_SCENARIO / satisfied=true 假阳性
  const scenarioHash = sha256hex(text).slice(0, 16);
  add("NORMAL", "UNSUPPORTED_OPERATION_NOT_RUN", { requirementDigest: scenarioHash, needsHumanRubric: true }, { status: "NOT_RUN", needsHumanRubric: true });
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

  // DEV-033 / R5：通用布尔 oracle（satisfied=true）与 NOT_RUN 待补证占位不得被自动判为候选通过
  const hasForbiddenPlaceholder = suiteCases.some((c) => {
    const exp = (c.expect ?? {}) as Record<string, unknown>;
    const onlySatisfied = Object.keys(exp).length > 0 && Object.keys(exp).every((k) => k === "satisfied");
    return c.action === "GENERIC_SCENARIO" || c.action === "UNSUPPORTED_OPERATION_NOT_RUN" || onlySatisfied || exp.status === "NOT_RUN";
  });
  if (hasForbiddenPlaceholder) {
    addReason("PLACEHOLDER_FORBIDDEN: GENERIC_SCENARIO/satisfied-only/NOT_RUN placeholder cannot pass automatically; mark NOT_RUN and route to human rubric");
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
