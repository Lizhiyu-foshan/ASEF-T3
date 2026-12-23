import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

// vite/vitest cannot resolve newer node: builtins like node:sqlite; load via createRequire.
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = InstanceType<typeof DatabaseSync>;

export type EffectStatus =
  | "INTENT"
  | "OUTBOX_CONFIRMED"
  | "EXECUTED"
  | "RECEIPT_UNKNOWN"
  | "FAILED"
  | "FROZEN_H4";

export interface RecordIntentInput {
  opKey: string;
  action: string;
  target: string;
  paramsDigest: string;
  authorizationRef: string;
}

export interface EffectState {
  state: EffectStatus;
  effectId?: string;
  receiptRef?: string;
  attempts: number;
}

export interface OutboxEntry {
  effectId: string;
  opKey: string;
  action: string;
  target: string;
  paramsDigest: string;
  authorizationRef: string;
  status: "pending";
}

export type ReconcileProbe =
  | { kind: "RESULT_EXISTS"; receiptRef: string }
  | { kind: "RESULT_ABSENT" }
  | { kind: "UNKNOWABLE"; reason: string };

export interface StoreFailure {
  ok: false;
  code: string;
  state?: EffectStatus;
  error?: string;
}

export type RecordIntentResult =
  | { ok: true; effectId: string; state: "INTENT"; attempts: number }
  | StoreFailure;

export type DispatchResult =
  | { ok: true; effectId: string; state: "EXECUTED"; receiptRef: string }
  | StoreFailure;

export type ReconcileResult =
  | {
      ok: true;
      effectId: string;
      state: "EXECUTED" | "FAILED" | "FROZEN_H4";
      receiptRef?: string;
      attempts: number;
    }
  | StoreFailure;

export interface EffectStore {
  recordIntent(input: RecordIntentInput): RecordIntentResult;
  confirmOutbox(effectId: string): { ok: true; effectId: string; state: EffectStatus } | StoreFailure;
  pendingOutbox(): OutboxEntry[];
  dispatch(
    effectId: string,
    exec: (action: string, target: string, paramsDigest: string) => { receiptRef: string },
  ): DispatchResult;
  dispatchUnrecorded(
    effectId: string,
    exec: () => string,
  ): { ok: true; effectId: string; state: "RECEIPT_UNKNOWN"; externalRef: string } | StoreFailure;
  reconcile(opKey: string, probe: ReconcileProbe): ReconcileResult;
  effectState(opKey: string): EffectState | null;
  close(): void;
}

interface JoinedRow {
  effect_id: string;
  op_key: string;
  action: string;
  target: string;
  params_digest: string;
  authorization_ref: string;
  state: EffectStatus;
  receipt_ref: string | null;
  attempts: number;
  outbox_status: "pending" | "confirmed";
  outbox_action: string;
  outbox_target: string;
  outbox_params_digest: string;
  outbox_authorization_ref: string;
}

type Claim =
  | { ok: true; row: JoinedRow }
  | (StoreFailure & { receiptRef?: string });

function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Preserve the original failure if SQLite already rolled back.
    }
    throw error;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function retryOrdinal(opKey: string): number {
  const match = /\/retry-(\d+)$/.exec(opKey);
  if (match === null) return 0;
  const attempts = Number(match[1]);
  if (!Number.isSafeInteger(attempts) || attempts < 1) {
    throw new TypeError(`Invalid retry ordinal in opKey: ${opKey}`);
  }
  return attempts;
}

const schema = `
CREATE TABLE IF NOT EXISTS effects (
  effect_id TEXT PRIMARY KEY,
  op_key TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  params_digest TEXT NOT NULL,
  authorization_ref TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN (
    'INTENT', 'OUTBOX_CONFIRMED', 'EXECUTED',
    'RECEIPT_UNKNOWN', 'FAILED', 'FROZEN_H4'
  )),
  receipt_ref TEXT,
  attempts INTEGER NOT NULL CHECK (attempts >= 0),
  frozen_reason TEXT,
  created_utc TEXT NOT NULL,
  updated_utc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox (
  effect_id TEXT PRIMARY KEY REFERENCES effects(effect_id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed')),
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  params_digest TEXT NOT NULL,
  authorization_ref TEXT NOT NULL,
  created_utc TEXT NOT NULL,
  confirmed_utc TEXT
);
CREATE INDEX IF NOT EXISTS outbox_pending_idx ON outbox(status, created_utc);
`;

