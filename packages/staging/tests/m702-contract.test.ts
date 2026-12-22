// M7-02 契约测试·R11 部分（统筹执笔 2026-12-23，评审 R11＋合同 judge 枚举）——实现方不得修改。
// （R10 部分见 packages/prpolicy/tests/m702-contract.test.ts）
import { describe, it, expect } from "vitest";
import { createStagingRegistry } from "../src/staging";

const digest = "sha256:" + "a".repeat(64);
const AT = "2026-12-22T00:00:00Z";
const LATER = "2026-12-22T01:00:00Z";

describe("R11 AC-41/42 人工拒绝压过规则通过", () => {
  it("RULE ACCEPTED 后 HUMAN REJECTED → accepted=false、releaseReady=false", () => {
    const g = createStagingRegistry();
    expect(g.registerCandidate({ artifactId: "x", sha256: digest }).ok).toBe(true);
    expect(g.stage("x", digest, AT).ok).toBe(true);
    expect(g.recordAcceptance("x", { mode: "RULE", signatory: "rule", decision: "ACCEPTED", at: AT }).ok).toBe(true);
    expect(g.recordAcceptance("x", { mode: "HUMAN", signatory: "owner", decision: "REJECTED", at: LATER }).ok).toBe(true);
    const s = g.acceptanceState("x");
    expect(s.ok && s.accepted).toBe(false);
    if (s.ok) expect(s.releaseReady).toBe(false);
  });

  it("HUMAN REJECTED 在先、RULE ACCEPTED 在后，拒绝不被翻案", () => {
    const g = createStagingRegistry();
    g.registerCandidate({ artifactId: "y", sha256: digest });
    g.stage("y", digest, AT);
    g.recordAcceptance("y", { mode: "HUMAN", signatory: "owner", decision: "REJECTED", at: AT });
    g.recordAcceptance("y", { mode: "RULE", signatory: "rule", decision: "ACCEPTED", at: LATER });
    const s = g.acceptanceState("y");
    expect(s.ok && s.releaseReady).toBe(false);
  });

  it("全部已录模式均 ACCEPTED 才 releaseReady（现行多模式签署不回归）", () => {
    const g = createStagingRegistry();
    g.registerCandidate({ artifactId: "z", sha256: digest });
    g.stage("z", digest, AT);
    g.recordAcceptance("z", { mode: "RULE", signatory: "rule", decision: "ACCEPTED", at: AT });
    g.recordAcceptance("z", { mode: "HUMAN", signatory: "owner", decision: "ACCEPTED", at: AT });
    const s = g.acceptanceState("z");
    expect(s.ok && s.accepted).toBe(true);
    if (s.ok) expect(s.releaseReady).toBe(true);
  });

  it("未 stage 时即使全部接受也 releaseReady=false（现行语义不回归）", () => {
    const g = createStagingRegistry();
    g.registerCandidate({ artifactId: "w", sha256: digest });
    g.recordAcceptance("w", { mode: "RULE", signatory: "rule", decision: "ACCEPTED", at: AT });
    const s = g.acceptanceState("w");
    expect(s.ok && s.releaseReady).toBe(false);
  });

  it("枚举统一：MIXED 为规范词、HYBRID 保留兼容别名、未知模式拒绝", () => {
    const g = createStagingRegistry();
    g.registerCandidate({ artifactId: "m", sha256: digest });
    g.stage("m", digest, AT);
    expect(g.recordAcceptance("m", { mode: "MIXED", signatory: "s1", decision: "ACCEPTED", at: AT }).ok).toBe(true);
    expect(g.recordAcceptance("m", { mode: "HYBRID", signatory: "s2", decision: "ACCEPTED", at: AT }).ok).toBe(true);
    const bad = g.recordAcceptance("m", { mode: "BOTH" as "MIXED", signatory: "s3", decision: "ACCEPTED", at: AT });
    expect(bad.ok).toBe(false);
    const s = g.acceptanceState("m");
    expect(s.ok && s.releaseReady).toBe(true);
  });
});
