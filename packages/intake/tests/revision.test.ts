// 验收测试（合同）——统筹对话执笔，实现方不得修改。AC-13/26/27/28/37/68 核心。
import { describe, it, expect } from "vitest";
import { computeImpact, withdrawAccess, isApprovalValid, type DocClause } from "../src/revision";

const c = (id: string, text: string): DocClause => ({ clauseId: id, sectionPath: "s", status: "APPROVED", excerpt: text, kind: "FUNCTIONAL" });

describe("computeImpact (AC-26/28)", () => {
  const old = [c("REQ-1", "text one"), c("REQ-2", "text two"), c("REQ-3", "text three")];

  it("no changes -> all unaffected, requiresReapproval false territory", () => {
    const d = computeImpact(old, old, 4, []);
    expect(d.changedClauses).toEqual([]);
    expect(d.addedClauses).toEqual([]);
    expect(d.removedClauses).toEqual([]);
    expect(d.requiresReapproval).toBe(true); // 恒 true（SPEC 硬编码）
  });

  it("detects changed clause", () => {
    const next = [c("REQ-1", "text one CHANGED"), c("REQ-2", "text two"), c("REQ-3", "text three")];
    const d = computeImpact(old, next, 5, []);
    expect(d.changedClauses).toEqual(["REQ-1"]);
  });

  it("detects added and removed clauses", () => {
    const next = [c("REQ-1", "text one"), c("REQ-4", "text four")];
    const d = computeImpact(old, next, 5, []);
    expect(d.addedClauses).toEqual(["REQ-4"]);
    expect(d.removedClauses).toEqual(["REQ-2", "REQ-3"]);
  });

  it("proposals referencing changed clauses are affected; unrelated are not (AC-26/28)", () => {
    const next = [c("REQ-1", "text one CHANGED"), c("REQ-2", "text two"), c("REQ-3", "text three")];
    const proposals = [
      { proposalId: "prop-217", clauseRefs: ["REQ-1", "REQ-2"] },
      { proposalId: "prop-300", clauseRefs: ["REQ-9"] },
    ];
    const d = computeImpact(old, next, 5, proposals);
    expect(d.affectedProposalIds).toEqual(["prop-217"]);
    expect(d.unaffectedProposalIds).toEqual(["prop-300"]);
  });
});

describe("withdrawAccess (AC-37/68)", () => {
  it("marks only target snapshotRef", () => {
    const registry = [
      { snapshotRef: "artifact://s1", withdrawn: false },
      { snapshotRef: "artifact://s2", withdrawn: false },
    ];
    const result = withdrawAccess(registry, "artifact://s1", "2026-12-15T00:00:00Z");
    expect(result[0]?.withdrawn).toBe(true);
    expect(result[0]?.withdrawnAt).toBe("2026-12-15T00:00:00Z");
    expect(result[1]?.withdrawn).toBe(false);
  });

  it("immutability: original array unchanged", () => {
    const registry = [{ snapshotRef: "artifact://s1", withdrawn: false }];
    const copy = JSON.parse(JSON.stringify(registry));
    withdrawAccess(registry, "artifact://s1", "2026-12-15T00:00:00Z");
    expect(registry).toEqual(copy);
  });

  it("nonexistent snapshotRef -> SNAPSHOT_NOT_FOUND", () => {
    expectCode(() => withdrawAccess([{ snapshotRef: "artifact://s1", withdrawn: false }], "artifact://nope", "2026-12-15T00:00:00Z"), "SNAPSHOT_NOT_FOUND");
  });
});

describe("isApprovalValid (AC-13 旧 revision 审批失效)", () => {
  it("same revision -> valid", () => {
    expect(isApprovalValid({ revision: 3 }, 3)).toBe(true);
  });

  it("different revision -> invalid (旧审批不复用)", () => {
    expect(isApprovalValid({ revision: 2 }, 3)).toBe(false);
    expect(isApprovalValid({ revision: 4 }, 3)).toBe(false);
  });
});

function expectCode(fn: () => void, code: string): void {
  try {
    fn();
  } catch (e) {
    const err = e as { code?: string };
    expect(`actual=${String(err?.code)}`).toBe(`actual=${code}`);
    return;
  }
  throw new Error(`expected throw with code=${code}, but no error was thrown`);
}
