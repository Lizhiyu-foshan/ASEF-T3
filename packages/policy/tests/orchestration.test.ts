// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M3-01：能力目录（AC-06）、重试上限、子任务预算（子任务不扩大权限）、
// 路由切换（换路由不刷新预算；不合格候选被过滤）、计划绑定授权（AC-10）、写者 epoch 守卫（AC-07）。
import { describe, it, expect } from "vitest";
import {
  buildCatalog,
  catalogAllows,
  canRetry,
  allocateSubBudget,
  chargeParent,
  switchRoute,
  authorizationUsableForPlan,
  assertCurrentWriter,
  type Budget,
  type BudgetUsage,
  type RouteCandidate,
  type CapabilityEntry,
} from "../src/orchestration";

const mkBudget = (attempts = 0, handoffs = 0, fixes = 0, activeMinutes = 0, costUsdCents = 0): Budget =>
  ({ attempts, handoffs, fixes, activeMinutes, costUsdCents });
const u = (attempts = 0, handoffs = 0, fixes = 0, activeMinutes = 0, costUsdCents = 0): BudgetUsage =>
  ({ attempts, handoffs, fixes, activeMinutes, costUsdCents });

const entry = (over: Partial<CapabilityEntry> = {}): CapabilityEntry =>
  ({ harness: "kimicode", actions: ["read", "edit", "test"], maxLevel: "L2", dataDomains: ["worktree"], network: false, ...over });

const cand = (id: string, over: Partial<RouteCandidate> = {}): RouteCandidate =>
  ({ id, harness: "kimicode", level: "L1", healthy: true, authorized: true, successRate: 0.9, costUsdCents: 100, latencyMs: 500, ...over });

describe("B.1 能力目录（AC-06）", () => {
  it("buildCatalog 拒绝重复 harness（DUPLICATE_HARNESS）", () => {
    expect(() => buildCatalog([entry(), entry({ actions: ["deploy_production"] })]))
      .toThrowError(expect.objectContaining({ code: "DUPLICATE_HARNESS" }));
  });

  it("buildCatalog 拒绝非法 maxLevel（INVALID_LEVEL）", () => {
    expect(() => buildCatalog([entry({ maxLevel: "L9" as never })]))
      .toThrowError(expect.objectContaining({ code: "INVALID_LEVEL" }));
  });

  it("AC-06 核心：请求目录外动作不得获得（ACTION_NOT_GRANTED）", () => {
    const cat = buildCatalog([entry()]);
    const r = catalogAllows(cat, "kimicode", { action: "push" });
    expect(r).toEqual({ allowed: false, reason: "ACTION_NOT_GRANTED" });
  });

  it("网络未授予时请求 network 被拒（NETWORK_NOT_GRANTED）", () => {
    const cat = buildCatalog([entry()]);
    expect(catalogAllows(cat, "kimicode", { action: "read", network: true }).reason).toBe("NETWORK_NOT_GRANTED");
    expect(catalogAllows(cat, "kimicode", { action: "read", network: false }).allowed).toBe(true);
  });

  it("数据域不在目录被拒（DOMAIN_NOT_GRANTED）", () => {
    const cat = buildCatalog([entry()]);
    expect(catalogAllows(cat, "kimicode", { action: "read", dataDomain: "shared_disk" }).reason).toBe("DOMAIN_NOT_GRANTED");
    expect(catalogAllows(cat, "kimicode", { action: "read", dataDomain: "worktree" }).allowed).toBe(true);
  });

  it("请求级别超过 harness 上限被拒（LEVEL_EXCEEDS_HARNESS）", () => {
    const cat = buildCatalog([entry({ maxLevel: "L1" })]);
    expect(catalogAllows(cat, "kimicode", { action: "read", level: "L2" }).reason).toBe("LEVEL_EXCEEDS_HARNESS");
    expect(catalogAllows(cat, "kimicode", { action: "read", level: "L1" }).allowed).toBe(true);
  });

  it("未知 harness 拒绝（UNKNOWN_HARNESS）", () => {
    const cat = buildCatalog([entry()]);
    expect(catalogAllows(cat, "unknown-harness", { action: "read" }).reason).toBe("UNKNOWN_HARNESS");
  });

  it("全满足 → allowed: true, reason: ALLOWED", () => {
    const cat = buildCatalog([entry({ network: true, dataDomains: ["worktree", "ledger"], maxLevel: "L3" })]);
    expect(catalogAllows(cat, "kimicode", { action: "edit", level: "L2", dataDomain: "ledger", network: true }))
      .toEqual({ allowed: true, reason: "ALLOWED" });
  });
});

