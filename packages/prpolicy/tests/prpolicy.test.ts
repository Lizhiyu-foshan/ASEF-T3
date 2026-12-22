// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M4-01：PR_ONLY 交付策略（AC-44 模式边界、AC-45 检查门槛、AC-46 审查/SHA 新鲜度与合并队列）。
import { describe, it, expect } from "vitest";
import {
  evaluateMerge,
  assertRemoteWriteAllowed,
  evaluateMergeQueueEntry,
  type BranchProtection,
  type PullRequestSnapshot,
} from "../src/prpolicy";

const config: BranchProtection = {
  mode: "PR_ONLY",
  allowedSourceBranches: ["agent/fix-217"],
  targetBranch: "main",
  requiredChecks: ["unit", "integration"],
};

const pr = (over: Partial<PullRequestSnapshot> = {}): PullRequestSnapshot => ({
  prId: "pr-1",
  headBranch: "agent/fix-217",
  headSha: "aaa111",
  baseBranch: "main",
  baseSha: "bbb222",
  checks: [
    { name: "unit", status: "pass" },
    { name: "integration", status: "pass" },
  ],
  review: { reviewer: "owner", reviewedHeadSha: "aaa111", reviewedBaseSha: "bbb222" },
  ...over,
});
const EXPORT: BranchProtection = { ...config, mode: "EXPORT_ONLY" };
// M7-02 裁决（统筹，2026-12-23，评审 R10/基线 §7）：PR_ONLY 到 PR 为止，合并权属 STAGING 及以上。
// 原用例在 PR_ONLY 下期待 MERGE_ALLOWED 与基线冲突——按评审建议改用 STAGING 合同表达
// "全绿合法 PR 可获合并评估通过"，PR_ONLY 全绿必 BLOCKED 由 m702-contract.test.ts 覆盖。
// 历史版本见主仓 git（未静默删测）。
const STAGING_CONFIG: BranchProtection = { ...config, mode: "STAGING" };

describe("B.2 assertRemoteWriteAllowed（AC-44）", () => {
  it("EXPORT_ONLY：push／open_pr／merge 全部拒绝", () => {
    expect(assertRemoteWriteAllowed("EXPORT_ONLY", "push")).toEqual({ allowed: false, code: "EXPORT_ONLY_NO_REMOTE_WRITE" });
    expect(assertRemoteWriteAllowed("EXPORT_ONLY", "open_pr")).toEqual({ allowed: false, code: "EXPORT_ONLY_NO_REMOTE_WRITE" });
    expect(assertRemoteWriteAllowed("EXPORT_ONLY", "merge")).toEqual({ allowed: false, code: "EXPORT_ONLY_NO_REMOTE_WRITE" });
  });

  it("PR_ONLY：拒绝直推；允许开 PR；merge 要求先过评估", () => {
    expect(assertRemoteWriteAllowed("PR_ONLY", "push")).toEqual({ allowed: false, code: "PR_ONLY_NO_DIRECT_PUSH" });
    expect(assertRemoteWriteAllowed("PR_ONLY", "open_pr")).toEqual({ allowed: true });
    expect(assertRemoteWriteAllowed("PR_ONLY", "merge")).toEqual({ allowed: false, code: "MERGE_REQUIRES_EVALUATION" });
  });
});

describe("B.1 evaluateMerge：模式与分支（AC-44）", () => {
  it("EXPORT_ONLY → BLOCKED 且首因 EXPORT_ONLY_MODE_NO_MERGE（其余原因照常收集）", () => {
    const bad = pr({ baseBranch: "dev", checks: [{ name: "unit", status: "fail" }], review: undefined });
    const r = evaluateMerge("EXPORT_ONLY", { ...EXPORT, targetBranch: "main" }, bad);
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") {
      expect(r.reasons[0]).toBe("EXPORT_ONLY_MODE_NO_MERGE");
      expect(r.reasons).toContain("TARGET_BRANCH_NOT_ALLOWED");
      expect(r.reasons).toContain("CHECK_FAILED:unit");
      expect(r.reasons).toContain("NOT_REVIEWED");
    }
  });

  it("目标分支不符 → TARGET_BRANCH_NOT_ALLOWED（禁止超目标合并）", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({ baseBranch: "release" }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("TARGET_BRANCH_NOT_ALLOWED");
  });

  it("来源分支不在允许清单 → SOURCE_BRANCH_NOT_ALLOWED", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({ headBranch: "feature/other" }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("SOURCE_BRANCH_NOT_ALLOWED");
  });
});

