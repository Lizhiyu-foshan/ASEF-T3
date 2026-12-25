// S02 语义测试生成与独立判定契约测试（统筹执笔 2026-12-25，§5.3/§8/G05）——测试受保护，实现方不得修改。
import { describe, it, expect } from "vitest";
import {
  buildSemanticSuite, runSemanticDriver, judgeSuite,
  type SemanticDriver, type SemanticSuite, type SemanticCase,
} from "../src/semantic";

const SHA = "a".repeat(40);
const DIGEST = "sha256:" + "b".repeat(64);

function a1Contract() {
  return {
    contract_id: "task-A1", contract_digest: DIGEST,
    acceptance_criteria: [{ id: "AC-A1", given: "375px 视口", when: "单击登录一次", then: "仅一次请求且在 3 秒内进入成功页" }],
  };
}
function a2Contract(text = "10 分钟内有效，恰到期即失效，只能使用一次") {
  return {
    contract_id: "task-A2", contract_digest: DIGEST,
    acceptance_criteria: [{ id: "AC-A2", given: "已签发重置链接", when: "过期时间边界兑换", then: text }],
  };
}

// 模拟正确被测系统（只根据 action 和 params 计算观测，完全看不到 expect）
function correctDriver(): SemanticDriver {
  return (step) => {
    const { action, params } = step;
    if (action === "LOGIN_TAP") return { requests: 1 };
    if (action === "LOGIN_CLOCK_CHECK") return { accepted: Number(params.advanceMs) <= Number(params.deadlineMs) };
    if (action === "LOGIN_EXPIRED_ACCOUNT") return { staysOnLogin: true, clearMessage: true };
    if (action === "RESET_TTL_CHECK") return { valid: Number(params.advanceMs) < Number(params.ttlMs) };
    if (action === "RESET_CONSUME_TWICE" || action === "RESET_CONSUME_RACE") return { successCount: 1 };
    return {};
  };
}

describe("S02-A 业务语义区分与阈值提取", () => {
  it("A1 登录与 A2 有效期生成完全不同的动作与参数（不再同序列）", () => {
    const a = buildSemanticSuite(a1Contract());
    const b = buildSemanticSuite(a2Contract());
    const actionsA = a.cases.map((c) => c.action);
    const actionsB = b.cases.map((c) => c.action);
    expect(actionsA).toContain("LOGIN_TAP");
    expect(actionsB).toContain("RESET_TTL_CHECK");
    expect(actionsA.some((x) => actionsB.includes(x))).toBe(false); // 动作类型零重叠
    expect(JSON.stringify(a.cases)).not.toBe(JSON.stringify(b.cases));
  });

  it("A2 改时限 10 分钟→600000：边界提取 599999 有效、600000 失效、600001 失效；改 15 分钟自动变 899999", () => {
    const b10 = buildSemanticSuite(a2Contract("改为 10 分钟有效期，10 分钟内有效，过期失效"));
    const ttl = b10.cases.filter((c) => c.action === "RESET_TTL_CHECK");
    expect(ttl.map((c) => c.params.advanceMs)).toEqual([599999, 600000, 600001]);
    expect(ttl.map((c) => c.expect.valid)).toEqual([true, false, false]); // A2 恰 600000 失效

    const b15 = buildSemanticSuite(a2Contract("15 分钟有效，到期失效，一次性使用"));
    expect(b15.cases.filter((c) => c.action === "RESET_TTL_CHECK").map((c) => c.params.advanceMs)).toEqual([899999, 900000, 900001]);
  });

  it("A1 受控时钟 2999 通过、3000 通过、3001 失败（3000 恰点通过）", () => {
    const a = buildSemanticSuite(a1Contract());
    const clk = a.cases.filter((c) => c.action === "LOGIN_CLOCK_CHECK");
    expect(clk.map((c) => c.params.advanceMs)).toEqual([2999, 3000, 3001]);
    expect(clk.map((c) => c.expect.accepted)).toEqual([true, true, false]);
  });
});

describe("S02-B 驱动不知期望答案，且跑正确系统能 PASS", () => {
  it("runSemanticDriver 只把 { action, params } 给驱动（绝不泄露 expect/then/caseId）且正确系统 accepted=true", async () => {
    const suite = buildSemanticSuite(a1Contract());
    const leaked: string[] = [];
    const base = correctDriver();
    const driver: SemanticDriver = (step) => {
      const keys = Object.keys(step as unknown as Record<string, unknown>);
      if (!("action" in (step as object)) || !("params" in (step as object)) || keys.length !== 2) leaked.push(keys.join(","));
      if ("expect" in (step as object) || "then" in (step as object)) leaked.push("LEAK");
      return base(step);
    };
    const r = await runSemanticDriver(suite, driver);
    expect(leaked).toEqual([]);
    expect(r.observations.length).toBe(suite.requiredCaseIds.length);
    const j = judgeSuite({
      suite, expectedProtectedDigest: suite.protectedDigest,
      subjectSha: SHA, executedCount: r.observations.length,
      observations: r.observations, casesObserved: r.casesObserved,
    });
    expect(j.accepted).toBe(true);
    expect(j.reasons).toEqual([]);
  });
});

