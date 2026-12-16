// 判定门受控输入回归。
// 两个边缘缺陷（旧结果文件被当新结果、零项通过被放行）于 2026-12-16 复现并修复，必须保持被拦截；
// 另含三份真实历史报告的结尾原文，锁定"报告正文结论 = 脚本判定"。
import { describe, it, expect } from "vitest";
import { computeVerdict } from "../lib/verdict.mts";

const ok = (pass: number, total: number, tail = "CONSISTENT") =>
  `# Audit\n\n**AUDIT RESULT: ${pass}/${total} PASS**\n\n**Ledger-reality consistency: ${tail}**\n`;

describe("computeVerdict — controlled inputs", () => {
  it("process failed → UNDETERMINED even if a stale success file is present", () => {
    const v = computeVerdict({ resultContent: ok(7, 7), ranOk: false });
    expect(v.verdict).toBe("UNDETERMINED");
    expect(v.ratio).toBeNull();
  });

  it("empty result with exit 0 → UNDETERMINED", () => {
    expect(computeVerdict({ resultContent: "", ranOk: true }).verdict).toBe("UNDETERMINED");
  });

  it.each([
    [0, 0, "empty audit: 0/0"],
    [0, 7, "nothing passed: 0/7"],
    [7, 0, "degenerate: 7/0"],
  ])("%i/%i PASS + CONSISTENT (%s) → UNDETERMINED, not accepted", (pass, total) => {
    expect(computeVerdict({ resultContent: ok(pass, total), ranOk: true }).verdict).toBe("UNDETERMINED");
  });

  it("5/7 PASS + CONSISTENT (partial) → PARTIAL, not accepted", () => {
    const v = computeVerdict({ resultContent: ok(5, 7), ranOk: true });
    expect(v.verdict).toBe("PARTIAL");
    expect(v.ratio).toEqual([5, 7]);
  });

  it("7/7 PASS + CONSISTENT → CONSISTENT (the only accepted shape)", () => {
    const v = computeVerdict({ resultContent: ok(7, 7), ranOk: true });
    expect(v.verdict).toBe("CONSISTENT");
    expect(v.ratio).toEqual([7, 7]);
  });

  it("7/7 PASS without the word CONSISTENT → UNDETERMINED", () => {
    const v = computeVerdict({ resultContent: ok(7, 7, "PARTIAL"), ranOk: true });
    expect(v.verdict).toBe("UNDETERMINED");
  });

  it("INCONSISTENT is detected before the CONSISTENT substring", () => {
    const v = computeVerdict({ resultContent: ok(7, 7, "INCONSISTENT"), ranOk: true });
    expect(v.verdict).toBe("INCONSISTENT");
  });

  it("INCONSISTENT anywhere in the text wins over a clean ratio", () => {
    const v = computeVerdict({ resultContent: `${ok(7, 7)}Earlier round was INCONSISTENT on DRIFT-01.`, ranOk: true });
    expect(v.verdict).toBe("INCONSISTENT");
  });

  it("mentions CONSISTENT only in prose without a ratio line → UNDETERMINED", () => {
    const v = computeVerdict({ resultContent: "the ledger looks CONSISTENT to me", ranOk: true });
    expect(v.verdict).toBe("UNDETERMINED");
    expect(v.ratio).toBeNull();
  });

  it("uses the last AUDIT RESULT line when an earlier one is quoted", () => {
    const text = `Previously: AUDIT RESULT: 5/7 PASS\n...\n**AUDIT RESULT: 7/7 PASS**\n**Ledger-reality consistency: CONSISTENT**`;
    expect(computeVerdict({ resultContent: text, ranOk: true }).verdict).toBe("CONSISTENT");
  });
});

// 真实历史报告结尾原文（reports/audit/cross-audit-M2-<时间戳>.md）。
// 当时脚本内联判定给出的标签与 Codex 正文不一致——这些用例锁定修复后的分类。
describe("computeVerdict — verbatim tails of real reports", () => {
  it("20261216T041737: 5/7 + INCONSISTENT (script then mislabeled it CONSISTENT)", () => {
    const tail = "**AUDIT RESULT: 5/7 PASS**\n\n**Ledger-reality consistency: INCONSISTENT**";
    const v = computeVerdict({ resultContent: tail, ranOk: true });
    expect(v.verdict).toBe("INCONSISTENT");
    expect(v.ratio).toEqual([5, 7]);
  });

  it("20261216T045749: 0/7 blocked + UNDETERMINED (script then mislabeled it PARTIAL)", () => {
    const tail = "**AUDIT RESULT: 0/7 PASS**\n\n**Ledger-reality consistency: UNDETERMINED**";
    const v = computeVerdict({ resultContent: tail, ranOk: true });
    expect(v.verdict).toBe("UNDETERMINED");
    expect(v.ratio).toEqual([0, 7]);
  });

  it("20261216T064134: 7/7 + CONSISTENT → CONSISTENT", () => {
    const tail = "**AUDIT RESULT: 7/7 PASS**\n\n**Ledger-reality consistency: CONSISTENT**";
    const v = computeVerdict({ resultContent: tail, ranOk: true });
    expect(v.verdict).toBe("CONSISTENT");
    expect(v.ratio).toEqual([7, 7]);
  });
});
