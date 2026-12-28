// TDD: 编译器 matchRoute 对 apiRoutes 中带 ?query 的路由声明与测试 path 双向剥离 query 归一；同时幻觉路由/多余段/错方法仍严格拒收。
import { describe, it, expect } from "vitest";
import { validateAndCompilePlan } from "../src/structured-compiler";

const apiRoutes = ["POST /api/books", "GET /api/loans?bookCode=:bookCode", "POST /api/loans"];
const acs = [{ id: "AC-1", given: "g", when: "w", then: "t" }, { id: "AC-2", given: "g", when: "w", then: "t" }];
const caps = { supportedStepKinds: ["http", "http_concurrent"], apiRoutes };

describe("R5 编译器路由匹配 query 归一化（apiRoutes 带 ?query 声明兼容）", () => {
  it("apiRoutes 声明 GET /api/loans?bookCode=:bookCode 时，测试 /api/loans?bookCode=X 或 /api/loans 均可编译；http_concurrent 同样适用", () => {
    const cases = [
      { caseId: "c1", acId: "AC-1", kind: "NORMAL", title: "t1", steps: [
        { kind: "http", method: "POST", path: "/api/books", body: { code: "X1" }, expect: { status: 201 } },
        { kind: "http", method: "GET", path: "/api/loans?bookCode=X1", expect: { status: 200 } },
        { kind: "http", method: "GET", path: "/api/loans", expect: { status: 200 } },
      ] },
      { caseId: "c2", acId: "AC-2", kind: "REVERSE", title: "t2", steps: [
        { kind: "http_concurrent", requests: [{ method: "POST", path: "/api/loans", body: { bookCode: "X2" } }, { method: "POST", path: "/api/loans", body: { bookCode: "X2" } }], expect: { statusesUnordered: [201, 409] } },
      ] },
    ];
    const plan = validateAndCompilePlan({ acs, cases: cases as never, capabilities: caps });
    expect(plan.overallStatus).toBe("ALL_COMPILED");
    for (const c of plan.cases) expect(c.issues).toEqual([]);
  });

  it("不放松路由守卫：幻觉路径、多余路径段、错误 HTTP 方法仍报 UNDECLARED_ROUTE", () => {
    for (const bad of [
      { kind: "http", method: "GET", path: "/api/other?bookCode=X", expect: { status: 200 } },
      { kind: "http", method: "GET", path: "/api/loans/BK1/extra", expect: { status: 200 } },
      { kind: "http", method: "DELETE", path: "/api/loans?bookCode=X", expect: { status: 200 } },
    ]) {
      const cases = [{ caseId: "bad1", acId: "AC-1", kind: "REVERSE", title: "bad", steps: [bad] }];
      const plan = validateAndCompilePlan({ acs: [acs[0]], cases: cases as never, capabilities: caps });
      expect(plan.overallStatus).not.toBe("ALL_COMPILED");
      const issues = (plan.cases[0] as { issues?: string[] }).issues || [];
      expect(issues.some((i) => i.includes("UNDECLARED_ROUTE"))).toBe(true);
    }
  });
});
