// R5 结构化测试意图校验与编译器（DEV-033）：模型输出结构化前置/操作/可观察预期，程序校验驱动能力并编译真实 node:test。
// 原则：
//   - 禁止通用布尔 satisfied 替代真实观测；未知/不支持操作或路由标 NOT_RUN 并输出可审阅的人工量表；
//   - 幻觉路由（未在 apiRoutes 声明）、非法命令字符/未声明可执行文件、越权 UI 选择器均拦截；
//   - 存在任何必签 AC 未编译出可执行用例时，executableSuiteCode 为 null，绝不给出冒充全通过的套件。
import { createHash } from "node:crypto";

export type StepKind = "http" | "http_concurrent" | "restart_process" | "ui" | "command";

export interface StructuredStep {
  kind: StepKind;
  method?: string;
  path?: string;
  body?: unknown;
  headers?: Record<string, string>;
  requests?: Array<{ method: string; path: string; body?: unknown; headers?: Record<string, string> }>;
  command?: string;
  args?: string[];
  timeoutMs?: number;
  action?: string;
  selector?: string;
  value?: string;
  expect?: Record<string, unknown>;
}

export interface StructuredCaseSpec {
  caseId: string;
  acId: string;
  kind?: "NORMAL" | "BOUNDARY" | "REVERSE";
  title?: string;
  preconditions?: string[];
  steps: StructuredStep[];
}

export interface DriverCapabilities {
  baseUrl?: string;
  supportedStepKinds: string[];
  apiRoutes?: string[];
  uiSelectors?: string[];
  allowedCommands?: string[];
}

export interface CompiledCaseResult {
  caseId: string;
  acId: string;
  kind: "NORMAL" | "BOUNDARY" | "REVERSE";
  title: string;
  status: "COMPILED" | "NOT_RUN";
  steps: StructuredStep[];
  issues: string[];
  missingCapabilities: string[];
  humanRubric: string[];
}

export interface PlanValidationResult {
  overallStatus: "ALL_COMPILED" | "HAS_NOT_RUN";
  cases: CompiledCaseResult[];
  notRunCount: number;
  uncoveredMandatoryAcIds: string[];
  protectedDigest: string;
  executableSuiteCode: string | null;
  baseUrl: string | null;
}

const HTTP_EXPECT_KEYS = new Set([
  "status", "statuses", "jsonSubset", "jsonPathEquals", "jsonArrayLength", "bodyContains", "distinctBodyFieldFromStep",
]);
const COMMAND_EXPECT_KEYS = new Set(["exitCode", "stdoutContains"]);
const UI_EXPECT_KEYS = new Set(["visibleText", "textEquals", "visible"]);

