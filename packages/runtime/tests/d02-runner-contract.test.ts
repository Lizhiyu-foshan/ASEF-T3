// D02 第二批：常驻循环引擎契约测试（统筹执笔 2026-12-25）——测试受保护，实现方不得修改。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  runDaemonLoop, getDaemonReadout, requestDaemonStop,
} from "../src/daemon/runner";
import { openInboxDb } from "../src/daemon/inbox-db";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });
function tempDir() { const d = mkdtempSync(join(tmpdir(), "d02-run-")); dirs.push(d); return d; }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mkBatch(delPrefix: string, rev = "1") {
  return {
    sourceInstance: "test-src",
    cursorValue: String(Date.now()),
    items: [{
      deliveryId: delPrefix, projectId: "p", objectId: delPrefix, revision: rev,
      operation: "UPSERT" as const, occurredAt: "2026-12-25T00:00:00Z", payload: { d: delPrefix },
    }],
  };
}

describe("D02 常驻循环 runDaemonLoop", () => {
  it("maxPolls 结束写出 stopped 状态、释放实例锁并持久化收件箱", async () => {
    const dir = tempDir();
    let seq = 0;
    const res = await runDaemonLoop({
      dataDir: dir, workflowName: "wf-test", pollIntervalMs: 20, maxPolls: 2,
      pollSources: () => [mkBatch("d-" + (++seq))],
      startWorkflow: async (_n, key) => ({ runId: "run-" + key.slice(-8) }),
    });
    expect(res.pollsCompleted).toBe(2);
    const snap = JSON.parse(readFileSync(join(dir, "daemon-status.json"), "utf8"));
    expect(snap.status).toBe("stopped");
    expect(snap.totals.accepted).toBe(2);
    expect(snap.totals.outboxSent).toBe(2);
    expect(existsSync(join(dir, "asefd.lock"))).toBe(false);

    const db = openInboxDb(join(dir, "inbox.db"));
    expect(db.countOutbox("SENT")).toBe(2);
    db.close();
  });

  it("单批非法回滚不拖垮守护循环：其他合法批仍收件，后续轮次继续", async () => {
    const dir = tempDir();
    let n = 0;
    await runDaemonLoop({
      dataDir: dir, workflowName: "wf", pollIntervalMs: 10, maxPolls: 2,
      pollSources: () => {
        n++;
        const bad = mkBatch("bad-" + n);
        bad.items[0] = { ...bad.items[0]!, objectId: " " }; // 触发整批回滚
        const good = mkBatch("good-" + n);
        return [bad, good];
      },
      startWorkflow: async () => ({ runId: "r1" }),
    });
    const snap = getDaemonReadout(dir).status!;
    expect(snap.totals.accepted).toBe(2); // 2 个合法批各 1 项
    expect(snap.totals.failedBatches).toBe(2); // 2 个非法批失败但未终止进程
  });

  it("同 dataDir 并发第二实例拒绝 INSTANCE_ALREADY_RUNNING；受控停止真实读回", async () => {
    const dir = tempDir();
    let started = false;
    const p1 = runDaemonLoop({
      dataDir: dir, workflowName: "wf", pollIntervalMs: 60,
      pollSources: () => { started = true; return [mkBatch("shared-key")]; },
      startWorkflow: async (_n, key) => ({ runId: "run-of-" + key }),
    });
    // 等它进入循环（状态 running 且 pid 存活）
    for (let i = 0; i < 50 && !(getDaemonReadout(dir).running && started); i++) await sleep(50);
    expect(getDaemonReadout(dir).running).toBe(true);

    // 第二实例同目录运行必须拒绝
    let dupCode = "";
    try {
      await runDaemonLoop({ dataDir: dir, workflowName: "wf", pollSources: () => [] , startWorkflow: async () => ({ runId: "x" }) });
    } catch (e) { dupCode = (e as { code?: string }).code ?? ""; }
    expect(dupCode).toBe("INSTANCE_ALREADY_RUNNING");

    // 通过停止请求受控停止并读回确认
    const stopRes = await requestDaemonStop(dir, 8000);
    expect(stopRes.stopped).toBe(true);
    expect(stopRes.code).toBe("STOP_CONFIRMED_BY_READBACK");
    const loopRes = await p1;
    expect(loopRes.stoppedBy).toBe("stop_file");

    // 重启再跑同 intentKey 不重复派工（模拟重启续跑对账）
    const res3 = await runDaemonLoop({
      dataDir: dir, workflowName: "wf", pollIntervalMs: 10, maxPolls: 1,
      pollSources: () => [mkBatch("shared-key")],
      startWorkflow: async (_n, key) => ({ runId: "run-of-" + key }),
    });
    expect(res3.stoppedBy).toBe("max_polls");
    const db = openInboxDb(join(dir, "inbox.db"));
    expect(db.countOutbox()).toBe(1); // 同一对象同一 delivery 重收未新建 outbox
    db.close();
  });
});
