import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

// vite/vitest cannot resolve newer node: builtins like node:sqlite; load via createRequire.
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = InstanceType<typeof DatabaseSync>;

export interface InboxItemInput {
  deliveryId: string;
  projectId: string;
  objectId: string;
  revision: string;
  operation: "UPSERT" | "DELETE";
  occurredAt: string;
  payload: unknown;
  /** 显式业务唯一键（缺省按 project+sourceInstance+objectId 隔离，避免跨源描述差异误判冲突）。 */
  businessKey?: string;
  /** 补证：追加证据到既有业务对象，不改变当前需求修订、不触发新需求开发。 */
  supplement?: boolean;
}

export interface ReceiveBatchInput {
  sourceInstance: string;
  cursorValue: string;
  items: InboxItemInput[];
  /** 与收件同事务落 SQLite listener_kv 的监听器游标键值快照（提交后才允许刷文件游标）。 */
  cursorKv?: Record<string, unknown>;
  /** runner 专用回调（receiveBatch 自身不调用，由 runDaemonLoop 在 COMMIT 后/回滚后调用）。 */
  commitCursor?: () => void;
  rollbackCursor?: () => void;
}

export interface ReceiveBatchResult {
  accepted: number;
  duplicate: number;
  quarantined: number;
  cursorSaved: string;
  outboxCreated: number;
}

export interface InboxEventRowInfo {
  id: number;
  sourceInstance: string;
  deliveryId: string;
  projectId: string;
  objectId: string;
  revision: string;
  operation: string;
  state: string;
  businessKey: string;
  payload: unknown;
  receivedAt: string;
}

export interface OutboxRowInfo {
  outboxId: string;
  intentKey: string;
  status: string;
  runId: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  payload: Record<string, unknown>;
}

export interface ActiveTaskRow {
  businessKey: string;
  taskId: string;
  projectId: string;
  currentRevision: string;
  runIds: string[];
  state: string;
  updatedAt: string;
}

export interface BusinessReceiptRow {
  outboxId: string;
  businessKey: string;
  stage: string;
  runId: string | null;
  detail: unknown;
  updatedAt: string;
}

export const BUSINESS_STAGES = ["QUEUED", "DISPATCHED", "BUSINESS_CONSUMED", "AWAITING_DECISION", "DELIVERED", "ACCEPTED"] as const;

export interface InboxDb {
  receiveBatch(batch: ReceiveBatchInput): ReceiveBatchResult;
  getCursor(sourceInstance: string): string | null;
  getEventByDelivery(
    sourceInstance: string,
    deliveryId: string,
  ): { deliveryId: string; payloadDigest: string; payload: unknown; state: string } | null;
  getObject(
    projectId: string,
    sourceInstance: string,
    objectId: string,
  ): { revision: string; operation: string; payload: unknown } | null;
  getQuarantineCount(): number;
  listPendingOutbox(): Array<{ outboxId: string; intentKey: string; payload: unknown }>;
  markOutboxDelivered(outboxId: string, runId: string): void;
  markOutboxAttempt(outboxId: string): void;
  countOutbox(status?: string): number;
  listInboxEvents(filter?: { projectId?: string; objectId?: string; businessKey?: string; limit?: number }): InboxEventRowInfo[];
  listOutboxRows(filter?: { status?: string }): OutboxRowInfo[];
  listListenerKv(): Record<string, unknown>;
  getListenerKv(key: string): unknown;
  upsertActiveTask(input: { businessKey: string; taskId: string; projectId: string; currentRevision: string; runIds?: string[]; state: string }): void;
  getActiveTaskByBusinessKey(businessKey: string): ActiveTaskRow | null;
  linkBusinessKeyToTask(businessKey: string, taskId: string): void;
  getActiveTaskByTaskId(taskId: string): ActiveTaskRow | null;
  markBusinessStage(outboxId: string, stage: string, detail?: { runId?: string } & Record<string, unknown>): void;
  listBusinessReceipts(filter?: { businessKey?: string; outboxId?: string }): BusinessReceiptRow[];
  getDurableSummary(): {
    inboxEvents: number; outboxTotal: number; outboxPending: number; outboxSent: number;
    outboxByStatus: Record<string, number>; businessStages: Record<string, number>; activeTasks: number;
  };
  close(): void;
}

