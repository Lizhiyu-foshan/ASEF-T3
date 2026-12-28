// DEV-033 / R4 通用检查与变异执行器测试（真实子进程 node --test，跨平台，秒级）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runChecksOnCandidate, verifyMutantsOnSuites } from "../src/flow/suite-checks";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true }); } catch { /* ignore */ } } });

describe("R4 suite-checks：按配置命令真跑并生成证据结果与变异核验", () => {
  it("真实 node --test TAP 解析 pass/fail，区分基线绿与变异红且拒绝 0 用例假绿", () => {
    const d = mkdtempSync(join(tmpdir(), "sc-")); dirs.push(d);
    const testFile = join(d, "sample.test.mjs");
    writeFileSync(testFile, `import test from "node:test"; import assert from "node:assert/strict"; test("unit-1 adds", () => { assert.equal(1+1, Number(process.env.SUM_EXPECT || 2)); });`, "utf8");
    const cand = "c".repeat(40);
    const chk = { checkId: "check-unit", command: process.execPath, args: ["--test", "--test-reporter=tap", testFile], suiteFilePath: testFile };
    const base = runChecksOnCandidate([chk], d, cand, join(d, "logs"));
    expect(base.allPassed).toBe(true);
    expect(base.results[0]!.executedCount).toBe(1);
    expect(base.results[0]!.suiteDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

    const m = verifyMutantsOnSuites({
      baselineResults: base.results,
      expectedCaughtCheckId: "check-unit",
      runMutant: () => runChecksOnCandidate([{ ...chk, env: { SUM_EXPECT: "3" } }], d, cand).results,
    });
    expect(m.caught).toBe(true);

    // 错配 checkId 不算抓到目标（例如另一个无关 check 挂了但目标 check 没抓）
    const mWrongId = verifyMutantsOnSuites({
      baselineResults: base.results,
      expectedCaughtCheckId: "other-check",
      runMutant: () => runChecksOnCandidate([{ ...chk, env: { SUM_EXPECT: "3" } }], d, cand).results,
    });
    expect(mWrongId.caught).toBe(false);
  });
});
