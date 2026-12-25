// F02 契约测试 v2（统筹执笔 2026-12-25，分层兼容版 G05 最终接受严格门）——实现方不得修改。
import { describe, it, expect } from "vitest";
import { determineCandidate } from "../src/candidate";
import { preDeliveryGate, type RequiredCheck } from "../../delivery/src/delivery";
import { buildTestPlan, runDevLoop, verifyProtection, type FrozenContract, type TestPlan } from "../../testgen/src/testgen";

const SHA = "b".repeat(40);
const DIGEST = "sha256:" + "a".repeat(64);

function goodCheck(name: string): RequiredCheck {
  return { name, publisher: "github-actions", status: "pass", cases: 5 };
}
function goodDeliveryInput(): Parameters<typeof preDeliveryGate>[0] {
  return {
    requiredChecks: [goodCheck("unit")],
    headSha: SHA,
    reviewedHeadSha: SHA,
    baseSha: "c".repeat(40),
    queueTargetSha: "c".repeat(40),
    artifactDigest: DIGEST,
  };
}
function passResult(checkId: string): Record<string, unknown> {
  return {
    checkId,
    status: "PASS",
    exitCode: 0,
    durationMs: 12,
    startedUtc: "2026-12-25T00:00:00.000Z",
    endedUtc: "2026-12-25T00:00:00.012Z",
    outputHash: DIGEST,
  };
}

describe("F02-A preDeliveryGate 缺证与空集拒绝", () => {
  it("正常对照：完整参数（默认模式）可过，且旧未钉摘要语义兼容", () => {
    expect(preDeliveryGate({ ...goodDeliveryInput(), expectedArtifactDigest: DIGEST })).toEqual({ ok: true });
    expect(preDeliveryGate(goodDeliveryInput())).toEqual({ ok: true });
  });
  it("空必需清单必须拒绝（两种模式均拒绝）", () => {
    expect(preDeliveryGate({ ...goodDeliveryInput(), requiredChecks: [] }).ok).toBe(false);
    expect(preDeliveryGate({ ...goodDeliveryInput(), requiredChecks: [] }, undefined, { strictPin: true }).ok).toBe(false);
  });
  it("缺 headSha / 空字符串不得放行", () => {
    expect(preDeliveryGate({ ...goodDeliveryInput(), headSha: "", reviewedHeadSha: "" }).ok).toBe(false);
  });
  it("严格钉摘要模式（strictPin）下省略 expectedArtifactDigest 必须拒绝，默认模式兼容", () => {
    expect(preDeliveryGate(goodDeliveryInput(), undefined, { strictPin: true }).ok).toBe(false);
  });
  it("用例数为负数或 NaN 拒绝", () => {
    expect(preDeliveryGate({ ...goodDeliveryInput(), requiredChecks: [{ ...goodCheck("unit"), cases: -3 }] }).ok).toBe(false);
    expect(preDeliveryGate({ ...goodDeliveryInput(), requiredChecks: [{ ...goodCheck("unit"), cases: Number.NaN }] }).ok).toBe(false);
  });
});

describe("F02-B determineCandidate 严格最终接受（strict: true）", () => {
  it("旧初筛兼容（默认非 strict）：无 subjectSha/testCounts 的 PASS 仍按原契约成候选", () => {
    const d = determineCandidate({ results: [passResult("unit") as never], requiredChecks: ["unit"] });
    expect(d.candidate).toBe(true);
  });
  it("严格模式正常对照：subjectSha + testCounts + result.subjectSha 齐全可成候选", () => {
    const r = { ...passResult("unit"), subjectSha: SHA, testCounts: { executed: 5, passed: 5 } };
    const d = determineCandidate({ results: [r as never], requiredChecks: ["unit"], subjectSha: SHA, strict: true } as never);
    expect(d.candidate).toBe(true);
  });
  it("严格模式缺 input.subjectSha 不得成为候选", () => {
    const r = { ...passResult("unit"), subjectSha: SHA, testCounts: { executed: 5, passed: 5 } };
    const d = determineCandidate({ results: [r as never], requiredChecks: ["unit"], strict: true } as never);
    expect(d.candidate).toBe(false);
  });
  it("严格模式缺 testCounts（执行数未报告）不得成为候选", () => {
    const r = { ...passResult("unit"), subjectSha: SHA };
    const d = determineCandidate({ results: [r as never], requiredChecks: ["unit"], subjectSha: SHA, strict: true } as never);
    expect(d.candidate).toBe(false);
  });
  it("严格模式结果缺 subjectSha 不得成为候选", () => {
    const r = { ...passResult("unit"), testCounts: { executed: 5, passed: 5 } };
    const d = determineCandidate({ results: [r as never], requiredChecks: ["unit"], subjectSha: SHA, strict: true } as never);
    expect(d.candidate).toBe(false);
  });
});

describe("F02-C testgen 保护断言与空用例拒绝", () => {
  const contract: FrozenContract = {
    contract_id: "c1",
    contract_digest: DIGEST,
    acceptance_criteria: [{ ac_id: "AC-1", given: "用户", when: "提交", then: "返回成功", source_claims: ["S1"] }],
  };
  it("正常对照：非空合同与全通过计划正常 accepted", () => {
    const b = buildTestPlan({ contract, harness: "h", at: "2026-12-25T00:00:00Z" });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const d = runDevLoop({ plan: b.plan, maxAttempts: 2, run: () => (inv) => inv.expectedSent });
    expect(d.accepted).toBe(true);
  });
  it("空 acceptance_criteria 合同必须 INVALID_CONTRACT", () => {
    const b = buildTestPlan({ contract: { ...contract, acceptance_criteria: [] }, harness: "h", at: "2026-12-25T00:00:00Z" });
    expect(b.ok).toBe(false);
  });
  it("空用例计划（清空受保护用例）runDevLoop 不得 accepted", () => {
    const b = buildTestPlan({ contract, harness: "h", at: "2026-12-25T00:00:00Z" });
    if (!b.ok) throw new Error("build failed");
    const emptied: TestPlan = { ...b.plan, cases: [] };
    const d = runDevLoop({ plan: emptied, maxAttempts: 2, run: () => (inv) => inv.expectedSent });
    expect(d.accepted).toBe(false);
    expect(verifyProtection(emptied, b.plan.protectedDigest)).toBe(false);
  });
});
