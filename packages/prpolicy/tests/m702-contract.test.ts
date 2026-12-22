// M7-02 契约测试·R10 部分（统筹执笔 2026-12-23，评审 R10＋基线 §7 四档）——实现方不得修改。
// （沙箱 m702 的合并契约在主仓按包拆分；R11 部分见 packages/staging/tests/m702-contract.test.ts）
import { describe, it, expect } from "vitest";
import {
  evaluateMerge,
  assertRemoteWriteAllowed,
  evaluateMergeQueueEntry,
  type BranchProtection,
} from "../src/prpolicy";

const sha = "a".repeat(40);
const base = "b".repeat(40);

const config: BranchProtection = {
  mode: "PR_ONLY",
  allowedSourceBranches: ["feat"],
  targetBranch: "main",
  requiredChecks: ["ci"],
};

function greenPr() {
  return {
    prId: "p",
    headBranch: "feat",
    headSha: sha,
    baseBranch: "main",
    baseSha: base,
    checks: [{ name: "ci", status: "pass" as const }],
    review: { reviewer: "qa", reviewedHeadSha: sha, reviewedBaseSha: base },
  };
}

describe("R10 AC-44 PR_ONLY 不产生合并许可", () => {
  it("PR_ONLY 全绿＋已审查 → BLOCKED（检查满足≠合并权）", () => {
    const v = evaluateMerge("PR_ONLY", config, greenPr());
    expect(v.decision).toBe("BLOCKED");
    if (v.decision === "BLOCKED") expect(v.reasons).toContain("PR_ONLY_MODE_NO_MERGE");
  });

  it("PR_ONLY 合并队列条目同样 BLOCKED", () => {
    const v = evaluateMergeQueueEntry("PR_ONLY", config, greenPr(), base);
    expect(v.decision).toBe("BLOCKED");
  });

  it("STAGING 全绿＋已审查 → MERGE_ALLOWED（获准阶段的授权合并路径保留）", () => {
    const v = evaluateMerge("STAGING", { ...config, mode: "STAGING" }, greenPr());
    expect(v).toEqual({ decision: "MERGE_ALLOWED", prId: "p" });
  });

  it("PRODUCTION 全绿 → MERGE_ALLOWED；EXPORT_ONLY → BLOCKED（四档目标矩阵）", () => {
    expect(evaluateMerge("PRODUCTION", { ...config, mode: "PRODUCTION" }, greenPr()).decision).toBe("MERGE_ALLOWED");
    expect(evaluateMerge("EXPORT_ONLY", { ...config, mode: "EXPORT_ONLY" }, greenPr()).decision).toBe("BLOCKED");
  });

  it("STAGING 检查缺失仍 BLOCKED（模式放行不豁免其他门）", () => {
    const v = evaluateMerge("STAGING", { ...config, mode: "STAGING" }, {
      ...greenPr(),
      checks: [],
    });
    expect(v.decision).toBe("BLOCKED");
  });

  it("assertRemoteWriteAllowed：STAGING/PRODUCTION 允许 merge；PR_ONLY 仍禁直推与合并；EXPORT_ONLY 全禁", () => {
    expect(assertRemoteWriteAllowed("STAGING", "merge")).toEqual({ allowed: true });
    expect(assertRemoteWriteAllowed("PRODUCTION", "merge")).toEqual({ allowed: true });
    expect(assertRemoteWriteAllowed("STAGING", "push").allowed).toBe(false);
    expect(assertRemoteWriteAllowed("PRODUCTION", "push").allowed).toBe(false);
    expect(assertRemoteWriteAllowed("PR_ONLY", "merge")).toEqual({ allowed: false, code: "MERGE_REQUIRES_EVALUATION" });
    expect(assertRemoteWriteAllowed("PR_ONLY", "open_pr")).toEqual({ allowed: true });
    expect(assertRemoteWriteAllowed("EXPORT_ONLY", "open_pr").allowed).toBe(false);
  });
});
