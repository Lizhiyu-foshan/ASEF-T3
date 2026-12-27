// DEV-033 / R1 游标延迟确认与三点中断恢复测试（新写，非受保护旧件）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { openInboxDb, type InboxDb } from "../src/daemon/inbox-db";
import { dispatchOutbox } from "../src/daemon/outbox";
import { runDaemonLoop } from "../src/daemon/runner";
import * as storeMod from "../../intake/src/listeners/store";
import { createDirectoryListener } from "../../intake/src/listeners/directory";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const WORKER = join(ROOT, "packages/runtime/tests/fixtures/r1-crash-worker.mts");
const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 25 }); });
function tempDir(prefix = "r1-crash-") { const d = mkdtempSync(join(tmpdir(), prefix)); dirs.push(d); return d; }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("R1-A StagedCursorStore：poll 只写暂存层，flush 才落 backing，discard 不留痕", () => {
  it("扫描后模拟崩溃 discard，重建监听器仍能发出同一文件（不丢事件）", async () => {
    const createStaged = (storeMod as any).createStagedCursorStore;
    expect(typeof createStaged).toBe("function");
    const dir = tempDir();
    const root = join(dir, "src");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(root);
    writeFileSync(join(root, "a.md"), "内容甲", "utf8");
    const cursorFile = join(dir, "cursor.json");
    const backing1 = storeMod.createFileStore(cursorFile);
    const staged1 = createStaged(backing1);
    const l1 = createDirectoryListener({ projectId: "p", rootDir: root, sourceInstanceId: "d1", stabilityMs: 0, store: staged1 });
    expect(l1.poll().emitted).toHaveLength(1);
    // 尚未 flush：磁盘游标文件不得包含已确认对象游标
    const onDiskBeforeFlush = existsSync(cursorFile) ? JSON.parse(readFileSync(cursorFile, "utf8")) : {};
    expect(Object.keys(onDiskBeforeFlush).filter((k) => k.startsWith("dir:obj:"))).toHaveLength(0);
    // 模拟进程在 receiveBatch 前崩溃：暂存层随进程消失
    staged1.discard();

    const backing2 = storeMod.createFileStore(cursorFile);
    const staged2 = createStaged(backing2);
    const l2 = createDirectoryListener({ projectId: "p", rootDir: root, sourceInstanceId: "d1", stabilityMs: 0, store: staged2 });
    const r2 = l2.poll();
    expect(r2.emitted).toHaveLength(1); // 不丢！
    staged2.flush();
    expect(Object.keys(JSON.parse(readFileSync(cursorFile, "utf8"))).filter((k) => k.startsWith("dir:obj:"))).toHaveLength(1);
  });
});

describe("R1-B runDaemonLoop 游标确认钩子与提交原子绑定", () => {
  it("receiveBatch 成功才调用 commitCursor；批次非法回滚时调用 rollbackCursor 不调用 commitCursor，下轮重采不漏", async () => {
    const dir = tempDir();
    let round = 0;
    let committed = 0, rolledBack = 0;
    let deliveredForEvent = 0;
    const res = await runDaemonLoop({
      dataDir: dir, workflowName: "wf", pollIntervalMs: 10, maxPolls: 2,
      pollSources: () => {
        round++;
        const invalid = round === 1;
        return [{
          sourceInstance: "s1", cursorValue: "cur-" + round,
          items: [{ deliveryId: "ev-1", projectId: "p", objectId: invalid ? " " : "obj-1", revision: "1", operation: "UPSERT", occurredAt: "t", payload: { x: 1 } }],
          commitCursor: () => { committed++; },
          rollbackCursor: () => { rolledBack++; },
        } as never];
      },
      startWorkflow: async () => { deliveredForEvent++; return { runId: "run-1" }; },
    });
    expect(res.stoppedBy).toBe("max_polls");
    expect(committed).toBe(1);
    expect(rolledBack).toBe(1);
    expect(deliveredForEvent).toBe(1);
    const db = openInboxDb(join(dir, "inbox.db"));
    expect(db.countOutbox()).toBe(1);
    expect(db.countOutbox("SENT")).toBe(1);
    db.close();
  });
});

