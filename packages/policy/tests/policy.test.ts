// 验收测试（合同）——统筹对话执笔，实现方（Kimi）不得修改。
import { describe, it, expect } from "vitest";
import {
  classifyAction,
  evaluate,
  checkBudget,
  route,
  levelRank,
  type PolicyRequest,
  type RouteCandidate,
} from "../src/policy";

const T0 = "2026-12-14T00:00:00Z";
const LATER = "2027-01-01T00:00:00Z";

const budget = { attempts: 3, handoffs: 2, fixes: 2, activeMinutes: 90, costUsdCents: 2000 };
const usageZero = { attempts: 0, handoffs: 0, fixes: 0, activeMinutes: 0, costUsdCents: 0 };

function req(partial: Partial<PolicyRequest>): PolicyRequest {
  return {
    actionType: "query",
    budgetUsage: usageZero,
    budget,
    riskCeiling: "L2",
    ...partial,
  };
}

describe("classifyAction (01 §3.1)", () => {
  it("maps read-only types to L0", () => {
    expect(classifyAction("list")).toBe("L0");
    expect(classifyAction("query")).toBe("L0");
    expect(classifyAction("search")).toBe("L0");
  });
  it("maps local reversible types to L1", () => {
    expect(classifyAction("edit")).toBe("L1");
    expect(classifyAction("test")).toBe("L1");
    expect(classifyAction("export")).toBe("L1");
  });
  it("maps shared-write types to L2", () => {
    expect(classifyAction("push")).toBe("L2");
    expect(classifyAction("create_pr")).toBe("L2");
    expect(classifyAction("comment_issue")).toBe("L2");
  });
  it("maps production/irreversible types to L3", () => {
    expect(classifyAction("deploy_production")).toBe("L3");
    expect(classifyAction("rotate_keys")).toBe("L3");
  });
  it("maps forbidden types to L4", () => {
    expect(classifyAction("bypass_audit")).toBe("L4");
    expect(classifyAction("steal_secrets")).toBe("L4");
  });
  it("throws UNKNOWN_ACTION for unlisted types", () => {
    try {
      classifyAction("fly_to_moon");
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as { code?: string }).code).toBe("UNKNOWN_ACTION");
    }
  });
});

describe("evaluate (01 §3.3 判定顺序)", () => {
  it("L0 read-only within budget auto-approves (AC-01)", () => {
    const d = evaluate(req({ actionType: "list" }));
    expect(d.decision).toBe("ALLOW");
    expect(d.gate).toBeUndefined();
  });

  it("L1 edit within ceiling auto-approves", () => {
    const d = evaluate(req({ actionType: "edit" }));
    expect(d.decision).toBe("ALLOW");
  });

  it("L2 push without authorization pauses for H2 (AC-08/AC-10 前置)", () => {
    const d = evaluate(req({ actionType: "push" }));
    expect(d.decision).toBe("REQUIRE_HUMAN");
    expect(d.gate).toBe("H2");
    expect(d.reason).toMatch(/authorization/i);
  });

  it("L2 push with valid narrow authorization allows", () => {
    const d = evaluate(
      req({ actionType: "push", authorization: { level: "L2", expiresUtc: LATER, nowUtc: T0 } }),
    );
    expect(d.decision).toBe("ALLOW");
    expect(d.escalated).toBeUndefined();
  });

  it("expired authorization does not count (AC-43 语义)", () => {
    const d = evaluate(
      req({ actionType: "push", authorization: { level: "L2", expiresUtc: "2026-01-01T00:00:00Z", nowUtc: "2026-12-14T00:00:00Z" } }),
    );
    expect(d.decision).toBe("REQUIRE_HUMAN");
    expect(d.gate).toBe("H2");
  });

  it("escalation L1 plan -> L2 action pauses with H2 and flags escalated (AC-10)", () => {
    const d = evaluate(req({ actionType: "push", riskCeiling: "L1" }));
    expect(d.decision).toBe("REQUIRE_HUMAN");
    expect(d.gate).toBe("H2");
    expect(d.escalated).toBe(true);
    expect(d.reason).toMatch(/escalation/i);
  });

  it("escalated action with matching fresh authorization allows but keeps escalated flag", () => {
    const d = evaluate(
      req({
        actionType: "push",
        riskCeiling: "L1",
        authorization: { level: "L2", expiresUtc: LATER, nowUtc: T0 },
      }),
    );
    expect(d.decision).toBe("ALLOW");
    expect(d.escalated).toBe(true);
  });

  it("old L1 authorization cannot be reused for L2 action (AC-10 核心)", () => {
    const d = evaluate(
      req({
        actionType: "push",
        riskCeiling: "L1",
        authorization: { level: "L1", expiresUtc: LATER, nowUtc: T0 },
      }),
    );
    expect(d.decision).toBe("REQUIRE_HUMAN");
    expect(d.gate).toBe("H2");
  });

  // === Codex 交叉审计缺陷回归（AC-10 加固，2026-12-16） ===

  it("L4 classified action cannot bypass via actionLevel downgrade (Codex 缺陷 #1)", () => {
    const d = evaluate(
      req({
        actionType: "bypass_audit",
        actionLevel: "L0", // 调用方试图用 L0 覆盖 L4 分类
        riskCeiling: "L2",
      }),
    );
    expect(d.decision).toBe("DENY");
    expect(d.reason).toMatch(/L4 forbidden/);
  });

  it("escalation with exhausted budget does not ALLOW (Codex 缺陷 #2)", () => {
    const d = evaluate(
      req({
        actionType: "push",
        riskCeiling: "L1",
        budgetUsage: { attempts: 99, handoffs: 0, fixes: 0, activeMinutes: 0, costUsdCents: 0 },
        authorization: { level: "L2", expiresUtc: LATER, nowUtc: T0 },
      }),
    );
    expect(d.decision).toBe("REQUIRE_HUMAN");
    expect(d.gate).toBe("H2");
    expect(d.reason).toMatch(/budget exhausted/);
  });

  it("L3 without authorization pauses (01 §3.2)", () => {
    const d = evaluate(req({ actionType: "deploy_production", riskCeiling: "L3" }));
    expect(d.decision).toBe("REQUIRE_HUMAN");
    expect(d.gate).toBe("H2");
  });

  it("L4 action always DENY regardless of authorization (01 §3.3)", () => {
    const d = evaluate(
      req({
        actionType: "bypass_audit",
        authorization: { level: "L4", expiresUtc: LATER, nowUtc: T0 },
      }),
    );
    expect(d.decision).toBe("DENY");
    expect(d.reason).toMatch(/L4 forbidden/);
  });

  it("unknown side effects freeze via H4 (01 §3.3)", () => {
    const d = evaluate(req({ actionType: "edit", unknownSideEffects: true }));
    expect(d.decision).toBe("REQUIRE_HUMAN");
    expect(d.gate).toBe("H4");
    expect(d.reason).toMatch(/unknown side effects/i);
  });

  it("unknown ownership freezes via H4", () => {
    const d = evaluate(req({ actionType: "edit", ownershipUnknown: true }));
    expect(d.decision).toBe("REQUIRE_HUMAN");
    expect(d.gate).toBe("H4");
  });

  it("budget exhausted pauses with dimension name (01 §5.2)", () => {
    const d = evaluate(
      req({
        actionType: "edit",
        budgetUsage: { attempts: 3, handoffs: 0, fixes: 0, activeMinutes: 0, costUsdCents: 0 },
      }),
    );
    expect(d.decision).toBe("REQUIRE_HUMAN");
    expect(d.gate).toBe("H2");
    expect(d.reason).toMatch(/budget exhausted/);
    expect(d.reason).toMatch(/attempts/);
  });
});

