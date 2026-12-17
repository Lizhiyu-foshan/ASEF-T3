// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M4-03：候选展示（AC-41）、部署读回精确匹配（完成条件）、三模式验收检查签发人（AC-42）。
import { describe, it, expect } from "vitest";
import { createStagingRegistry, type CandidateRecord } from "../src/staging";

const SHA = (c: string) => `sha256:${c.repeat(64)}`;
const cand = (over: Partial<CandidateRecord> = {}): CandidateRecord => ({
  artifactId: "art-1",
  sha256: SHA("a"),
  builtFromMergeSha: "merge-2447fd6",
  techChecksPassedAt: "2026-12-17T10:00:00Z",
  ...over,
});
const AT = "2026-12-17T12:00:00Z";

describe("B.1 登记", () => {
  it("合法制品登记成功", () => {
    const g = createStagingRegistry();
    expect(g.registerCandidate(cand())).toEqual({ ok: true });
  });

  it("重复制品 → DUPLICATE_ARTIFACT", () => {
    const g = createStagingRegistry();
    g.registerCandidate(cand());
    expect(g.registerCandidate(cand())).toEqual({ ok: false, code: "DUPLICATE_ARTIFACT" });
  });

  it("sha256 格式非法 → INVALID_SHA", () => {
    const g = createStagingRegistry();
    expect(g.registerCandidate(cand({ sha256: "deadbeef" }))).toEqual({ ok: false, code: "INVALID_SHA" });
  });
});

describe("B.2 stage：部署读回精确匹配（M4-03 完成条件）", () => {
  it("部署后读回与登记内容精确匹配", () => {
    const g = createStagingRegistry();
    g.registerCandidate(cand());
    const r = g.stage("art-1", SHA("a"), AT);
    expect(r).toEqual({
      ok: true,
      deployment: { env: "STAGING", artifactId: "art-1", sha256: SHA("a"), deployedAt: AT },
    });
    const s = g.acceptanceState("art-1");
    expect(s.ok && s.staged && s.stagedAt === AT).toBe(true);
  });

  it("重复部署幂等：同读回、deployedAt 首次为准", () => {
    const g = createStagingRegistry();
    g.registerCandidate(cand());
    const r1 = g.stage("art-1", SHA("a"), "2026-12-17T12:00:00Z");
    const r2 = g.stage("art-1", SHA("a"), "2026-12-17T13:00:00Z");
    expect(r1).toEqual(r2);
  });

  it("未登记制品 → UNKNOWN_ARTIFACT", () => {
    const g = createStagingRegistry();
    expect(g.stage("ghost", SHA("a"), AT)).toEqual({ ok: false, code: "UNKNOWN_ARTIFACT" });
  });

  it("反向：部署观测摘要与登记不符 → DEPLOY_DIGEST_MISMATCH 且不留部署记录", () => {
    const g = createStagingRegistry();
    g.registerCandidate(cand());
    const r = g.stage("art-1", SHA("f"), AT);
    expect(r).toEqual({ ok: false, code: "DEPLOY_DIGEST_MISMATCH" });
    expect(g.acceptanceState("art-1").ok && g.acceptanceState("art-1").staged).toBe(false);
  });
});

describe("B.4 AC-41：技术通过待人工验收 → 只能展示候选", () => {
  it("staged 后 accepted=false、releaseReady=false（候选可见、无接受）", () => {
    const g = createStagingRegistry();
    g.registerCandidate(cand());
    g.stage("art-1", SHA("a"), AT);
    const s = g.acceptanceState("art-1");
    expect(s).toEqual({
      ok: true,
      staged: true,
      stagedAt: AT,
      sha256: SHA("a"),
      acceptances: [],
      accepted: false,
      releaseReady: false,
    });
  });
});

describe("B.3 recordAcceptance：三模式验收检查签发人（AC-42）", () => {
  it("同一制品分别走 RULE／HUMAN／HYBRID，签发人逐条可查（AC-42）", () => {
    const g = createStagingRegistry();
    g.registerCandidate(cand());
    g.stage("art-1", SHA("a"), AT);
    g.recordAcceptance("art-1", { mode: "RULE", signatory: "policy-bot@asef", decision: "ACCEPTED", at: AT });
    g.recordAcceptance("art-1", { mode: "HUMAN", signatory: "owner", decision: "ACCEPTED", at: AT });
    g.recordAcceptance("art-1", { mode: "HYBRID", signatory: "bot+owner", decision: "ACCEPTED", at: AT });
    const s = g.acceptanceState("art-1");
    expect(s.ok && s.accepted && s.releaseReady).toBe(true);
    expect(s.ok && s.acceptances.map((a) => [a.mode, a.signatory])).toEqual([
      ["RULE", "policy-bot@asef"],
      ["HUMAN", "owner"],
      ["HYBRID", "bot+owner"],
    ]);
  });

  it("同一模式重复验收 → DUPLICATE_ACCEPTANCE", () => {
    const g = createStagingRegistry();
    g.registerCandidate(cand());
    g.recordAcceptance("art-1", { mode: "HUMAN", signatory: "owner", decision: "ACCEPTED", at: AT });
    expect(g.recordAcceptance("art-1", { mode: "HUMAN", signatory: "owner-2", decision: "REJECTED", at: AT }))
      .toEqual({ ok: false, code: "DUPLICATE_ACCEPTANCE" });
  });

  it("REJECTED 记录 → accepted=false、releaseReady=false", () => {
    const g = createStagingRegistry();
    g.registerCandidate(cand());
    g.recordAcceptance("art-1", { mode: "HUMAN", signatory: "owner", decision: "REJECTED", at: AT });
    const s = g.acceptanceState("art-1");
    expect(s.ok && s.accepted).toBe(false);
    expect(s.ok && s.releaseReady).toBe(false);
  });

  it("未登记制品验收 → UNKNOWN_ARTIFACT；非法 mode → INVALID_MODE", () => {
    const g = createStagingRegistry();
    expect(g.recordAcceptance("ghost", { mode: "HUMAN", signatory: "x", decision: "ACCEPTED", at: AT }))
      .toEqual({ ok: false, code: "UNKNOWN_ARTIFACT" });
    g.registerCandidate(cand());
    expect(g.recordAcceptance("art-1", { mode: "AUTO" as never, signatory: "x", decision: "ACCEPTED", at: AT }))
      .toEqual({ ok: false, code: "INVALID_MODE" });
  });
});

describe("多制品共存", () => {
  it("两个制品互不干扰", () => {
    const g = createStagingRegistry();
    g.registerCandidate(cand({ artifactId: "art-1", sha256: SHA("a") }));
    g.registerCandidate(cand({ artifactId: "art-2", sha256: SHA("b"), builtFromMergeSha: undefined }));
    g.stage("art-1", SHA("a"), AT);
    const s2 = g.acceptanceState("art-2");
    expect(s2).toEqual({
      ok: true, staged: false, sha256: SHA("b"), acceptances: [], accepted: false, releaseReady: false,
    });
  });
});