describe("R1-C 三个真实进程硬退出中断点恢复（子进程 exit(42) 后恢复，跨平台）", () => {
  function runWorker(mode: string, base: string) {
    const r = spawnSync(process.execPath, ["--import", "tsx", WORKER, mode, base], {
      cwd: ROOT, encoding: "utf8", timeout: 60000,
    });
    return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
  }

  async function recover(base: string, polls = 3) {
    const dataDir = join(base, "daemon-data");
    const inboxDir = join(base, "inbox-src");
    const cursorFile = join(dataDir, "listener-cursors", "dir1.json");
    const mapFile = join(base, "fake-t3-runs.json");

    const dbForKv = openInboxDb(join(dataDir, "inbox.db"));
    const kv = dbForKv.listListenerKv();
    dbForKv.close();
    const backing = storeMod.createFileStore(cursorFile);
    for (const [k, v] of Object.entries(kv)) backing.set(k, v);
    const staged = (storeMod as any).createStagedCursorStore(backing);
    const listener = createDirectoryListener({
      projectId: "p-r1", rootDir: inboxDir, sourceInstanceId: "dir:dir1", stabilityMs: 0, store: staged,
    });

    const startWorkflow = async (_name: string, key: string, input: unknown) => {
      const m = existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, "utf8")) : { byKey: {}, allRuns: [] as string[] };
      if (!m.byKey[key]) {
        m.byKey[key] = { runId: "run-" + Math.random().toString(36).slice(2, 18), input };
        m.allRuns.push(m.byKey[key].runId);
        writeFileSync(mapFile, JSON.stringify(m, null, 2), "utf8");
      }
      return { runId: m.byKey[key].runId as string };
    };

    let emittedTotal = 0;
    await runDaemonLoop({
      dataDir, workflowName: "asef-intake", pollIntervalMs: 20, maxPolls: polls,
      pollSources: () => {
        const r = listener.poll();
        emittedTotal += r.emitted.length;
        if (r.emitted.length === 0) return [];
        return [{
          sourceInstance: "dir:dir1",
          cursorValue: "rec-" + r.emitted.map((e) => String(e.delivery_id).slice(-8)).join(","),
          cursorKv: staged.snapshotDelta(),
          items: r.emitted.map((e) => ({
            deliveryId: String(e.delivery_id), projectId: String(e.project_id), objectId: String(e.source_object_id),
            revision: String(e.source_revision), operation: e.operation === "DELETE" ? "DELETE" : "UPSERT",
            occurredAt: String(e.occurred_at), payload: e,
          })),
          commitCursor: () => staged.flush(),
          rollbackCursor: () => staged.discard(),
        } as never];
      },
      startWorkflow,
    });
    const db = openInboxDb(join(dataDir, "inbox.db"));
    const out: { inboxRows: number; sent: number; pending: number; outboxCount: number; fakeRuns: number; distinctFakeRuns: number } = {
      inboxRows: (db as any).listInboxEvents({}).length,
      sent: db.countOutbox("SENT"),
      pending: db.countOutbox("PENDING"),
      outboxCount: db.countOutbox(),
      fakeRuns: (existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, "utf8")).allRuns : []).length,
      distinctFakeRuns: new Set(existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, "utf8")).allRuns : []).size,
    };
    db.close();
    return { ...out, emittedDuringRecovery: emittedTotal };
  }

  it("中断点 1（扫描后、提交前硬退出）：事件不丢，恢复后恰好 1 次有效入库与 1 次派单", async () => {
    const base = tempDir();
    const w = runWorker("scan", base);
    expect(w.status).toBe(42);
    const marker = JSON.parse(readFileSync(join(base, "worker-marker.json"), "utf8"));
    expect(marker.emitted).toBe(1);
    expect(marker.committedCursorFile).toBe(false); // 旧实现这里会是 true（游标偷跑）！

    const rec = await recover(base);
    expect(rec.inboxRows).toBe(1);
    expect(rec.sent).toBe(1);
    expect(rec.pending).toBe(0);
    expect(rec.fakeRuns).toBe(1);
    expect(rec.distinctFakeRuns).toBe(1);
  }, 90000);

  it("中断点 2（Inbox 已提交、文件游标未写前硬退出）：从 SQLite listener_kv 恢复游标不重发，积压 outbox 补投恰好 1 次", async () => {
    const base = tempDir();
    const w = runWorker("commit-no-flush", base);
    expect(w.status).toBe(42);

    const rec = await recover(base);
    expect(rec.inboxRows).toBe(1);
    expect(rec.sent).toBe(1);
    expect(rec.outboxCount).toBe(1);
    expect(rec.emittedDuringRecovery).toBe(0); // 游标已在 SQLite 事务内提交，文件虽未来得及写也不重发
    expect(rec.fakeRuns).toBe(1);
    expect(rec.distinctFakeRuns).toBe(1);
  }, 90000);

  it("中断点 3（已通知 T3 拿到 runId、标记 SENT 前硬退出）：同 intentKey 补投不新建第 2 个 Run", async () => {
    const base = tempDir();
    // 用自定义子进程片段执行 notify-no-ack（包含 startWorkflow 后硬退出）
    const script = [
      `import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";`,
      `import { join } from "node:path";`,
      `import { createFileStore, createStagedCursorStore } from ${JSON.stringify(pathToFileURL(join(ROOT, "packages/intake/src/listeners/store.ts")).href)};`,
      `import { createDirectoryListener } from ${JSON.stringify(pathToFileURL(join(ROOT, "packages/intake/src/listeners/directory.ts")).href)};`,
      `import { openInboxDb } from ${JSON.stringify(pathToFileURL(join(ROOT, "packages/runtime/src/daemon/inbox-db.ts")).href)};`,
      `import { dispatchOutbox } from ${JSON.stringify(pathToFileURL(join(ROOT, "packages/runtime/src/daemon/outbox.ts")).href)};`,
      `const base = ${JSON.stringify(base)};`,
      `const inboxDir = join(base, "inbox-src"); mkdirSync(inboxDir, { recursive: true });`,
      `writeFileSync(join(inboxDir, "req-r1.md"), "# R1 通知后中断测试", "utf8");`,
      `const dataDir = join(base, "daemon-data"); mkdirSync(join(dataDir, "listener-cursors"), { recursive: true });`,
      `const backing = createFileStore(join(dataDir, "listener-cursors", "dir1.json"));`,
      `const staged = createStagedCursorStore(backing);`,
      `const db = openInboxDb(join(dataDir, "inbox.db"));`,
      `const l = createDirectoryListener({ projectId: "p-r1", rootDir: inboxDir, sourceInstanceId: "dir:dir1", stabilityMs: 0, store: staged });`,
      `const r = l.poll();`,
      `db.receiveBatch({ sourceInstance: "dir:dir1", cursorValue: "c1", cursorKv: staged.snapshotDelta(), items: r.emitted.map(e => ({ deliveryId: e.delivery_id, projectId: e.project_id, objectId: e.source_object_id, revision: String(e.source_revision), operation: "UPSERT", occurredAt: e.occurred_at, payload: e })) });`,
      `staged.flush();`,
      `await dispatchOutbox({ db, workflowName: "asef-intake", startWorkflow: async (_n, key, input) => {`,
      `  const f = join(base, "fake-t3-runs.json");`,
      `  const m = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { byKey: {}, allRuns: [] };`,
      `  if (!m.byKey[key]) { m.byKey[key] = { runId: "run-fixed-" + m.allRuns.length, input }; m.allRuns.push(m.byKey[key].runId); const t=f+".tmp"; writeFileSync(t, JSON.stringify(m)); renameSync(t, f); }`,
      `  process.exit(42);`,
      `} });`,
      `process.exit(0);`,
    ].join("\n");
    const tmpScript = join(base, "crash-after-notify.mts");
    writeFileSync(tmpScript, script, "utf8");
    const w = spawnSync(process.execPath, ["--import", "tsx", tmpScript], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
    expect(w.status, w.stderr.slice(-600)).toBe(42);
    const beforeMap = JSON.parse(readFileSync(join(base, "fake-t3-runs.json"), "utf8"));
    expect(beforeMap.allRuns).toHaveLength(1); // 崩溃前真实已创建 1 个 Run

    const rec = await recover(base);
    expect(rec.sent).toBe(1);
    expect(rec.pending).toBe(0);
    expect(rec.fakeRuns).toBe(1); // 重投后磁盘上仍然只有 1 个真实 Run（同 intentKey 幂等命中）
    expect(rec.distinctFakeRuns).toBe(1);
    const db = openInboxDb(join(base, "daemon-data", "inbox.db"));
    const rows = (db as any).listOutboxRows();
    expect(rows[0].runId).toBe(beforeMap.allRuns[0]); // 本地记录的 runId 与第一次真实创建的 Run 一致
    db.close();
  }, 90000);
});