const joinedFields = `
  e.effect_id, e.op_key, e.action, e.target, e.params_digest,
  e.authorization_ref, e.state, e.receipt_ref, e.attempts,
  o.status AS outbox_status,
  o.action AS outbox_action, o.target AS outbox_target,
  o.params_digest AS outbox_params_digest,
  o.authorization_ref AS outbox_authorization_ref
`;

function rowByEffectId(db: DatabaseSync, effectId: string): JoinedRow | undefined {
  return db.prepare(`SELECT ${joinedFields} FROM effects e
    JOIN outbox o ON o.effect_id = e.effect_id
    WHERE e.effect_id = ?`).get(effectId) as JoinedRow | undefined;
}

function rowByOpKey(db: DatabaseSync, opKey: string): JoinedRow | undefined {
  return db.prepare(`SELECT ${joinedFields} FROM effects e
    JOIN outbox o ON o.effect_id = e.effect_id
    WHERE e.op_key = ?`).get(opKey) as JoinedRow | undefined;
}

function snapshot(row: JoinedRow): EffectState {
  return {
    state: row.state,
    effectId: row.effect_id,
    attempts: row.attempts,
    ...(row.receipt_ref === null ? {} : { receiptRef: row.receipt_ref }),
  };
}

function validateIntent(input: RecordIntentInput): void {
  const fields: Array<keyof RecordIntentInput> = [
    "opKey",
    "action",
    "target",
    "paramsDigest",
    "authorizationRef",
  ];
  for (const field of fields) {
    if (input[field].trim().length === 0) {
      throw new TypeError(`${field} must not be empty`);
    }
  }
}

