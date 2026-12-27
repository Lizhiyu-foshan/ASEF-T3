// DEV-033 / R2 AC→check_id→suite_digest→candidate_sha→result_id 严格证据链测试（新写，非受保护旧件）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as acMod from "../src/ac-evidence";
import * as candMod from "../src/candidate";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 25 }); });

const CAND_SHA = "a".repeat(40);
const EMPTY_SHA256 = "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function setupFiles() {
  const dir = mkdtempSync(join(tmpdir(), "ac-ev-"));
  dirs.push(dir);
  const apiTest = join(dir, "api.test.js");
  const e2eTest = join(dir, "e2e.mjs");
  writeFileSync(apiTest, "// protected api tests\nimport test from 'node:test';\ntest('AC-01 empty',()=>{});\n", "utf8");
  writeFileSync(e2eTest, "// protected e2e\nconsole.log('AC-05 browser');\n", "utf8");
  return { dir, apiTest, e2eTest };
}

function makeGoodInput() {
  const { apiTest, e2eTest } = setupFiles();
  const r = acMod as any;
  const apiSha = r.sha256FileDigest(apiTest) as string;
  const e2eSha = r.sha256FileDigest(e2eTest) as string;
  const input = {
    candidateSha: CAND_SHA,
    acceptance: [
      { id: "AC-01", protectedDigest: apiSha, command: "npm test", mandatory: true, checkIds: ["check-api"], testIds: ["AC-01 empty"] },
      { id: "AC-02", protectedDigest: e2eSha, command: "npm run test:e2e", mandatory: true, checkIds: ["check-e2e"], testIds: ["AC-05 browser"] },
    ],
    suiteFiles: { [apiSha]: apiTest, [e2eSha]: e2eTest },
    results: [
      { resultId: "res-001", testId: "AC-01 empty", checkId: "check-api", status: "PASS", suiteDigest: apiSha, candidateSha: CAND_SHA, exitCode: 0 },
      { resultId: "res-002", testId: "AC-05 browser", checkId: "check-e2e", status: "PASS", suiteDigest: e2eSha, candidateSha: CAND_SHA, exitCode: 0 },
    ],
  };
  return { input, apiSha, e2eSha, apiTest, e2eTest };
  // e2eTest 一并返回供断言使用
}

