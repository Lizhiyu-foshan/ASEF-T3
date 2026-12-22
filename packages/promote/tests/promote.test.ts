// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M5-02：同制品分批推广——逐批读回／观察门／停止条件（AC-50/52）。
import { describe, it, expect } from "vitest";
import { createPromotion, type BatchSpec } from "../src/promote";

const AT = "2026-12-17T00:00:00Z";
const D = "sha256:" + "a".repeat(64);
const D2 = "sha256:" + "b".repeat(64);
const OK = { samples: 600, metricsOk: true, latencyOk: true };
const BATCHES: BatchSpec[] = [
  { batchId: "b1", target: 10 },
  { batchId: "b2", target: 100 },
];

function mk() {
  return createPromotion({ minSamples: 500 });
}
function start2(p: ReturnType<typeof mk>, promotionId = "promo-1") {
  p.start({ promotionId, releaseId: "rel-1", digest: D, batches: BATCHES });
}

describe("A. 启动与校验", () => {
  it("A1 启动成功：首批当前、RUNNING", () => {
    const g = mk();
    const r = g.start({ promotionId: "promo-1", releaseId: "rel-1", digest: D, batches: BATCHES });
    expect(r).toEqual({ ok: true, firstBatchId: "b1" });
    const s = g.state("promo-1")!;
    expect(s).toMatchObject({ promotionId: "promo-1", releaseId: "rel-1", digest: D, state: "RUNNING", currentIndex: 0 });
    expect(s.batches.map((b) => b.state)).toEqual(["PENDING", "PENDING"]);
  });
  it("A2 重复 promotionId → DUPLICATE_PROMOTION", () => {
    const g = mk();
    start2(g);
    expect(g.start({ promotionId: "promo-1", releaseId: "rel-1", digest: D, batches: BATCHES }).code).toBe("DUPLICATE_PROMOTION");
  });
  it("A3 空字段／坏摘要 → INVALID_INPUT", () => {
    const g = mk();
    expect(g.start({ promotionId: "", releaseId: "r", digest: D, batches: BATCHES }).code).toBe("INVALID_INPUT");
    expect(g.start({ promotionId: "p", releaseId: "", digest: D, batches: BATCHES }).code).toBe("INVALID_INPUT");
    expect(g.start({ promotionId: "p", releaseId: "r", digest: "abc", batches: BATCHES }).code).toBe("INVALID_INPUT");
  });
  it("A4 批次非法：空表／重复 batchId／target 不递增／target<1／空 batchId → INVALID_BATCHES", () => {
    const g = mk();
    expect(g.start({ promotionId: "p1", releaseId: "r", digest: D, batches: [] }).code).toBe("INVALID_BATCHES");
    expect(g.start({ promotionId: "p2", releaseId: "r", digest: D, batches: [{ batchId: "b", target: 1 }, { batchId: "b", target: 2 }] }).code).toBe("INVALID_BATCHES");
    expect(g.start({ promotionId: "p3", releaseId: "r", digest: D, batches: [{ batchId: "b1", target: 100 }, { batchId: "b2", target: 10 }] }).code).toBe("INVALID_BATCHES");
    expect(g.start({ promotionId: "p4", releaseId: "r", digest: D, batches: [{ batchId: "b1", target: 0 }] }).code).toBe("INVALID_BATCHES");
    expect(g.start({ promotionId: "p5", releaseId: "r", digest: D, batches: [{ batchId: "", target: 1 }] }).code).toBe("INVALID_BATCHES");
  });
});

describe("B. 逐批读回（AC-50：同一摘要）", () => {
  it("B5 一致摘要读回 → ok 且 currentIndex 不变", () => {
    const g = mk();
    start2(g);
    expect(g.readback("promo-1", D)).toEqual({ ok: true, currentIndex: 0 });
  });
  it("B6 不一致摘要 → READBACK_MISMATCH＋STOPPED（终态；正确摘要仍可读回）", () => {
    const g = mk();
    start2(g);
    expect(g.readback("promo-1", D2)).toEqual({ ok: false, code: "READBACK_MISMATCH" });
    expect(g.state("promo-1")!.state).toBe("STOPPED");
    expect(g.state("promo-1")!.stopReason).toBe("READBACK_MISMATCH");
    expect(g.readback("promo-1", D)).toEqual({ ok: true, currentIndex: 0 });
    expect(g.advance("promo-1")).toEqual({ ok: false, code: "TERMINAL" });
  });
  it("B7 空字段／未知推广 → INVALID_INPUT／UNKNOWN_PROMOTION", () => {
    const g = mk();
    start2(g);
    expect(g.readback("", D).code).toBe("INVALID_INPUT");
    expect(g.readback("ghost", D)).toEqual({ ok: false, code: "UNKNOWN_PROMOTION" });
  });
});

