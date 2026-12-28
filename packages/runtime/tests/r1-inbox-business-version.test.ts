// DEV-033 / R1 收件箱业务版本分层与事务游标回归测试（新写，非受保护旧件）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { openInboxDb, type InboxDb, type ReceiveBatchInput } from "../src/daemon/inbox-db";

const dirs: string[] = [];
const dbs: InboxDb[] = [];
afterEach(() => {
  while (dbs.length) { try { dbs.pop()!.close(); } catch { /* ignore */ } }
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 25 });
});
function tempDir() { const d = mkdtempSync(join(tmpdir(), "r1-inbox-")); dirs.push(d); return d; }
function mkDb() {
  const db = openInboxDb(join(tempDir(), "inbox.db"));
  dbs.push(db);
  return db;
}
function it1(deliveryId: string, revision: string, payload: unknown, operation: "UPSERT" | "DELETE" = "UPSERT", extra: Record<string, unknown> = {}) {
  return {
    deliveryId, projectId: "p1", objectId: "obj-1", revision, operation,
    occurredAt: "2026-12-28T00:00:00.000Z", payload, ...extra,
  } as ReceiveBatchInput["items"][number];
}
function batch(sourceInstance: string, cursorValue: string, items: ReceiveBatchInput["items"], cursorKv?: Record<string, unknown>): ReceiveBatchInput {
  return { sourceInstance, cursorValue, items, ...(cursorKv ? { cursorKv } : {}) } as ReceiveBatchInput;
}

