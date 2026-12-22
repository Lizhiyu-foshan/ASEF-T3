// M7-05 契约测试·handover 部分（统筹执笔 2026-12-23，评审 R09 接收者绑定）——实现方不得修改。
// （ledger 部分见 packages/ledger/tests/m705-contract.test.ts）
import { describe, it, expect } from "vitest";
import { buildPackage, createHandoverLedger } from "../src/handover";

describe("R09 AC-40 交接提交绑定接收者", () => {
  function received() {
    const h = createHandoverLedger();
    const granted = { actions: ["read", "edit"], dataDomains: ["fixture"], network: false };
    const p = buildPackage({
      packageId: "transfer",
      planHash: "sha256:" + "a".repeat(64),
      fromHarness: "A",
      toHarness: "B",
      contextSummary: "已完成需求评审",
      remainingWork: ["补回归测试"],
      artifacts: [{ name: "plan", sha256: "sha256:" + "a".repeat(64) }],
      unknowns: [],
      requested: granted,
    });
    const r = h.receive(p, { receiverHarness: "B", receiverEpoch: 1, currentEpoch: 1, granted });
    expect(r.ok).toBe(true);
    return h;
  }

  it("非接收者 C 提交 → 拒绝且无写权", () => {
    const h = received();
    const r = h.commit("transfer", "C", 2);
    expect(r.ok).toBe(false);
    expect(h.hasWriteAuthority("transfer")).toBe(false);
  });

  it("正确接收者 B 提交一次成功、二次拒绝（现行语义不回归）", () => {
    const h = received();
    expect(h.commit("transfer", "B", 2).ok).toBe(true);
    expect(h.hasWriteAuthority("transfer")).toBe(true);
    expect(h.commit("transfer", "B", 2).ok).toBe(false);
  });
});