describe("C. 观察门（AC-52：缺数不扩量／越限停止）", () => {
  it("C8 样本 499<500 → SAMPLE_SHORTFALL＋HOLD（批保持 PENDING）", () => {
    const g = mk();
    start2(g);
    expect(g.recordObservation("promo-1", { samples: 499, metricsOk: true, latencyOk: true })).toEqual({
      ok: false, code: "SAMPLE_SHORTFALL", batchId: "b1", batchState: "PENDING", promotionState: "HOLD",
    });
    expect(g.state("promo-1")!.state).toBe("HOLD");
    expect(g.state("promo-1")!.batches[0]!.state).toBe("PENDING");
  });
  it("C9 HOLD 后补录达标 500 → OBSERVED＋回 RUNNING", () => {
    const g = mk();
    start2(g);
    g.recordObservation("promo-1", { samples: 499, metricsOk: true, latencyOk: true });
    expect(g.recordObservation("promo-1", OK)).toMatchObject({ ok: true, batchId: "b1", batchState: "OBSERVED", promotionState: "RUNNING" });
    expect(g.state("promo-1")!.batches[0]!.observedSamples).toBe(600);
  });
  it("C10 指标越限 → METRIC_BREACH＋STOPPED（终态：record/advance 均 TERMINAL）", () => {
    const g = mk();
    start2(g);
    expect(g.recordObservation("promo-1", { samples: 600, metricsOk: false, latencyOk: true }).code).toBe("METRIC_BREACH");
    expect(g.state("promo-1")!.state).toBe("STOPPED");
    expect(g.state("promo-1")!.stopReason).toBe("METRIC_BREACH");
    expect(g.recordObservation("promo-1", OK).code).toBe("TERMINAL");
    expect(g.advance("promo-1")).toEqual({ ok: false, code: "TERMINAL" });
  });
  it("C11 延迟超限 → LATENCY_BREACH＋STOPPED（转 H4 评估）", () => {
    const g = mk();
    start2(g);
    expect(g.recordObservation("promo-1", { samples: 600, metricsOk: true, latencyOk: false }).code).toBe("LATENCY_BREACH");
    expect(g.state("promo-1")!.state).toBe("STOPPED");
    expect(g.state("promo-1")!.stopReason).toBe("LATENCY_BREACH");
  });
  it("C12 未观察先推进 → NOT_OBSERVED", () => {
    const g = mk();
    start2(g);
    expect(g.advance("promo-1")).toEqual({ ok: false, code: "NOT_OBSERVED" });
  });
  it("C13 非法观察（samples 0／负数）→ INVALID_INPUT", () => {
    const g = mk();
    start2(g);
    expect(g.recordObservation("promo-1", { samples: 0, metricsOk: true, latencyOk: true }).code).toBe("INVALID_INPUT");
    expect(g.recordObservation("promo-1", { samples: -5, metricsOk: true, latencyOk: true }).code).toBe("INVALID_INPUT");
  });
  it("C14 已 OBSERVED 未推进再记录 → NO_PENDING_BATCH", () => {
    const g = mk();
    start2(g);
    g.recordObservation("promo-1", OK);
    expect(g.recordObservation("promo-1", OK).code).toBe("NO_PENDING_BATCH");
  });
  it("C15 未知推广 → UNKNOWN_PROMOTION", () => {
    const g = mk();
    expect(g.recordObservation("ghost", OK)).toEqual({ ok: false, code: "UNKNOWN_PROMOTION" });
    expect(g.advance("ghost")).toEqual({ ok: false, code: "UNKNOWN_PROMOTION" });
    expect(g.state("ghost")).toBeUndefined();
  });
});

describe("D. 分批推进与完成（AC-50：末批完整观察后才可完成）", () => {
  it("D16 两批全流程：读回→b1 观察→推进 b2→读回→观察→推进 → COMPLETED（M7-03 裁决，R13：原流程缺首批评回——R13 要求每批 advance 前必须有本批有效读回；历史版本见主仓 git）", () => {
    const g = mk();
    start2(g);
    expect(g.readback("promo-1", D)).toEqual({ ok: true, currentIndex: 0 });
    g.recordObservation("promo-1", OK);
    expect(g.advance("promo-1")).toEqual({ ok: true, state: "RUNNING", currentBatchId: "b2" });
    expect(g.readback("promo-1", D)).toEqual({ ok: true, currentIndex: 1 });
    g.recordObservation("promo-1", OK);
    expect(g.advance("promo-1")).toEqual({ ok: true, state: "COMPLETED", currentBatchId: undefined });
    const s = g.state("promo-1")!;
    expect(s.state).toBe("COMPLETED");
    expect(s.currentIndex).toBe(2);
    expect(s.batches.every((b) => b.state === "OBSERVED")).toBe(true);
  });
  it("D17 单批推广：读回→观察→推进即 COMPLETED（M7-03 裁决，R13：补首批评回，同上）", () => {
    const g = mk();
    g.start({ promotionId: "solo", releaseId: "rel-1", digest: D, batches: [{ batchId: "only", target: 1 }] });
    expect(g.readback("solo", D)).toEqual({ ok: true, currentIndex: 0 });
    g.recordObservation("solo", OK);
    expect(g.advance("solo")).toEqual({ ok: true, state: "COMPLETED", currentBatchId: undefined });
  });
  it("D18 快照为只读副本（外部改动不影响内部）", () => {
    const g = mk();
    start2(g);
    const s = g.state("promo-1")!;
    (s.batches as Array<{ state: string }>).push({ batchId: "fake", target: 1, state: "OBSERVED" });
    s.state = "COMPLETED";
    const s2 = g.state("promo-1")!;
    expect(s2.batches.length).toBe(2);
    expect(s2.state).toBe("RUNNING");
  });
});
