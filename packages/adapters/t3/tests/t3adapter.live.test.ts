// 活体验收——仅统筹对话在验收时以 ASEF_T3_LIVE=1 运行（需试验 Server 在线）。
// 实现方不得修改本文件。
import { describe, it, expect } from "vitest";
import { createT3Adapter } from "../src/t3adapter";

const live = !!process.env.ASEF_T3_LIVE;
const launcher = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";

describe.skipIf(!live)("T3 adapter LIVE (real server 127.0.0.1:3773)", () => {
  const adapter = createT3Adapter({ launcherPath: launcher });

  it("workflowList returns real runs from the test server", () => {
    const runs = adapter.workflowList();
    expect(Array.isArray(runs)).toBe(true);
    expect(runs.length).toBeGreaterThanOrEqual(5); // M0/M1 演练已产生 8 个终态 Run
  });

  it("workflowQuestions returns an array (may be empty)", () => {
    expect(Array.isArray(adapter.workflowQuestions())).toBe(true);
  });

  it("audit trail records the live calls", () => {
    const trail = adapter.getAuditTrail();
    expect(trail.length).toBeGreaterThanOrEqual(2);
    expect(trail.every((c) => c.ok)).toBe(true);
  });
});
