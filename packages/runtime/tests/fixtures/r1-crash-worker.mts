// R1 三点中断演练子进程工作器（被 r1-cursor-crash-recovery.test.ts 以硬退出方式终止）：
// mode=scan               扫描后、Inbox 提交前 process.exit(42)（不确认游标）
// mode=commit-no-flush    Inbox+outbox+cursorKv 已 COMMIT 后、写文件游标前 process.exit(42)
// mode=notify-no-ack      startWorkflow 已返回 runId 后、markOutboxDelivered 前 process.exit(42)
import { writeFileSync, existsSync, readFileSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createFileStore, createStagedCursorStore } from "../../../intake/src/listeners/store.ts";
import { createDirectoryListener } from "../../../intake/src/listeners/directory.ts";
import { openInboxDb } from "../../src/daemon/inbox-db.ts";

const [mode, base] = process.argv.slice(2);
if (!mode || !base) throw new Error("usage: r1-crash-worker <mode> <base>");

const inboxDir = join(base, "inbox-src");
const dataDir = join(base, "daemon-data");
const cursorFile = join(dataDir, "listener-cursors", "dir1.json");
mkdirSync(inboxDir, { recursive: true });
mkdirSync(join(dataDir, "listener-cursors"), { recursive: true });
const filePath = join(inboxDir, "req-r1.md");
if (!existsSync(filePath)) writeFileSync(filePath, "# R1 中断恢复需求：在 3 秒内完成响应且只请求一次", "utf8");

function atomicJson(p: string, val: unknown) {
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(val, null, 2), "utf8");
  renameSync(tmp, p);
}
function keyIdempotentStartWorkflow(_name: string, key: string, input: unknown) {
  // 模拟真实 T3 Server 的 --key 幂等（跨进程持久在磁盘上）
  const mapFile = join(base, "fake-t3-runs.json");
  const map = existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, "utf8")) : { byKey: {}, allRuns: [] };
  if (!map.byKey[key]) {
    const runId = "run-" + randomUUID().replace(/-/g, "").slice(0, 24);
    map.byKey[key] = { runId, input };
    map.allRuns.push(runId);
    atomicJson(mapFile, map);
  }
  return { runId: map.byKey[key].runId as string };
}

const backing = createFileStore(cursorFile);
const db = openInboxDb(join(dataDir, "inbox.db"));

// 从 SQLite listener_kv 恢复已提交的游标键值（SQLite 为跨进程权威；即使文件游标尚未落盘也能恢复）
const kv = db.listListenerKv();
for (const [k, v] of Object.entries(kv)) backing.set(k, v);
const staged = createStagedCursorStore(backing);

const listener = createDirectoryListener({
  projectId: "p-r1", rootDir: inboxDir, sourceInstanceId: "dir:dir1", stabilityMs: 0,
  store: staged, nowUtc: () => new Date().toISOString(),
});
const r = listener.poll();

function toBatch(items: Array<Record<string, any>>) {
  return {
    sourceInstance: "dir:dir1",
    cursorValue: "cur-" + items.map((e) => String(e.delivery_id).slice(-8)).join(","),
    cursorKv: staged.snapshotDelta(),
    items: items.map((e) => ({
      deliveryId: String(e.delivery_id), projectId: String(e.project_id), objectId: String(e.source_object_id),
      revision: String(e.source_revision), operation: e.operation === "DELETE" ? ("DELETE" as const) : ("UPSERT" as const),
      occurredAt: String(e.occurred_at), payload: e,
    })),
  };
}

if (mode === "scan") {
  writeFileSync(join(base, "worker-marker.json"), JSON.stringify({ phase: "scanned-before-commit", emitted: r.emitted.length, committedCursorFile: existsSync(cursorFile) }), "utf8");
  process.exit(42);
}

if (r.emitted.length > 0) {
  const b = toBatch(r.emitted);
  db.receiveBatch(b);
}
if (mode === "commit-no-flush") {
  writeFileSync(join(base, "worker-marker.json"), JSON.stringify({ phase: "committed-before-file-flush", cursorFileExists: existsSync(cursorFile) }), "utf8");
  process.exit(42);
}
staged.flush();
db.close();
console.log("worker finished without early exit (unexpected for crash modes)", mode);
