// D02 持久收件箱/发件箱/实例锁契约测试（统筹执笔 2026-12-25）——测试受保护，实现方不得修改。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openInboxDb, type InboxDb, type ReceiveBatchInput } from "../src/daemon/inbox-db";
import { dispatchOutbox } from "../src/daemon/outbox";
import { acquireInstanceLock } from "../src/daemon/instance-lock";

const dirs: string[] = [];
const dbs: InboxDb[] = [];
afterEach(() => {
  while (dbs.length) { try { dbs.pop()!.close(); } catch { /* ignore */ } }
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
function tempDir() { const d = mkdtempSync(join(tmpdir(), "d02-")); dirs.push(d); return d; }
function mkDb() { const db = openInboxDb(join(tempDir(), "inbox.db")); dbs.push(db); return db; }

function mkBatch(cursor: string, n = 3): ReceiveBatchInput {
  return {
    sourceInstance: "t3chat",
    cursorValue: cursor,
    items: Array.from({ length: n }, (_, i) => ({
      deliveryId: `del-${cursor}-${i}`, projectId: "p1", objectId: `obj-${i}`, revision: "1",
      operation: "UPSERT" as const, occurredAt: "2026-12-25T08:00:00Z", payload: { seq: i },
    })),
  };
}

describe("D02-A 收件事务原子性、幂等与同键异内容隔离", () => {
  it("新批入库并推进游标，相同重投只计 duplicate 不重复建 outbox", () => {
    const db = mkDb();
    const r1 = db.receiveBatch(mkBatch("c-10", 3));
    expect(r1).toEqual({ accepted: 3, duplicate: 0, quarantined: 0, cursorSaved: "c-10", outboxCreated: 3 });
    const r2 = db.receiveBatch(mkBatch("c-10", 3));
    expect(r2.accepted).toBe(0);
    expect(r2.duplicate).toBe(3);
    expect(r2.quarantined).toBe(0);
    expect(r2.outboxCreated).toBe(0);
    expect(db.countOutbox()).toBe(3);
    expect(db.getCursor("t3chat")).toBe("c-10");
  });

  it("同 (source_instance, delivery_id) 异内容被隔离且原事件不被覆盖", () => {
    const db = mkDb();
    db.receiveBatch(mkBatch("c-1", 1));
    const b = mkBatch("c-2", 1);
    b.items[0] = { ...b.items[0]!, deliveryId: "del-c-1-0", payload: { seq: 999 } };
    const r = db.receiveBatch(b);
    expect(r.quarantined).toBe(1);
    expect(r.accepted).toBe(0);
    expect(db.getQuarantineCount()).toBeGreaterThanOrEqual(1);
    expect(db.getEventByDelivery("t3chat", "del-c-1-0")!.payload).toEqual({ seq: 0 });
  });

  it("批次含非法项时整批 ROLLBACK，游标不偷跑且有效项也不落库", () => {
    const db = mkDb();
    db.receiveBatch(mkBatch("cur-old", 1));
    const bad = mkBatch("cur-new", 2);
    bad.items[1] = { ...bad.items[1]!, objectId: "   " };
    expect(() => db.receiveBatch(bad)).toThrow();
    expect(db.getCursor("t3chat")).toBe("cur-old");
    expect(db.getEventByDelivery("t3chat", "del-cur-new-0")).toBeNull();
    expect(db.countOutbox()).toBe(1); // 只有第一次那 1 条
  });

  it("对象当前状态按更高 revision 更新，关库重开游标与去重保持", () => {
    const dir = tempDir();
    const file = join(dir, "persist.db");
    const db1 = openInboxDb(file);
    dbs.push(db1);
    db1.receiveBatch({ sourceInstance: "dir", cursorValue: "cursor-A", items: [
      { deliveryId: "d1", projectId: "p", objectId: "doc-1", revision: "1", operation: "UPSERT", occurredAt: "t", payload: { v: 1 } },
    ] });
    db1.receiveBatch({ sourceInstance: "dir", cursorValue: "cursor-B", items: [
      { deliveryId: "d2", projectId: "p", objectId: "doc-1", revision: "2", operation: "UPSERT", occurredAt: "t", payload: { v: 2 } },
    ] });
    expect(db1.getObject("p", "dir", "doc-1")!.revision).toBe("2");
    db1.close();
    dbs.splice(dbs.indexOf(db1), 1);

    const db2 = openInboxDb(file);
    dbs.push(db2);
    expect(db2.getCursor("dir")).toBe("cursor-B");
    const replay = db2.receiveBatch({ sourceInstance: "dir", cursorValue: "cursor-C", items: [
      { deliveryId: "d1", projectId: "p", objectId: "doc-1", revision: "1", operation: "UPSERT", occurredAt: "t", payload: { v: 1 } },
    ] });
    expect(replay.duplicate).toBe(1);
    expect(replay.accepted).toBe(0);
    expect(db2.countOutbox()).toBe(2); // 重启后 d1 重投未新建第 3 条 outbox
  });
});

describe("D02-B outbox 投递与重启不重复派工", () => {
  it("正常投递把 intentKey 作为 key 传给 startWorkflow 并标记 SENT", async () => {
    const db = mkDb();
    db.receiveBatch(mkBatch("c-1", 2));
    const keys: string[] = [];
    const res = await dispatchOutbox({
      db, workflowName: "asef-intake",
      startWorkflow: async (_name, key) => { keys.push(key); return { runId: "run-" + keys.length }; },
    });
    expect(res).toEqual({ attempted: 2, delivered: 2, failed: 0 });
    expect(keys.length).toBe(2);
    for (const k of keys) expect(k.startsWith("notify:")).toBe(true);
    expect(db.countOutbox("SENT")).toBe(2);
    expect(db.listPendingOutbox()).toEqual([]);
  });

  it("模拟 T3 已启动但响应丢失后重启重投：按同键只产生 1 个真实 Run", async () => {
    const db = mkDb();
    db.receiveBatch(mkBatch("c-crash", 1));
    const runsByKey = new Map<string, string>();
    let callNo = 0;
    const startWorkflow = async (_name: string, key: string) => {
      callNo++;
      if (!runsByKey.has(key)) runsByKey.set(key, "run-real-1");
      if (callNo === 1) throw new Error("simulated response lost after server started");
      return { runId: runsByKey.get(key)! };
    };
    const r1 = await dispatchOutbox({ db, workflowName: "wf", startWorkflow });
    expect(r1.failed).toBe(1);
    expect(r1.delivered).toBe(0);
    expect(db.listPendingOutbox()).toHaveLength(1); // 未确认仍 PENDING

    const r2 = await dispatchOutbox({ db, workflowName: "wf", startWorkflow });
    expect(r2).toEqual({ attempted: 1, delivered: 1, failed: 0 });
    expect(runsByKey.size).toBe(1); // 真实只创建了 1 个 Run
    expect(db.listPendingOutbox()).toHaveLength(0);

    const r3 = await dispatchOutbox({ db, workflowName: "wf", startWorkflow });
    expect(r3.attempted).toBe(0);
  });
});

describe("D02-C 本机单实例锁", () => {
  it("重复 acquire 拒绝 INSTANCE_ALREADY_RUNNING，release 后可再获取", () => {
    const p = join(tempDir(), "asefd.lock");
    const l1 = acquireInstanceLock(p);
    expect(existsSync(p)).toBe(true);
    let code = "";
    try { acquireInstanceLock(p); } catch (e) { code = (e as { code?: string }).code ?? ""; }
    expect(code).toBe("INSTANCE_ALREADY_RUNNING");
    l1.release();
    expect(existsSync(p)).toBe(false);
    const l2 = acquireInstanceLock(p);
    l2.release();
  });

  it("死 PID 陈旧锁可接管；release 不误删 token 不同的他人锁文件", () => {
    const p = join(tempDir(), "stale.lock");
    writeFileSync(p, JSON.stringify({ pid: 999999, token: "dead-token", acquiredAt: "2026-01-01T00:00:00Z" }), "utf8");
    const l = acquireInstanceLock(p);
    expect(existsSync(p)).toBe(true);
    // 外部已接管成其他 token 锁，释放自己不能删别人的锁
    writeFileSync(p, JSON.stringify({ pid: 1234, token: "other-token", acquiredAt: "2026-12-25T00:00:00Z" }), "utf8");
    l.release();
    expect(existsSync(p)).toBe(true);
    expect(JSON.parse(readFileSync(p, "utf8")).token).toBe("other-token");
  });
});
