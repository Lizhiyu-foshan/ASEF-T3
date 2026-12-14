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
