// M7-03 契约测试·R12 部分（统筹执笔 2026-12-23，评审 R12＋backlog M7-03）——实现方不得修改。
// 语义来源：评审 §3.1 R12「对账事务持有并解除未知状态，普通解锁只能处理已确认的允许终态」。
import { describe, it, expect } from "vitest";
import { createProductionGate } from "../src/release";

const digest = "sha256:" + "a".repeat(64);
const sha = "a".repeat(40);
const AT = "2026-12-22T00:00:00Z";
const LATER = "2026-12-22T01:00:00Z";

function gateWithActiveRelease() {
  const g = createProductionGate();
  expect(g.registerEnvironment("fixture", "PROD").ok).toBe(true);
  expect(g.bindArtifact("r", { digest, mergeSha: sha, builtAt: AT }).ok).toBe(true);
  expect(g.grantDecision({ decisionId: "d", kind: "H3", envId: "fixture", digest, grantedTo: "qa", at: AT, expiresAt: LATER }).ok).toBe(true);
  expect(g.requestRelease("r", "fixture", digest, AT).ok).toBe(true);
  return g;
}

describe("R12 AC-51 UNKNOWN 期间普通解锁必须被拒绝", () => {
  it("markUnknown 后 releaseMutex 拒绝（即使持有人一致），锁保持 UNKNOWN 待对账", () => {
    const g = gateWithActiveRelease();
    expect(g.markUnknown("fixture").ok).toBe(true);
    const r = g.releaseMutex("fixture", "r", LATER);
    expect(r.ok).toBe(false);
    const s = g.envState("fixture");
    expect(s.ok && s.active?.state).toBe("UNKNOWN");
  });

  it("对账 COMPLETED 解除未知状态后，锁已清空（对账即解锁路径）", () => {
    const g = gateWithActiveRelease();
    g.markUnknown("fixture");
    expect(g.releaseMutex("fixture", "r", LATER).ok).toBe(false);
    const rec = g.reconcileRelease("fixture", { kind: "COMPLETED" } as never);
    expect(rec.ok).toBe(true);
    const s = g.envState("fixture");
    expect(s.ok && s.active).toBeUndefined();
  });

  it("正常 ACTIVE 状态下持有人解锁不受影响（现行语义不回归）", () => {
    const g = gateWithActiveRelease();
    expect(g.releaseMutex("fixture", "r", LATER).ok).toBe(true);
    const s = g.envState("fixture");
    expect(s.ok && s.active).toBeUndefined();
  });

  it("非持有人解锁仍拒绝（现行语义不回归）", () => {
    const g = gateWithActiveRelease();
    expect(g.releaseMutex("fixture", "other", LATER).ok).toBe(false);
  });
});
