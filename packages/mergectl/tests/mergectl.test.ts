// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M4-02：受控合并事务（AC-47：合并丢响应先 UNKNOWN、读回补证不二次合并、无构建不发布、按 merge SHA 追溯）。
import { describe, it, expect } from "vitest";
import { createMergeController, mergeKey } from "../src/mergectl";

describe("B.0 合并键", () => {
  it("同 prId+headSha 同键；任一不同异键；64 位小写 hex", () => {
    const k1 = mergeKey("pr-1", "aaa111");
    expect(mergeKey("pr-1", "aaa111")).toBe(k1);
    expect(mergeKey("pr-1", "bbb222")).not.toBe(k1);
    expect(mergeKey("pr-2", "aaa111")).not.toBe(k1);
    expect(k1).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("B.1 dispatch：SUCCESS / 丢响应 / 幂等", () => {
  it("SUCCESS → MERGED 并记录 mergeSha", () => {
    const g = createMergeController();
    const k = mergeKey("pr-1", "sha-1");
    expect(g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-1" })).toEqual({ ok: true, state: "MERGED", mergeSha: "m-1" });
    expect(g.stateOf(k)).toBe("MERGED");
    expect(g.mergeShaOf(k)).toBe("m-1");
  });

  it("MERGED 后重复 dispatch → ALREADY_MERGED（合并一次）", () => {
    const g = createMergeController();
    const k = mergeKey("pr-1", "sha-1");
    g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-1" });
    expect(g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-1" })).toEqual({ ok: false, state: "MERGED", code: "ALREADY_MERGED" });
    expect(g.mergeShaOf(k)).toBe("m-1");
  });

  it("RESPONSE_LOST → MERGE_UNKNOWN（先 UNKNOWN）", () => {
    const g = createMergeController();
    const r = g.dispatch(mergeKey("pr-2", "sha-2"), { kind: "RESPONSE_LOST" });
    expect(r).toEqual({ ok: true, state: "MERGE_UNKNOWN" });
    expect(g.stateOf(mergeKey("pr-2", "sha-2"))).toBe("MERGE_UNKNOWN");
    expect(g.mergeShaOf(mergeKey("pr-2", "sha-2"))).toBeUndefined();
  });

  it("MERGE_UNKNOWN 下不得盲目重发", () => {
    const g = createMergeController();
    const k = mergeKey("pr-3", "sha-3");
    g.dispatch(k, { kind: "RESPONSE_LOST" });
    expect(g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-3" })).toEqual({ ok: false, state: "MERGE_UNKNOWN", code: "UNKNOWN_RECONCILIATION_REQUIRED" });
  });
});

describe("B.2 reconcile：读回补证（AC-47）", () => {
  it("读回 MERGE_SHA → MERGED（同一 SHA，不二次合并）", () => {
    const g = createMergeController();
    const k = mergeKey("pr-4", "sha-4");
    g.dispatch(k, { kind: "RESPONSE_LOST" });
    expect(g.reconcile(k, { kind: "MERGE_SHA", mergeSha: "remote-merge-1" })).toEqual({ ok: true, state: "MERGED", mergeSha: "remote-merge-1" });
    expect(g.stateOf(k)).toBe("MERGED");
    expect(g.mergeShaOf(k)).toBe("remote-merge-1");
  });

  it("读回 ABSENT → FAILED（确未合并，可重试）", () => {
    const g = createMergeController();
    const k = mergeKey("pr-5", "sha-5");
    g.dispatch(k, { kind: "RESPONSE_LOST" });
    expect(g.reconcile(k, { kind: "ABSENT" })).toEqual({ ok: true, state: "FAILED" });
    const retry = g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-5" });
    expect(retry).toEqual({ ok: true, state: "MERGED", mergeSha: "m-5" });
  });

  it("探针仍 UNKNOWN → STILL_UNKNOWN", () => {
    const g = createMergeController();
    const k = mergeKey("pr-6", "sha-6");
    g.dispatch(k, { kind: "RESPONSE_LOST" });
    expect(g.reconcile(k, { kind: "PROBE_UNKNOWN" })).toEqual({ ok: false, state: "MERGE_UNKNOWN", code: "STILL_UNKNOWN" });
  });

  it("非 UNKNOWN 状态不可对账", () => {
    const g = createMergeController();
    const k = mergeKey("pr-7", "sha-7");
    g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-7" });
    expect(g.reconcile(k, { kind: "MERGE_SHA", mergeSha: "m-7" })).toEqual({ ok: false, state: "MERGED", code: "NOT_RECONCILABLE" });
  });
});

describe("B.3 构建与发布（AC-47：无构建不发布，按 merge SHA 追溯）", () => {
  it("MERGED 后按正确 merge SHA 构建成功", () => {
    const g = createMergeController();
    const k = mergeKey("pr-8", "sha-8");
    g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-8" });
    expect(g.recordBuild(k, "build-8", "m-8")).toEqual({ ok: true, buildId: "build-8", mergeSha: "m-8" });
    expect(g.buildOf("build-8")).toEqual({ mergeSha: "m-8", released: false });
  });

  it("无合并不得构建（NO_MERGE_NO_BUILD，含 UNKNOWN/FAILED/IDLE）", () => {
    const g = createMergeController();
    expect(g.recordBuild(mergeKey("never-1", "s1"), "b1", "m1").code).toBe("NO_MERGE_NO_BUILD");
    const k2 = mergeKey("pr-lost", "s2");
    g.dispatch(k2, { kind: "RESPONSE_LOST" });
    expect(g.recordBuild(k2, "b2", "m2").code).toBe("NO_MERGE_NO_BUILD");
    const k3 = mergeKey("pr-fail", "s3");
    g.dispatch(k3, { kind: "RESPONSE_LOST" });
    g.reconcile(k3, { kind: "ABSENT" });
    expect(g.recordBuild(k3, "b3", "m3").code).toBe("NO_MERGE_NO_BUILD");
  });

  it("构建 SHA 与记录的 merge SHA 不一致 → SHA_MISMATCH", () => {
    const g = createMergeController();
    const k = mergeKey("pr-9", "sha-9");
    g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-9" });
    expect(g.recordBuild(k, "b9", "wrong-sha")).toEqual({ ok: false, code: "SHA_MISMATCH" });
  });

  it("重复 buildId → ALREADY_BUILT", () => {
    const g = createMergeController();
    const k = mergeKey("pr-10", "sha-10");
    g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-10" });
    expect(g.recordBuild(k, "b10", "m-10").ok).toBe(true);
    expect(g.recordBuild(k, "b10", "m-10")).toEqual({ ok: false, code: "ALREADY_BUILT" });
  });

  it("无构建不得发布（NO_BUILD_NO_RELEASE）", () => {
    const g = createMergeController();
    expect(g.recordRelease("ghost-build")).toEqual({ ok: false, code: "NO_BUILD_NO_RELEASE" });
  });

  it("构建后发布成功；二次发布 → ALREADY_RELEASED", () => {
    const g = createMergeController();
    const k = mergeKey("pr-11", "sha-11");
    g.dispatch(k, { kind: "SUCCESS", mergeSha: "m-11" });
    g.recordBuild(k, "b11", "m-11");
    expect(g.recordRelease("b11")).toEqual({ ok: true, buildId: "b11" });
    expect(g.recordRelease("b11")).toEqual({ ok: false, code: "ALREADY_RELEASED" });
    expect(g.buildOf("b11")).toEqual({ mergeSha: "m-11", released: true });
  });
});

describe("AC-47 完整链：丢响应 → 读回 → 构建 → 发布", () => {
  it("全链贯通且各阶段计数唯一", () => {
    const g = createMergeController();
    const k = mergeKey("pr-chain", "sha-chain");
    g.dispatch(k, { kind: "RESPONSE_LOST" });
    expect(g.stateOf(k)).toBe("MERGE_UNKNOWN");
    expect(g.reconcile(k, { kind: "MERGE_SHA", mergeSha: "real-merge-sha" })).toEqual({ ok: true, state: "MERGED", mergeSha: "real-merge-sha" });
    expect(g.recordBuild(k, "build-chain", "real-merge-sha")).toEqual({ ok: true, buildId: "build-chain", mergeSha: "real-merge-sha" });
    expect(g.recordRelease("build-chain")).toEqual({ ok: true, buildId: "build-chain" });
    expect(g.buildOf("build-chain")).toEqual({ mergeSha: "real-merge-sha", released: true });
  });
});
