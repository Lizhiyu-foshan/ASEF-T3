// 验收测试——假 runner 注入，输出形状全部来自 M0 实测（reports/M0 各文件）。
// 统筹对话执笔，实现方不得修改。
import { describe, it, expect, beforeEach } from "vitest";
import { createT3Adapter, type T3Adapter, type T3Runner } from "../src/t3adapter";

// ---- M0 实测的真实输出形状（逐字节关键结构） ----
const REAL_LIST_JSON = JSON.stringify([
  {
    runId: "2f479e433ff78224ed5de3ddb00f226d",
    workflow: "m0_agent",
    version: 1,
    title: "M0 harness probe: kimicode",
    status: "cancelled",
    detail: "P0-04 stop-and-readback test",
    result: null,
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: "2026-12-14T02:27:15.684Z",
    updatedAt: "2026-12-14T02:28:39.891Z",
    endedAt: "2026-12-14T02:28:39.891Z",
  },
  {
    runId: "957c2150c8f1c5505dac029df0b5e4be",
    workflow: "m0_agent",
    version: 1,
    title: "M0 harness probe: opencode",
    status: "completed",
    detail: null,
    result: { echoed: "M0-OK" },
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: "2026-12-14T02:25:09.831Z",
    updatedAt: "2026-12-14T02:25:18.106Z",
    endedAt: "2026-12-14T02:25:18.106Z",
  },
]);

const REAL_START_JSON = JSON.stringify({
  run: {
    runId: "dd17006dde41c3a5cf253c09c39edc76",
    workflow: "m0_retry",
    version: 1,
    title: "m0_retry asef-m0-05-retry",
    status: "running",
    detail: null,
    result: null,
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: "2026-12-14T13:37:04.093Z",
    updatedAt: "2026-12-14T13:37:04.093Z",
    endedAt: null,
  },
  steps: [],
});

const REAL_QUESTIONS_TEXT = [
  "78d1e0b51ed6a6352a4d3ee86996162b  probe_gate",
  '{"title":"M0 probe (bump=1). Continue?","choices":["Continue","Hold"]}',
  "a95029af54a2ab5b20a4936b52555fc5  gate",
  '{"title":"M0 timeout drill - let it expire, do not answer","choices":["Continue","Hold"]}',
].join("\n");

let lastArgs: string[] | null = null;

const fakeRunner: T3Runner = (args: string[]) => {
  lastArgs = args;
  const cmd = args[0];
  if (cmd === "list") return { stdout: REAL_LIST_JSON, stderr: "", exitCode: 0 };
  if (cmd === "show") return { stdout: REAL_START_JSON, stderr: "", exitCode: 0 };
  if (cmd === "start") return { stdout: REAL_START_JSON, stderr: "", exitCode: 0 };
  if (cmd === "questions") return { stdout: REAL_QUESTIONS_TEXT, stderr: "", exitCode: 0 };
  if (cmd === "signal") {
    const value = args[1] ?? "";
    if (!value.startsWith("{")) return { stdout: "", stderr: "The value is not valid JSON.", exitCode: 1 };
    return { stdout: "Delivered.\n", stderr: "", exitCode: 0 };
  }
  if (cmd === "cancel") return { stdout: "cancelled\n", stderr: "", exitCode: 0 };
  if (cmd === "withdraw") return { stdout: "", stderr: "", exitCode: 0 };
  return { stdout: "", stderr: `unknown command ${String(cmd)}`, exitCode: 1 };
};

let adapter: T3Adapter;

beforeEach(() => {
  lastArgs = null;
  adapter = createT3Adapter({
    launcherPath: "D:/fake/t3.mjs",
    runner: fakeRunner,
    nowUtc: () => "2026-12-14T15:00:00Z",
  });
});

