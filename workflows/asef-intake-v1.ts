// asef-intake v1 —— 版本化 T3 接入工作流（DEV-033 / R1、R4 前置；自包含，无跨目录导入）。
// 只接收已持久化事件引用（inboxDbPath + outboxId + deliveryId），不接收裸信封作为业务输入。
// 职责边界（T3 唯一推进权，无 setTimeout/cron）：
//   1) load_persisted_event：按引用从 SQLite 读回已持久化 outbox 与 inbox_event（核对 deliveryId 一致）；
//   2) resolve_business_owner：在 BEGIN IMMEDIATE 事务内按 businessKey 查找活动所有者——
//      新业务键原子认领一次；已有任务同版/补证只追加证据；撤回标记 SOURCE_WITHDRAWN；更新版本记录许可撤销并转 AWAITING_DECISION；
//      同步写 business_receipt（业务已消费/待人决策回执，区分于 Daemon 仅收到 runId 的 DISPATCHED）；
//   3) 返回带 outboxId/deliveryId 的结构化结果（T3 workflow list 的 result 可直接用于逐 Run 对账）。
// 后续主流程步骤（澄清/设计/H1/H2/测试/开发/验证/导出/H3）由 R4 共享主流程在此认领后推进。

import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string) => SqlDb };
const nodeFs = require_("node:fs") as typeof import("node:fs");
const nodePath = require_("node:path") as typeof import("node:path");
const nodeCrypto = require_("node:crypto") as typeof import("node:crypto");

declare const T3: any;
declare const Schema: any;
declare const Effect: any;

const { workflow, step, title } = T3;

export const workflowName = "asef-intake";
export const workflowVersion = "v1";

interface SqlStmt { run(...p: unknown[]): { changes?: number | bigint }; get(...p: unknown[]): unknown; all(...p: unknown[]): unknown[]; }
interface SqlDb { exec(sql: string): void; prepare(sql: string): SqlStmt; close(): void; }

const STAGES = ["QUEUED", "DISPATCHED", "BUSINESS_CONSUMED", "AWAITING_DECISION", "DELIVERED", "ACCEPTED"];

function sha256Hex(s: string): string {
  return nodeCrypto.createHash("sha256").update(s, "utf8").digest("hex");
}

function compareRev(a: string, b: string): number {
  if (a === b) return 0;
  const na = Number(a), nb = Number(b);
  if (a.trim() !== "" && b.trim() !== "" && Number.isFinite(na) && Number.isFinite(nb)) return na < nb ? -1 : na > nb ? 1 : 0;
  return a < b ? -1 : a > b ? 1 : 0;
}

