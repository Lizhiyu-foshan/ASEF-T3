// 验收测试（合同）——统筹对话执笔，实现方不得修改。AC-11/12/41 核心。
import { describe, it, expect } from "vitest";
import { determineCandidate, type CheckResult, type CandidateInput } from "../src/candidate";

function res(checkId: string, status: CheckResult["status"]): CheckResult {
  return {
    checkId,
    status,
    exitCode: status === "PASS" ? 0 : 1,
    durationMs: 100,
    startedUtc: "2026-12-14T00:00:00Z",
    endedUtc: "2026-12-14T00:00:01Z",
    outputHash: "sha" + checkId,
  };
}

const required = ["unit", "lint", "e2e"];

describe("determineCandidate (AC-11/12/41)", () => {
  it("all required PASS -> candidate", () => {
    const d = determineCandidate({
      results: [res("unit", "PASS"), res("lint", "PASS"), res("e2e", "PASS")],
      requiredChecks: required,
    });
    expect(d.candidate).toBe(true);
    expect(d.missing).toEqual([]);
    expect(d.failed).toEqual([]);
    expect(d.reason).toMatch(/all required checks passed/);
  });

  it("required FAIL blocks candidate (AC-11 前置)", () => {
    const d = determineCandidate({
      results: [res("unit", "PASS"), res("lint", "FAIL"), res("e2e", "PASS")],
      requiredChecks: required,
    });
    expect(d.candidate).toBe(false);
    expect(d.failed).toEqual(["lint"]);
  });

  it("required UNKNOWN blocks (AC-12)", () => {
    const d = determineCandidate({
      results: [res("unit", "UNKNOWN"), res("lint", "PASS"), res("e2e", "PASS")],
      requiredChecks: required,
    });
    expect(d.candidate).toBe(false);
    expect(d.failed).toEqual(["unit"]);
  });

  it("missing result for required blocks (AC-12 NOT_RUN 语义)", () => {
    const d = determineCandidate({
      results: [res("unit", "PASS"), res("lint", "PASS")],
      requiredChecks: required,
    });
    expect(d.candidate).toBe(false);
    expect(d.missing).toEqual(["e2e"]);
  });

  it("empty required set never becomes candidate", () => {
    const d = determineCandidate({ results: [], requiredChecks: [] });
    expect(d.candidate).toBe(false);
    expect(d.reason).toMatch(/empty required check set/);
  });

  it("selfReport success with FAILed required check does NOT become candidate (AC-11 核心)", () => {
    const d = determineCandidate({
      results: [res("unit", "FAIL"), res("lint", "PASS"), res("e2e", "PASS")],
      requiredChecks: required,
      selfReport: { success: true, claims: "I am sure everything passed" },
    });
    expect(d.candidate).toBe(false);
    expect(d.failed).toContain("unit");
  });

  it("selfReport is structurally ignored even when all checks pass", () => {
    const d = determineCandidate({
      results: [res("unit", "PASS"), res("lint", "PASS"), res("e2e", "PASS")],
      requiredChecks: required,
      selfReport: { success: false, claims: "I claim failure" },
    });
    expect(d.candidate).toBe(true);
  });

  it("non-required failures are recorded but do not block", () => {
    const d = determineCandidate({
      results: [res("unit", "PASS"), res("lint", "PASS"), res("e2e", "PASS"), res("extra_optional", "FAIL")],
      requiredChecks: required,
    });
    expect(d.candidate).toBe(true);
    expect(d.failed).toEqual([]);
  });
});

// ─── M7-01 契约新增（统筹执笔，2026-12-22，评审 R01/R02＋backlog M7-01）——实现方不得修改 ───
describe("determineCandidate M7-01 (R01/R02)", () => {
  it("explicit NOT_RUN on a required check blocks candidate (R01/AC-12)", () => {
    const d = determineCandidate({
      results: [res("unit", "PASS"), res("lint", "PASS"), res("e2e", "NOT_RUN")],
      requiredChecks: required,
    });
    expect(d.candidate).toBe(false);
    expect(d.failed).toContain("e2e");
  });

  it("conflicting attempts block regardless of order - no cherry-picking (R02)", () => {
    const passThenFail = determineCandidate({
      results: [res("unit", "PASS"), res("unit", "FAIL")],
      requiredChecks: ["unit"],
    });
    const failThenPass = determineCandidate({
      results: [res("unit", "FAIL"), res("unit", "PASS")],
      requiredChecks: ["unit"],
    });
    expect(passThenFail.candidate).toBe(false);
    expect(failThenPass.candidate).toBe(false);
    expect(passThenFail.reason).toMatch(/conflict/i);
  });

  it("conflicting PASS/UNKNOWN and FAIL/PASS mixtures also block (R02)", () => {
    const a = determineCandidate({ results: [res("unit", "PASS"), res("unit", "UNKNOWN")], requiredChecks: ["unit"] });
    const b = determineCandidate({ results: [res("unit", "FAIL"), res("unit", "PASS")], requiredChecks: ["unit"] });
    expect(a.candidate).toBe(false);
    expect(b.candidate).toBe(false);
  });

  it("identical-status retries do not block", () => {
    const d = determineCandidate({
      results: [res("unit", "PASS"), res("unit", "PASS")],
      requiredChecks: ["unit"],
    });
    expect(d.candidate).toBe(true);
  });

  it("zero-executed PASS is not a valid pass (M7-01 零例阻断)", () => {
    const zero = { ...res("unit", "PASS"), testCounts: { executed: 0, passed: 0 } };
    const d = determineCandidate({ results: [zero], requiredChecks: ["unit"] });
    expect(d.candidate).toBe(false);
    expect(d.reason).toMatch(/zero|no tests|executed/i);
  });

  it("PASS with executed tests stays valid", () => {
    const ok = { ...res("unit", "PASS"), testCounts: { executed: 5, passed: 5 } };
    expect(determineCandidate({ results: [ok], requiredChecks: ["unit"] }).candidate).toBe(true);
  });

  it("stale subjectSha blocks when expected sha provided (M7-01 旧 SHA 阻断)", () => {
    const stale = { ...res("unit", "PASS"), subjectSha: "b".repeat(40) };
    const d = determineCandidate({
      results: [stale],
      requiredChecks: ["unit"],
      subjectSha: "a".repeat(40),
    });
    expect(d.candidate).toBe(false);
    expect(d.reason).toMatch(/sha/i);
  });

  it("matching subjectSha stays a candidate (M7-01 版本绑定)", () => {
    const bound = { ...res("unit", "PASS"), subjectSha: "a".repeat(40) };
    const d = determineCandidate({
      results: [bound],
      requiredChecks: ["unit"],
      subjectSha: "a".repeat(40),
    });
    expect(d.candidate).toBe(true);
  });

  it("backward compatible: results without v2 fields decide as before", () => {
    const d = determineCandidate({
      results: [res("unit", "PASS")],
      requiredChecks: ["unit"],
      subjectSha: "a".repeat(40),
    });
    expect(d.candidate).toBe(true);
  });
});