describe("T3 adapter parsing (M0 实测形状)", () => {
  it("workflowList parses the real array shape", () => {
    const runs = adapter.workflowList();
    expect(runs).toHaveLength(2);
    expect(runs[0]?.runId).toBe("2f479e433ff78224ed5de3ddb00f226d");
    expect(runs[0]?.status).toBe("cancelled");
    expect(runs[1]?.result).toEqual({ echoed: "M0-OK" });
  });

  it("workflowShow returns run and steps", () => {
    const r = adapter.workflowShow("dd17006dde41c3a5cf253c09c39edc76");
    expect(r.run.runId).toBe("dd17006dde41c3a5cf253c09c39edc76");
    expect(Array.isArray(r.steps)).toBe(true);
  });

  it("workflowStart passes name/key/input in M0-verified arg order and returns runId", () => {
    const r = adapter.workflowStart("m0_counter", "asef-key-1", { run_label: "x" });
    expect(r.runId).toBe("dd17006dde41c3a5cf253c09c39edc76");
    // 数组参数顺序（M0 实测）：start <name> --key <key> --input <json> --json
    expect(lastArgs?.slice(1, 3)).toEqual(["m0_counter", "--key"]);
    expect(lastArgs).toContain("asef-key-1");
    const inputIdx = lastArgs?.indexOf("--input") ?? -1;
    expect(lastArgs?.[inputIdx + 1]).toBe('{"run_label":"x"}');
    expect(lastArgs?.[lastArgs.length - 1]).toBe("--json");
  });

  it("workflowSignal classifies delivered vs buffered from real stdout markers", () => {
    const runId = "3d6a96a1d1cde187dd792c4aa7a6d237";
    expect(adapter.workflowSignal(runId, "probe_gate", { choice: "Continue" })).toBe("delivered");
    // 无效 JSON 值（真实 M0 观测：cmd 垫片剥引号导致）→ T3_COMMAND_FAILED
    expect(() =>
      createT3Adapter({
        launcherPath: "D:/fake/t3.mjs",
        runner: () => ({ stdout: "", stderr: "The value is not valid JSON.", exitCode: 1 }),
      }).workflowSignal(runId, "probe_gate", { choice: "Continue" }),
    ).toThrow();
  });

  it("workflowQuestions parses the real 3-line text format", () => {
    const qs = adapter.workflowQuestions();
    expect(qs).toHaveLength(2);
    expect(qs[0]?.runId).toBe("78d1e0b51ed6a6352a4d3ee86996162b");
    expect(qs[0]?.waitName).toBe("probe_gate");
    expect(qs[0]?.question).toEqual({ title: "M0 probe (bump=1). Continue?", choices: ["Continue", "Hold"] });
    expect(qs[1]?.waitName).toBe("gate");
  });

  it("empty questions output yields empty array", () => {
    const adapter2 = createT3Adapter({
      launcherPath: "D:/fake/t3.mjs",
      runner: () => ({ stdout: "", stderr: "", exitCode: 0 }),
    });
    expect(adapter2.workflowQuestions()).toEqual([]);
  });
});

describe("audit trail (M1-03: 实际调用可追踪)", () => {
  it("records every call with utc/args/exitCode/durationMs", () => {
    adapter.workflowList();
    adapter.workflowShow("957c2150c8f1c5505dac029df0b5e4be");
    const trail = adapter.getAuditTrail();
    expect(trail.length).toBe(2);
    expect(trail[0]?.command).toBe("workflow");
    expect(trail[0]?.args).toEqual(["workflow", "list", "--json"]);
    expect(trail[0]?.ok).toBe(true);
    expect(trail[0]?.utc).toBe("2026-12-14T15:00:00Z");
    expect(typeof trail[0]?.durationMs).toBe("number");
  });
});

describe("error handling", () => {
  it("non-zero exit throws T3_COMMAND_FAILED with stderr snippet", () => {
    expect(() =>
      createT3Adapter({
        launcherPath: "D:/fake/t3.mjs",
        runner: () => ({ stdout: "", stderr: "No running T3 Code server uses C:\\Users\\home\\.t3", exitCode: 1 }),
      }).workflowList(),
    ).toThrow(/T3_COMMAND_FAILED|No running T3 Code server/);
  });

  it("invalid JSON with zero exit throws T3_PARSE_ERROR", () => {
    expect(() =>
      createT3Adapter({
        launcherPath: "D:/fake/t3.mjs",
        runner: () => ({ stdout: "t3: fetch failed", stderr: "", exitCode: 0 }),
      }).workflowList(),
    ).toThrow(/T3_PARSE_ERROR|fetch failed/);
  });
});