function ensureSchema(db: SqlDb): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS active_task (
      business_key TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      current_revision TEXT NOT NULL,
      run_ids_json TEXT NOT NULL,
      state TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS business_receipt (
      outbox_id TEXT PRIMARY KEY,
      business_key TEXT NOT NULL,
      stage TEXT NOT NULL,
      run_id TEXT,
      detail_json TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS task_evidence (
      task_id TEXT NOT NULL,
      outbox_id TEXT NOT NULL,
      delivery_id TEXT NOT NULL,
      inbox_event_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (task_id, outbox_id)
    );
    CREATE TABLE IF NOT EXISTS task_source_ref (
      task_id TEXT NOT NULL,
      source_instance TEXT NOT NULL,
      object_id TEXT NOT NULL,
      current_revision TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (task_id, source_instance, object_id)
    );
    CREATE TABLE IF NOT EXISTS permit_revocations (
      business_key TEXT NOT NULL,
      from_revision TEXT NOT NULL,
      to_revision TEXT NOT NULL,
      revoked_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      PRIMARY KEY (business_key, from_revision, to_revision)
    );
  `);
}

function advanceReceipt(db: SqlDb, outboxId: string, bKey: string, targetStage: string, runId: string | null, detail: unknown): void {
  const now = new Date().toISOString();
  const cur = db.prepare("SELECT stage, run_id FROM business_receipt WHERE outbox_id = ?").get(outboxId) as { stage: string; run_id: string | null } | undefined;
  const curIdx = cur ? STAGES.indexOf(cur.stage) : -1;
  const nextIdx = STAGES.indexOf(targetStage);
  const finalStage = cur && curIdx > nextIdx ? cur.stage : targetStage;
  const finalRunId = cur?.run_id ?? runId;
  db.prepare(
    "INSERT INTO business_receipt (outbox_id, business_key, stage, run_id, detail_json, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(outbox_id) DO UPDATE SET stage = excluded.stage, run_id = excluded.run_id, detail_json = excluded.detail_json, updated_at = excluded.updated_at",
  ).run(outboxId, bKey, finalStage, finalRunId, JSON.stringify(detail ?? null), now);
}

export default workflow(
  workflowName,
  {
    version: 1,
    payload: Schema.Struct({
      inboxDbPath: Schema.String,
      outboxId: Schema.String,
      deliveryId: Schema.String,
      businessKey: Schema.optional(Schema.String),
      intentKind: Schema.optional(Schema.String),
      stateDir: Schema.optional(Schema.String),
    }),
    returns: Schema.Unknown,
  },
  Effect.fn(function* (payload: {
    inboxDbPath: string; outboxId: string; deliveryId: string;
    businessKey?: string; intentKind?: string; stateDir?: string;
  }) {
    if (title) yield* title(`ASEF intake ${payload.outboxId.slice(0, 18)}`);

    // Step 1：只凭持久化引用读回 outbox 与 inbox_event（绝不信任外部直接塞入的业务正文）
    const loaded = yield* step(
      "load_persisted_event",
      { returns: Schema.Unknown },
      Effect.sync(() => {
        const db: SqlDb = new DatabaseSync(payload.inboxDbPath);
        try {
          ensureSchema(db);
          const ob = db.prepare("SELECT outbox_id, payload_json, status, run_id FROM outbox WHERE outbox_id = ?").get(payload.outboxId) as Record<string, unknown> | undefined;
          if (!ob) return { ok: false, code: "OUTBOX_NOT_FOUND", outboxId: payload.outboxId, deliveryId: payload.deliveryId };
          const ref = JSON.parse(String(ob.payload_json)) as Record<string, unknown>;
          if (String(ref.deliveryId ?? "") !== payload.deliveryId || String(ref.outboxId ?? ob.outbox_id) !== payload.outboxId) {
            return { ok: false, code: "EVENT_REF_MISMATCH", outboxId: payload.outboxId, deliveryId: payload.deliveryId };
          }
          const ev = db.prepare("SELECT id, source_instance, delivery_id, project_id, object_id, payload_json, state, revision, operation FROM inbox_event WHERE source_instance = ? AND delivery_id = ?").get(String(ref.sourceInstance), payload.deliveryId) as Record<string, unknown> | undefined;
          if (!ev) return { ok: false, code: "INBOX_EVENT_NOT_FOUND", outboxId: payload.outboxId, deliveryId: payload.deliveryId };
          return {
            ok: true,
            outboxId: String(ob.outbox_id),
            deliveryId: String(ev.delivery_id),
            inboxEventId: Number(ev.id),
            sourceInstance: String(ev.source_instance),
            projectId: String(ev.project_id),
            objectId: String(ev.object_id),
            revision: String(ev.revision || ref.revision || "1"),
            operation: String(ev.operation || ref.operation || "UPSERT"),
            businessKey: String(ref.businessKey || JSON.stringify([ev.project_id, ev.source_instance, ev.object_id])),
            intentKind: String(ref.intentKind || "NEW_VERSION"),
            envelope: JSON.parse(String(ev.payload_json)) as unknown,
            outboxRunId: ob.run_id ? String(ob.run_id) : null,
            outboxStatus: String(ob.status),
          };
        } finally {
          db.close();
        }
      }),
    );

    if (!loaded.ok) {
      return { ok: false, code: loaded.code, outboxId: payload.outboxId, deliveryId: payload.deliveryId };
    }

    // Step 2：活动任务映射与业务消费回执（BEGIN IMMEDIATE 原子认领/追加，杜绝并发双开）
    const resolved = yield* step(
      "resolve_business_owner",
      { returns: Schema.Unknown },
      Effect.sync(() => {
        const db: SqlDb = new DatabaseSync(payload.inboxDbPath);
        try {
          ensureSchema(db);
          db.exec("BEGIN IMMEDIATE");
          try {
            const now = new Date().toISOString();
            const bKey = loaded.businessKey;
            const defaultTaskId = "task-" + sha256Hex(bKey).slice(0, 16);
            const active = db.prepare("SELECT * FROM active_task WHERE business_key = ?").get(bKey) as Record<string, unknown> | undefined;
            let action = "";
            let taskId = active ? String(active.task_id) : defaultTaskId;
            let stage = "BUSINESS_CONSUMED";
            let dispatchedNewWork = false;
            let consumptionKind = "";

            const srcRef = db.prepare("SELECT current_revision FROM task_source_ref WHERE task_id = ? AND source_instance = ? AND object_id = ?")
              .get(taskId, loaded.sourceInstance, loaded.objectId) as { current_revision: string } | undefined;

            if (loaded.intentKind === "SUPPLEMENT") {
              if (!active) {
                db.prepare("INSERT OR IGNORE INTO active_task (business_key, task_id, project_id, current_revision, run_ids_json, state, updated_at) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)")
                  .run(bKey, defaultTaskId, loaded.projectId, loaded.revision, JSON.stringify(loaded.outboxRunId ? [loaded.outboxRunId] : []), now);
                db.prepare("INSERT OR IGNORE INTO task_source_ref (task_id, source_instance, object_id, current_revision, updated_at) VALUES (?, ?, ?, ?, ?)")
                  .run(taskId, loaded.sourceInstance, loaded.objectId, loaded.revision, now);
              }
              const ins = db.prepare("INSERT OR IGNORE INTO task_evidence (task_id, outbox_id, delivery_id, inbox_event_id, created_at) VALUES (?, ?, ?, ?, ?)")
                .run(taskId, loaded.outboxId, loaded.deliveryId, loaded.inboxEventId, now);
              const added = Number(ins.changes ?? 0) > 0;
              consumptionKind = added ? "SUPPLEMENT_APPENDED" : "SUPPLEMENT_DUPLICATE_IGNORED";
              action = consumptionKind;
              advanceReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", loaded.outboxRunId, { consumptionKind, taskId, evidenceAdded: added });
            } else if (loaded.intentKind === "WITHDRAW" || loaded.operation === "DELETE") {
              // 撤回该来源：标记该来源撤回；若仍有其他未撤回来源支持该任务，任务仍保留来源记录，仅撤回对应源贡献
              if (active) {
                db.prepare("UPDATE task_source_ref SET current_revision = ?, updated_at = ? WHERE task_id = ? AND source_instance = ? AND object_id = ?")
                  .run(loaded.revision, now, taskId, loaded.sourceInstance, loaded.objectId);
                // 若任务主状态非明确全撤回，记录来源撤回事实到 task_evidence 供主流程核对
                db.prepare("INSERT OR IGNORE INTO task_evidence (task_id, outbox_id, delivery_id, inbox_event_id, created_at) VALUES (?, ?, ?, ?, ?)")
                  .run(taskId, loaded.outboxId, loaded.deliveryId, loaded.inboxEventId, now);
              }
              consumptionKind = "SOURCE_WITHDRAWAL_RECORDED";
              action = consumptionKind;
              advanceReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", loaded.outboxRunId, { consumptionKind, taskId: active ? taskId : null, sourceInstance: loaded.sourceInstance });
            } else if (active && srcRef && compareRev(loaded.revision, String(srcRef.current_revision)) > 0 && String(active.state) !== "SOURCE_WITHDRAWN") {
              // 同一来源对象版本前进 = 真实需求变更：撤销旧写许可并转待人决策
              const curRev = String(srcRef.current_revision);
              db.prepare("INSERT OR IGNORE INTO permit_revocations (business_key, from_revision, to_revision, revoked_at, reason) VALUES (?, ?, ?, ?, ?)")
                .run(bKey, curRev, loaded.revision, now, "SPEC_REVISION_CHANGED_REVOKE_OLD_WRITE_PERMITS");
              db.prepare("UPDATE task_source_ref SET current_revision = ?, updated_at = ? WHERE task_id = ? AND source_instance = ? AND object_id = ?")
                .run(loaded.revision, now, taskId, loaded.sourceInstance, loaded.objectId);
              db.prepare("UPDATE active_task SET current_revision = ?, state = 'AWAITING_DECISION', updated_at = ? WHERE business_key = ?")
                .run(loaded.revision, now, bKey);
              consumptionKind = "CHANGE_RECORDED_AWAITING_DECISION";
              action = consumptionKind;
              stage = "AWAITING_DECISION";
              advanceReceipt(db, loaded.outboxId, bKey, "AWAITING_DECISION", loaded.outboxRunId, { consumptionKind, taskId, fromRevision: curRev, toRevision: loaded.revision });
            } else if (active && !srcRef) {
              // 新来源渠道加入已有业务键任务（群聊、目录、Issue 同一需求）：链接到同一任务并追加来源证据，不重复派工！
              db.prepare("INSERT INTO task_source_ref (task_id, source_instance, object_id, current_revision, updated_at) VALUES (?, ?, ?, ?, ?)")
                .run(taskId, loaded.sourceInstance, loaded.objectId, loaded.revision, now);
              db.prepare("INSERT OR IGNORE INTO task_evidence (task_id, outbox_id, delivery_id, inbox_event_id, created_at) VALUES (?, ?, ?, ?, ?)")
                .run(taskId, loaded.outboxId, loaded.deliveryId, loaded.inboxEventId, now);
              consumptionKind = "ADDITIONAL_SOURCE_LINKED_TO_TASK";
              action = consumptionKind;
              advanceReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", loaded.outboxRunId, { consumptionKind, taskId, sourceInstance: loaded.sourceInstance });
            } else if (active) {
              consumptionKind = "ALREADY_TRACKED_ON_TASK";
              action = consumptionKind;
              advanceReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", loaded.outboxRunId, { consumptionKind, taskId });
            } else {
              // 新业务键：原子 INSERT 认领一次，并登记首个来源对象修订
              const runIds = loaded.outboxRunId ? [loaded.outboxRunId] : [];
              db.prepare("INSERT INTO active_task (business_key, task_id, project_id, current_revision, run_ids_json, state, updated_at) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)")
                .run(bKey, defaultTaskId, loaded.projectId, loaded.revision, JSON.stringify(runIds), now);
              db.prepare("INSERT INTO task_source_ref (task_id, source_instance, object_id, current_revision, updated_at) VALUES (?, ?, ?, ?, ?)")
                .run(taskId, loaded.sourceInstance, loaded.objectId, loaded.revision, now);
              consumptionKind = "NEW_TASK_CLAIMED";
              action = consumptionKind;
              dispatchedNewWork = true;
              advanceReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", loaded.outboxRunId, { consumptionKind, taskId: defaultTaskId });
            }

            db.exec("COMMIT");
            return { action, taskId, consumptionKind, stage, dispatchedNewWork };
          } catch (e) {
            try { db.exec("ROLLBACK"); } catch { /* ignore */ }
            throw e;
          }
        } finally {
          db.close();
        }
      }),
    );

    // 可选：投影可读任务状态文件（供 R4 主流程与控制台持久读取；SQLite 仍为权威）
    if (payload.stateDir) {
      yield* step(
        "project_task_state",
        { returns: Schema.Boolean },
        Effect.sync(() => {
          const dir = nodePath.join(payload.stateDir!, "tasks");
          nodeFs.mkdirSync(dir, { recursive: true });
          const fp = nodePath.join(dir, resolved.taskId + ".json");
          let sources: unknown[] = [];
          if (nodeFs.existsSync(fp)) {
            try { sources = (JSON.parse(nodeFs.readFileSync(fp, "utf8")).sources ?? []) as unknown[]; } catch { sources = []; }
          }
          const refEntry = { businessKey: loaded.businessKey, deliveryId: loaded.deliveryId, outboxId: loaded.outboxId, objectId: loaded.objectId, sourceInstance: loaded.sourceInstance };
          if (!sources.some((s) => (s as { businessKey?: string }).businessKey === refEntry.businessKey)) sources.push(refEntry);
          const projection = {
            taskId: resolved.taskId, businessKey: loaded.businessKey, projectId: loaded.projectId,
            state: resolved.action === "CHANGE_RECORDED_AWAITING_DECISION" ? "AWAITING_DECISION" : "ACTIVE",
            currentRevision: loaded.revision, action: resolved.action, sources, updatedAt: new Date().toISOString(),
          };
          const tmp = `${fp}.${process.pid}.tmp`;
          nodeFs.writeFileSync(tmp, JSON.stringify(projection, null, 2), "utf8");
          nodeFs.renameSync(tmp, fp);
          return true;
        }),
      );
    }

    return {
      ok: true,
      outboxId: loaded.outboxId,
      deliveryId: loaded.deliveryId,
      inboxEventId: loaded.inboxEventId,
      businessKey: loaded.businessKey,
      intentKind: loaded.intentKind,
      action: resolved.action,
      taskId: resolved.taskId,
      businessConsumed: true,
      dispatchedNewWork: resolved.dispatchedNewWork,
      stage: resolved.stage,
    };
  }),
);