describe("B.1 检查门槛（AC-45）", () => {
  it("零检查 → NO_CHECKS", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({ checks: [] }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("NO_CHECKS");
  });

  it("任一 fail → CHECK_FAILED:<name>", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({ checks: [{ name: "unit", status: "pass" }, { name: "integration", status: "fail" }] }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("CHECK_FAILED:integration");
  });

  it("任一 skipped → CHECK_SKIPPED:<name>（跳过不放行）", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({ checks: [{ name: "unit", status: "pass" }, { name: "integration", status: "skipped" }] }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("CHECK_SKIPPED:integration");
  });

  it("必需检查缺失 → MISSING_CHECK:<name>", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({ checks: [{ name: "unit", status: "pass" }] }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("MISSING_CHECK:integration");
  });

  it("全部必需检查 pass 且无跳过 → 无检查类原因", () => {
    const r = evaluateMerge("PR_ONLY", config, pr());
    expect(r.decision === "MERGE_ALLOWED" || (r.decision === "BLOCKED" && !r.reasons.some((x) => x.startsWith("CHECK_")))).toBe(true);
  });
});

describe("B.1 审查与 SHA 新鲜度（AC-46）", () => {
  it("无 review → NOT_REVIEWED", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({ review: undefined }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("NOT_REVIEWED");
  });

  it("审查后 head 变更 → STALE_REVIEW_HEAD_CHANGED（旧 SHA 不放行）", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({ headSha: "ccc333" }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("STALE_REVIEW_HEAD_CHANGED");
  });

  it("审查后 base 变更 → STALE_REVIEW_BASE_CHANGED", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({ baseSha: "ddd444" }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("STALE_REVIEW_BASE_CHANGED");
  });
});

describe("B.1 合法路径与原因累积", () => {
  it("合法 PR → MERGE_ALLOWED（M7-02 裁决：改用 STAGING 合同，见文件头注）", () => {
    expect(evaluateMerge("STAGING", STAGING_CONFIG, pr())).toEqual({ decision: "MERGE_ALLOWED", prId: "pr-1" });
  });

  it("多违规 → 原因按 1→10 顺序累积（非短路；M7-02 起模式原因居首）", () => {
    const r = evaluateMerge("PR_ONLY", config, pr({
      baseBranch: "dev",
      headBranch: "feature/other",
      checks: [{ name: "lint", status: "skipped" }],
      review: { reviewer: "owner", reviewedHeadSha: "old", reviewedBaseSha: "older" },
    }));
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") {
      expect(r.reasons).toEqual([
        "PR_ONLY_MODE_NO_MERGE",
        "TARGET_BRANCH_NOT_ALLOWED",
        "SOURCE_BRANCH_NOT_ALLOWED",
        "CHECK_SKIPPED:lint",
        "MISSING_CHECK:unit",
        "MISSING_CHECK:integration",
        "STALE_REVIEW_HEAD_CHANGED",
        "STALE_REVIEW_BASE_CHANGED",
      ]);
    }
  });
});

describe("B.3 合并队列（AC-46；M7-02 裁决：队列语义属 STAGING＋，见文件头注）", () => {
  it("队列目标未动 → 合法 PR 可入队", () => {
    const r = evaluateMergeQueueEntry("STAGING", STAGING_CONFIG, pr(), "bbb222");
    expect(r).toEqual({ decision: "MERGE_ALLOWED", prId: "pr-1" });
  });

  it("队列目标前进 → QUEUE_TARGET_MOVED（需重测）", () => {
    const r = evaluateMergeQueueEntry("STAGING", STAGING_CONFIG, pr(), "eee555");
    expect(r).toEqual({ decision: "BLOCKED", prId: "pr-1", reasons: ["QUEUE_TARGET_MOVED"] });
  });

  it("其他不合格原因在队列路径同样阻断", () => {
    const r = evaluateMergeQueueEntry("PR_ONLY", config, pr({ checks: [] }), "bbb222");
    expect(r.decision).toBe("BLOCKED");
    if (r.decision === "BLOCKED") expect(r.reasons).toContain("NO_CHECKS");
  });
});