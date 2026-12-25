// I02 合同编译契约测试（统筹执笔 2026-12-25）——测试受保护，实现方不得修改。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import {
  compileToTaskV2, migrateLegacyFreeze, computePackageHash, bindH1, bindH2,
  type TaskV2CompileInput,
} from "../src/compile";
import { validateTaskContract } from "../src/validate";
import { computeContractHash, verifyContractHash } from "../src/digest";

const SHA40 = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const FIXTURE_DIR = resolve(__dirname, "..", "..", "..", "reports", "M8", "M8-06", "evidence");

function validInput(over: Partial<TaskV2CompileInput> = {}): TaskV2CompileInput {
  return {
    project_id: "repair-demo",
    task_id: "task-A1",
    revision: 1,
    proposal_ref: "repair-demo@1",
    owner_ref: "t3:run-owner-1",
    source_refs: ["t3chat:msg-1@1"],
    objective: "修复 375px 下登录单击发送两次请求",
    non_goals: ["不做移动端重构"],
    repository: { id: "local:repair-demo", base_ref: "main", base_sha: SHA40 },
    acceptance_criteria: [
      { id: "AC-A1", given: "375px 视口", when: "单击登录一次", then: "仅发送 1 次登录请求且在 3000ms 内进入成功页", checks: ["check-login-single-request"], claim_refs: ["C-1"] },
      { id: "AC-A2", given: "过期账号", when: "提交登录", then: "留在登录页并显示账号已失效提示", checks: ["check-expired-msg"], judge: "RULE" },
    ],
    scope: { read_paths: ["src/**", "web/**", "test/**"], write_paths: ["web/**"], network: "none", tools: ["edit", "runLocal"], data_class: "internal" },
    routing: { allowed_harnesses: ["acpRegistry_kimicode", "opencode"] },
    risk: { ceiling: "L1", policy_ref: "rule:asef-policy-v1" },
    budget: { attempts: 3, handoffs: 2, fixes: 2, active_minutes: 60, cost_usd_cents: 500 },
    acceptance_mode: "MIXED",
    delivery: { target: "EXPORT_ONLY", gateway_actions: ["export"] },
    ...over,
  };
}