function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    return "{" + Object.keys(value as Record<string, unknown>).sort().map((k) => JSON.stringify(k) + ":" + canonical((value as Record<string, unknown>)[k])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function matchRoute(actualMethod: string, actualPathRaw: string, declared: string[]): boolean {
  if (declared.length === 0) return true;
  const aPath = actualPathRaw.split("?")[0] ?? actualPathRaw;
  const aSegs = aPath.split("/").filter(Boolean);
  return declared.some((entry) => {
    const m = /^\s*([A-Za-z]+)\s+(\S+)\s*$/.exec(entry);
    if (!m) return false;
    if (m[1]!.toUpperCase() !== actualMethod.toUpperCase()) return false;
    // 路由声明侧同样剥离 ?query 模板（如 "GET /api/loans?bookCode=:bookCode" 与测试 "/api/loans?bookCode=BK1" 都按路径段 /api/loans 匹配）
    const declaredPathOnly = (m[2] ?? "").split("?")[0] ?? "";
    const pSegs = declaredPathOnly.split("/").filter(Boolean);
    if (pSegs.length !== aSegs.length) return false;
    return pSegs.every((p, i) => {
      const a = aSegs[i] ?? "";
      return p.startsWith(":") || p.startsWith("{") || a.startsWith("{{") || p === a;
    });
  });
}

function checkExpectShape(exp: unknown, allowedKeys: Set<string>, kindLabel: string, stepIdx: number): string[] {
  const issues: string[] = [];
  if (!isPlainObject(exp) || Object.keys(exp).length === 0) {
    return [`MISSING_CONCRETE_ORACLE:${kindLabel} step ${stepIdx} requires non-empty concrete expect`];
  }
  for (const k of Object.keys(exp)) {
    if (k === "satisfied") issues.push(`GENERIC_ORACLE_FORBIDDEN:satisfied boolean cannot substitute real observation at step ${stepIdx}`);
    else if (!allowedKeys.has(k)) issues.push(`UNKNOWN_EXPECT_KEY:${k} at ${kindLabel} step ${stepIdx}`);
  }
  if (exp.status === "NOT_RUN") issues.push(`NOT_RUN_PLACEHOLDER_ORACLE at step ${stepIdx}`);
  return issues;
}

function collectFileSizes(v: unknown): number[] {
  if (v === null || typeof v !== "object") return [];
  if (Array.isArray(v)) return v.flatMap(collectFileSizes);
  const out: number[] = [];
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (k === "fileSize" && typeof val === "number") out.push(val);
    else if (val !== null && typeof val === "object") out.push(...collectFileSizes(val));
  }
  return out;
}

function describeStepForHuman(st: StructuredStep): string {
  if (st.kind === "http") return `执行 HTTP ${String(st.method ?? "GET").toUpperCase()} ${String(st.path ?? "")}${st.body !== undefined ? " 请求体=" + JSON.stringify(st.body) : ""}，预期观测=${JSON.stringify(st.expect ?? {})}`;
  if (st.kind === "http_concurrent") return `并发发出 ${st.requests?.length ?? 0} 个请求（${(st.requests ?? []).map((r) => `${r.method} ${r.path}`).join("；")}），预期状态集合=${JSON.stringify(st.expect?.statusesUnordered ?? st.expect?.statuses)}`;
  if (st.kind === "restart_process") return "真实停止并重启被测服务进程（保持同一持久数据目录/数据库路径），确认服务恢复可用";
  if (st.kind === "ui") return `浏览器界面操作 ${st.action ?? ""} 选择器 ${st.selector ?? ""}${st.value ? " 值=" + st.value : ""}，预期界面观测=${JSON.stringify(st.expect ?? {})}`;
  return `在目标目录执行命令 ${st.command ?? ""} ${(st.args ?? []).join(" ")}，预期=${JSON.stringify(st.expect ?? {})}`;
}