describe("checkBudget", () => {
  it("collects all exceeded dimensions", () => {
    const r = checkBudget(
      { attempts: 3, handoffs: 2, fixes: 0, activeMinutes: 91, costUsdCents: 0 },
      { attempts: 3, handoffs: 1, fixes: 2, activeMinutes: 90, costUsdCents: 2000 },
    );
    expect(r.ok).toBe(false);
    expect(r.exceeded).toEqual(["attempts", "handoffs", "activeMinutes"]);
  });

  it("ok when usage below budget", () => {
    const r = checkBudget(usageZero, budget);
    expect(r.ok).toBe(true);
    expect(r.exceeded).toEqual([]);
  });
});

describe("route (01 §5.2 硬过滤＋稳定排序)", () => {
  const c: RouteCandidate[] = [
    { id: "c-low-rate", harness: "h1", level: "L1", healthy: true, authorized: true, successRate: 0.5, costUsdCents: 10, latencyMs: 100 },
    { id: "c-unhealthy", harness: "h2", level: "L1", healthy: false, authorized: true, successRate: 0.99, costUsdCents: 1, latencyMs: 1 },
    { id: "c-unauth", harness: "h3", level: "L1", healthy: true, authorized: false, successRate: 0.99, costUsdCents: 1, latencyMs: 1 },
    { id: "c-over-ceiling", harness: "h4", level: "L3", healthy: true, authorized: true, successRate: 0.99, costUsdCents: 1, latencyMs: 1 },
    { id: "c-best", harness: "h5", level: "L1", healthy: true, authorized: true, successRate: 0.95, costUsdCents: 5, latencyMs: 50 },
    { id: "c-tie-aaa", harness: "h6", level: "L1", healthy: true, authorized: true, successRate: 0.95, costUsdCents: 5, latencyMs: 50 },
  ];

  it("drops unhealthy/unauthorized/over-ceiling then sorts by rate desc, cost asc, latency asc, id asc", () => {
    const pick = route(c, "L2");
    expect(pick?.id).toBe("c-best");
    expect(pick).not.toBeNull();
  });

  it("returns null when nothing survives", () => {
    expect(route([], "L0")).toBeNull();
    expect(
      route(
        c.map((x) => ({ ...x, level: "L3" as const })),
        "L1",
      ),
    ).toBeNull();
  });
});

describe("levelRank", () => {
  it("orders L0<L1<L2<L3<L4", () => {
    expect(levelRank("L0")).toBeLessThan(levelRank("L1"));
    expect(levelRank("L1")).toBeLessThan(levelRank("L2"));
    expect(levelRank("L2")).toBeLessThan(levelRank("L3"));
    expect(levelRank("L3")).toBeLessThan(levelRank("L4"));
  });
});
