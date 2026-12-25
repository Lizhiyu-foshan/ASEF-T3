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
}

export interface ReceiveBatchInput {
  sourceInstance: string;
  cursorValue: string;
  items: InboxItemInput[];
}

export interface ReceiveBatchResult {
  accepted: number;
  duplicate: number;
  quarantined: number;
  cursorSaved: string;
  outboxCreated: number;
}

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

  for (const item of batch.items) {
    if (
      !item ||
      !isNonBlankString(item.deliveryId) ||
      !isNonBlankString(item.projectId) ||
      !isNonBlankString(item.objectId) ||
      !isNonBlankString(item.revision) ||
      (item.operation !== "UPSERT" && item.operation !== "DELETE")
    ) {
      throw invalidBatch("Invalid inbox batch item");
    }
  }
}

function revisionAtLeast(incoming: string, existing: string): boolean {
  const incomingNumber = Number(incoming);
  const existingNumber = Number(existing);
  const bothNumeric =
    incoming.trim().length > 0 &&
    existing.trim().length > 0 &&
    Number.isFinite(incomingNumber) &&
    Number.isFinite(existingNumber);
  return bothNumeric ? incomingNumber >= existingNumber : incoming >= existing;
}

function rowCount(row: unknown): number {
  return Number((row as { count: number | bigint }).count);
}

export function openInboxDb(dbPath: string): InboxDb {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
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
  `);

  const selectEvent = db.prepare(
    "SELECT delivery_id, payload_digest, payload_json, state FROM inbox_event WHERE source_instance = ? AND delivery_id = ?",
  );
  const insertEvent = db.prepare(
    "INSERT INTO inbox_event (source_instance, delivery_id, project_id, object_id, payload_json, payload_digest, received_at, state) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACCEPTED')",
  );
  const insertQuarantine = db.prepare(
    "INSERT INTO inbox_quarantine (source_instance, delivery_id, reason, incoming_digest, created_at) VALUES (?, ?, 'DELIVERY_KEY_CONFLICT', ?, ?)",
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
              insertQuarantine.run(
                batch.sourceInstance,
                item.deliveryId,
                payloadDigest,
                now,
              );
              quarantined += 1;
            }
            continue;
          }

          insertEvent.run(
            batch.sourceInstance,
            item.deliveryId,
            item.projectId,
            item.objectId,
            payloadJson,
            payloadDigest,
            now,
          );

          const existingObject = selectObject.get(
            item.projectId,
            batch.sourceInstance,
            item.objectId,
          ) as ObjectRow | undefined;
          if (!existingObject) {
            insertObject.run(
              item.projectId,
              batch.sourceInstance,
              item.objectId,
              item.revision,
              item.operation,
              payloadJson,
              now,
            );
          } else if (revisionAtLeast(item.revision, existingObject.revision)) {
            updateObject.run(
              item.revision,
              item.operation,
              payloadJson,
              now,
              item.projectId,
              batch.sourceInstance,
              item.objectId,
            );
          }

          const intentKey =
            "notify:" + sha256Digest(batch.sourceInstance + "\0" + item.deliveryId);
          const outboxPayload = canonicalJson({
            sourceInstance: batch.sourceInstance,
            deliveryId: item.deliveryId,
            objectId: item.objectId,
            revision: item.revision,
            operation: item.operation,
            payload: item.payload,
          });
          const inserted = insertOutbox.run(
            intentKey,
            intentKey,
            outboxPayload,
            now,
            now,
          );
          if (Number(inserted.changes) > 0) {
            outboxCreated += 1;
          }
          accepted += 1;
        }

        upsertCursor.run(batch.sourceInstance, batch.cursorValue, new Date().toISOString());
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
      deliverOutbox.run(runId, new Date().toISOString(), outboxId);
    },

    markOutboxAttempt(outboxId) {
      attemptOutbox.run(new Date().toISOString(), outboxId);
    },

    countOutbox(status) {
      return rowCount(
        status === undefined ? countAllOutbox.get() : countOutboxByStatus.get(status),
      );
    },

    close() {
      db.close();
    },
  };
}