export function validateAndCompilePlan(input: {
  acs: Array<{ id: string; mandatory?: boolean }>;
  cases: StructuredCaseSpec[];
  capabilities: DriverCapabilities;
}): PlanValidationResult {
  const caps = input.capabilities;
  const supported = new Set(caps.supportedStepKinds ?? []);
  const defaultCmds = caps.allowedCommands ?? ["npm", "node"];

  const compiledCases: CompiledCaseResult[] = input.cases.map((c, cIdx) => {
    const issues: string[] = [];
    const missingCapabilities: string[] = [];
    const title = c.title || c.caseId || `case-${cIdx}`;
    const steps = Array.isArray(c.steps) ? c.steps : [];

    const rubric: string[] = [
      `【前置条件】${(c.preconditions && c.preconditions.length > 0) ? c.preconditions.join("；") : "见 AC " + c.acId + " given 条件"}`,
      `【验收条款】${c.acId} — ${title}`,
      ...steps.map((s, i) => `【人工步骤 ${i + 1}】${describeStepForHuman(s)}`),
      "【人工判定】逐步记录实际状态码/响应字段/列表数量/界面可见结果/进程退出码；任一步不符合预期则判 FAIL，全部符合且无遗漏证据则判 PASS。",
    ];

    if (steps.length === 0) issues.push("NO_EXECUTABLE_STEPS: case has no steps");

    for (let i = 0; i < steps.length; i++) {
      const st = steps[i]!;
      if (!st || typeof st.kind !== "string" || !["http", "http_concurrent", "restart_process", "ui", "command"].includes(st.kind)) {
        issues.push(`UNKNOWN_STEP_KIND at step ${i}`);
        missingCapabilities.push("unsupported_step_kind");
        continue;
      }
      if (!supported.has(st.kind)) {
        issues.push(`UNSUPPORTED_STEP_KIND:${st.kind}`);
        missingCapabilities.push(st.kind);
      }

      if (st.kind === "http") {
        const method = String(st.method ?? "").toUpperCase();
        const path = String(st.path ?? "");
        if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(method) || !path.startsWith("/")) {
          issues.push(`INVALID_HTTP_STEP at step ${i}`);
        } else if (!matchRoute(method, path, caps.apiRoutes ?? [])) {
          issues.push(`UNDECLARED_ROUTE:${method} ${path.split("?")[0]} (not in approved apiRoutes)`);
        }
        issues.push(...checkExpectShape(st.expect, HTTP_EXPECT_KEYS, "http", i));
        // 通用算术不变量自检：请求体若携带 contentBase64，断言的 fileSize 必须等于其真实解码字节数（防测试作者把 Base64 字符串长度或手误常数当字节数）
        const bodyObj = st.body !== null && typeof st.body === "object" ? (st.body as Record<string, unknown>) : null;
        const b64 = bodyObj && typeof bodyObj.contentBase64 === "string" ? bodyObj.contentBase64 : null;
        if (b64 !== null && b64.length > 0 && isPlainObject(st.expect)) {
          const decodedBytes = Buffer.from(b64, "base64").length;
          const assertedSizes = collectFileSizes(st.expect.jsonSubset);
          for (const sz of assertedSizes) {
            if (sz !== decodedBytes) issues.push(`BASE64_FILESIZE_MISMATCH:http step ${i} contentBase64 decodes to ${decodedBytes} bytes, but jsonSubset asserts fileSize=${sz}`);
          }
        }
        if (isPlainObject(st.expect) && st.expect.distinctBodyFieldFromStep !== undefined) {
          const d = st.expect.distinctBodyFieldFromStep as Record<string, unknown>;
          if (!isPlainObject(d) || typeof d.field !== "string" || !Number.isInteger(d.otherStep) || Number(d.otherStep) < 0 || Number(d.otherStep) >= i) {
            issues.push(`INVALID_DISTINCT_FIELD_REF at step ${i} (otherStep must reference an earlier step)`);
          }
        }
      } else if (st.kind === "http_concurrent") {
        const reqs = Array.isArray(st.requests) ? st.requests : [];
        if (reqs.length < 2) issues.push(`HTTP_CONCURRENT_NEEDS_MULTIPLE_REQUESTS at step ${i}`);
        for (const r of reqs) {
          const m = String(r.method ?? "").toUpperCase();
          const p = String(r.path ?? "");
          if (!matchRoute(m, p, caps.apiRoutes ?? [])) issues.push(`UNDECLARED_ROUTE:${m} ${p.split("?")[0]}`);
        }
        if (!isPlainObject(st.expect)) {
          issues.push(`MISSING_CONCRETE_ORACLE:http_concurrent requires statuses or statusesUnordered at step ${i}`);
        } else {
          for (const k of Object.keys(st.expect)) {
            if (k !== "statuses" && k !== "statusesUnordered") issues.push(`UNKNOWN_EXPECT_KEY:${k} on http_concurrent step ${i} (forbid generic boolean oracles)`);
          }
          const arr = (st.expect.statusesUnordered ?? st.expect.statuses) as unknown;
          if (!Array.isArray(arr) || arr.length !== reqs.length || !arr.every((x) => Number.isInteger(x))) {
            issues.push(`STATUS_LIST_LENGTH_MISMATCH:http_concurrent step ${i} statuses must list ${reqs.length} integer codes`);
          }
        }
      } else if (st.kind === "command") {
        const cmdLine = `${String(st.command ?? "")} ${(st.args ?? []).join(" ")}`.trim();
        if (!st.command || /[;&|><`$\n\r()]/.test(cmdLine)) {
          issues.push(`UNSAFE_COMMAND at step ${i}: shell operators/substitutions are forbidden`);
        }
        const baseExe = String(st.command ?? "").split(/[\\/]/).pop()!.replace(/\.(cmd|exe|bat)$/i, "").toLowerCase();
        if (!defaultCmds.map((x) => x.toLowerCase()).includes(baseExe)) {
          issues.push(`UNDECLARED_COMMAND:${baseExe}`);
        }
        const expIssues = checkExpectShape(st.expect, COMMAND_EXPECT_KEYS, "command", i);
        issues.push(...expIssues);
        if (isPlainObject(st.expect) && typeof st.expect.exitCode !== "number") {
          issues.push(`MISSING_CONCRETE_ORACLE:command step ${i} must assert numeric exitCode`);
        }
      } else if (st.kind === "ui") {
        if (Array.isArray(caps.uiSelectors) && caps.uiSelectors.length > 0 && st.selector && !caps.uiSelectors.includes(st.selector)) {
          issues.push(`UNDECLARED_UI_SELECTOR:${st.selector}`);
        }
        issues.push(...checkExpectShape(st.expect, UI_EXPECT_KEYS, "ui", i));
      }
    }

    // 若驱动能力整体缺少所需 step kind，补记对应缺失能力说明
    const status: "COMPILED" | "NOT_RUN" = issues.length === 0 ? "COMPILED" : "NOT_RUN";
    return {
      caseId: c.caseId || `case-${cIdx}`,
      acId: String(c.acId ?? ""),
      kind: c.kind ?? "NORMAL",
      title,
      status,
      steps: status === "COMPILED" ? steps : [],
      issues,
      missingCapabilities,
      humanRubric: status === "NOT_RUN" ? rubric : [],
    };
  });

  const uncoveredMandatoryAcIds: string[] = [];
  for (const ac of input.acs) {
    if (ac.mandatory === false) continue;
    const hasCompiled = compiledCases.some((c) => c.acId === ac.id && c.status === "COMPILED");
    if (!hasCompiled) uncoveredMandatoryAcIds.push(ac.id);
  }

  const notRunCount = compiledCases.filter((c) => c.status === "NOT_RUN").length;
  const overallStatus = notRunCount === 0 && uncoveredMandatoryAcIds.length === 0 && compiledCases.length > 0 ? "ALL_COMPILED" : "HAS_NOT_RUN";

  const protectedDigest = "sha256:" + sha256Hex(canonical(compiledCases));
  const planForSource = {
    baseUrl: caps.baseUrl ?? null,
    protectedDigest,
    cases: compiledCases.filter((c) => c.status === "COMPILED"),
  };
  const executableSuiteCode = overallStatus === "ALL_COMPILED" ? renderNodeTestSource(planForSource) : null;

  return {
    overallStatus,
    cases: compiledCases,
    notRunCount,
    uncoveredMandatoryAcIds,
    protectedDigest,
    executableSuiteCode,
    baseUrl: caps.baseUrl ?? null,
  };
}

export function compilePlanToNodeTestSource(plan: PlanValidationResult): string {
  const compiledOnly = plan.cases.filter((c) => c.status === "COMPILED");
  return renderNodeTestSource({ baseUrl: plan.baseUrl, protectedDigest: plan.protectedDigest, cases: compiledOnly });
}

/** R5 模型提示词：要求模型输出结构化前置/操作/可观察预期 JSON，禁止 satisfied 通用布尔。 */
export function buildStructuredTestgenPrompt(input: {
  acs: Array<{ id: string; given?: string; when?: string; then?: string }>;
  capabilities: DriverCapabilities;
  domainNotes?: string;
}): string {
  return [
    "你是独立的测试设计角色（test-author），与产品实现者分开授权。请为下列验收标准（AC）设计结构化测试意图 JSON，不要写产品实现代码。",
    "硬性规则：",
    "1) 只能使用给定 capabilities 支持的步骤类型与已声明的 apiRoutes / uiSelectors；不得编造未声明的路由或选择器。",
    "2) 禁止用 { satisfied: true } 等通用布尔冒充断言；每步 expect 必须给出具体可观察预期（如 status、statusesUnordered、jsonSubset、jsonArrayLength、distinctBodyFieldFromStep、exitCode 等）。",
    "3) 操作无法映射到受支持驱动时，不要伪造可执行步骤——在 steps 中如实填写最接近的步骤形状（程序会判 NOT_RUN 并转人工量表）。",
    "4) 重叠/并发冲突用 http_concurrent 与 statusesUnordered（顺序不确定），并追加一次 http 回读确认状态与数量。",
    `capabilities: ${JSON.stringify(input.capabilities)}`,
    input.domainNotes ? `领域补充：${input.domainNotes}` : "",
    `acceptance_criteria: ${JSON.stringify(input.acs)}`,
    '只输出 JSON：{ "cases": [ { "caseId": "...", "acId": "...", "kind": "NORMAL|BOUNDARY|REVERSE", "title": "...", "preconditions": ["..."], "steps": [ ... ] } ] }',
  ].filter(Boolean).join("\n");
}

/** 解析模型文本中的 JSON（支持 ```json 围栏或首尾花括号截取）；结构不合法直接 throw，由上层判 NOT_RUN/人工处理，绝不放宽。 */
export function parseStructuredIntentsFromModelText(text: string): { cases: StructuredCaseSpec[] } {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence ? fence[1]! : text;
  const s = candidate.indexOf("{");
  const e = candidate.lastIndexOf("}");
  if (s < 0 || e <= s) throw new Error("MODEL_INTENT_JSON_NOT_FOUND: no JSON object in model response");
  const parsed: unknown = JSON.parse(candidate.slice(s, e + 1));
  if (!isPlainObject(parsed) || !Array.isArray(parsed.cases)) {
    throw new Error("MODEL_INTENT_SCHEMA_INVALID: expected { cases: [...] }");
  }
  return { cases: parsed.cases as StructuredCaseSpec[] };
}

function renderNodeTestSource(plan: { baseUrl: string | null; protectedDigest: string; cases: unknown[] }): string {
  const embedded = JSON.stringify(plan.cases, null, 2);
  return [
    "// Auto-generated by ASEF R5 structured-compiler — protected test suite (do not edit in product implementation).",
    `// protectedDigest: ${plan.protectedDigest}`,
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import { spawnSync } from "node:child_process";',
    "",
    `const PLAN_CASES = ${embedded};`,
    `const DEFAULT_BASE_URL = ${JSON.stringify(plan.baseUrl ?? "")};`,
    "let __hooksPromise = null;",
    "async function getHooks() {",
    "  if (!__hooksPromise) {",
    "    const mp = process.env.ASEF_HOOKS_MODULE;",
    "    assert.ok(mp, 'ASEF_HOOKS_MODULE env var is required for restart_process/ui hooks');",
    "    __hooksPromise = import(mp);",
    "  }",
    "  return __hooksPromise;",
    "}",
    "",
    "function getByPath(obj, dotPath) {",
    "  if (dotPath === '' || dotPath === null || dotPath === undefined) return obj;",
    "  return String(dotPath).split('.').reduce((acc, key) => (acc !== null && acc !== undefined && typeof acc === 'object' ? acc[key] : undefined), obj);",
    "}",
    "function isSubset(expected, actual) {",
    "  if (expected === null || typeof expected !== 'object') return Object.is(expected, actual);",
    "  if (Array.isArray(expected)) {",
    "    if (!Array.isArray(actual) || actual.length !== expected.length) return false;",
    "    return expected.every((e, i) => isSubset(e, actual[i]));",
    "  }",
    "  if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return false;",
    "  return Object.keys(expected).every((k) => Object.prototype.hasOwnProperty.call(actual, k) && isSubset(expected[k], actual[k]));",
    "}",
    "function substitute(input, results) {",
    "  if (Array.isArray(input)) return input.map((v) => substitute(v, results));",
    "  if (input !== null && typeof input === 'object') return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, substitute(v, results)]));",
    "  if (typeof input !== 'string') return input;",
    "  const whole = /^\\{\\{step(\\d+)\\.([^}]+)\\}\\}$/.exec(input);",
    "  if (whole) return getByPath(results[Number(whole[1])]?.json, whole[2]);",
    "  return input.replace(/\\{\\{step(\\d+)\\.([^}]+)\\}\\}/g, (_m, idx, p) => String(getByPath(results[Number(idx)]?.json, p) ?? ''));",
    "}",
    "async function doFetch(base, method, path, body, headers) {",
    "  const url = path.startsWith('http://') || path.startsWith('https://') ? path : base.replace(/\\/$/, '') + path;",
    "  const res = await fetch(url, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(headers || {}) }, body: body === undefined ? undefined : JSON.stringify(body) });",
    "  const text = await res.text();",
    "  let json = null;",
    "  try { json = JSON.parse(text); } catch {}",
    "  return { status: res.status, text, json, statuses: [res.status] };",
    "}",
    "function assertExpect(rec, exp, results) {",
    "  if (!exp) return;",
    "  if (typeof exp.status === 'number') assert.equal(rec.status, exp.status, 'status mismatch: got ' + rec.status + ' body=' + String(rec.text || '').slice(0, 400));",
    "  if (Array.isArray(exp.statuses)) assert.deepEqual(rec.statuses, exp.statuses, 'statuses mismatch: got ' + JSON.stringify(rec.statuses));",
    "  if (Array.isArray(exp.statusesUnordered)) {",
    "    const got = [...(rec.statuses || [])].map(Number).sort((a, b) => a - b);",
    "    const want = [...exp.statusesUnordered].map(Number).sort((a, b) => a - b);",
    "    assert.deepEqual(got, want, 'unordered statuses mismatch: got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));",
    "  }",
    "  if (exp.jsonSubset !== undefined) assert.ok(isSubset(exp.jsonSubset, rec.json), 'jsonSubset mismatch: expected ' + JSON.stringify(exp.jsonSubset) + ' within ' + JSON.stringify(rec.json).slice(0, 600));",
    "  if (exp.jsonPathEquals && typeof exp.jsonPathEquals === 'object') {",
    "    for (const [k, v] of Object.entries(exp.jsonPathEquals)) assert.deepEqual(getByPath(rec.json, k), v, 'jsonPathEquals mismatch at ' + k);",
    "  }",
    "  if (exp.jsonArrayLength) {",
    "    const arr = getByPath(rec.json, exp.jsonArrayLength.path);",
    "    assert.ok(Array.isArray(arr), 'expected array at path ' + exp.jsonArrayLength.path + ', got ' + JSON.stringify(rec.json).slice(0, 400));",
    "    assert.equal(arr.length, exp.jsonArrayLength.length, 'array length mismatch at ' + exp.jsonArrayLength.path);",
    "  }",
    "  if (Array.isArray(exp.bodyContains)) for (const s of exp.bodyContains) assert.ok(String(rec.text || rec.stdout || '').includes(s), 'body/stdout must contain: ' + s);",
    "  if (exp.distinctBodyFieldFromStep) {",
    "    const a = getByPath(rec.json, exp.distinctBodyFieldFromStep.field);",
    "    const b = getByPath(results[exp.distinctBodyFieldFromStep.otherStep]?.json, exp.distinctBodyFieldFromStep.field);",
    "    assert.notEqual(a, b, 'expected distinct ' + exp.distinctBodyFieldFromStep.field + ' from step ' + exp.distinctBodyFieldFromStep.otherStep);",
    "    assert.notEqual(a, undefined, 'distinct field missing in current response');",
    "  }",
    "  if (typeof exp.exitCode === 'number') assert.equal(rec.exitCode, exp.exitCode, 'command exitCode mismatch: stderr=' + String(rec.stderr || '').slice(0, 400));",
    "  if (Array.isArray(exp.stdoutContains)) for (const s of exp.stdoutContains) assert.ok(String(rec.stdout || '').includes(s), 'stdout must contain: ' + s);",
    "  if (typeof exp.visibleText === 'string') assert.ok(String(rec.observation?.visibleText ?? rec.text ?? '').includes(exp.visibleText), 'UI visibleText missing: ' + exp.visibleText);",
    "  if (typeof exp.textEquals === 'string') assert.equal(rec.observation?.text, exp.textEquals);",
    "  if (typeof exp.visible === 'boolean') assert.equal(rec.observation?.visible, exp.visible);",
    "}",
    "",
    "for (const tc of PLAN_CASES) {",
    "  test(tc.acId + ' ' + tc.caseId + ' ' + tc.title, async () => {",
    "    const base = process.env.BASE_URL || DEFAULT_BASE_URL;",
    "    const results = [];",
    "    for (let i = 0; i < tc.steps.length; i++) {",
    "      const st = tc.steps[i];",
    "      if (st.kind === 'http') {",
    "        const rec = await doFetch(base, st.method, substitute(st.path, results), st.body === undefined ? undefined : substitute(st.body, results), st.headers);",
    "        results.push(rec);",
    "        assertExpect(rec, substitute(st.expect, results), results);",
    "      } else if (st.kind === 'http_concurrent') {",
    "        const rs = await Promise.all(st.requests.map((r) => doFetch(base, r.method, substitute(r.path, results), r.body === undefined ? undefined : substitute(r.body, results), r.headers)));",
    "        const rec = { status: -1, statuses: rs.map((x) => x.status), bodies: rs.map((x) => x.json), text: rs.map((x) => x.text).join('\\n') };",
    "        results.push(rec);",
    "        assertExpect(rec, substitute(st.expect, results), results);",
    "      } else if (st.kind === 'restart_process') {",
    "        const hooks = await getHooks();",
    "        assert.equal(typeof hooks.restartServer, 'function', 'driver hooks must export restartServer()');",
    "        const ok = await hooks.restartServer();",
    "        assert.ok(ok, 'restartServer hook must confirm server restarted and ready');",
    "        results.push({ restarted: true });",
    "      } else if (st.kind === 'command') {",
    "        const r = spawnSync(st.command, st.args || [], { encoding: 'utf8', shell: false, timeout: st.timeoutMs || 60000 });",
    "        const rec = { exitCode: r.status ?? -1, stdout: r.stdout || '', stderr: r.stderr || '', text: r.stdout || '' };",
    "        results.push(rec);",
    "        assertExpect(rec, st.expect, results);",
    "      } else if (st.kind === 'ui') {",
    "        const hooks = await getHooks();",
    "        assert.equal(typeof hooks.uiStep, 'function', 'driver hooks must export uiStep(step, results)');",
    "        const obs = await hooks.uiStep(substitute(st, results), results);",
    "        const rec = { observation: obs };",
    "        results.push(rec);",
    "        assertExpect(rec, st.expect, results);",
    "      }",
    "    }",
    "  });",
    "}",
    "",
  ].join("\n");
}
