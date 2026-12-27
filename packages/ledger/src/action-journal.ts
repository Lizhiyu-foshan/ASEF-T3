// 动作/触发来源/发起者/授权/回执操作日志（DEV-033 / R2-G09；追加历史留痕，空回执不算完成）。
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = InstanceType<typeof DatabaseSync>;

export interface ActionIntentInput {
  actionId: string;
  tsUtc: string;
  triggerSource: string;
  initiator: string;
  actorKind: string; // human | agent | daemon | script
  action: string;
  authorizationRef: string;
  objectRef: string;
  idempotencyKey: string;
  detail?: unknown;
}

export interface ActionReceiptInput {
  status: string; // CONFIRMED | FAILED | UNKNOWN
  receiptRef: string;
  tsUtc: string;
  receiptJson?: unknown;
}

export interface ActionEntry {
  actionId: string;
  tsUtc: string;
  triggerSource: string;
  initiator: string;
  actorKind: string;
  action: string;
  authorizationRef: string;
  objectRef: string;
  idempotencyKey: string;
  status: string;
  receiptRef: string;
  detail: unknown;
  receiptJson: unknown;
  updatedAt: string;
}

export function openActionJournal(dbPath: string) {
  if (dbPath !== ":memory:") mkdirSync(path.dirname(dbPath), { recursive: true });
  const db: DatabaseSync = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS action_journal (
      action_id TEXT PRIMARY KEY,
      ts_utc TEXT NOT NULL,
      trigger_source TEXT NOT NULL,
      initiator TEXT NOT NULL,
      actor_kind TEXT NOT NULL,
      action TEXT NOT NULL,
      authorization_ref TEXT NOT NULL,
      object_ref TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      status TEXT NOT NULL,
      receipt_ref TEXT NOT NULL,
      detail_json TEXT,
      receipt_json TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS action_journal_history (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      action_id TEXT NOT NULL,
      event_kind TEXT NOT NULL,
      ts_utc TEXT NOT NULL,
      status TEXT NOT NULL,
      receipt_ref TEXT NOT NULL,
      payload_json TEXT
    );
  `);

  const sel = db.prepare("SELECT * FROM action_journal WHERE action_id = ?");
  const mapRow = (r: Record<string, unknown>): ActionEntry => ({
    actionId: String(r.action_id), tsUtc: String(r.ts_utc), triggerSource: String(r.trigger_source),
    initiator: String(r.initiator), actorKind: String(r.actor_kind), action: String(r.action),
    authorizationRef: String(r.authorization_ref), objectRef: String(r.object_ref),
    idempotencyKey: String(r.idempotency_key), status: String(r.status), receiptRef: String(r.receipt_ref),
    detail: r.detail_json ? JSON.parse(String(r.detail_json)) : null,
    receiptJson: r.receipt_json ? JSON.parse(String(r.receipt_json)) : null,
    updatedAt: String(r.updated_at),
  });
  const appendHistory = (actionId: string, kind: string, tsUtc: string, status: string, receiptRef: string, payload: unknown) => {
    db.prepare("INSERT INTO action_journal_history (action_id, event_kind, ts_utc, status, receipt_ref, payload_json) VALUES (?, ?, ?, ?, ?, ?)")
      .run(actionId, kind, tsUtc, status, receiptRef, JSON.stringify(payload ?? null));
  };

  return {
    recordIntent(entry: ActionIntentInput): void {
      db.exec("BEGIN IMMEDIATE");
      try {
        const existing = sel.get(entry.actionId) as Record<string, unknown> | undefined;
        const now = entry.tsUtc || new Date().toISOString();
        if (!existing) {
          db.prepare("INSERT INTO action_journal (action_id, ts_utc, trigger_source, initiator, actor_kind, action, authorization_ref, object_ref, idempotency_key, status, receipt_ref, detail_json, receipt_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'INTENT', '', ?, NULL, ?)")
            .run(entry.actionId, now, entry.triggerSource, entry.initiator, entry.actorKind, entry.action, entry.authorizationRef, entry.objectRef, entry.idempotencyKey, JSON.stringify(entry.detail ?? null), now);
          appendHistory(entry.actionId, "INTENT", now, "INTENT", "", entry);
        }
        // 已存在的 actionId（重启补投同 intentKey）不重置既有状态/回执；仅追加重入审计历史
        else {
          appendHistory(entry.actionId, "REINTENT_OBSERVED", now, String(existing.status), String(existing.receipt_ref), { note: "duplicate intent observed for same actionId; state preserved" });
        }
        db.exec("COMMIT");
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },

    recordReceipt(actionId: string, receipt: ActionReceiptInput): void {
      const row = sel.get(actionId) as Record<string, unknown> | undefined;
      if (!row) throw new Error("ACTION_NOT_FOUND: " + actionId);
      const now = receipt.tsUtc || new Date().toISOString();
      // CONFIRMED 但空回执一律降级保持 PENDING（绝不允许空回执把未决操作标成已完成）
      const effectiveStatus = receipt.status === "CONFIRMED" && (!receipt.receiptRef || receipt.receiptRef.trim() === "")
        ? "PENDING" : receipt.status;
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("UPDATE action_journal SET status = ?, receipt_ref = ?, receipt_json = COALESCE(?, receipt_json), updated_at = ? WHERE action_id = ?")
          .run(effectiveStatus, receipt.receiptRef ?? "", receipt.receiptJson === undefined ? null : JSON.stringify(receipt.receiptJson), now, actionId);
        appendHistory(actionId, "RECEIPT", now, effectiveStatus, receipt.receiptRef ?? "", receipt);
        db.exec("COMMIT");
      } catch (e) { db.exec("ROLLBACK"); throw e; }
    },

    addAuthorizationRef(actionId: string, authorizationRef: string): void {
      const row = sel.get(actionId) as Record<string, unknown> | undefined;
      if (!row) throw new Error("ACTION_NOT_FOUND: " + actionId);
      const now = new Date().toISOString();
      db.prepare("UPDATE action_journal SET authorization_ref = ?, updated_at = ? WHERE action_id = ?").run(authorizationRef, now, actionId);
      appendHistory(actionId, "AUTH_REF", now, String(row.status), String(row.receipt_ref), { authorizationRef });
    },

    listEntries(): ActionEntry[] {
      const rows = db.prepare("SELECT * FROM action_journal ORDER BY ts_utc ASC, action_id ASC").all() as Array<Record<string, unknown>>;
      return rows.map(mapRow);
    },

    listUnresolved(): ActionEntry[] {
      return (this as { listEntries(): ActionEntry[] }).listEntries().filter((e) => isEntryUnresolved(e));
    },

    getHistory(actionId: string) {
      return db.prepare("SELECT * FROM action_journal_history WHERE action_id = ? ORDER BY seq ASC").all(actionId);
    },

    close(): void { db.close(); },
  };
}

export function isEntryUnresolved(e: Partial<ActionEntry>): boolean {
  if (!e.authorizationRef || String(e.authorizationRef).trim() === "") return true;
  if (e.status === "CONFIRMED") return !e.receiptRef || String(e.receiptRef).trim() === "";
  if (e.status === "FAILED") return true; // FAILED 未关闭/未给出解决记录前都算未决；恢复后应以 CONFIRMED+回执关闭
  return true; // INTENT / PENDING / UNKNOWN 等一切非 CONFIRMED 都未完结
}

export interface UnresolvedEvalInput {
  journal: ActionEntry[];
  unacknowledgedOutbox?: Array<{ outboxId: string }>;
  t3OpenQuestions?: unknown[];
}

export function evaluateUnresolvedOperations(input: UnresolvedEvalInput) {
  const unack = input.unacknowledgedOutbox ?? [];
  const questions = input.t3OpenQuestions ?? [];
  const unresolvedEntries = (input.journal ?? []).filter((e) => isEntryUnresolved(e));
  const humanDecisions = (input.journal ?? [])
    .filter((e) => e.actorKind === "human" && /DECISION/.test(e.action))
    .map((e) => ({
      actionId: e.actionId,
      decisionKind: e.action,
      authorizationRef: e.authorizationRef,
      choice: (e.receiptJson as Record<string, unknown> | null)?.choice ?? (e.detail as Record<string, unknown> | null)?.choice ?? null,
      receiptRef: e.receiptRef,
      tsUtc: e.tsUtc,
      status: e.status,
    }));
  const scriptOrManualActions = (input.journal ?? [])
    .filter((e) => e.actorKind === "script" || e.triggerSource === "manual-cli")
    .map((e) => ({ actionId: e.actionId, triggerSource: e.triggerSource, initiator: e.initiator, action: e.action, authorizationRef: e.authorizationRef, receiptRef: e.receiptRef, status: e.status }));

  const pass = unresolvedEntries.length === 0 && unack.length === 0 && questions.length === 0;
  return {
    pass,
    unresolvedCount: unresolvedEntries.length + unack.length + questions.length,
    unresolvedEntries: unresolvedEntries.map((e) => ({ actionId: e.actionId, action: e.action, status: e.status, hasReceipt: Boolean(e.receiptRef), hasAuthorization: Boolean(e.authorizationRef) })),
    unacknowledgedOutbox: unack,
    t3OpenQuestionsCount: questions.length,
    humanDecisions,
    scriptOrManualActions,
  };
}
