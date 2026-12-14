import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  validateTaskContract,
  verifyContractHash,
  checkTargetAllowance,
} from "../src/index";

const here = path.dirname(fileURLToPath(import.meta.url));
const load = (rel: string) =>
  JSON.parse(readFileSync(path.join(here, "..", "fixtures", rel), "utf8"));

describe("TaskContract schema validation (M1-01)", () => {
  it("accepts the valid EXPORT_ONLY fixture", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    const res = validateTaskContract(c);
    expect(res.ok, res.errors.join("; ")).toBe(true);
  });

  it("rejects a contract with missing acceptance_criteria (完成条件: 缺验收被识别)", () => {
    const c = load("invalid/missing-acceptance.json");
    const res = validateTaskContract(c);
    expect(res.ok).toBe(false);
    expect(res.errors.join("; ")).toMatch(/acceptance_criteria/);
  });

  it("rejects unknown top-level properties", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    const tampered = { ...c, sneaky_field: true };
    const res = validateTaskContract(tampered);
    expect(res.ok).toBe(false);
  });

  it("rejects an out-of-range revision", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    const res = validateTaskContract({ ...c, revision: 0 });
    expect(res.ok).toBe(false);
  });
});

describe("Target allowance (M1-01: 超出目标被识别)", () => {
  const m1Allowance = ["EXPORT_ONLY"];

  it("accepts EXPORT_ONLY within the M1 allowance", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    expect(checkTargetAllowance(c, m1Allowance)).toBe(true);
  });

  it("rejects PRODUCTION beyond the M1 allowance", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    const escalated = { ...c, delivery: { ...c.delivery, target: "PRODUCTION" } };
    expect(checkTargetAllowance(escalated, m1Allowance)).toBe(false);
  });
});

describe("Contract digest binding (M1-01: 摘要变化被识别; AC-13 groundwork)", () => {
  it("verifies the baked contract_hash of the valid fixture", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    expect(verifyContractHash(c)).toBe(true);
  });

  it("detects digest change when any field is tampered", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    const tampered = { ...c, objective: c.objective + " (tampered)" };
    expect(verifyContractHash(tampered)).toBe(false);
  });

  it("computes a sha256:-prefixed digest excluding contract_hash itself", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    const h = verifyContractHash(c);
    expect(h).toBe(true);
    expect(c.contract_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});