describe("S02-C 退化注入必须全部被检出（A1 双请求/A2 旧时限与重复兑换）", () => {
  it("A1 退化『双请求』被 LOGIN_TAP 检出", async () => {
    const suite = buildSemanticSuite(a1Contract());
    const base = correctDriver();
    const buggy: SemanticDriver = (s) => s.action === "LOGIN_TAP" ? { requests: 2 } : base(s);
    const r = await runSemanticDriver(suite, buggy);
    const j = judgeSuite({ suite, expectedProtectedDigest: suite.protectedDigest, subjectSha: SHA, executedCount: r.observations.length, observations: r.observations, casesObserved: r.casesObserved });
    expect(j.accepted).toBe(false);
    expect(j.failedCaseIds.length).toBeGreaterThanOrEqual(1);
  });

  it("A2 退化『旧 15 分钟有效期』与『允许重复兑换』分别被检出", async () => {
    const suite = buildSemanticSuite(a2Contract("改为 10 分钟内有效，只能使用一次"));
    const base = correctDriver();
    const oldTtlBuggy: SemanticDriver = (s) => s.action === "RESET_TTL_CHECK" ? { valid: Number(s.params.advanceMs) < 900000 } : base(s);
    const r1 = await runSemanticDriver(suite, oldTtlBuggy);
    expect(judgeSuite({ suite, expectedProtectedDigest: suite.protectedDigest, subjectSha: SHA, executedCount: r1.observations.length, observations: r1.observations, casesObserved: r1.casesObserved }).accepted).toBe(false);

    const reuseBuggy: SemanticDriver = (s) => s.action === "RESET_CONSUME_TWICE" ? { successCount: 2 } : base(s);
    const r2 = await runSemanticDriver(suite, reuseBuggy);
    expect(judgeSuite({ suite, expectedProtectedDigest: suite.protectedDigest, subjectSha: SHA, executedCount: r2.observations.length, observations: r2.observations, casesObserved: r2.casesObserved }).accepted).toBe(false);
  });
});

describe("S02-D G05 七类缺证/清空拒绝", () => {
  async function goodRun() {
    const suite = buildSemanticSuite(a1Contract());
    const r = await runSemanticDriver(suite, correctDriver());
    return { suite, r };
  }
  function judge(base: { suite: SemanticSuite; r: { observations: Array<{ caseId: string; observed: Record<string, unknown> }>; casesObserved: SemanticCase[] } }, over: Record<string, unknown> = {}) {
    return judgeSuite({
      suite: base.suite, expectedProtectedDigest: base.suite.protectedDigest,
      subjectSha: SHA, executedCount: base.r.observations.length,
      observations: base.r.observations, casesObserved: base.r.casesObserved,
      ...over,
    });
  }

  it("缺 subjectSha 拒绝", async () => {
    const g = await goodRun();
    expect(judge(g, { subjectSha: undefined }).accepted).toBe(false);
    expect(judge(g, { subjectSha: " " }).accepted).toBe(false);
  });
  it("缺执行数或执行数不足拒绝", async () => {
    const g = await goodRun();
    expect(judge(g, { executedCount: undefined }).accepted).toBe(false);
    expect(judge(g, { executedCount: 0 }).accepted).toBe(false);
  });
  it("空必需清单拒绝", async () => {
    const g = await goodRun();
    expect(judge(g, { suite: { ...g.suite, requiredCaseIds: [] } }).accepted).toBe(false);
  });
  it("空用例 / 清空受保护用例拒绝", async () => {
    const g = await goodRun();
    expect(judge(g, { casesObserved: [] }).accepted).toBe(false);
    expect(judge(g, { suite: { ...g.suite, cases: [] } }).accepted).toBe(false);
  });
  it("篡改受保护预期但自己报新哈希仍拒绝（独立保管摘要为准）", async () => {
    const g = await goodRun();
    const mutatedCases: SemanticCase[] = g.r.casesObserved.map((c, i) => i === 0 ? { ...c, expect: { ...c.expect, requests: 99 } } : c);
    expect(judge(g, { casesObserved: mutatedCases }).accepted).toBe(false);
  });
  it("缺必需用例观测（UNCOVERED）与零请求（requests: 0）拒绝", async () => {
    const g = await goodRun();
    const dropped = g.r.observations.slice(1);
    expect(judge(g, { observations: dropped }).accepted).toBe(false);
    const zeroReq = g.r.observations.map((o, i) => i === 0 ? { ...o, requests: 0 } : o);
    expect(judge(g, { observations: zeroReq }).accepted).toBe(false);
  });
});