describe("B.2 重试上限", () => {
  const rp = { maxAttemptsPerRoute: 3, maxRouteSwitches: 2 };

  it("上限内 → true", () => {
    expect(canRetry(rp, 2, 1)).toBe(true);
  });

  it("attempts 达上限 → false", () => {
    expect(canRetry(rp, 3, 1)).toBe(false);
  });

  it("switches 达上限 → false", () => {
    expect(canRetry(rp, 1, 2)).toBe(false);
  });
});

describe("B.3 子任务预算（子任务不扩大权限）", () => {
  it("请求在父剩余额度内 → ok，且 sub 等于请求值", () => {
    const r = allocateSubBudget(mkBudget(10, 4, 2, 300, 50000), u(2, 1, 0, 30, 5000), mkBudget(3, 2, 1, 100, 20000));
    expect(r).toEqual({ ok: true, sub: mkBudget(3, 2, 1, 100, 20000) });
  });

  it("任一维超出父剩余 → 拒绝，code 与第一个超出维度", () => {
    const r = allocateSubBudget(mkBudget(5, 2, 1, 100, 10000), u(3, 2, 1, 100, 10000), mkBudget(3, 0, 0, 0, 0));
    expect(r).toEqual({ ok: false, code: "SUB_BUDGET_EXCEEDS_PARENT_REMAINING", dimension: "attempts" });
  });

  it("父已超支（剩余为 0）→ 正数请求被拒；0 请求恒可", () => {
    const overspent = allocateSubBudget(mkBudget(3, 3, 3, 3, 3), u(5, 5, 5, 5, 5), mkBudget(1, 0, 0, 0, 0));
    expect(overspent).toEqual({ ok: false, code: "SUB_BUDGET_EXCEEDS_PARENT_REMAINING", dimension: "attempts" });
    expect(allocateSubBudget(mkBudget(3, 3, 3, 3, 3), u(5, 5, 5, 5, 5), mkBudget(0, 0, 0, 0, 0)).ok).toBe(true);
  });

  it("chargeParent 逐维计入父账，返回新对象且不改入参", () => {
    const pu = u(2, 1, 0, 30, 5000);
    const cu = u(1, 0, 2, 15, 2500);
    const charged = chargeParent(pu, cu);
    expect(charged).toEqual(u(3, 1, 2, 45, 7500));
    expect(pu).toEqual(u(2, 1, 0, 30, 5000));
    expect(cu).toEqual(u(1, 0, 2, 15, 2500));
  });
});