export function openEffectStore(path: string): EffectStore {
  let closed = false;

  // Scoped connections keep crash boundaries real and release Windows file locks
  // whenever the store is idle. Transactions never span an external executor.
  function withDb<T>(fn: (db: DatabaseSync) => T): T {
    if (closed) throw new Error("EffectStore is closed");
    const db = new DatabaseSync(path);
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec("PRAGMA foreign_keys = ON;");
    try {
      return fn(db);
    } finally {
      db.close();
    }
  }

  const initialDb = new DatabaseSync(path);
  try {
    initialDb.exec("PRAGMA journal_mode = WAL;");
    initialDb.exec("PRAGMA busy_timeout = 5000;");
    initialDb.exec("PRAGMA foreign_keys = ON;");
    initialDb.exec(schema);
  } finally {
    initialDb.close();
  }

  function claimForDispatch(effectId: string): Claim {
    return withDb((db) => runInTransaction(db, (): Claim => {
      const row = rowByEffectId(db, effectId);
      if (!row) return { ok: false, code: "EFFECT_NOT_FOUND" };
      if (row.state === "FROZEN_H4") {
        return { ok: false, code: "EFFECT_FROZEN", state: row.state };
      }
      if (row.state === "EXECUTED") {
        return {
          ok: false,
          code: "ALREADY_EXECUTED",
          state: row.state,
          ...(row.receipt_ref === null ? {} : { receiptRef: row.receipt_ref }),
        };
      }
      if (row.state === "RECEIPT_UNKNOWN") {
        return { ok: false, code: "RECEIPT_UNKNOWN", state: row.state };
      }
      if (row.outbox_status !== "confirmed" || row.state === "INTENT") {
        return { ok: false, code: "OUTBOX_NOT_CONFIRMED", state: row.state };
      }
      if (row.state !== "OUTBOX_CONFIRMED") {
        return { ok: false, code: "INVALID_STATE", state: row.state };
      }
      if (
        row.action !== row.outbox_action ||
        row.target !== row.outbox_target ||
        row.params_digest !== row.outbox_params_digest ||
        row.authorization_ref !== row.outbox_authorization_ref
      ) {
        return { ok: false, code: "DISPATCH_MISMATCH", state: row.state };
      }
      db.prepare(`UPDATE effects SET state = 'RECEIPT_UNKNOWN', updated_utc = ?
        WHERE effect_id = ? AND state = 'OUTBOX_CONFIRMED'`)
        .run(new Date().toISOString(), effectId);
      return { ok: true, row };
    }));
  }

  return {
    recordIntent(input) {
      validateIntent(input);
      const attempts = retryOrdinal(input.opKey);
      return withDb((db) => runInTransaction(db, () => {
        if (rowByOpKey(db, input.opKey)) {
          return { ok: false as const, code: "DUPLICATE_OP_KEY" };
        }
        if (attempts > 0) {
          const suffix = `/retry-${attempts}`;
          const root = input.opKey.slice(0, -suffix.length);
          const parentKey = attempts === 1 ? root : `${root}/retry-${attempts - 1}`;
          const parent = rowByOpKey(db, parentKey);
          if (!parent) {
            return { ok: false as const, code: "RETRY_PARENT_NOT_FOUND" };
          }
          if (parent.state !== "FAILED") {
            return {
              ok: false as const,
              code: "RETRY_NOT_ALLOWED",
              state: parent.state,
            };
          }
          if (parent.attempts + 1 !== attempts) {
            return { ok: false as const, code: "INVALID_RETRY_SEQUENCE" };
          }
          if (
            parent.action !== input.action ||
            parent.target !== input.target ||
            parent.params_digest !== input.paramsDigest ||
            parent.authorization_ref !== input.authorizationRef
          ) {
            return { ok: false as const, code: "RETRY_MISMATCH" };
          }
        }
        const effectId = `effect_${randomUUID()}`;
        const now = new Date().toISOString();
        db.prepare(`INSERT INTO effects (
          effect_id, op_key, action, target, params_digest, authorization_ref,
          state, receipt_ref, attempts, frozen_reason, created_utc, updated_utc
        ) VALUES (?, ?, ?, ?, ?, ?, 'INTENT', NULL, ?, NULL, ?, ?)`).run(
          effectId,
          input.opKey,
          input.action,
          input.target,
          input.paramsDigest,
          input.authorizationRef,
          attempts,
          now,
          now,
        );
        db.prepare(`INSERT INTO outbox (
          effect_id, status, action, target, params_digest, authorization_ref,
          created_utc, confirmed_utc
        ) VALUES (?, 'pending', ?, ?, ?, ?, ?, NULL)`).run(
          effectId,
          input.action,
          input.target,
          input.paramsDigest,
          input.authorizationRef,
          now,
        );
        return { ok: true as const, effectId, state: "INTENT" as const, attempts };
      }));
    },

    confirmOutbox(effectId) {
      return withDb((db) => runInTransaction(db, () => {
        const row = rowByEffectId(db, effectId);
        if (!row) return { ok: false as const, code: "EFFECT_NOT_FOUND" };
        if (row.state === "FROZEN_H4") {
          return { ok: false as const, code: "EFFECT_FROZEN", state: row.state };
        }
        if (row.state === "OUTBOX_CONFIRMED" && row.outbox_status === "confirmed") {
          return { ok: true as const, effectId, state: row.state };
        }
        if (row.state !== "INTENT") {
          return { ok: false as const, code: "INVALID_STATE", state: row.state };
        }
        if (row.outbox_status !== "pending") {
          return { ok: false as const, code: "INVALID_OUTBOX_STATE", state: row.state };
        }
        const now = new Date().toISOString();
        db.prepare(`UPDATE outbox SET status = 'confirmed', confirmed_utc = ?
          WHERE effect_id = ? AND status = 'pending'`).run(now, effectId);
        db.prepare(`UPDATE effects SET state = 'OUTBOX_CONFIRMED', updated_utc = ?
          WHERE effect_id = ? AND state = 'INTENT'`).run(now, effectId);
        return {
          ok: true as const,
          effectId,
          state: "OUTBOX_CONFIRMED" as const,
        };
      }));
    },

    pendingOutbox() {
      return withDb((db) => {
        const rows = db.prepare(`SELECT ${joinedFields} FROM effects e
          JOIN outbox o ON o.effect_id = e.effect_id
          WHERE o.status = 'pending' ORDER BY o.rowid ASC`).all() as unknown as JoinedRow[];
        return rows.map((row) => ({
          effectId: row.effect_id,
          opKey: row.op_key,
          action: row.outbox_action,
          target: row.outbox_target,
          paramsDigest: row.outbox_params_digest,
          authorizationRef: row.outbox_authorization_ref,
          status: "pending" as const,
        }));
      });
    },

    effectState(opKey) {
      return withDb((db) => {
        const row = rowByOpKey(db, opKey);
        return row ? snapshot(row) : null;
      });
    },

    dispatch(effectId, exec) {
      const claimed = claimForDispatch(effectId);
      if (!claimed.ok) {
        if (claimed.code === "ALREADY_EXECUTED" && claimed.receiptRef !== undefined) {
          return {
            ok: true,
            effectId,
            state: "EXECUTED",
            receiptRef: claimed.receiptRef,
          };
        }
        return claimed;
      }

      let receiptRef: string;
      try {
        const receipt = exec(
          claimed.row.action,
          claimed.row.target,
          claimed.row.params_digest,
        );
        if (typeof receipt.receiptRef !== "string" || receipt.receiptRef.length === 0) {
          throw new TypeError("Executor returned an empty receiptRef");
        }
        receiptRef = receipt.receiptRef;
      } catch (error) {
        return {
          ok: false,
          code: "RECEIPT_UNKNOWN",
          state: "RECEIPT_UNKNOWN",
          error: errorMessage(error),
        };
      }

      try {
        withDb((db) => runInTransaction(db, () => {
          const updated = db.prepare(`UPDATE effects
            SET state = 'EXECUTED', receipt_ref = ?, frozen_reason = NULL, updated_utc = ?
            WHERE effect_id = ? AND state = 'RECEIPT_UNKNOWN'`)
            .run(receiptRef, new Date().toISOString(), effectId);
          if (updated.changes !== 1) {
            throw new Error("Effect state changed before the receipt was committed");
          }
        }));
      } catch (error) {
        return {
          ok: false,
          code: "RECEIPT_NOT_COMMITTED",
          error: errorMessage(error),
        };
      }
      return { ok: true, effectId, state: "EXECUTED", receiptRef };
    },

    dispatchUnrecorded(effectId, exec) {
      const claimed = claimForDispatch(effectId);
      if (!claimed.ok) return claimed;
      try {
        const externalRef = exec();
        return {
          ok: true,
          effectId,
          state: "RECEIPT_UNKNOWN",
          externalRef,
        };
      } catch (error) {
        return {
          ok: false,
          code: "RECEIPT_UNKNOWN",
          state: "RECEIPT_UNKNOWN",
          error: errorMessage(error),
        };
      }
    },

    reconcile(opKey, probe) {
      if (probe.kind === "RESULT_EXISTS" && probe.receiptRef.length === 0) {
        return {
          ok: false,
          code: "INVALID_RECEIPT",
          error: "receiptRef must not be empty",
        };
      }
      return withDb((db) => runInTransaction(db, () => {
        const row = rowByOpKey(db, opKey);
        if (!row) return { ok: false as const, code: "EFFECT_NOT_FOUND" };
        if (row.state === "FROZEN_H4") {
          return { ok: false as const, code: "EFFECT_FROZEN", state: row.state };
        }
        if (row.state !== "RECEIPT_UNKNOWN") {
          return { ok: false as const, code: "INVALID_STATE", state: row.state };
        }

        if (probe.kind === "RESULT_EXISTS") {
          db.prepare(`UPDATE effects
            SET state = 'EXECUTED', receipt_ref = ?, frozen_reason = NULL, updated_utc = ?
            WHERE effect_id = ? AND state = 'RECEIPT_UNKNOWN'`)
            .run(probe.receiptRef, new Date().toISOString(), row.effect_id);
          return {
            ok: true as const,
            effectId: row.effect_id,
            state: "EXECUTED" as const,
            receiptRef: probe.receiptRef,
            attempts: row.attempts,
          };
        }

        if (probe.kind === "RESULT_ABSENT") {
          db.prepare(`UPDATE effects
            SET state = 'FAILED', receipt_ref = NULL, frozen_reason = NULL, updated_utc = ?
            WHERE effect_id = ?`).run(new Date().toISOString(), row.effect_id);
          return {
            ok: true as const,
            effectId: row.effect_id,
            state: "FAILED" as const,
            attempts: row.attempts,
          };
        }

        db.prepare(`UPDATE effects
          SET state = 'FROZEN_H4', frozen_reason = ?, updated_utc = ?
          WHERE effect_id = ?`).run(
            probe.reason,
            new Date().toISOString(),
            row.effect_id,
          );
        return {
          ok: true as const,
          effectId: row.effect_id,
          state: "FROZEN_H4" as const,
          attempts: row.attempts,
        };
      }));
    },

    close() {
      closed = true;
    },
  };
}
