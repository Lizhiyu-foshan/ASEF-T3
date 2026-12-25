// F03 契约测试（统筹执笔 2026-12-25，G08 导出上限＋H4 正向发布＋未来签署）——实现方不得修改。
import { describe, it, expect } from "vitest";
import { evaluate } from "../src/policy";
import { createProductionGate, type DecisionKind } from "../../release/src/release";
import { createGateway } from "../../gateway/src/gateway";

const DIGEST = "sha256:" + "a".repeat(64);

function policyReq(actionType: string, deliveryCap?: string) {
  const base: Record<string, unknown> = {
    actionType,
    budgetUsage: { attempts: 0, handoffs: 0, fixes: 0, activeMinutes: 0, costUsdCents: 0 },
    budget: { attempts: 3, handoffs: 2, fixes: 2, activeMinutes: 60, costUsdCents: 5000 },
    riskCeiling: "L3",
    authorization: { level: "L3", expiresUtc: "2026-12-26T00:00:00Z", nowUtc: "2026-12-25T00:00:00Z" },
  };
  if (deliveryCap !== undefined) base.deliveryCap = deliveryCap;
  return evaluate(base as Parameters<typeof evaluate>[0]);
}

describe("F03-A policy 导出上限", () => {
  it("未设上限时原逻辑兼容（本地 edit ALLOW）", () => {
    expect(policyReq("edit").decision).toBe("ALLOW");
  });
  it("EXPORT_ONLY 下 push/merge/deploy_production/create_pr 全部 DENY（即便授权与 riskCeiling 足够）", () => {
    for (const a of ["push", "merge", "deploy_production", "create_pr", "comment_issue"]) {
      expect(policyReq(a, "EXPORT_ONLY").decision).toBe("DENY");
    }
  });
  it("EXPORT_ONLY 下本地 edit/test/export 仍允许", () => {
    for (const a of ["edit", "test", "export"]) {
      expect(policyReq(a, "EXPORT_ONLY").decision).toBe("ALLOW");
    }
  });
  it("PR_ONLY 下 push/create_pr 允许但 merge 拒绝", () => {
    expect(policyReq("push", "PR_ONLY").decision).toBe("ALLOW");
    expect(policyReq("create_pr", "PR_ONLY").decision).toBe("ALLOW");
    expect(policyReq("merge", "PR_ONLY").decision).toBe("DENY");
  });
});

function setupRelease(kind: DecisionKind, decAt: string, decExpires: string, reqAt: string) {
  const g = createProductionGate();
  g.registerEnvironment("prod-1", "PROD", { openAt: "2026-12-25T00:00:00Z", closeAt: "2026-12-27T00:00:00Z" });
  g.bindArtifact("rel-1", { digest: DIGEST, mergeSha: "abc1234", builtAt: "2026-12-25T01:00:00Z" });
  const gd = g.grantDecision({ decisionId: "d1", kind, envId: "prod-1", digest: DIGEST, grantedTo: "user", at: decAt, expiresAt: decExpires });
  const r = g.requestRelease("rel-1", "prod-1", DIGEST, reqAt);
  return { gd, r };
}

describe("F03-B release H4/未来签署/非法时间", () => {
  it("正常对照：H3 在有效窗口内签署且已生效可发布", () => {
    const { r } = setupRelease("H3", "2026-12-25T01:00:00Z", "2026-12-26T01:00:00Z", "2026-12-25T02:00:00Z");
    expect(r.ok).toBe(true);
  });
  it("H4 决定不得正向发布 RELEASE", () => {
    const { r } = setupRelease("H4", "2026-12-25T01:00:00Z", "2026-12-26T01:00:00Z", "2026-12-25T02:00:00Z");
    expect(r.ok).toBe(false);
  });
  it("未来签署（decision.at > 请求时间）不得生效", () => {
    const { r } = setupRelease("H3", "2026-12-25T05:00:00Z", "2026-12-26T01:00:00Z", "2026-12-25T02:00:00Z");
    expect(r.ok).toBe(false);
  });
  it("非 ISO_Z 时间格式签署拒绝", () => {
    const g = createProductionGate();
    g.registerEnvironment("e1", "PROD");
    const gd = g.grantDecision({ decisionId: "bad", kind: "H3", envId: "e1", digest: DIGEST, grantedTo: "u", at: "2026-12-25", expiresAt: "2026-12-26" });
    expect(gd.ok).toBe(false);
  });
  it("实际制品摘要漂移拒绝（ARTIFACT_DRIFT 保持）", () => {
    const g = createProductionGate();
    g.registerEnvironment("prod-1", "PROD");
    g.bindArtifact("rel-1", { digest: DIGEST, mergeSha: "abc", builtAt: "2026-12-25T01:00:00Z" });
    const r = g.requestRelease("rel-1", "prod-1", "sha256:" + "f".repeat(64), "2026-12-25T02:00:00Z");
    expect(r.ok).toBe(false);
  });
});

describe("F03-C gateway 纵深导出上限", () => {
  it("EXPORT_ONLY 网关即便收到 ALLOW verdict 也拦截 merge/push/deploy，但放行本地 export", () => {
    const gw = createGateway({ deliveryCap: "EXPORT_ONLY" } as never) as ReturnType<typeof createGateway>;
    expect(gw.dispatch({ action: "merge", target: "x", paramsJson: "{}" }, "k1", "ALLOW", "SUCCESS").ok).toBe(false);
    expect(gw.dispatch({ action: "push", target: "x", paramsJson: "{}" }, "k2", "ALLOW", "SUCCESS").ok).toBe(false);
    expect(gw.dispatch({ action: "deploy_production", target: "x", paramsJson: "{}" }, "k3", "ALLOW", "SUCCESS").ok).toBe(false);
    expect(gw.dispatch({ action: "export", target: "local", paramsJson: "{}" }, "k4", "ALLOW", "SUCCESS").ok).toBe(true);
  });
  it("未指定 deliveryCap 的网关原行为不变", () => {
    const gw = createGateway();
    expect(gw.dispatch({ action: "merge", target: "x", paramsJson: "{}" }, "k1", "ALLOW", "SUCCESS").ok).toBe(true);
  });
});