describe("B.4 路由切换", () => {
  const cat = buildCatalog([
    entry({ harness: "kimicode", actions: ["read", "edit", "test"] }),
    entry({ harness: "opencode", actions: ["read", "test"] }),
  ]);
  const rp = { maxAttemptsPerRoute: 3, maxRouteSwitches: 2 };
  const prev = { candidateId: "c0", usage: u(2, 1, 0, 45, 130), switches: 1 };

  it("不合格候选被过滤并留淘汰原因（UNHEALTHY／UNAUTHORIZED／LEVEL_EXCEEDS_CEILING／CAPABILITY_MISSING）", () => {
    const r = switchRoute({
      prev,
      candidates: [
        cand("c-unhealthy", { healthy: false, successRate: 0.99 }),
        cand("c-unauthorized", { authorized: false, successRate: 0.98 }),
        cand("c-level", { level: "L3", successRate: 0.97 }),
        cand("c-cap", { harness: "opencode", successRate: 0.96 }), // opencode 目录无 "edit"
        cand("c-good", { successRate: 0.5 }),
      ],
      catalog: cat,
      requiredActions: ["read", "edit"],
      riskCeiling: "L2",
      rp,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("unreachable");
    expect(r.candidate.id).toBe("c-good");
    expect(r.eliminated).toEqual([
      { candidateId: "c-unhealthy", reason: "UNHEALTHY" },
      { candidateId: "c-unauthorized", reason: "UNAUTHORIZED" },
      { candidateId: "c-level", reason: "LEVEL_EXCEEDS_CEILING" },
      { candidateId: "c-cap", reason: "CAPABILITY_MISSING" },
    ]);
  });

  it("存活者按 successRate 降序 → cost 升序 → latency 升序 → id 升序稳定选优", () => {
    const base = { healthy: true, authorized: true, level: "L1" as const };
    const byRate = switchRoute({ prev, candidates: [cand("a", { ...base, successRate: 0.8 }), cand("b", { ...base, successRate: 0.9 })], catalog: cat, requiredActions: ["read", "edit"], riskCeiling: "L2", rp });
    expect(byRate.ok && byRate.candidate.id).toBe("b");
    const byCost = switchRoute({ prev, candidates: [cand("a", { ...base, successRate: 0.9, costUsdCents: 200 }), cand("b", { ...base, successRate: 0.9, costUsdCents: 100 })], catalog: cat, requiredActions: ["read", "edit"], riskCeiling: "L2", rp });
    expect(byCost.ok && byCost.candidate.id).toBe("b");
    const byLatency = switchRoute({ prev, candidates: [cand("a", { ...base, successRate: 0.9, costUsdCents: 100, latencyMs: 900 }), cand("b", { ...base, successRate: 0.9, costUsdCents: 100, latencyMs: 100 })], catalog: cat, requiredActions: ["read", "edit"], riskCeiling: "L2", rp });
    expect(byLatency.ok && byLatency.candidate.id).toBe("b");
    const byId = switchRoute({ prev, candidates: [cand("b", { ...base, successRate: 0.9, costUsdCents: 100, latencyMs: 100 }), cand("a", { ...base, successRate: 0.9, costUsdCents: 100, latencyMs: 100 })], catalog: cat, requiredActions: ["read", "edit"], riskCeiling: "L2", rp });
    expect(byId.ok && byId.candidate.id).toBe("a");
  });

  it("换路由不刷新预算：usage 逐字段原样携带，switches + 1", () => {
    const r = switchRoute({ prev, candidates: [cand("next", { successRate: 0.5 })], catalog: cat, requiredActions: ["read", "edit"], riskCeiling: "L2", rp });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("unreachable");
    expect(r.usage).toEqual(u(2, 1, 0, 45, 130));
    expect(r.switches).toBe(2);
  });

  it("switches 达上限 → SWITCH_LIMIT_REACHED，usage 原样、无淘汰记录", () => {
    const r = switchRoute({ prev: { candidateId: "c0", usage: prev.usage, switches: 2 }, candidates: [cand("next", { successRate: 0.5 })], catalog: cat, requiredActions: ["read", "edit"], riskCeiling: "L2", rp });
    expect(r).toEqual({ ok: false, code: "SWITCH_LIMIT_REACHED", usage: prev.usage, switches: 2, eliminated: [] });
  });

  it("全部候选不合格 → NO_CANDIDATE（usage 原样、switches 不变）", () => {
    const r = switchRoute({
      prev,
      candidates: [cand("bad", { healthy: false })],
      catalog: cat,
      requiredActions: ["read", "edit"],
      riskCeiling: "L2",
      rp,
    });
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("unreachable");
    expect(r.code).toBe("NO_CANDIDATE");
    expect(r.usage).toEqual(u(2, 1, 0, 45, 130));
    expect(r.switches).toBe(1);
    expect(r.eliminated).toEqual([{ candidateId: "bad", reason: "UNHEALTHY" }]);
  });
});

describe("B.5 计划绑定授权（AC-10）", () => {
  const auth = { planHash: "plan-abc", level: "L2" as const, expiresUtc: "2026-12-16T12:00:00Z", nowUtc: "2026-12-16T11:00:00Z" };

  it("计划哈希不一致 → false（计划外动作旧授权失效）", () => {
    expect(authorizationUsableForPlan(auth, "plan-xyz", "L2")).toBe(false);
  });

  it("过期 → false", () => {
    expect(authorizationUsableForPlan({ ...auth, nowUtc: "2026-12-16T13:00:00Z" }, "plan-abc", "L1")).toBe(false);
  });

  it("哈希一致、未过期、级别足 → true；级别不足 → false", () => {
    expect(authorizationUsableForPlan(auth, "plan-abc", "L2")).toBe(true);
    expect(authorizationUsableForPlan({ ...auth, level: "L1" }, "plan-abc", "L2")).toBe(false);
  });
});

describe("B.6 写者 epoch 守卫（AC-07）", () => {
  it("同 taskId、相同 epoch → 正常返回", () => {
    expect(() => assertCurrentWriter({ taskId: "t1", epoch: 2 }, { taskId: "t1", epoch: 2 })).not.toThrow();
  });

  it("旧进程以更低 epoch 尝试继续 → EPOCH_MISMATCH 拒绝", () => {
    expect(() => assertCurrentWriter({ taskId: "t1", epoch: 2 }, { taskId: "t1", epoch: 1 }))
      .toThrowError(expect.objectContaining({ code: "EPOCH_MISMATCH" }));
  });

  it("不同 taskId 互不干扰", () => {
    expect(() => assertCurrentWriter({ taskId: "t1", epoch: 2 }, { taskId: "t2", epoch: 1 })).not.toThrow();
  });
});