interface InboxEventRow {
  delivery_id: string;
  payload_digest: string;
  payload_json: string;
  state: string;
}

interface ObjectRow {
  revision: string;
  operation: string;
  payload_json: string;
}

interface OutboxRow {
  outbox_id: string;
  intent_key: string;
  payload_json: string;
}

function normalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => {
      const normalized = normalizeJson(entry);
      return normalized === undefined ? null : normalized;
    });
  }

  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const result = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(source).sort()) {
      const normalized = normalizeJson(source[key]);
      if (normalized !== undefined) {
        result[key] = normalized;
      }
    }
    return result;
  }

  if (typeof value === "number" && !Number.isFinite(value)) {
    return null;
  }
  if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") {
    return undefined;
  }
  return value;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeJson(value)) ?? "null";
}

function sha256Digest(value: string): string {
  return "sha256:" + createHash("sha256").update(value, "utf8").digest("hex");
}

function invalidBatch(message: string): Error {
  const error = new Error(message);
  (error as NodeJS.ErrnoException).code = "INVALID_BATCH";
  return error;
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validateBatch(batch: ReceiveBatchInput): void {
  if (
    !batch ||
    !isNonBlankString(batch.sourceInstance) ||
    !isNonBlankString(batch.cursorValue) ||
    !Array.isArray(batch.items)
  ) {
    throw invalidBatch("Invalid inbox batch");
  }
  if (batch.cursorKv !== undefined && (typeof batch.cursorKv !== "object" || batch.cursorKv === null || Array.isArray(batch.cursorKv))) {
    throw invalidBatch("cursorKv must be an object");
  }

  for (const item of batch.items) {
    if (
      !item ||
      !isNonBlankString(item.deliveryId) ||
      !isNonBlankString(item.projectId) ||
      !isNonBlankString(item.objectId) ||
      !isNonBlankString(item.revision) ||
      (item.operation !== "UPSERT" && item.operation !== "DELETE")
      || (item.businessKey !== undefined && !isNonBlankString(item.businessKey))
      || (item.supplement !== undefined && typeof item.supplement !== "boolean")
    ) {
      throw invalidBatch("Invalid inbox batch item");
    }
  }
}

/** Numeric/segment-aware revision comparison (same semantics as intake compareRevisions). */
export function compareRevisionStrings(a: string, b: string): number {
  if (a === b) return 0;
  const numA = Number(a);
  const numB = Number(b);
  if (a.trim() !== "" && b.trim() !== "" && Number.isFinite(numA) && Number.isFinite(numB)) {
    return numA < numB ? -1 : numA > numB ? 1 : 0;
  }
  const partsA = a.split(/([0-9]+)/).filter(Boolean);
  const partsB = b.split(/([0-9]+)/).filter(Boolean);
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const pa = partsA[i];
    const pb = partsB[i];
    if (pa === undefined) return -1;
    if (pb === undefined) return 1;
    if (pa === pb) continue;
    const bothNumeric = /^\d+$/.test(pa) && /^\d+$/.test(pb);
    if (bothNumeric) return Number(pa) < Number(pb) ? -1 : 1;
    return pa < pb ? -1 : 1;
  }
  return a < b ? -1 : 1;
}

function rowCount(row: unknown): number {
  return Number((row as { count: number | bigint }).count);
}

