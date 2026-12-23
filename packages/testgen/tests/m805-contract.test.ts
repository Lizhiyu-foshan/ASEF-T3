// M8-05 契约测试（统筹执笔 2026-12-23，backlog #M8-05＋评审 §四「独立生成测试」行）——实现方不得修改。
// 语义来源：评审「测试角色先从 AC 生成正常、反向和边界用例，旧版复现，实施者修复，在干净快照
// 复验」「故意移除关键行为应让对应测试变红（变异检测）」「模型不能改写验收预期」＋修复预算。
import { describe, it, expect } from "vitest";
import { buildTestPlan, verifyProtection, runCases, runDevLoop } from "../src/testgen";

const AT = "2026-12-23T00:00:00Z";
const digest = "sha256:" + "a".repeat(64);

// 冻结合同（M8-03 freeze 产物的 AC 形态）
const contract = {
  schema_version: "asef.task/v2",
  contract_id: "contract-1",
  contract_digest: digest,
  acceptance_criteria: [
    { ac_id: "AC-B1", given: "有效账号", when: "单击登录", then: "3 秒内成功页且仅一次请求", source_claims: ["C-1"] },
    { ac_id: "AC-B2", given: "双击登录", when: "请求在途", then: "不重复提交", source_claims: ["C-2"] },
  ],
};

// 被测实现：防连点（注入式——测试用例断言其行为）
function makeLogin(behavior: { dedupe: boolean }) {
  let inFlight = false;
  return (click: number): { sent: number } => {
    if (click === 2 && inFlight && behavior.dedupe) return { sent: 0 };
    if (click === 2 && inFlight && !behavior.dedupe) return { sent: 1 }; // 变异：去重被移除
    inFlight = true;
    return { sent: 1 };
  };
}

describe("从冻结合同生成 TestPlan（正常/反向/边界）", () => {
  it("每条 AC 生成 NORMAL＋REVERSE 用例，全部绑定 acId 与预期", () => {
    const r = buildTestPlan({ contract, harness: "testgen", at: AT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.cases.length).toBeGreaterThanOrEqual(contract.acceptance_criteria.length * 2);
    const acIds = new Set(r.plan.cases.map((c) => c.acId));
    expect(acIds).toEqual(new Set(["AC-B1", "AC-B2"]));
    expect(r.plan.cases.every((c) => c.assertion.length > 0)).toBe(true);
    expect(r.plan.protectedDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("保护摘要：任何用例改写 → verifyProtection false（模型不能改写验收预期）", () => {
    const r = buildTestPlan({ contract, harness: "testgen", at: AT });
    if (!r.ok) return;
    expect(verifyProtection(r.plan, r.plan.protectedDigest)).toBe(true);
    const tampered = { ...r.plan, cases: r.plan.cases.map((c) => ({ ...c, assertion: c.assertion.replace(/仅一次/, "允许多次") })) };
    expect(verifyProtection(tampered, r.plan.protectedDigest)).toBe(false);
  });
});

describe("执行与变异检测", () => {
  function plan() {
    return buildTestPlan({ contract, harness: "testgen", at: AT }) as { ok: true; plan: Parameters<typeof runCases>[0] };
  }

  it("正确实现（含去重）→ 全部用例 PASS", () => {
    const p = plan();
    const results = runCases(p.plan, (invocation: { fn: (click: number) => { sent: number }; calls: Array<number> }) => {
      const login = makeLogin({ dedupe: true });
      return invocation.calls.map((c) => login(c).sent);
    });
    expect(results.every((x) => x.status === "PASS")).toBe(true);
  });

  it("变异：故意移除去重 → 对应用例 FAIL（故意移除关键行为应让对应测试变红）", () => {
    const p = plan();
    const results = runCases(p.plan, (invocation: { fn: (click: number) => { sent: number }; calls: Array<number> }) => {
      const login = makeLogin({ dedupe: false });
      return invocation.calls.map((c) => login(c).sent);
    });
    expect(results.some((x) => x.status === "FAIL")).toBe(true);
  });
});

describe("先红后绿开发循环（修复预算）", () => {
  function plan() {
    return buildTestPlan({ contract, harness: "testgen", at: AT }) as { ok: true; plan: Parameters<typeof runCases>[0] };
  }

  it("红→修复→绿：attemptsUsed ≤ 预算，ACCEPTED", () => {
    const p = plan();
    let attempt = 0;
    const r = runDevLoop({
      plan: p.plan,
      maxAttempts: 3,
      run: () => {
        attempt += 1;
        const login = makeLogin({ dedupe: attempt >= 2 }); // 第 1 次红（无去重），第 2 次修复
        return (invocation: { calls: Array<number> }) => invocation.calls.map((c) => login(c).sent);
      },
    });
    expect(r).toMatchObject({ accepted: true });
    if (r.accepted) expect(r.attemptsUsed).toBeLessThanOrEqual(3);
  });

  it("预算耗尽仍红 → 不接受（BUDGET_EXHAUSTED）", () => {
    const p = plan();
    const r = runDevLoop({
      plan: p.plan,
      maxAttempts: 2,
      run: () => {
        const login = makeLogin({ dedupe: false }); // 永不修复
        return (invocation: { calls: Array<number> }) => invocation.calls.map((c) => login(c).sent);
      },
    });
    expect(r).toMatchObject({ accepted: false, code: "BUDGET_EXHAUSTED" });
  });
});
