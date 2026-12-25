// M8-GAP-PROPAGATION 契约测试（统筹执笔 2026-12-25，M8-04 backlog「变更沿依赖图生成失效和重跑清单」闭环）——实现方不得修改。
import { describe, it, expect } from "vitest";
import { computeBaselinePropagation, type PropagationInput } from "../../packages/planning/src/propagation";

function baseInput(): PropagationInput {
  return {
    oldSources: [
      { sourceId: "REQ-217", revision: "4", contentHash: "h4" },
      { sourceId: "REQ-218", revision: "1", contentHash: "g1" },
    ],
    newSources: [
      { sourceId: "REQ-217", revision: "5", contentHash: "h5" },
      { sourceId: "REQ-218", revision: "1", contentHash: "g1" },
    ],
    oldContractDigest: "contract-v1",
    newContractDigest: "contract-v1",
    assets: [
      { assetId: "impl-1", kind: "IMPL", dependsOn: ["REQ-217"] },
      { assetId: "test-1", kind: "TEST", dependsOn: ["REQ-217"] },
      { assetId: "test-2", kind: "TEST", dependsOn: ["impl-1"] },
      { assetId: "auth-1", kind: "AUTHORIZATION", dependsOn: ["impl-1"] },
      { assetId: "unrelated", kind: "DOC", dependsOn: ["REQ-218"] },
    ],
  };
}

describe("computeBaselinePropagation：基线 diff × 依赖图传递闭包闭环", () => {
  it("1. 源 revision/hash 变化直接＋传递传播：失效清单、下游重验、旧授权撤销、无关资产复用依据与 via 链齐全", () => {
    const r = computeBaselinePropagation(baseInput());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.changedSourceIds).toEqual(["REQ-217"]);
    expect(r.contractChanged).toBe(false);
    expect(r.invalidated).toEqual(["auth-1", "impl-1", "test-1", "test-2"]);
    expect(r.reverify).toEqual(["test-1", "test-2"]); // 受影响 ACTIVE TEST（含传递受影响 test-2），排序去重
    expect(r.authorizationRevoked).toEqual(["auth-1"]);
    expect(r.unaffected).toEqual(["unrelated"]);
    expect(r.reusable).toEqual([{ assetId: "unrelated", basis: "INPUT_AND_DEPENDENCY_CLOSURE_UNCHANGED" }]);

    const t2 = r.affected.find((a) => a.assetId === "test-2")!;
    expect(t2.reasons).toContain("TRANSITIVE_INVALIDATION");
    expect(t2.viaAssetIds).toContain("impl-1");
    expect(t2.fromSourceIds).toContain("REQ-217");
  });

  it("2. 来源撤回（旧有新无）→ SOURCE_WITHDRAWN 并向下游传递", () => {
    const inp = baseInput();
    inp.newSources = inp.newSources.filter((s) => s.sourceId !== "REQ-217"); // REQ-217 被撤回
    const r = computeBaselinePropagation(inp);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.withdrawnSourceIds).toEqual(["REQ-217"]);
    const impl1 = r.affected.find((a) => a.assetId === "impl-1")!;
    expect(impl1.reasons).toContain("SOURCE_WITHDRAWN");
    expect(r.reverify).toContain("test-2");
    expect(r.unaffected).toEqual(["unrelated"]);
  });

  it("3. contractDigest 变化 → 所有 AUTHORIZATION 旧授权撤销（不用于新 Attempt）并向其下游传播，不波无关非授权资产", () => {
    const r = computeBaselinePropagation({
      oldSources: [{ sourceId: "S1", revision: "1" }],
      newSources: [{ sourceId: "S1", revision: "1" }],
      oldContractDigest: "c1",
      newContractDigest: "c2",
      assets: [
        { assetId: "auth-main", kind: "AUTHORIZATION", dependsOn: [] },
        { assetId: "test-after-auth", kind: "TEST", dependsOn: ["auth-main"] },
        { assetId: "doc-other", kind: "DOC", dependsOn: ["S1"] },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.contractChanged).toBe(true);
    expect(r.authorizationRevoked).toEqual(["auth-main"]);
    expect(r.affected.find((a) => a.assetId === "auth-main")!.reasons).toContain("CONTRACT_CHANGED");
    expect(r.reverify).toEqual(["test-after-auth"]);
    expect(r.unaffected).toEqual(["doc-other"]);
    expect(r.reusable.map((x) => x.assetId)).toEqual(["doc-other"]);
  });

  it("4. WITHDRAWN 资产一律进 withdrawnExcluded，绝不进 reverify / reusable / unaffected（即便未直接受影响）", () => {
    const inp = baseInput();
    inp.assets = [
      ...inp.assets,
      { assetId: "w-hit", kind: "TEST", dependsOn: ["REQ-217"], status: "WITHDRAWN" },
      { assetId: "w-clean", kind: "TEST", dependsOn: ["REQ-218"], status: "WITHDRAWN" },
    ];
    const r = computeBaselinePropagation(inp);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.withdrawnExcluded).toEqual(["w-clean", "w-hit"]);
    for (const w of ["w-clean", "w-hit"]) {
      expect(r.reverify).not.toContain(w);
      expect(r.unaffected).not.toContain(w);
      expect(r.reusable.map((x) => x.assetId)).not.toContain(w);
    }
    expect(r.reverify).toEqual(["test-1", "test-2"]);
  });

  it("5. 无变化 → 零失效零重验，所有 ACTIVE 资产可复用", () => {
    const inp = baseInput();
    inp.newSources = structuredClone(inp.oldSources);
    const r = computeBaselinePropagation(inp);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.invalidated).toEqual([]);
    expect(r.reverify).toEqual([]);
    expect(r.authorizationRevoked).toEqual([]);
    expect(r.unaffected).toEqual(["auth-1", "impl-1", "test-1", "test-2", "unrelated"]);
    expect(r.reusable).toHaveLength(5);
  });

  it("6. 未知依赖引用（非已知 sourceId 也非已知 assetId）→ UNKNOWN_DEPENDENCY_REF（不静默忽略）", () => {
    const inp = baseInput();
    inp.assets[0]!.dependsOn = ["GHOST-REF"];
    const r = computeBaselinePropagation(inp);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("UNKNOWN_DEPENDENCY_REF");
  });

  it("7. 资产间环依赖 → CYCLE_REJECTED；重复 assetId → DUPLICATE_ASSET_ID", () => {
    const cyc = baseInput();
    cyc.assets = [
      ...cyc.assets,
      { assetId: "A", kind: "IMPL", dependsOn: ["B"] },
      { assetId: "B", kind: "IMPL", dependsOn: ["A"] },
    ];
    const r1 = computeBaselinePropagation(cyc);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.code).toBe("CYCLE_REJECTED");

    const dup = baseInput();
    dup.assets = [...dup.assets, { assetId: "impl-1", kind: "DOC", dependsOn: [] }];
    const r2 = computeBaselinePropagation(dup);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.code).toBe("DUPLICATE_ASSET_ID");
  });
});