export function openInboxDb(dbPath: string): InboxDb {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const absDbPath = dbPath === ":memory:" ? ":memory:" : path.resolve(dbPath);
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS inbox_event (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_instance TEXT NOT NULL,
      delivery_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      object_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      payload_digest TEXT NOT NULL,
      received_at TEXT NOT NULL,
      state TEXT NOT NULL,
      UNIQUE(source_instance, delivery_id)
    );
    CREATE TABLE IF NOT EXISTS inbox_quarantine (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_instance TEXT,
      delivery_id TEXT,
      reason TEXT NOT NULL,
      incoming_digest TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS object_current (
      project_id TEXT NOT NULL,
      source_instance TEXT NOT NULL,
      object_id TEXT NOT NULL,
      revision TEXT NOT NULL,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(project_id, source_instance, object_id)
    );
    CREATE TABLE IF NOT EXISTS cursor (
      source_instance TEXT PRIMARY KEY,
      cursor_value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS outbox (
      outbox_id TEXT PRIMARY KEY,
      intent_key TEXT NOT NULL UNIQUE,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL,
      run_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS business_revision (
      business_key TEXT NOT NULL,
      revision TEXT NOT NULL,
      payload_digest TEXT NOT NULL,
      operation TEXT NOT NULL,
      state TEXT NOT NULL,
      first_delivery_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (business_key, revision)
    );
    CREATE TABLE IF NOT EXISTS object_revision_seen (
      object_version_key TEXT NOT NULL,
      revision TEXT NOT NULL,
      payload_digest TEXT NOT NULL,
      operation TEXT NOT NULL,
      state TEXT NOT NULL,
      first_delivery_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (object_version_key, revision)
    );
    CREATE TABLE IF NOT EXISTS listener_kv (
      k TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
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
  `);

  // 增量列迁移（兼容已存在的 inbox.db）
  const ensureColumn = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  };
  ensureColumn("inbox_event", "revision", "revision TEXT NOT NULL DEFAULT ''");
  ensureColumn("inbox_event", "operation", "operation TEXT NOT NULL DEFAULT 'UPSERT'");
  ensureColumn("inbox_event", "business_key", "business_key TEXT NOT NULL DEFAULT ''");

  const selectEvent = db.prepare(
    "SELECT delivery_id, payload_digest, payload_json, state FROM inbox_event WHERE source_instance = ? AND delivery_id = ?",
  );
  const insertEvent = db.prepare(
    "INSERT INTO inbox_event (source_instance, delivery_id, project_id, object_id, payload_json, payload_digest, received_at, state, revision, operation, business_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const insertQuarantine = db.prepare(
    "INSERT INTO inbox_quarantine (source_instance, delivery_id, reason, incoming_digest, created_at) VALUES (?, ?, ?, ?, ?)",
  );
  const selectObject = db.prepare(
    "SELECT revision, operation, payload_json FROM object_current WHERE project_id = ? AND source_instance = ? AND object_id = ?",
  );
  const insertObject = db.prepare(
    "INSERT INTO object_current (project_id, source_instance, object_id, revision, operation, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const updateObject = db.prepare(
    "UPDATE object_current SET revision = ?, operation = ?, payload_json = ?, updated_at = ? WHERE project_id = ? AND source_instance = ? AND object_id = ?",
  );
  const insertOutbox = db.prepare(
    "INSERT OR IGNORE INTO outbox (outbox_id, intent_key, payload_json, status, created_at, updated_at) VALUES (?, ?, ?, 'PENDING', ?, ?)",
  );
  const upsertCursor = db.prepare(
    "INSERT INTO cursor (source_instance, cursor_value, updated_at) VALUES (?, ?, ?) ON CONFLICT(source_instance) DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at",
  );
  const selectCursor = db.prepare("SELECT cursor_value FROM cursor WHERE source_instance = ?");
  const countQuarantine = db.prepare("SELECT COUNT(*) AS count FROM inbox_quarantine");
  const listOutbox = db.prepare(
    "SELECT outbox_id, intent_key, payload_json FROM outbox WHERE status = 'PENDING' ORDER BY created_at ASC, outbox_id ASC",
  );
  const deliverOutbox = db.prepare(
    "UPDATE outbox SET status = 'SENT', run_id = ?, updated_at = ? WHERE outbox_id = ?",
  );
  const attemptOutbox = db.prepare(
    "UPDATE outbox SET attempts = attempts + 1, updated_at = ? WHERE outbox_id = ? AND status = 'PENDING'",
  );
  const countAllOutbox = db.prepare("SELECT COUNT(*) AS count FROM outbox");
  const countOutboxByStatus = db.prepare("SELECT COUNT(*) AS count FROM outbox WHERE status = ?");

  // 按来源对象版本键（project, sourceInstance, objectId）记录版本轨迹，避免跨渠道不同措辞的同号本地版本互判冲突
  const selectBizRev = db.prepare("SELECT revision, payload_digest, operation, state FROM object_revision_seen WHERE object_version_key = ? AND revision = ?");
  const insertBizRev = db.prepare("INSERT INTO object_revision_seen (object_version_key, revision, payload_digest, operation, state, first_delivery_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const upsertKv = db.prepare("INSERT INTO listener_kv (k, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at");
  const selectKvAll = db.prepare("SELECT k, value_json FROM listener_kv");
  const selectKvOne = db.prepare("SELECT value_json FROM listener_kv WHERE k = ?");
  const selectBizReceipt = db.prepare("SELECT outbox_id, business_key, stage, run_id, detail_json, updated_at FROM business_receipt WHERE outbox_id = ?");
  const upsertBizReceipt = db.prepare(
    "INSERT INTO business_receipt (outbox_id, business_key, stage, run_id, detail_json, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(outbox_id) DO UPDATE SET stage = excluded.stage, run_id = COALESCE(excluded.run_id, business_receipt.run_id), detail_json = COALESCE(excluded.detail_json, business_receipt.detail_json), updated_at = excluded.updated_at",
  );

  function advanceBusinessReceipt(outboxId: string, businessKey: string, stage: string, runId: string | null, detail: unknown, updatedAt: string): void {
    const cur = selectBizReceipt.get(outboxId) as { stage: string } | undefined;
    if (cur && BUSINESS_STAGES.indexOf(stage as typeof BUSINESS_STAGES[number]) < BUSINESS_STAGES.indexOf(cur.stage as typeof BUSINESS_STAGES[number])) {
      throw new Error(`INVALID_STAGE_TRANSITION: ${cur.stage} -> ${stage}`);
    }
    upsertBizReceipt.run(outboxId, businessKey, stage, runId, detail === undefined || detail === null ? null : canonicalJson(detail), updatedAt);
  }

  return {
    receiveBatch(batch) {
      db.exec("BEGIN IMMEDIATE");
      try {
        validateBatch(batch);
        let accepted = 0;
        let duplicate = 0;
        let quarantined = 0;
        let outboxCreated = 0;

        for (const item of batch.items) {
          const now = new Date().toISOString();
          const payloadJson = canonicalJson(item.payload);
          const payloadDigest = sha256Digest(
            canonicalJson({
              projectId: item.projectId,
              sourceInstance: batch.sourceInstance,
              objectId: item.objectId,
              revision: item.revision,
              operation: item.operation,
              payload: item.payload,
            }),
          );
          const existingEvent = selectEvent.get(batch.sourceInstance, item.deliveryId) as
            | InboxEventRow
            | undefined;

          if (existingEvent) {
            if (existingEvent.payload_digest === payloadDigest) {
              duplicate += 1;
            } else {
              insertQuarantine.run(batch.sourceInstance, item.deliveryId, "DELIVERY_KEY_CONFLICT", payloadDigest, now);
              quarantined += 1;
            }
            continue;
          }

          const payloadObj = item.payload !== null && typeof item.payload === "object" ? (item.payload as Record<string, unknown>) : {};
          const explicitBiz = item.businessKey ?? (typeof payloadObj.business_key === "string" && payloadObj.business_key.trim() ? payloadObj.business_key : undefined);
          const bKey = explicitBiz
            ? JSON.stringify([item.projectId, "biz", explicitBiz])
            : JSON.stringify([item.projectId, batch.sourceInstance, item.objectId]);

          // 补证分支：追加证据，不改变当前需求版本，不发 NEW_VERSION 意图
          if (item.supplement === true) {
            const insEv = insertEvent.run(batch.sourceInstance, item.deliveryId, item.projectId, item.objectId, payloadJson, payloadDigest, now, "SUPPLEMENT", item.revision, item.operation, bKey);
            const intentKey = "notify:" + sha256Digest(canonicalJson(["supplement", bKey, payloadDigest])).slice(7);
            const obPayload = canonicalJson({
              schema_version: "asef.event-ref/v1",
              inboxDbPath: absDbPath,
              outboxId: intentKey,
              inboxEventId: Number(insEv.lastInsertRowid),
              sourceInstance: batch.sourceInstance,
              deliveryId: item.deliveryId,
              projectId: item.projectId,
              objectId: item.objectId,
              revision: item.revision,
              operation: item.operation,
              businessKey: bKey,
              intentKind: "SUPPLEMENT",
            });
            const insOb = insertOutbox.run(intentKey, intentKey, obPayload, now, now);
            if (Number(insOb.changes) > 0) {
              outboxCreated += 1;
              upsertBizReceipt.run(intentKey, bKey, "QUEUED", null, null, now);
            }
            accepted += 1;
            continue;
          }

          const objectVersionKey = JSON.stringify([item.projectId, batch.sourceInstance, item.objectId]);
          const bizRev = selectBizRev.get(objectVersionKey, item.revision) as { payload_digest: string } | undefined;
          const existingObject = selectObject.get(item.projectId, batch.sourceInstance, item.objectId) as ObjectRow | undefined;

          // 1) 同一业务版本已见过（换投递 ID）：只留审计，不建 outbox
          if (bizRev) {
            if (bizRev.payload_digest === payloadDigest) {
              insertEvent.run(batch.sourceInstance, item.deliveryId, item.projectId, item.objectId, payloadJson, payloadDigest, now, "DUPLICATE_REVISION", item.revision, item.operation, bKey);
              duplicate += 1;
            } else {
              insertEvent.run(batch.sourceInstance, item.deliveryId, item.projectId, item.objectId, payloadJson, payloadDigest, now, "CONFLICT_REVISION", item.revision, item.operation, bKey);
              insertQuarantine.run(batch.sourceInstance, item.deliveryId, "REVISION_CONTENT_CONFLICT", payloadDigest, now);
              quarantined += 1;
            }
            continue;
          }

          const cmpCurrent = existingObject ? compareRevisionStrings(item.revision, existingObject.revision) : 1;

          // 2) 迟到旧版本（含迟到撤回旧版）：只入历史可审计，不回退 current，不派新变更任务
          if (cmpCurrent < 0) {
            insertEvent.run(batch.sourceInstance, item.deliveryId, item.projectId, item.objectId, payloadJson, payloadDigest, now, "LATE_REVISION", item.revision, item.operation, bKey);
            insertBizRev.run(objectVersionKey, item.revision, payloadDigest, item.operation, "LATE_REVISION", item.deliveryId, now);
            duplicate += 1;
            continue;
          }

          // 3) 新版本或撤回：更新当前版本并发业务版本幂等 intent（intentKey 不含 deliveryId）
          const isWithdraw = item.operation === "DELETE";
          const state = isWithdraw ? "WITHDRAWN" : "ACCEPTED";
          const intentKind = isWithdraw ? "WITHDRAW" : "NEW_VERSION";
          const intentKey = "notify:" + createHash("sha256").update(canonicalJson(["biz", bKey, batch.sourceInstance, item.objectId, item.revision, intentKind]), "utf8").digest("hex");
          const insEv = insertEvent.run(batch.sourceInstance, item.deliveryId, item.projectId, item.objectId, payloadJson, payloadDigest, now, state, item.revision, item.operation, bKey);
          insertBizRev.run(objectVersionKey, item.revision, payloadDigest, item.operation, state, item.deliveryId, now);

          if (!existingObject) {
            insertObject.run(item.projectId, batch.sourceInstance, item.objectId, item.revision, item.operation, payloadJson, now);
          } else {
            updateObject.run(item.revision, item.operation, payloadJson, now, item.projectId, batch.sourceInstance, item.objectId);
          }

          const obPayload = canonicalJson({
            schema_version: "asef.event-ref/v1",
            inboxDbPath: absDbPath,
            outboxId: intentKey,
            inboxEventId: Number(insEv.lastInsertRowid),
            sourceInstance: batch.sourceInstance,
            deliveryId: item.deliveryId,
            projectId: item.projectId,
            objectId: item.objectId,
            revision: item.revision,
            operation: item.operation,
            businessKey: bKey,
            intentKind,
          });
          const insOb = insertOutbox.run(intentKey, intentKey, obPayload, now, now);
          if (Number(insOb.changes) > 0) {
            outboxCreated += 1;
            upsertBizReceipt.run(intentKey, bKey, "QUEUED", null, null, now);
          }
          accepted += 1;
        }

        upsertCursor.run(batch.sourceInstance, batch.cursorValue, new Date().toISOString());
        if (batch.cursorKv) {
          const t = new Date().toISOString();
          for (const [k, v] of Object.entries(batch.cursorKv)) {
            upsertKv.run(k, canonicalJson(v), t);
          }
        }
        db.exec("COMMIT");
        return {
          accepted,
          duplicate,
          quarantined,
          cursorSaved: batch.cursorValue,
          outboxCreated,
        };
      } catch (error) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Preserve the original failure if the transaction is already closed.
        }
        throw error;
      }
    },

    getCursor(sourceInstance) {
      const row = selectCursor.get(sourceInstance) as { cursor_value: string } | undefined;
      return row?.cursor_value ?? null;
    },

    getEventByDelivery(sourceInstance, deliveryId) {
      const row = selectEvent.get(sourceInstance, deliveryId) as InboxEventRow | undefined;
      if (!row) {
        return null;
      }
      return {
        deliveryId: row.delivery_id,
        payloadDigest: row.payload_digest,
        payload: JSON.parse(row.payload_json) as unknown,
        state: row.state,
      };
    },

    getObject(projectId, sourceInstance, objectId) {
      const row = selectObject.get(projectId, sourceInstance, objectId) as ObjectRow | undefined;
      if (!row) {
        return null;
      }
      return {
        revision: row.revision,
        operation: row.operation,
        payload: JSON.parse(row.payload_json) as unknown,
      };
    },

    getQuarantineCount() {
      return rowCount(countQuarantine.get());
    },

    listPendingOutbox() {
      const rows = listOutbox.all() as unknown as OutboxRow[];
      return rows.map((row) => ({
        outboxId: row.outbox_id,
        intentKey: row.intent_key,
        payload: JSON.parse(row.payload_json) as unknown,
      }));
    },

    markOutboxDelivered(outboxId, runId) {
      db.exec("BEGIN IMMEDIATE");
      try {
        deliverOutbox.run(runId, new Date().toISOString(), outboxId);
        const row = db.prepare("SELECT payload_json FROM outbox WHERE outbox_id = ?").get(outboxId) as { payload_json: string } | undefined;
        const bKey = row ? String((JSON.parse(row.payload_json) as { businessKey?: string }).businessKey ?? "") : "";
        if (row) {
          const cur = selectBizReceipt.get(outboxId) as { stage: string } | undefined;
          if (!cur || BUSINESS_STAGES.indexOf("DISPATCHED") > BUSINESS_STAGES.indexOf(cur.stage as typeof BUSINESS_STAGES[number])) {
            upsertBizReceipt.run(outboxId, bKey, "DISPATCHED", runId, null, new Date().toISOString());
          } else if (cur.stage === "DISPATCHED" || cur.stage === "QUEUED") {
            upsertBizReceipt.run(outboxId, bKey, cur.stage, runId, null, new Date().toISOString());
          }
        }
        db.exec("COMMIT");
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },

    markOutboxAttempt(outboxId) {
      attemptOutbox.run(new Date().toISOString(), outboxId);
    },

    countOutbox(status) {
      return rowCount(
        status === undefined ? countAllOutbox.get() : countOutboxByStatus.get(status),
      );
    },

    listInboxEvents(filter = {}) {
      const clauses: string[] = [];
      const args: unknown[] = [];
      if (filter.projectId) { clauses.push("project_id = ?"); args.push(filter.projectId); }
      if (filter.objectId) { clauses.push("object_id = ?"); args.push(filter.objectId); }
      if (filter.businessKey) { clauses.push("business_key = ?"); args.push(filter.businessKey); }
      const where = clauses.length ? "WHERE " + clauses.join(" AND ") : "";
      const limit = filter.limit && filter.limit > 0 ? `LIMIT ${Math.floor(filter.limit)}` : "";
      const rows = db.prepare(`SELECT * FROM inbox_event ${where} ORDER BY id ASC ${limit}`).all(...(args as never[])) as Array<Record<string, unknown>>;
      return rows.map((r) => {
        const payload = JSON.parse(String(r.payload_json)) as unknown;
        const pObj = payload !== null && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
        return {
          id: Number(r.id),
          sourceInstance: String(r.source_instance),
          deliveryId: String(r.delivery_id),
          projectId: String(r.project_id),
          objectId: String(r.object_id),
          revision: String(r.revision || pObj.source_revision || ""),
          operation: String(r.operation || pObj.operation || "UPSERT"),
          state: String(r.state),
          businessKey: String(r.business_key || JSON.stringify([r.project_id, r.source_instance, r.object_id])),
          payload,
          receivedAt: String(r.received_at),
        };
      });
    },

    listOutboxRows(filter = {}) {
      const rows = (filter.status
        ? db.prepare("SELECT * FROM outbox WHERE status = ? ORDER BY created_at ASC, outbox_id ASC").all(filter.status)
        : db.prepare("SELECT * FROM outbox ORDER BY created_at ASC, outbox_id ASC").all()) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        outboxId: String(r.outbox_id),
        intentKey: String(r.intent_key),
        status: String(r.status),
        runId: r.run_id === null || r.run_id === undefined ? null : String(r.run_id),
        attempts: Number(r.attempts ?? 0),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      }));
    },

    listListenerKv() {
      const rows = selectKvAll.all() as Array<{ k: string; value_json: string }>;
      const out: Record<string, unknown> = {};
      for (const r of rows) out[r.k] = JSON.parse(r.value_json) as unknown;
      return out;
    },

    getListenerKv(key: string) {
      const row = selectKvOne.get(key) as { value_json: string } | undefined;
      return row ? JSON.parse(row.value_json) : undefined;
    },

    upsertActiveTask(input) {
      const now = new Date().toISOString();
      db.prepare(
        "INSERT INTO active_task (business_key, task_id, project_id, current_revision, run_ids_json, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(business_key) DO UPDATE SET task_id = excluded.task_id, project_id = excluded.project_id, current_revision = excluded.current_revision, run_ids_json = excluded.run_ids_json, state = excluded.state, updated_at = excluded.updated_at",
      ).run(input.businessKey, input.taskId, input.projectId, input.currentRevision, JSON.stringify(input.runIds ?? []), input.state, now);
    },

    getActiveTaskByBusinessKey(businessKey: string) {
      const r = db.prepare("SELECT * FROM active_task WHERE business_key = ?").get(businessKey) as Record<string, unknown> | undefined;
      if (!r) return null;
      return { businessKey: String(r.business_key), taskId: String(r.task_id), projectId: String(r.project_id), currentRevision: String(r.current_revision), runIds: JSON.parse(String(r.run_ids_json)) as string[], state: String(r.state), updatedAt: String(r.updated_at) };
    },

    linkBusinessKeyToTask(businessKey: string, taskId: string) {
      const existing = db.prepare("SELECT * FROM active_task WHERE task_id = ? LIMIT 1").get(taskId) as Record<string, unknown> | undefined;
      if (!existing) throw new Error("TASK_NOT_FOUND_FOR_LINK: " + taskId);
      const now = new Date().toISOString();
      db.prepare("INSERT OR REPLACE INTO active_task (business_key, task_id, project_id, current_revision, run_ids_json, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(businessKey, taskId, String(existing.project_id), String(existing.current_revision), String(existing.run_ids_json), String(existing.state), now);
    },

    getActiveTaskByTaskId(taskId: string) {
      const r = db.prepare("SELECT * FROM active_task WHERE task_id = ? LIMIT 1").get(taskId) as Record<string, unknown> | undefined;
      if (!r) return null;
      return { businessKey: String(r.business_key), taskId: String(r.task_id), projectId: String(r.project_id), currentRevision: String(r.current_revision), runIds: JSON.parse(String(r.run_ids_json)) as string[], state: String(r.state), updatedAt: String(r.updated_at) };
    },

    markBusinessStage(outboxId, stage, detail) {
      if (!BUSINESS_STAGES.includes(stage as typeof BUSINESS_STAGES[number])) throw new Error("INVALID_BUSINESS_STAGE: " + stage);
      const row = db.prepare("SELECT payload_json FROM outbox WHERE outbox_id = ?").get(outboxId) as { payload_json: string } | undefined;
      if (!row) throw new Error("OUTBOX_NOT_FOUND_FOR_STAGE: " + outboxId);
      const bKey = String((JSON.parse(row.payload_json) as { businessKey?: string }).businessKey ?? "");
      advanceBusinessReceipt(outboxId, bKey, stage, detail?.runId ?? null, detail ?? null, new Date().toISOString());
    },

    listBusinessReceipts(filter = {}) {
      const rows = (filter.outboxId
        ? db.prepare("SELECT * FROM business_receipt WHERE outbox_id = ?").all(filter.outboxId)
        : filter.businessKey
          ? db.prepare("SELECT * FROM business_receipt WHERE business_key = ? ORDER BY updated_at ASC").all(filter.businessKey)
          : db.prepare("SELECT * FROM business_receipt ORDER BY updated_at ASC").all()) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        outboxId: String(r.outbox_id),
        businessKey: String(r.business_key),
        stage: String(r.stage),
        runId: r.run_id === null || r.run_id === undefined ? null : String(r.run_id),
        detail: r.detail_json ? JSON.parse(String(r.detail_json)) : null,
        updatedAt: String(r.updated_at),
      }));
    },

    getDurableSummary() {
      const outboxByStatus: Record<string, number> = {};
      for (const r of db.prepare("SELECT status, COUNT(*) AS c FROM outbox GROUP BY status").all() as Array<{ status: string; c: number | bigint }>) {
        outboxByStatus[String(r.status)] = Number(r.c);
      }
      const businessStages: Record<string, number> = {};
      for (const s of BUSINESS_STAGES) businessStages[s] = 0;
      for (const r of db.prepare("SELECT stage, COUNT(*) AS c FROM business_receipt GROUP BY stage").all() as Array<{ stage: string; c: number | bigint }>) {
        businessStages[String(r.stage)] = Number(r.c);
      }
      const inboxEvents = rowCount(db.prepare("SELECT COUNT(*) AS count FROM inbox_event").get());
      const activeTasks = rowCount(db.prepare("SELECT COUNT(*) AS count FROM active_task").get());
      const outboxTotal = Object.values(outboxByStatus).reduce((a, b) => a + b, 0);
      return {
        inboxEvents, outboxTotal,
        outboxPending: outboxByStatus["PENDING"] ?? 0,
        outboxSent: outboxByStatus["SENT"] ?? 0,
        outboxByStatus, businessStages, activeTasks,
      };
    },

    close() {
      db.close();
    },
  };
}