describe("R2 AC 逐条证据链：AC → check_id → suite_digest → candidate_sha → result_id", () => {
  it("真实匹配时 PASS，并给出逐条链路与 100% 追溯率", () => {
    const { input } = makeGoodInput();
    const r = (acMod as any).verifyAcEvidenceChain(input);
    expect(r.ok).toBe(true);
    expect(r.traceabilityPercent).toBe(100);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0].chain).toMatchObject({ checkId: "check-api", suiteDigest: input.acceptance[0].protectedDigest, candidateSha: CAND_SHA });
    expect(r.rows[0].chain.resultIds.length).toBeGreaterThanOrEqual(1);
  });

  it("60/62 位非 sha256 摘要（A1 旧规格形态）拒绝", () => {
    const { input } = makeGoodInput();
    input.acceptance[0]!.protectedDigest = "3f2b9a1c7e4d8f603a5c91b2e6d7048f1a9c3e5b7d208f64a1c5e9b3d702";
    const r = (acMod as any).verifyAcEvidenceChain(input);
    expect(r.ok).toBe(false);
    expect(r.traceabilityPercent).toBeLessThan(100);
  });

  it("空内容 sha256 e3b0c442…（A2 旧规格形态）与非空测试文件不符时拒绝", () => {
    const { input } = makeGoodInput();
    input.acceptance[0]!.protectedDigest = EMPTY_SHA256;
    input.results[0]!.suiteDigest = EMPTY_SHA256;
    const r = (acMod as any).verifyAcEvidenceChain(input);
    expect(r.ok).toBe(false);
  });

  it("替换保护测试文件（磁盘真实摘要与声明 protectedDigest 不同）拒绝", () => {
    const { input, apiTest } = makeGoodInput();
    writeFileSync(apiTest, "// replaced/tampered test file with weaker assertions\n", "utf8");
    const r = (acMod as any).verifyAcEvidenceChain(input);
    expect(r.ok).toBe(false);
    expect(r.rows[0].errors.join(" ")).toContain("SUITE_FILE_DIGEST_MISMATCH");
  });

  it("缺 result_id 或两条 AC 复用同一 result_id、结果状态非 PASS、结果候选 SHA 或套件摘要错配均拒绝", () => {
    const v = () => (acMod as any).verifyAcEvidenceChain;
    {
      const { input } = makeGoodInput();
      input.results[0]!.resultId = "";
      expect(v()(input).ok).toBe(false);
    }
    {
      const { input } = makeGoodInput();
      input.acceptance[1]!.testIds = ["AC-01 empty"]; // 映射到同一测试
      input.acceptance[1]!.protectedDigest = input.acceptance[0]!.protectedDigest; // 同套件
      input.results = [input.results[0]!]; // 仅一个 result_id
      expect(v()(input).ok).toBe(false); // 同一结果不得冒充两条独立 AC 各自实测（至少需各自独立结果或明确不同测试 ID）
    }
    for (const badStatus of ["FAIL", "SKIPPED", "NOT_RUN", "UNKNOWN"]) {
      const { input } = makeGoodInput();
      (input.results[0] as any).status = badStatus;
      expect(v()(input).ok).toBe(false);
    }
    {
      const { input } = makeGoodInput();
      input.results[0]!.candidateSha = "b".repeat(40);
      expect(v()(input).ok).toBe(false);
    }
    {
      const { input } = makeGoodInput();
      (input.results[0] as Record<string, unknown>).executedCount = 0;
      expect(v()(input).ok).toBe(false); // 0 用例假绿阻断
    }
    {
      const { input, e2eSha } = makeGoodInput();
      input.results[0]!.suiteDigest = e2eSha; // 结果来自另一测试文件
      expect(v()(input).ok).toBe(false);
    }
  });

  it("任一数据库/证据读取错误（readError 或抛错）一律阻断，绝不降级放行", () => {
    const { input } = makeGoodInput();
    (input as any).readErrors = ["no such column: state"];
    const r = (acMod as any).verifyAcEvidenceChain(input);
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toContain("READ_ERROR");
  });

  it("acId 显式执行归属匹配同样核验 candidateSha / suiteDigest / status", () => {
    const { input } = makeGoodInput();
    for (const r of input.results) (r as Record<string, unknown>).acId = undefined;
    input.results = [
      { acId: "AC-01", resultId: "res-A1", testId: "PROTECTED-A1-1", checkId: "c1", status: "PASS", suiteDigest: input.acceptance[0]!.protectedDigest, candidateSha: CAND_SHA, exitCode: 0 },
      { acId: "AC-02", resultId: "res-A2", testId: "PROTECTED-A1-2", checkId: "c2", status: "PASS", suiteDigest: input.acceptance[1]!.protectedDigest, candidateSha: CAND_SHA, exitCode: 0 },
    ];
    expect((acMod as any).verifyAcEvidenceChain(input).ok).toBe(true);
    input.results[1]!.suiteDigest = "sha256:" + "0".repeat(64);
    expect((acMod as any).verifyAcEvidenceChain(input).ok).toBe(false);
  });

  it("protectedDigest 签署前固化守卫：缺 protectedDigest 或与真实文件不符时 throw", () => {
    const { input: gi, apiTest, e2eTest } = makeGoodInput();
    const acceptance = gi.acceptance;
    const guard = (acMod as any).assertProtectedDigestsMatchFiles;
    expect(typeof guard).toBe("function");
    expect(() => guard(acceptance, [apiTest, e2eTest])).not.toThrow();
    const bad = acceptance.map((a: Record<string, unknown>) => ({ ...a }));
    bad[1]!.protectedDigest = "e3b0c442";
    expect(() => guard(bad, { [apiSha]: apiTest })).toThrow();
  });
});

describe("R2 最终入口严格候选门 determineFinalCandidate", () => {
  it("强制 strict：缺 subjectSha、缺 testCounts、subjectSha 不一致或 requiredChecks 为空均拒绝", () => {
    const f = (candMod as any).determineFinalCandidate;
    expect(typeof f).toBe("function");
    const base = { checkId: "c1", status: "PASS", exitCode: 0, durationMs: 1, startedUtc: "t", endedUtc: "t", outputHash: "h", subjectSha: CAND_SHA, testCounts: { executed: 5, passed: 5 } };
    expect(f({ results: [base], requiredChecks: ["c1"], subjectSha: CAND_SHA }).candidate).toBe(true);
    expect(f({ results: [base], requiredChecks: [], subjectSha: CAND_SHA }).candidate).toBe(false);
    expect(f({ results: [base], requiredChecks: ["c1"] }).candidate).toBe(false);
    const noCounts = { ...base, testCounts: undefined };
    expect(f({ results: [noCounts], requiredChecks: ["c1"], subjectSha: CAND_SHA }).candidate).toBe(false);
  });
});
