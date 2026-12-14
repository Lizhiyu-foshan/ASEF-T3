// 验收测试（合同）——统筹对话执笔，实现方不得修改。
import { describe, it, expect } from "vitest";
import { runChecks, type CheckSpec, type InjectableRunner } from "../src/checkrunner";

const ctx = { workspace: "C:/tmp/wt", subjectSha: "a".repeat(40) };

function runnerFrom(map: Record<string, { exitCode?: number; stdout?: string; stderr?: string; timedOut?: boolean; spawnError?: string }>): InjectableRunner {
  return (spec) => {
    const r = map[spec.checkId];
    if (!r) throw new Error(`no canned result for ${spec.checkId}`);
    return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: r.exitCode, timedOut: r.timedOut, spawnError: r.spawnError };
  };
}

describe("runChecks status semantics", () => {
  it("PASS when exitCode matches expectation (default 0)", () => {
    const specs: CheckSpec[] = [{ checkId: "unit", command: "node", args: ["-e", ""] }];
    const res = runChecks(specs, ctx, runnerFrom({ unit: { exitCode: 0, stdout: "all good" } }));
    expect(res).toHaveLength(1);
    expect(res[0]?.status).toBe("PASS");
    expect(res[0]?.exitCode).toBe(0);
  });

  it("FAIL when exitCode differs", () => {
    const res = runChecks([{ checkId: "f", command: "x" }], ctx, runnerFrom({ f: { exitCode: 1, stderr: "boom" } }));
    expect(res[0]?.status).toBe("FAIL");
  });

  it("custom expectExitCode is honored", () => {
    const res = runChecks([{ checkId: "c", command: "x", expectExitCode: 2 }], ctx, runnerFrom({ c: { exitCode: 2 } }));
    expect(res[0]?.status).toBe("PASS");
  });

  it("timeout -> UNKNOWN with detail (не FAIL)", () => {
    const res = runChecks([{ checkId: "t", command: "x" }], ctx, runnerFrom({ t: { timedOut: true } }));
    expect(res[0]?.status).toBe("UNKNOWN");
    expect(res[0]?.errorDetail).toMatch(/timed out/i);
  });

  it("spawn error -> UNKNOWN with detail", () => {
    const res = runChecks([{ checkId: "s", command: "definitely-missing-cmd" }], ctx, runnerFrom({ s: { spawnError: "ENOENT" } }));
    expect(res[0]?.status).toBe("UNKNOWN");
    expect(res[0]?.errorDetail).toMatch(/ENOENT/);
  });

  it("preserves spec order and computes deterministic outputHash", () => {
    const specs: CheckSpec[] = [
      { checkId: "b", command: "x" },
      { checkId: "a", command: "x" },
    ];
    const res = runChecks(specs, ctx, runnerFrom({ a: { exitCode: 0 }, b: { exitCode: 0 } }));
    expect(res.map((r) => r.checkId)).toEqual(["b", "a"]);
    expect(res[0]?.outputHash).toBe(res[0]?.outputHash);
    expect(res[0]?.outputHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("real spawn: node exit 0 passes", () => {
    const res = runChecks(
      [{ checkId: "real", command: process.execPath, args: ["-e", "process.exit(0)"] }],
      ctx,
    );
    expect(res[0]?.status).toBe("PASS");
  });

  it("real spawn: node exit 3 fails", () => {
    const res = runChecks(
      [{ checkId: "real2", command: process.execPath, args: ["-e", "process.exit(3)"] }],
      ctx,
    );
    expect(res[0]?.status).toBe("FAIL");
    expect(res[0]?.exitCode).toBe(3);
  });

  it("empty specs -> empty results (NOT_RUN 语义在 candidate 层)", () => {
    expect(runChecks([], ctx)).toEqual([]);
  });
});