describe("R1-A 业务版本唯一去重：同版换投递 ID / 旧版迟到 / 冲突 / 撤回 / 补证", () => {
  it("报告序列 v2/d1、v2/d1、v2/d2、v1/d3：发件箱通知恒为 1（而非 1,1,2,3），旧版与副本可审计且当前版本不回退", () => {
    const db = mkDb();
    const src = "dir-r1-seq";
    const counts: number[] = [];

    db.receiveBatch(batch(src, "c1", [it1("d1", "2", { v: 2, text: "第二版" })]));
    counts.push(db.countOutbox());

    db.receiveBatch(batch(src, "c2", [it1("d1", "2", { v: 2, text: "第二版" })]));
    counts.push(db.countOutbox());

    db.receiveBatch(batch(src, "c3", [it1("d2", "2", { v: 2, text: "第二版" })]));
    counts.push(db.countOutbox());

    db.receiveBatch(batch(src, "c4", [it1("d3", "1", { v: 1, text: "第一版迟到" })]));
    counts.push(db.countOutbox());

    expect(counts).toEqual([1, 1, 1, 1]);
    expect(db.getObject("p1", src, "obj-1")!.revision).toBe("2");

    const listAll = (db as unknown as { listInboxEvents: (f?: unknown) => Array<{ deliveryId: string; state: string; revision: string }> }).listInboxEvents;
    expect(typeof listAll).toBe("function");
    const rows = listAll.call(db, { objectId: "obj-1" });
    const byDelivery = new Map(rows.map((r) => [r.deliveryId, r.state]));
    expect(byDelivery.get("d1")).toBe("ACCEPTED");
    expect(byDelivery.get("d2")).toBe("DUPLICATE_REVISION");
    expect(byDelivery.get("d3")).toBe("LATE_REVISION");
    expect(rows.length).toBe(3); // 3 个不同投递记录全部留痕（同 deliveryId 重投不重复插行），0 丢失
  });

  it("同一业务版本号但内容不同：判为 CONFLICT_REVISION 隔离，不覆盖当前版本、不发普通变更 outbox", () => {
    const db = mkDb();
    const src = "src-conflict";
    db.receiveBatch(batch(src, "c1", [it1("d1", "2", { v: "orig" })]));
    const r = db.receiveBatch(batch(src, "c2", [it1("d2", "2", { v: "tampered-same-rev" })]));
    expect(r.outboxCreated).toBe(0);
    expect(db.countOutbox()).toBe(1);
    expect(db.getQuarantineCount()).toBeGreaterThanOrEqual(1);
    expect(db.getObject("p1", src, "obj-1")!.payload).toEqual({ v: "orig" });
    const rows = (db as any).listInboxEvents({ objectId: "obj-1" });
    expect(rows.find((x: { deliveryId: string }) => x.deliveryId === "d2")?.state).toBe("CONFLICT_REVISION");
  });

  it("撤回（DELETE）：更新当前撤回状态并发一次 WITHDRAW 意图（同撤回版本换投递不重复发）", () => {
    const db = mkDb();
    const src = "src-withdraw";
    db.receiveBatch(batch(src, "c1", [it1("w1", "1", { text: "需求原文" })]));
    db.receiveBatch(batch(src, "c2", [it1("w2", "2", { text: "撤回" }, "DELETE")]));
    expect(db.getObject("p1", src, "obj-1")!.operation).toBe("DELETE");
    expect(db.countOutbox()).toBe(2);
    const pending = db.listPendingOutbox();
    const last = pending[pending.length - 1]!.payload as Record<string, unknown>;
    expect(last.intentKind).toBe("WITHDRAW");
    expect(typeof last.businessKey).toBe("string");

    // 同撤回版本换 deliveryId 重投不重复建 outbox
    db.receiveBatch(batch(src, "c3", [it1("w2-dup", "2", { text: "撤回" }, "DELETE")]));
    expect(db.countOutbox()).toBe(2);
  });

  it("同毫秒连续创建与撤回严格按插入先后 FIFO 出库（不得被随机 outbox_id 打乱顺序）", () => {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (p: string) => { exec(s: string): void; prepare(s: string): { run(...a: unknown[]): unknown }; close(): void } };
    const p = join(tempDir(), "fifo.db");
    const seed = new DatabaseSync(p);
    seed.exec(`CREATE TABLE IF NOT EXISTS outbox (
      outbox_id TEXT PRIMARY KEY, intent_key TEXT NOT NULL UNIQUE, payload_json TEXT NOT NULL,
      status TEXT NOT NULL, run_id TEXT, attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    // 第一行后插字典序小的 id 会排前（旧 SQL created_at + outbox_id 排序的确定性反例）：先插入的 id 故意字典序更大
    seed.prepare("INSERT INTO outbox (outbox_id, intent_key, payload_json, status, attempts, created_at, updated_at) VALUES (?, ?, ?, 'PENDING', 0, ?, ?)")
      .run("ob-zzz-created-first", "ik-1", JSON.stringify({ intentKind: "NEW_VERSION" }), "2026-12-28T00:00:00.000Z", "2026-12-28T00:00:00.000Z");
    seed.prepare("INSERT INTO outbox (outbox_id, intent_key, payload_json, status, attempts, created_at, updated_at) VALUES (?, ?, ?, 'PENDING', 0, ?, ?)")
      .run("ob-aaa-withdraw-second", "ik-2", JSON.stringify({ intentKind: "WITHDRAW" }), "2026-12-28T00:00:00.000Z", "2026-12-28T00:00:00.000Z");
    seed.close();

    const db = openInboxDb(p);
    dbs.push(db);
    const kinds = db.listPendingOutbox().map((o) => (o.payload as Record<string, unknown>).intentKind);
    expect(kinds).toEqual(["NEW_VERSION", "WITHDRAW"]);
  });

  it("补证（supplement）：追加证据但不回退/冒充新需求修订，outbox 标记 intentKind=SUPPLEMENT 供追加到活动任务", () => {
    const db = mkDb();
    const src = "src-supp";
    db.receiveBatch(batch(src, "c1", [it1("s1", "5", { text: "正式需求v5" })]));
    db.receiveBatch(batch(src, "c2", [it1("s2", "5", { text: "补充截图与日志", extraEvidence: true }, "UPSERT", { supplement: true })]));
    expect(db.getObject("p1", src, "obj-1")!.revision).toBe("5");
    expect(db.getObject("p1", src, "obj-1")!.payload).toEqual({ text: "正式需求v5" });
    const rows = (db as any).listInboxEvents({ objectId: "obj-1" });
    expect(rows.find((x: { deliveryId: string }) => x.deliveryId === "s2")?.state).toBe("SUPPLEMENT");
    const outboxAll = (db as any).listOutboxRows() as Array<{ payload: { intentKind?: string; businessKey?: string } }>;
    const supRow = outboxAll.find((r) => r.payload?.intentKind === "SUPPLEMENT");
    expect(supRow).toBeDefined();
    expect(typeof supRow!.payload.businessKey).toBe("string");
  });

  it("outbox 载荷为已持久化事件引用（含 inboxDbPath、outboxId、deliveryId、businessKey），非裸信封直传", () => {
    const db = mkDb();
    db.receiveBatch(batch("src-ref", "c1", [it1("ref-d1", "1", { text: "x" })]));
    const p = db.listPendingOutbox();
    expect(p).toHaveLength(1);
    const payload = p[0]!.payload as Record<string, unknown>;
    expect(typeof payload.inboxDbPath).toBe("string");
    expect(String(payload.inboxDbPath).endsWith("inbox.db")).toBe(true);
    expect(payload.outboxId).toBe(p[0]!.outboxId);
    expect(payload.deliveryId).toBe("ref-d1");
    expect(typeof payload.businessKey).toBe("string");
  });
});

describe("R1-B 业务消费回执与活动任务映射（持久化在 SQLite，跨进程可读）", () => {
  it("活动任务映射、消费阶段回执与在途/未决对账可跨重开读取", () => {
    const dir = tempDir();
    const fp = join(dir, "inbox.db");
    const db1 = openInboxDb(fp);
    const src = "src-biz";
    const r = db1.receiveBatch(batch(src, "c1", [it1("b1", "1", { text: "需求" })]));
    expect(r.accepted).toBe(1);
    const ob = db1.listPendingOutbox()[0]!;
    db1.markOutboxDelivered(ob.outboxId, "run-123");

    const anyDb1 = db1 as any;
    expect(typeof anyDb1.markBusinessStage).toBe("function");
    expect(typeof anyDb1.upsertActiveTask).toBe("function");
    expect(typeof anyDb1.getActiveTaskByBusinessKey).toBe("function");
    anyDb1.upsertActiveTask({ businessKey: (ob.payload as any).businessKey, taskId: "task-1", projectId: "p1", currentRevision: "1", runIds: ["run-123"], state: "BUSINESS_CONSUMED" });
    anyDb1.markBusinessStage(ob.outboxId, "BUSINESS_CONSUMED", { runId: "run-123", taskId: "task-1" });
    db1.close();

    const db2 = openInboxDb(fp);
    dbs.push(db2);
    const at = (db2 as any).getActiveTaskByBusinessKey((ob.payload as any).businessKey);
    expect(at?.taskId).toBe("task-1");
    const receipts = (db2 as any).listBusinessReceipts({});
    const rec = receipts.find((x: { outboxId: string }) => x.outboxId === ob.outboxId);
    expect(rec?.stage).toBe("BUSINESS_CONSUMED");
    expect(rec?.runId).toBe("run-123");
    // 非法回退阶段不得覆盖（如已 ACCEPTED 后不能退回 QUEUED）
    (db2 as any).markBusinessStage(ob.outboxId, "ACCEPTED", { runId: "run-123" });
    expect(() => (db2 as any).markBusinessStage(ob.outboxId, "QUEUED", {})).toThrow();
    expect((db2 as any).listBusinessReceipts({}).find((x: { outboxId: string }) => x.outboxId === ob.outboxId)?.stage).toBe("ACCEPTED");
  });
});

describe("R1-C 游标 KV 与收件同事务原子落库", () => {
  it("cursorKv 随 receiveBatch 提交持久化，批次非法回滚时 listener_kv 也不偷跑", () => {
    const dir = tempDir();
    const fp = join(dir, "inbox.db");
    const db1 = openInboxDb(fp);
    db1.close();
    const open1 = openInboxDb(fp);
    dbs.push(open1);
    expect(typeof (open1 as any).listListenerKv).toBe("function");
    open1.receiveBatch(batch("src-kv", "c-1", [it1("k1", "1", { a: 1 })], { "dir:obj:src-kv:obj-1": { contentHash: "h1", revNum: 1 } }));
    expect((open1 as any).getListenerKv("dir:obj:src-kv:obj-1")).toEqual({ contentHash: "h1", revNum: 1 });

    const bad = batch("src-kv", "c-2", [it1("k2", "2", { a: 2 })], { "dir:obj:src-kv:obj-1": { contentHash: "h2", revNum: 2 } });
    (bad.items[0] as { objectId: string }).objectId = "   ";
    expect(() => open1.receiveBatch(bad)).toThrow();
    expect((open1 as any).getListenerKv("dir:obj:src-kv:obj-1")).toEqual({ contentHash: "h1", revNum: 1 });
    expect(open1.getCursor("src-kv")).toBe("c-1");
    const ds = open1.getDurableSummary();
    expect(ds.inboxEvents).toBe(1);
    expect(ds.outboxTotal).toBe(1);
    expect(ds.outboxPending).toBe(1);
    (open1 as any).upsertActiveTask({ businessKey: "bk", taskId: "t1", projectId: "p1", currentRevision: "1", state: "ACTIVE" });
    expect(open1.getDurableSummary().activeTasks).toBe(1);
  });
});
