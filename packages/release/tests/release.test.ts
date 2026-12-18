// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M5-01：生产授权／制品绑定／窗口／环境互斥（AC-09/43/49/51）。
import { describe, it, expect } from "vitest";
import { createProductionGate } from "../src/release";

const AT = "2026-12-17T00:00:00Z";
const D = "sha256:" + "a".repeat(64);
const D2 = "sha256:" + "b".repeat(64);
const EXP_FAR = "2027-06-01T00:00:00Z";

function setup(envId = "prod-1", protection: "NONE" | "STAGING" | "PROD" = "PROD") {
  const g = createProductionGate();
  g.registerEnvironment(envId, protection);
  return g;
}
function bindAndDecide(g: ReturnType<typeof createProductionGate>, releaseId = "rel-1", digest = D, envId = "prod-1") {
  g.bindArtifact(releaseId, { digest, mergeSha: "merge-1", builtAt: AT });
  g.grantDecision({ decisionId: "dec-1", kind: "H3", envId, digest, grantedTo: "user:Lizhiyu", at: AT, expiresAt: EXP_FAR });
}

describe("A. 环境登记与窗口", () => {
  it("A1 登记成功；重复 DUPLICATE_ENV；空 id INVALID_INPUT", () => {
    const g = createProductionGate();
    expect(g.registerEnvironment("prod-1", "PROD")).toEqual({ ok: true });
    expect(g.registerEnvironment("prod-1", "PROD")).toEqual({ ok: false, code: "DUPLICATE_ENV" });
    expect(g.registerEnvironment("", "PROD")).toEqual({ ok: false, code: "INVALID_INPUT" });
  });
  it("A2 窗口校验：开>=关 INVALID_WINDOW；坏格式 INVALID_WINDOW；合法 ok", () => {
    const g = createProductionGate();
    expect(g.registerEnvironment("w1", "PROD", { openAt: "2026-12-31T00:00:00Z", closeAt: "2026-12-01T00:00:00Z" }).code).toBe("INVALID_WINDOW");
    expect(g.registerEnvironment("w2", "PROD", { openAt: "2026/12/01", closeAt: "2026/12/31" }).code).toBe("INVALID_WINDOW");
    expect(g.registerEnvironment("w3", "PROD", { openAt: "2026-12-01T00:00:00Z", closeAt: "2026-12-31T00:00:00Z" })).toEqual({ ok: true });
  });
  it("A3 NONE 保护可登记（但后续生产动作将被 PROTECTION_MISSING 拒绝）", () => {
    const g = setup("env-none", "NONE");
    expect(g.envState("env-none")).toMatchObject({ ok: true, protection: "NONE" });
  });
});

describe("B. 制品绑定（AC-43 旧哈希/换制品的前置）", () => {
  it("B4 绑定成功；重复 DUPLICATE_RELEASE；坏摘要与空字段 INVALID_INPUT", () => {
    const g = setup();
    expect(g.bindArtifact("rel-1", { digest: D, mergeSha: "m1", builtAt: AT })).toEqual({ ok: true });
    expect(g.bindArtifact("rel-1", { digest: D, mergeSha: "m1", builtAt: AT })).toEqual({ ok: false, code: "DUPLICATE_RELEASE" });
    expect(g.bindArtifact("rel-2", { digest: "abc", mergeSha: "m", builtAt: AT })).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(g.bindArtifact("rel-2", { digest: D, mergeSha: "", builtAt: AT })).toEqual({ ok: false, code: "INVALID_INPUT" });
  });
  it("B5 绑定＋决策后请求成功，返回决策 id", () => {
    const g = setup();
    bindAndDecide(g);
    expect(g.requestRelease("rel-1", "prod-1", D, AT)).toEqual({ ok: true, decisionId: "dec-1" });
  });
});