describe("I02-A compileToTaskV2 正式 v2 合同编译", () => {
  it("合法输入编译出通过 schema 校验且哈希自洽的合同，且两次编译完全确定", () => {
    const r1 = compileToTaskV2(validInput());
    const r2 = compileToTaskV2(validInput());
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;
    expect(validateTaskContract(r1.contract)).toEqual({ ok: true, errors: [] });
    expect(verifyContractHash(r1.contract)).toBe(true);
    expect(r1.contract.contract_hash).toBe(r2.contract.contract_hash);
  });

  it("拒绝全零基线 SHA（ZERO_BASE_SHA）", () => {
    const r = compileToTaskV2(validInput({ repository: { id: "r", base_ref: "main", base_sha: "0".repeat(40) } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("ZERO_BASE_SHA");
  });

  it("缺必填业务字段（objective/owner_ref）返回 MISSING_FIELDS 且不编造", () => {
    const r = compileToTaskV2(validInput({ objective: "  ", owner_ref: "" }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("MISSING_FIELDS");
      expect(r.missing!.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("空 AC 或 AC 缺 checks 拒绝（G05 强制项非空）", () => {
    expect(compileToTaskV2(validInput({ acceptance_criteria: [] })).ok).toBe(false);
    const r = compileToTaskV2(validInput({
      acceptance_criteria: [{ id: "X", given: "g", when: "w", then: "t", checks: [] }],
    }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("MISSING_FIELDS");
  });

  it("非法 proposal_ref 格式被 schema 拒绝（SCHEMA_INVALID）", () => {
    const r = compileToTaskV2(validInput({ proposal_ref: "not-valid-format" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("SCHEMA_INVALID");
  });

  it("篡改任一业务字段后 verifyContractHash 为 false", () => {
    const r = compileToTaskV2(validInput());
    if (!r.ok) throw new Error("compile failed");
    const tampered = { ...r.contract, objective: "被篡改的目标" };
    expect(verifyContractHash(tampered)).toBe(false);
    expect(computeContractHash(tampered)).not.toBe(r.contract.contract_hash);
  });
});

describe("I02-B 旧冻结件迁移（caseA/caseB 真实文件只读）", () => {
  function shaFile(p: string) { return createHash("sha256").update(readFileSync(p)).digest("hex"); }

  it("frozen-caseA-login 与 frozen-caseB-resetpwd 迁移后 validateTaskContract 2/2 通过且原文件字节不变", () => {
    const fAPath = resolve(FIXTURE_DIR, "frozen-caseA-login.json");
    const fBPath = resolve(FIXTURE_DIR, "frozen-caseB-resetpwd.json");
    const beforeA = shaFile(fAPath);
    const beforeB = shaFile(fBPath);
    const fA = JSON.parse(readFileSync(fAPath, "utf8"));
    const fB = JSON.parse(readFileSync(fBPath, "utf8"));

    const checksA: Record<string, string[]> = {};
    for (const ac of fA.acceptance_criteria) checksA[ac.ac_id] = ["check-" + ac.ac_id];
    const checksB: Record<string, string[]> = {};
    for (const ac of fB.acceptance_criteria) checksB[ac.ac_id] = ["check-" + ac.ac_id];

    const mA = migrateLegacyFreeze({
      frozen: fA, project_id: "repair-demo", proposal_ref: "caseA@1", owner_ref: "t3:owner-A",
      objective: "375px 单击登录恰好一次请求且 3 秒内成功页，过期账号明确提示",
      repository: { id: "local:repair-demo", base_ref: "main", base_sha: SHA40 },
      scope: { read_paths: ["web/**"], write_paths: ["web/**"], network: "none", tools: ["edit"], data_class: "internal" },
      delivery: { target: "EXPORT_ONLY", gateway_actions: ["export"] },
      checksByAcId: checksA,
    });
    const mB = migrateLegacyFreeze({
      frozen: fB, project_id: "repair-demo", proposal_ref: "caseB@1", owner_ref: "t3:owner-B",
      objective: "重置密码链接 15 分钟内有效且只能兑换一次",
      repository: { id: "local:repair-demo", base_ref: "main", base_sha: SHA40 },
      scope: { read_paths: ["src/**"], write_paths: ["src/**"], network: "none", tools: ["edit"], data_class: "internal" },
      delivery: { target: "EXPORT_ONLY", gateway_actions: ["export"] },
      checksByAcId: checksB,
    });
    expect(mA.ok).toBe(true);
    expect(mB.ok).toBe(true);
    if (mA.ok && mB.ok) {
      expect(validateTaskContract(mA.contract).ok).toBe(true);
      expect(validateTaskContract(mB.contract).ok).toBe(true);
      expect(verifyContractHash(mA.contract)).toBe(true);
      expect(verifyContractHash(mB.contract)).toBe(true);
    }
    expect(shaFile(fAPath)).toBe(beforeA);
    expect(shaFile(fBPath)).toBe(beforeB);
  });

  it("迁移时缺失某 AC 的 checksByAcId 映射必须拒绝（不自动补假检查）", () => {
    const fA = JSON.parse(readFileSync(resolve(FIXTURE_DIR, "frozen-caseA-login.json"), "utf8"));
    const m = migrateLegacyFreeze({
      frozen: fA, project_id: "p", proposal_ref: "p@1", objective: "目标",
      repository: { id: "r", base_ref: "main", base_sha: SHA40 },
      scope: { read_paths: ["."], write_paths: ["."], network: "none", tools: [], data_class: "internal" },
      delivery: { target: "EXPORT_ONLY", gateway_actions: [] },
      checksByAcId: {},
    });
    expect(m.ok).toBe(false);
    if (!m.ok) expect(m.code).toBe("MISSING_FIELDS");
  });
});

describe("I02-C 摘要绑定（package_hash / H1 / H2）", () => {
  it("computePackageHash 排除自身摘要/签名/缓存但锁定实质内容", () => {
    const base = { format: "asef.spec/v1", proposal: "p@1", requirements: ["REQ-1"], ac: ["AC-1"] };
    const h1 = computePackageHash(base);
    const h2 = computePackageHash({ ...base, package_hash: "sha256:fake", signatures: [{ by: "x" }], cache: { rendered: true } });
    expect(h1).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(computePackageHash({ ...base, requirements: ["REQ-2"] })).not.toBe(h1);
  });

  it("bindH1 绑定合同集合摘要（合同内容变化则 binding_digest 变化）", () => {
    const c = compileToTaskV2(validInput());
    if (!c.ok) throw new Error("compile failed");
    const b1 = bindH1({ proposalRef: "repair-demo@1", contracts: [c.contract] });
    expect(b1.kind).toBe("H1");
    expect(b1.contract_hashes).toEqual([c.contract.contract_hash]);
    expect(b1.binding_digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    const c2 = compileToTaskV2(validInput({ objective: "变更后的目标" }));
    if (!c2.ok) throw new Error("compile failed");
    expect(bindH1({ proposalRef: "repair-demo@1", contracts: [c2.contract] }).binding_digest).not.toBe(b1.binding_digest);
  });

  it("bindH2 绑定 package/plan/test/config 全部摘要（测试变化会改变 H2 签名对象）", () => {
    const c = compileToTaskV2(validInput());
    if (!c.ok) throw new Error("compile failed");
    const base = { proposalRef: "repair-demo@1", packageHash: "sha256:" + "1".repeat(64), contracts: [c.contract], planHash: "sha256:" + "2".repeat(64), testDigest: "sha256:" + "3".repeat(64), configDigest: "sha256:" + "4".repeat(64) };
    const h2a = bindH2(base);
    const h2b = bindH2({ ...base, testDigest: "sha256:" + "9".repeat(64) });
    expect(h2a.kind).toBe("H2");
    expect(h2a.test_digest).toBe(base.testDigest);
    expect(h2a.binding_digest).not.toBe(h2b.binding_digest);
  });
});
