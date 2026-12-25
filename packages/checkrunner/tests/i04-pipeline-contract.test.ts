// I04 执行驱动流水线契约测试（统筹执笔 2026-12-25，§5.3/I04）——测试受保护，实现方不得修改。
import { describe, it, expect } from "vitest";
import { runExecutionPipeline } from "../src/pipeline";

const SHA = "a".repeat(40);

function res(checkId: string, status: "PASS" | "FAIL" | "UNKNOWN", sha: string = SHA) {
  return {
    checkId, status, exitCode: status === "PASS" ? 0 : 1, durationMs: 10,
    startedUtc: "2026-12-25T00:00:00Z", endedUtc: "2026-12-25T00:00:01Z", outputHash: "oh",
    subjectSha: sha, testCounts: { executed: 3, passed: status === "PASS" ? 3 : 2 },
  };
}

describe("I04 执行驱动流水线", () => {
  it("一次全过即产出严格 CANDIDATE（attemptsUsed=1）", async () => {
    let n = 0;
    const r = await runExecutionPipeline({
      taskId: "t1", requiredChecks: ["unit"],
      runAttempt: async () => { n++; return "ok"; },
      runChecks: async () => ({ results: [res("unit", "PASS")], candidateSha: SHA }),
    });
    expect(r.outcome).toBe("CANDIDATE");
    expect(r.attemptsUsed).toBe(1);
    expect(n).toBe(1);
    expect(r.failures).toEqual([]);
  });

  it("业务 FAIL 在预算内自动带失败摘要修复：第2轮 PASS 后 CANDIDATE 且保留第1轮失败记录", async () => {
    const seenFeedback: string[][] = [];
    const r = await runExecutionPipeline({
      taskId: "t2", requiredChecks: ["unit"], maxAttempts: 3, maxFixCycles: 2,
      runAttempt: async (ctx) => { seenFeedback.push(ctx.feedback); return "attempt-" + ctx.attemptNo; },
      runChecks: async (no) => ({ results: [res("unit", no === 1 ? "FAIL" : "PASS")], candidateSha: SHA }),
    });
    expect(r.outcome).toBe("CANDIDATE");
    expect(r.attemptsUsed).toBe(2);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0]!.checkIds).toContain("unit");
    expect(seenFeedback[0]).toEqual([]);
    expect(seenFeedback[1]).toContain("unit");
  });

  it("缺证（PASS 报告缺 subjectSha）转 UNKNOWN 且不自动重试改代码", async () => {
    let calls = 0;
    const r = await runExecutionPipeline({
      taskId: "t3", requiredChecks: ["unit"],
      runAttempt: async () => { calls++; return "ok"; },
      runChecks: async () => {
        const x = res("unit", "PASS") as Record<string, unknown>;
        delete x.subjectSha;
        return { results: [x as never] };
      },
    });
    expect(r.outcome).toBe("UNKNOWN");
    expect(calls).toBe(1); // 缺证不盲目重试
  });

  it("环境错误（environmentError=true）记为 UNKNOWN 不当业务红灯自动修码", async () => {
    let calls = 0;
    const r = await runExecutionPipeline({
      taskId: "t4", requiredChecks: ["unit"],
      runAttempt: async () => { calls++; },
      runChecks: async () => ({ environmentError: true, results: [res("unit", "UNKNOWN") as never] }),
    });
    expect(r.outcome).toBe("UNKNOWN");
    expect(calls).toBe(1);
  });

  it("maxAttempts 耗尽（一直 FAIL）停止在 3 次并转 BUDGET_EXHAUSTED(H2′)，保留每轮失败", async () => {
    let calls = 0;
    const r = await runExecutionPipeline({
      taskId: "t5", requiredChecks: ["unit"], maxAttempts: 3, maxFixCycles: 5,
      runAttempt: async () => { calls++; },
      runChecks: async () => ({ results: [res("unit", "FAIL")], candidateSha: SHA }),
    });
    expect(r.outcome).toBe("BUDGET_EXHAUSTED");
    expect(r.gate).toBe("H2'");
    expect(calls).toBe(3);
    expect(r.attemptsUsed).toBe(3);
    expect(r.failures.length).toBeGreaterThanOrEqual(3);
  });

  it("先耗尽的限制生效：maxFixCycles=1 时即使 maxAttempts=5 也只修 1 次就停（共 2 次 Attempt）", async () => {
    let calls = 0;
    const r = await runExecutionPipeline({
      taskId: "t6", requiredChecks: ["unit"], maxAttempts: 5, maxFixCycles: 1,
      runAttempt: async () => { calls++; },
      runChecks: async () => ({ results: [res("unit", "FAIL")], candidateSha: SHA }),
    });
    expect(r.outcome).toBe("BUDGET_EXHAUSTED");
    expect(calls).toBe(2);
  });

  it("必需检查报告完全缺失（missing 非空）按缺证 UNKNOWN 处理", async () => {
    const r = await runExecutionPipeline({
      taskId: "t7", requiredChecks: ["unit", "e2e"],
      runAttempt: async () => {},
      runChecks: async () => ({ results: [res("unit", "PASS")], candidateSha: SHA }), // 缺 e2e
    });
    expect(r.outcome).toBe("UNKNOWN");
  });
});