describe("C. 决策（AC-43：只接受首个合法回答；绑定制品）", () => {
  it("C6 授权成功；重复 DUPLICATE_DECISION；未登记 env UNKNOWN_ENV；expiresAt<=at INVALID_INPUT", () => {
    const g = setup();
    expect(g.grantDecision({ decisionId: "dec-1", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: EXP_FAR })).toEqual({ ok: true });
    expect(g.grantDecision({ decisionId: "dec-1", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: EXP_FAR })).toEqual({ ok: false, code: "DUPLICATE_DECISION" });
    expect(g.grantDecision({ decisionId: "dec-2", kind: "H3", envId: "ghost", digest: D, grantedTo: "u", at: AT, expiresAt: EXP_FAR })).toEqual({ ok: false, code: "UNKNOWN_ENV" });
    expect(g.grantDecision({ decisionId: "dec-3", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: AT })).toEqual({ ok: false, code: "INVALID_INPUT" });
  });
  it("C7 撤销成功；未知 UNKNOWN_DECISION；空 INVALID_INPUT；重复撤销幂等", () => {
    const g = setup();
    g.grantDecision({ decisionId: "dec-1", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: EXP_FAR });
    expect(g.revokeDecision("dec-1", AT)).toEqual({ ok: true });
    expect(g.revokeDecision("dec-1", "2026-12-18T00:00:00Z")).toEqual({ ok: true });
    expect(g.revokeDecision("ghost", AT)).toEqual({ ok: false, code: "UNKNOWN_DECISION" });
    expect(g.revokeDecision("", AT)).toEqual({ ok: false, code: "INVALID_INPUT" });
  });
  it("C8 决策绑定制品：仅有的决策绑定其他摘要 → NO_VALID_DECISION（制品摘要匹配）", () => {
    const g = setup();
    g.bindArtifact("rel-1", { digest: D, mergeSha: "m", builtAt: AT });
    g.grantDecision({ decisionId: "dec-other", kind: "H3", envId: "prod-1", digest: D2, grantedTo: "u", at: AT, expiresAt: EXP_FAR });
    expect(g.requestRelease("rel-1", "prod-1", D, AT)).toEqual({ ok: false, code: "NO_VALID_DECISION" });
  });
  it("C9 多决策取 expiresAt 最大者（dec-late）", () => {
    const g = setup();
    g.bindArtifact("rel-1", { digest: D, mergeSha: "m", builtAt: AT });
    g.grantDecision({ decisionId: "dec-early", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: "2026-12-20T00:00:00Z" });
    g.grantDecision({ decisionId: "dec-late", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: EXP_FAR });
    expect(g.requestRelease("rel-1", "prod-1", D, AT)).toEqual({ ok: true, decisionId: "dec-late" });
  });
});

