// M8-04 契约测试（统筹执笔 2026-12-23，backlog #M8-04＋评审 R05/R06）——实现方不得修改。
// 语义来源：评审 §3.2 R05「把权威状态、撤回、可见范围与内容分开比较」R06「比较结构化的条件、
// 阈值、单位、对象和判断方式」＋backlog 验收（每条 AC 有任务依赖、范围、预算、检查和回退；
// 变更沿依赖图生成失效和重跑清单；旧授权和撤回资产不得用于新 Attempt）。
import { describe, it, expect } from "vitest";
import { computeImpact } from "../../intake/src/revision";
import { compareDocVersions } from "../../docparse/src/docparse";
import { buildImplementationPlan } from "../src/plan";
import { snapshotBaseline, changeImpact } from "../src/baseline";

const digest = "sha256:" + "a".repeat(64);
const clause = {
  clauseId: "REQ-217",
  sectionPath: "§1",
  status: "APPROVED",
  excerpt: "单击登录",
  kind: "FUNCTIONAL",
  acceptanceGivenWhenThen: { given: "有效账号", when: "点击登录", then: "3 秒内成功" },
};

describe("R05 AC-37/68 权威状态变化必须识别受影响提案", () => {
  it("APPROVED → DRAFT（正文不变）→ affectedProposalIds = ['P']", () => {
    const impact = computeImpact([clause], [{ ...clause, status: "DRAFT" }], 5, [
      { proposalId: "P", clauseRefs: ["REQ-217"] },
    ]);
    expect(impact.affectedProposalIds).toEqual(["P"]);
    expect(impact.changedClauses).toContain("REQ-217");
  });

  it("批准 → 撤回（RESCINDED）同样受影响", () => {
    const impact = computeImpact([clause], [{ ...clause, status: "RESCINDED" }], 5, [
      { proposalId: "P", clauseRefs: ["REQ-217"] },
    ]);
    expect(impact.affectedProposalIds).toEqual(["P"]);
  });

  it("正文与状态均不变 → 不受影响（现行语义不回归）", () => {
    const impact = computeImpact([clause], [{ ...clause }], 5, [
      { proposalId: "P", clauseRefs: ["REQ-217"] },
    ]);
    expect(impact.affectedProposalIds).toEqual([]);
    expect(impact.unaffectedProposalIds).toEqual(["P"]);
  });

  it("acceptanceGivenWhenThen 变化（正文不变）也计入变更", () => {
    const impact = computeImpact([clause], [{ ...clause, acceptanceGivenWhenThen: { given: "有效账号", when: "点击登录", then: "2 秒内成功" } }], 5, [
      { proposalId: "P", clauseRefs: ["REQ-217"] },
    ]);
    expect(impact.affectedProposalIds).toEqual(["P"]);
  });
});

describe("R06 AC-26 结构化差异（仅验收时限变化也必须报告）", () => {
  it("Then 3 秒 → 2 秒（其余全同）→ changed.length === 1", () => {
    const version = (then: string) => ({
      ...clause,
      acceptanceGivenWhenThen: { given: "有效账号", when: "点击登录", then },
    });
    const diff = compareDocVersions([version("3 秒内成功")], [version("2 秒内成功")]);
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0]?.clauseId).toBe("REQ-217");
  });

  it("given 或 when 变化同样检出；status/kind 变化检出", () => {
    const d1 = compareDocVersions(
      [clause],
      [{ ...clause, acceptanceGivenWhenThen: { given: "过期账号", when: "点击登录", then: "3 秒内成功" } }],
    );
    expect(d1.changed).toHaveLength(1);
    const d2 = compareDocVersions([clause], [{ ...clause, status: "DRAFT" }]);
    expect(d2.changed).toHaveLength(1);
    const d3 = compareDocVersions([clause], [{ ...clause, kind: "NON_FUNCTIONAL" }]);
    expect(d3.changed).toHaveLength(1);
  });

  it("完全相同 → 零差异（现行语义不回归）", () => {
    expect(compareDocVersions([clause], [{ ...clause }]).changed).toHaveLength(0);
  });
});

