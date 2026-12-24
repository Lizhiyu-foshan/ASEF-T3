// M9-04 契约测试（统筹执笔 2026-12-24，backlog #M8-04 传递失效）——实现方不得修改。
import { describe, it, expect } from "vitest";
import { buildDependencyGraph, propagateInvalidation } from "../src/dependency";

const sources = [
  { sourceId: "REQ-217", revision: "4" },
  { sourceId: "REQ-218", revision: "1" },
];

const assets = [
  { assetId: "test-1", kind: "TEST", dependsOn: ["REQ-217"] },
  { assetId: "impl-1", kind: "IMPL", dependsOn: ["REQ-217"] },
  { assetId: "test-2", kind: "TEST", dependsOn: ["impl-1"] },
  { assetId: "unrelated", kind: "DOC", dependsOn: ["REQ-218"] },
  { assetId: "auth-1", kind: "AUTHORIZATION", dependsOn: ["REQ-217"] },
];

describe("buildDependencyGraph", () => {
  it("合法依赖图 → ok，nodes/edges 正确", () => {
    const r = buildDependencyGraph(assets, sources);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.graph.nodes).toBe(5);
      expect(r.graph.edges).toBe(5);
    }
  });
  it("循环依赖 → CYCLE_REJECTED", () => {
    const r = buildDependencyGraph(
      [{ assetId: "A", kind: "IMPL", dependsOn: ["B"] }, { assetId: "B", kind: "IMPL", dependsOn: ["A"] }],
      sources,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CYCLE_REJECTED");
  });
});

describe("propagateInvalidation（传递失效）", () => {
  it("源变化 → 直接绑定资产失效 → 传递到 dependsOn 该资产的下游资产", () => {
    const graph = buildDependencyGraph(assets, sources);
    if (!graph.ok) return;
    const r = propagateInvalidation(graph.graph, sources, ["REQ-217"], assets);
    expect(r.invalidated).toEqual(expect.arrayContaining(["test-1", "impl-1", "test-2"]));
    expect(r.reverify).toContain("test-1");
  });

  it("无关源变化 → 零失效", () => {
    const graph = buildDependencyGraph(assets, sources);
    if (!graph.ok) return;
    const r = propagateInvalidation(graph.graph, sources, ["REQ-999"], assets);
    expect(r.invalidated).toEqual([]);
    expect(r.unaffected.length).toBeGreaterThan(0);
  });
});