describe("D. requestRelease 拒绝链（AC-09/49，检查顺序固定短路）", () => {
  it("D10 未登记环境 UNREGISTERED_ENV（零写入）；NONE 保护 PROTECTION_MISSING", () => {
    const g = setup();
    expect(g.requestRelease("rel-1", "ghost-env", D, AT)).toEqual({ ok: false, code: "UNREGISTERED_ENV" });
    expect(g.envState("ghost-env")).toEqual({ ok: false, code: "UNKNOWN_ENV" });
    const gn = setup("env-none", "NONE");
    bindAndDecide(gn, "rel-1", D, "env-none");
    expect(gn.requestRelease("rel-1", "env-none", D, AT)).toEqual({ ok: false, code: "PROTECTION_MISSING" });
  });
  it("D11 未 bind UNKNOWN_ARTIFACT；换制品 ARTIFACT_DRIFT", () => {
    const g = setup();
    bindAndDecide(g);
    expect(g.requestRelease("rel-9", "prod-1", D, AT)).toEqual({ ok: false, code: "UNKNOWN_ARTIFACT" });
    expect(g.requestRelease("rel-1", "prod-1", D2, AT)).toEqual({ ok: false, code: "ARTIFACT_DRIFT" });
  });
  it("D12 窗外 WINDOW_CLOSED；窗内 ok（窗口先于决策校验）", () => {
    const g = createProductionGate();
    expect(g.registerEnvironment("prod-win", "PROD", { openAt: "2026-12-01T00:00:00Z", closeAt: "2026-12-31T00:00:00Z" })).toEqual({ ok: true });
    g.bindArtifact("rel-w", { digest: D, mergeSha: "m", builtAt: AT });
    g.grantDecision({ decisionId: "dec-win", kind: "H3", envId: "prod-win", digest: D, grantedTo: "u", at: AT, expiresAt: EXP_FAR });
    expect(g.requestRelease("rel-w", "prod-win", D, "2027-01-05T00:00:00Z")).toEqual({ ok: false, code: "WINDOW_CLOSED" });
    expect(g.requestRelease("rel-w", "prod-win", D, AT)).toEqual({ ok: true, decisionId: "dec-win" });
  });
  it("D13 无决策 NO_VALID_DECISION；决策授予后过期 DECISION_EXPIRED；全撤销 DECISION_REVOKED", () => {
    const g = setup("prod-exp");
    g.bindArtifact("rel-e", { digest: D, mergeSha: "m", builtAt: AT });
    expect(g.requestRelease("rel-e", "prod-exp", D, AT)).toEqual({ ok: false, code: "NO_VALID_DECISION" });
    // 授予时合法（expiresAt > at），请求时刻已过期
    g.grantDecision({ decisionId: "dec-exp", kind: "H3", envId: "prod-exp", digest: D, grantedTo: "u", at: "2026-11-01T00:00:00Z", expiresAt: "2026-12-01T00:00:00Z" });
    expect(g.requestRelease("rel-e", "prod-exp", D, "2026-12-15T00:00:00Z")).toEqual({ ok: false, code: "DECISION_EXPIRED" });
    const g2 = setup("prod-rev");
    g2.bindArtifact("rel-r", { digest: D, mergeSha: "m", builtAt: AT });
    g2.grantDecision({ decisionId: "dec-r", kind: "H3", envId: "prod-rev", digest: D, grantedTo: "u", at: AT, expiresAt: EXP_FAR });
    g2.revokeDecision("dec-r", AT);
    expect(g2.requestRelease("rel-r", "prod-rev", D, AT)).toEqual({ ok: false, code: "DECISION_REVOKED" });
  });
  it("D14 AC-51 锁：A 持有后 B ENV_MUTEX_HELD；A 自身幂等（同决策）", () => {
    const g = setup();
    bindAndDecide(g, "rel-1", D);
    expect(g.requestRelease("rel-1", "prod-1", D, AT)).toEqual({ ok: true, decisionId: "dec-1" });
    g.bindArtifact("rel-2", { digest: D, mergeSha: "m2", builtAt: AT });
    g.grantDecision({ decisionId: "dec-2", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: "2027-12-01T00:00:00Z" });
    expect(g.requestRelease("rel-2", "prod-1", D, AT)).toEqual({ ok: false, code: "ENV_MUTEX_HELD" });
    expect(g.requestRelease("rel-1", "prod-1", D, AT)).toEqual({ ok: true, decisionId: "dec-1" });
  });
  it("D15 空字段 INVALID_INPUT", () => {
    const g = setup();
    expect(g.requestRelease("", "prod-1", D, AT)).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(g.requestRelease("rel-1", "", D, AT)).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(g.requestRelease("rel-1", "prod-1", "", AT)).toEqual({ ok: false, code: "INVALID_INPUT" });
  });
});