describe("ImplementationPlan（每条 AC 有依赖、范围、预算、检查、回退）", () => {
  const acs = [
    { acId: "AC-B1", sourceClaimIds: ["C-1"] },
    { acId: "AC-B2", sourceClaimIds: ["C-2"] },
  ];

  it("合法计划：逐步骤含 dependsOn/writeScope/budgetMinutes/checkIds/recovery", () => {
    const r = buildImplementationPlan({
      planId: "plan-1",
      acs,
      steps: [
        { stepId: "S1", acIds: ["AC-B1"], dependsOn: [], writeScope: ["src/login.ts"], budgetMinutes: 30, checkIds: ["unit"], recovery: "revert commit" },
        { stepId: "S2", acIds: ["AC-B2"], dependsOn: ["S1"], writeScope: ["src/session.ts"], budgetMinutes: 20, checkIds: ["unit", "integration"], recovery: "revert commit" },
      ],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.plan.steps).toHaveLength(2);
      expect(r.plan.steps[0]?.budgetMinutes).toBeGreaterThan(0);
      expect(r.plan.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });

  it("依赖环 → PLAN_CYCLE_REJECTED（编译时判定无环）", () => {
    const r = buildImplementationPlan({
      planId: "plan-2",
      acs,
      steps: [
        { stepId: "S1", acIds: ["AC-B1"], dependsOn: ["S2"], writeScope: ["a.ts"], budgetMinutes: 10, checkIds: ["unit"], recovery: "r" },
        { stepId: "S2", acIds: ["AC-B2"], dependsOn: ["S1"], writeScope: ["b.ts"], budgetMinutes: 10, checkIds: ["unit"], recovery: "r" },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("PLAN_CYCLE_REJECTED");
  });

  it("写域冲突（同文件两步骤）→ WRITE_SCOPE_CONFLICT", () => {
    const r = buildImplementationPlan({
      planId: "plan-3",
      acs,
      steps: [
        { stepId: "S1", acIds: ["AC-B1"], dependsOn: [], writeScope: ["src/shared.ts"], budgetMinutes: 10, checkIds: ["unit"], recovery: "r" },
        { stepId: "S2", acIds: ["AC-B2"], dependsOn: [], writeScope: ["src/shared.ts"], budgetMinutes: 10, checkIds: ["unit"], recovery: "r" },
      ],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("WRITE_SCOPE_CONFLICT");
  });

  it("AC 无步骤覆盖 → AC_NOT_COVERED（每条 AC 都要有承载步骤）", () => {
    const r = buildImplementationPlan({
      planId: "plan-4",
      acs,
      steps: [{ stepId: "S1", acIds: ["AC-B1"], dependsOn: [], writeScope: ["a.ts"], budgetMinutes: 10, checkIds: ["unit"], recovery: "r" }],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("AC_NOT_COVERED");
  });
});

describe("BaselineSnapshot 与 ChangeImpactRecord（变更沿依赖图失效；旧授权/撤回资产不得复用）", () => {
  const sources = [
    { source: "REQUIREMENT_DOC", instance: "docs", objectId: "req", revision: "4", contentHash: digest },
  ];
  const assets = [
    { assetId: "auth-1", kind: "AUTHORIZATION", boundContractDigest: digest, boundSourceRevisions: ["4"], status: "ACTIVE" as const },
    { assetId: "test-1", kind: "TEST", boundContractDigest: digest, boundSourceRevisions: ["4"], status: "ACTIVE" as const },
    { assetId: "withdrawn-asset", kind: "TEST", boundContractDigest: digest, boundSourceRevisions: ["4"], status: "WITHDRAWN" as const },
  ];

  it("快照摘要：同输入稳定、变更输入不同", () => {
    const s1 = snapshotBaseline({ sources, contractDigest: digest, checkRules: ["unit"], harness: "kimi-code/1" });
    const s2 = snapshotBaseline({ sources, contractDigest: digest, checkRules: ["unit"], harness: "kimi-code/1" });
    const s3 = snapshotBaseline({ sources, contractDigest: digest, checkRules: ["unit", "lint"], harness: "kimi-code/1" });
    expect(s1.digest).toBe(s2.digest);
    expect(s1.digest).not.toBe(s3.digest);
  });

  it("需求 revision 前进 → 绑定该来源的 ACTIVE 资产失效并列入重验；WITHDRAWN 资产标注不得复用", () => {
    const old = snapshotBaseline({ sources, contractDigest: digest, checkRules: ["unit"], harness: "k/1" });
    const newSources = sources.map((s) => ({ ...s, revision: "5", contentHash: "sha256:" + "b".repeat(64) }));
    const record = changeImpact(old, snapshotBaseline({ sources: newSources, contractDigest: digest, checkRules: ["unit"], harness: "k/1" }), assets);
    expect(record.invalidated.map((i) => i.assetId)).toEqual(["auth-1", "test-1", "withdrawn-asset"]);
    expect(record.reverify).toEqual(expect.arrayContaining(["test-1"]));
    expect(record.invalidated.find((i) => i.assetId === "withdrawn-asset")?.note).toMatch(/WITHDRAWN|不得复用|withdrawn/i);
    expect(record.unaffected).toEqual([]);
  });

  it("契约摘要变化 → 授权失效（旧授权不得用于新 Attempt）；无关资产保留 unaffected", () => {
    const old = snapshotBaseline({ sources, contractDigest: digest, checkRules: ["unit"], harness: "k/1" });
    const record = changeImpact(old, snapshotBaseline({ sources, contractDigest: "sha256:" + "c".repeat(64), checkRules: ["unit"], harness: "k/1" }), assets);
    expect(record.invalidated.find((i) => i.assetId === "auth-1")).toBeTruthy();
    const other = { assetId: "unrelated", kind: "DOC", boundContractDigest: "sha256:" + "d".repeat(64), boundSourceRevisions: [], status: "ACTIVE" as const };
    const r2 = changeImpact(old, snapshotBaseline({ sources, contractDigest: "sha256:" + "c".repeat(64), checkRules: ["unit"], harness: "k/1" }), [...assets, other]);
    expect(r2.unaffected).toContain("unrelated");
  });

  it("基线无变化 → 零失效（现行语义不回归）", () => {
    const s = snapshotBaseline({ sources, contractDigest: digest, checkRules: ["unit"], harness: "k/1" });
    const record = changeImpact(s, s, assets);
    expect(record.invalidated).toEqual([]);
    expect(record.reverify).toEqual([]);
  });
});
