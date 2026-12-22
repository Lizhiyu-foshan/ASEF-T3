// M7-03 契约测试·R13 部分（统筹执笔 2026-12-23，评审 R13＋backlog M7-03）——实现方不得修改。
// 语义来源：评审 §3.1 R13「每个批次必须有对应制品、配置、流量和完整观察窗口的证据。
// 切换批次时清空前批的放行依据。」——读回必须落为本批凭据，advance 凭据门控。
import { describe, it, expect } from "vitest";
import { createPromotion } from "../src/promote";

const digest = "sha256:" + "a".repeat(64);
const otherDigest = "sha256:" + "b".repeat(64);

function promotion() {
  const p = createPromotion({ minSamples: 500 });
  expect(p.start({ promotionId: "p", releaseId: "r", digest, batches: [{ batchId: "canary", target: 5 }, { batchId: "full", target: 100 }] }).ok).toBe(true);
  return p;
}

describe("R13 AC-50 缺本批读回不得扩量", () => {
  it("无读回：观察达标 500 也不能 advance，currentIndex 不动", () => {
    const p = promotion();
    expect(p.recordObservation("p", { samples: 500, metricsOk: true, latencyOk: true }).ok).toBe(true);
    expect(p.advance("p").ok).toBe(false);
    expect(p.state("p")?.currentIndex).toBe(0);
  });

  it("本批有效读回后：观察达标 → advance 正常推进（现行链路保留）", () => {
    const p = promotion();
    expect(p.readback("p", digest).ok).toBe(true);
    expect(p.recordObservation("p", { samples: 500, metricsOk: true, latencyOk: true }).ok).toBe(true);
    expect(p.advance("p").ok).toBe(true);
    expect(p.state("p")?.currentIndex).toBe(1);
  });

  it("读回摘要不符 → READBACK_MISMATCH 且 STOPPED（现行语义不回归，且不得留下凭据）", () => {
    const p = promotion();
    expect(p.readback("p", otherDigest).ok).toBe(false);
    const s = p.state("p");
    expect(s?.state).toBe("STOPPED");
    expect(p.advance("p").ok).toBe(false);
  });

  it("advance 消费凭据：切批后旧读回不得放行新批（清空前批放行依据）", () => {
    const p = promotion();
    p.readback("p", digest);
    p.recordObservation("p", { samples: 500, metricsOk: true, latencyOk: true });
    expect(p.advance("p").ok).toBe(true); // 批 0 → 批 1
    p.recordObservation("p", { samples: 500, metricsOk: true, latencyOk: true });
    // 批 1 未读回：旧凭据已被批 0 消费，不得放行
    expect(p.advance("p").ok).toBe(false);
    expect(p.state("p")?.currentIndex).toBe(1);
    // 批 1 自己的读回后才能完成
    expect(p.readback("p", digest).ok).toBe(true);
    expect(p.advance("p").ok).toBe(true);
    expect(p.state("p")?.state).toBe("COMPLETED");
  });

  it("样本不足仍 HOLD（现行语义不回归，且读回凭据不受影响）", () => {
    const p = promotion();
    expect(p.readback("p", digest).ok).toBe(true);
    expect(p.recordObservation("p", { samples: 499, metricsOk: true, latencyOk: true }).ok).toBe(false);
    expect(p.state("p")?.state).toBe("HOLD");
    expect(p.advance("p").ok).toBe(false);
    // 补录达标后（凭据仍在）可推进
    expect(p.recordObservation("p", { samples: 500, metricsOk: true, latencyOk: true }).ok).toBe(true);
    expect(p.advance("p").ok).toBe(true);
  });
});