describe("E. 对账与释放（AC-51：未知保持锁，只读对账后解锁）", () => {
  it("E16 markUnknown → UNKNOWN 保持锁；B 仍被挡；幂等", () => {
    const g = setup();
    bindAndDecide(g, "rel-1", D);
    g.bindArtifact("rel-2", { digest: D, mergeSha: "m2", builtAt: AT });
    g.grantDecision({ decisionId: "dec-2", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: EXP_FAR });
    g.requestRelease("rel-1", "prod-1", D, AT);
    expect(g.markUnknown("prod-1")).toEqual({ ok: true, state: "UNKNOWN" });
    expect(g.requestRelease("rel-2", "prod-1", D, AT)).toEqual({ ok: false, code: "ENV_MUTEX_HELD" });
    expect(g.markUnknown("prod-1")).toEqual({ ok: true, state: "UNKNOWN" });
    expect(g.envState("prod-1")).toMatchObject({ ok: true, active: { releaseId: "rel-1", state: "UNKNOWN" } });
  });
  it("E17 reconcile COMPLETED → 解锁＋history；B 可获权（dec-2 更晚过期→确定性选取）", () => {
    const g = setup();
    bindAndDecide(g, "rel-1", D);
    g.bindArtifact("rel-2", { digest: D, mergeSha: "m2", builtAt: AT });
    g.grantDecision({ decisionId: "dec-2", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: "2027-12-01T00:00:00Z" });
    g.requestRelease("rel-1", "prod-1", D, AT);
    g.markUnknown("prod-1");
    expect(g.reconcileRelease("prod-1", { kind: "COMPLETED" })).toEqual({ ok: true, state: "COMPLETED" });
    expect(g.envState("prod-1")).toMatchObject({ ok: true, history: [{ releaseId: "rel-1", outcome: "COMPLETED" }] });
    expect(g.envState("prod-1")).toMatchObject({ ok: true, active: undefined });
    expect(g.requestRelease("rel-2", "prod-1", D, AT)).toEqual({ ok: true, decisionId: "dec-2" });
  });
  it("E18 ABSENT → FAILED 解锁；重复 reconcile NOT_UNKNOWN；无 active markUnknown NO_ACTIVE_RELEASE", () => {
    const g = setup("prod-2");
    g.bindArtifact("rel-a", { digest: D, mergeSha: "m", builtAt: AT });
    g.grantDecision({ decisionId: "dec-a", kind: "H3", envId: "prod-2", digest: D, grantedTo: "u", at: AT, expiresAt: EXP_FAR });
    expect(g.markUnknown("prod-2")).toEqual({ ok: false, code: "NO_ACTIVE_RELEASE" });
    g.requestRelease("rel-a", "prod-2", D, AT);
    g.markUnknown("prod-2");
    expect(g.reconcileRelease("prod-2", { kind: "ABSENT" })).toEqual({ ok: true, state: "FAILED" });
    expect(g.reconcileRelease("prod-2", { kind: "COMPLETED" })).toEqual({ ok: false, code: "NOT_UNKNOWN" });
    expect(g.envState("prod-2")).toMatchObject({ ok: true, history: [{ releaseId: "rel-a", outcome: "FAILED" }] });
  });
  it("E19 releaseMutex：非持有者 NOT_HOLDER；持有者释放 → history RELEASED → 他人可获权", () => {
    const g = setup();
    bindAndDecide(g, "rel-1", D);
    g.bindArtifact("rel-2", { digest: D, mergeSha: "m2", builtAt: AT });
    g.grantDecision({ decisionId: "dec-2", kind: "H3", envId: "prod-1", digest: D, grantedTo: "u", at: AT, expiresAt: "2027-12-01T00:00:00Z" });
    g.requestRelease("rel-1", "prod-1", D, AT);
    expect(g.releaseMutex("prod-1", "rel-2", AT)).toEqual({ ok: false, code: "NOT_HOLDER" });
    expect(g.releaseMutex("prod-1", "rel-1", AT)).toEqual({ ok: true });
    expect(g.envState("prod-1")).toMatchObject({ ok: true, history: [{ releaseId: "rel-1", outcome: "RELEASED" }] });
    expect(g.requestRelease("rel-2", "prod-1", D, AT)).toEqual({ ok: true, decisionId: "dec-2" });
  });
  it("E20 envState 快照：window/active/history 齐全且为副本（外部改动不影响内部）", () => {
    const g = createProductionGate();
    expect(g.registerEnvironment("prod-w", "PROD", { openAt: "2026-12-01T00:00:00Z", closeAt: "2026-12-31T00:00:00Z" })).toEqual({ ok: true });
    bindAndDecide(g, "rel-w", D, "prod-w");
    g.requestRelease("rel-w", "prod-w", D, AT);
    const s = g.envState("prod-w");
    expect(s.ok).toBe(true);
    if (!s.ok) return;
    expect(s.window).toEqual({ openAt: "2026-12-01T00:00:00Z", closeAt: "2026-12-31T00:00:00Z" });
    expect(s.active).toMatchObject({ releaseId: "rel-w", state: "ACTIVE" });
    (s.history as Array<Record<string, string>>).push({ releaseId: "fake", digest: "x", decisionId: "x", outcome: "RELEASED", at: "x" });
    if (s.active) (s as { active: { state: string } }).active.state = "UNKNOWN";
    const s2 = g.envState("prod-w");
    expect(s2.ok).toBe(true);
    if (!s2.ok) return;
    expect(s2.active).toMatchObject({ state: "ACTIVE" });
    expect(s2.history.length).toBe(0);
    expect(g.envState("ghost")).toEqual({ ok: false, code: "UNKNOWN_ENV" });
  });
});
