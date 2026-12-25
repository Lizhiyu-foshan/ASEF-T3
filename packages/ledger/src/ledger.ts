import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// vite/vitest cannot resolve newer node: builtins like node:sqlite; load via createRequire.
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = InstanceType<typeof DatabaseSync>;

export interface Ownership {
  task_id: string;
  revision: number;
  run_id: string;
  epoch: number;
  since_utc: string;
}

export interface Attempt {
  attempt_id: string;
  task_id: string;
  revision: number;
  epoch: number;
  state: string;
  started_utc: string;
  ended_utc: string | null;
}

export interface HandoffRecord {
  bundle_id: string;
  from_attempt: string;
  to_attempt: string;
  prepared_utc: string;
  consumed_utc: string | null;
}

export interface CommitHandoffTransferInput {
  bundleId: string;
  receiverRunId: string;
  newAttemptId: string;
  consumedUtc: string;
}

export type CommitHandoffTransferResult =
  | { ok: true; newEpoch: number }
  | { ok: false; code: string };

export interface EvidenceEvent {
  id: number;
  sequence: number;
  type: string;
  actor: string;
  payload: string;
  occurred_utc: string;
  previous_hash: string;
  event_hash: string;
}

export interface AppendEvidenceResult {
  event_id: number;
  sequence: number;
  previous_hash: string;
  event_hash: string;
}

export interface TimeEntry {
  task_id: string;
  category: string;
  grade: string;
  minutes: number;
  started_utc: string;
  ended_utc: string;
  evidence_ref?: string;
}

export interface AssetPin {
  asset_id: string;
  baseline: string;
  hash: string;
}

export interface LedgerDb {
  acquireOwnership(taskId: string, revision: number, runId: string, epoch: number, sinceUtc: string): void;
  releaseOwnership(taskId: string, runId: string): void;
  getOwnership(taskId: string): Ownership | null;
  registerAsset(asset: AssetPin & { predecessor_asset_id?: string }, actor: string, at: string): void;
  withdrawAsset(assetId: string, actor: string, at: string): void;
  startAttempt(attemptId: string, taskId: string, revision: number, epoch: number, startedUtc: string, assets?: readonly AssetPin[]): void;
  finishAttempt(attemptId: string, endState: "SUCCEEDED" | "FAILED" | "CANCELLED", endedUtc: string): void;
  getAttempt(attemptId: string): Attempt | null;
  prepareHandoff(bundleId: string, fromAttempt: string, toAttempt: string, preparedUtc: string): void;
  consumeHandoff(bundleId: string, consumedUtc: string): void;
  commitHandoffTransfer(input: CommitHandoffTransferInput): CommitHandoffTransferResult;
  getHandoff(bundleId: string): HandoffRecord | null;
  appendEvidence(
    streamId: string,
    type: string,
    actor: string,
    payload: unknown,
    occurredUtc: string,
    expectedSequence?: number,
  ): AppendEvidenceResult;
  getEvidence(streamId: string): EvidenceEvent[];
  registerDelivery(deliveryId: string, payloadHash: string, firstSeenUtc: string): { created: boolean };
  recordTime(entry: TimeEntry): void;
  timeTotalsByCategory(taskId?: string): Record<string, number>;
  acquireDeployLock(project: string, environment: string, runId: string, sinceUtc: string): void;
  releaseDeployLock(project: string, environment: string, runId: string): void;
  close(): void;
}

function ledgerError(code: string, message: string): Error {
  const err = new Error(message);
  (err as Error & { code: string }).code = code;
  return err;
}

function isSqliteConstraint(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    typeof (err as { code?: unknown }).code === "string" &&
    (err as { code: string }).code.startsWith("ERR_SQLITE")
  );
}

function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback errors if the transaction was already aborted.
    }
    throw err;
  }
}

// Recursively sort object keys (lexicographic) so JSON.stringify emits no whitespace
// and deterministic key order at every nesting level.
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      out[key] = canonicalize(source[key]);
    }
    return out;
  }
  return value;
}

function computeEventHash(fields: {
  actor: string;
  occurred_utc: string;
  payload: unknown;
  previous_hash: string;
  sequence: number;
  stream_id: string;
  type: string;
}): string {
  // Keys are already listed in lexicographic order; canonicalize sorts nested payload keys.
  const canonical = JSON.stringify(canonicalize(fields));
  return "sha256:" + createHash("sha256").update(canonical, "utf8").digest("hex");
}

function loadSchema(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return readFileSync(path.join(here, "schema.sql"), "utf8");
}

export function openLedger(dbPath: string, options?: { strictOwnership?: boolean }): LedgerDb {
  const strictOwnership = options?.strictOwnership === true;
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(loadSchema());

  const selectOwnership = db.prepare(
    "SELECT task_id, revision, run_id, epoch, since_utc FROM task_owner WHERE task_id = ?",
  );
  const insertOwnership = db.prepare(
    "INSERT INTO task_owner (task_id, revision, run_id, epoch, since_utc) VALUES (?, ?, ?, ?, ?)",
  );
  const updateOwnership = db.prepare(
    "UPDATE task_owner SET revision = ?, epoch = ?, since_utc = ? WHERE task_id = ? AND run_id = ?",
  );
  const transferOwnership = db.prepare(
    "UPDATE task_owner SET run_id = ?, epoch = ?, since_utc = ? WHERE task_id = ? AND run_id = ?",
  );
  const deleteOwnership = db.prepare("DELETE FROM task_owner WHERE task_id = ? AND run_id = ?");

  const selectAttempt = db.prepare(
    "SELECT attempt_id, task_id, revision, epoch, state, started_utc, ended_utc FROM attempt WHERE attempt_id = ?",
  );
  const selectActiveAttempt = db.prepare(
    "SELECT attempt_id FROM attempt WHERE task_id = ? AND state = 'ACTIVE'",
  );
  const insertAttempt = db.prepare(
    "INSERT INTO attempt (attempt_id, task_id, revision, epoch, state, started_utc, ended_utc) VALUES (?, ?, ?, ?, 'ACTIVE', ?, NULL)",
  );
  const finishAttemptStmt = db.prepare(
    "UPDATE attempt SET state = ?, ended_utc = ? WHERE attempt_id = ?",
  );

  const insertHandoff = db.prepare(
    "INSERT INTO handoff (bundle_id, from_attempt, to_attempt, prepared_utc, consumed_utc) VALUES (?, ?, ?, ?, NULL)",
  );
  const selectHandoff = db.prepare(
    "SELECT bundle_id, from_attempt, to_attempt, prepared_utc, consumed_utc FROM handoff WHERE bundle_id = ?",
  );
  const consumeHandoffStmt = db.prepare(
    "UPDATE handoff SET consumed_utc = ? WHERE bundle_id = ? AND consumed_utc IS NULL",
  );

  const selectLastEvidence = db.prepare(
    "SELECT sequence, event_hash FROM evidence WHERE stream_id = ? ORDER BY sequence DESC LIMIT 1",
  );
  const insertEvidence = db.prepare(
    "INSERT INTO evidence (stream_id, sequence, type, actor, payload, occurred_utc, previous_hash, event_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const selectEvidence = db.prepare(
    "SELECT id, sequence, type, actor, payload, occurred_utc, previous_hash, event_hash FROM evidence WHERE stream_id = ? ORDER BY sequence ASC",
  );

  const selectDelivery = db.prepare(
    "SELECT payload_hash FROM delivery_dedup WHERE delivery_id = ?",
  );
  const insertDelivery = db.prepare(
    "INSERT INTO delivery_dedup (delivery_id, payload_hash, first_seen_utc) VALUES (?, ?, ?)",
  );

  const insertTime = db.prepare(
    "INSERT INTO time_ledger (task_id, category, grade, minutes, started_utc, ended_utc, evidence_ref) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const sumTimeAll = db.prepare(
    "SELECT category, SUM(minutes) AS total FROM time_ledger GROUP BY category",
  );
  const sumTimeByTask = db.prepare(
    "SELECT category, SUM(minutes) AS total FROM time_ledger WHERE task_id = ? GROUP BY category",
  );

  const selectDeployLock = db.prepare(
    "SELECT run_id FROM deployment_lock WHERE project = ? AND environment = ?",
  );
  const insertDeployLock = db.prepare(
    "INSERT INTO deployment_lock (project, environment, run_id, since_utc) VALUES (?, ?, ?, ?)",
  );
  const deleteDeployLock = db.prepare(
    "DELETE FROM deployment_lock WHERE project = ? AND environment = ? AND run_id = ?",
  );

  // Called only inside BEGIN IMMEDIATE. The expected sequence makes competing
  // answers, withdrawals and uses conditional on the same evidence snapshot.
  function append(streamId: string, type: string, actor: string, payload: unknown,
                  occurredUtc: string, expectedSequence?: number): AppendEvidenceResult {
    const last = selectLastEvidence.get(streamId) as { sequence: number; event_hash: string } | undefined;
    const sequence = last ? last.sequence + 1 : 0;
    if (expectedSequence !== undefined && expectedSequence !== sequence) {
      throw ledgerError("EVIDENCE_CONFLICT", "EVIDENCE_CONFLICT: stream changed");
    }
    const previousHash = last ? last.event_hash : "genesis";
    const canonicalPayload = canonicalize(payload ?? null);
    const eventHash = computeEventHash({
      actor, occurred_utc: occurredUtc, payload: canonicalPayload, previous_hash: previousHash,
      sequence, stream_id: streamId, type,
    });
    const result = insertEvidence.run(streamId, sequence, type, actor, JSON.stringify(canonicalPayload),
      occurredUtc, previousHash, eventHash);
    return { event_id: Number(result.lastInsertRowid), sequence, previous_hash: previousHash, event_hash: eventHash };
  }

  function activeAsset(id: string): AssetPin {
    const events = selectEvidence.all("asset:" + id) as unknown as EvidenceEvent[];
    if (events[0]?.type !== "REGISTERED") throw ledgerError("ASSET_UNKNOWN", "ASSET_UNKNOWN");
    if (events.length !== 1) throw ledgerError("ASSET_WITHDRAWN", "ASSET_WITHDRAWN");
    return JSON.parse(events[0].payload) as AssetPin;
  }

  return {
    acquireOwnership(taskId, revision, runId, epoch, sinceUtc) {
      runInTransaction(db, () => {
        const existing = selectOwnership.get(taskId) as Ownership | undefined;
        if (!existing) {
          insertOwnership.run(taskId, revision, runId, epoch, sinceUtc);
          return;
        }
        if (existing.run_id !== runId) {
          throw ledgerError(
            "OWNERSHIP_CONFLICT",
            `Task ${taskId} is owned by run ${existing.run_id}, not ${runId}`,
          );
        }
        if (revision !== existing.revision) {
          throw ledgerError(
            "REVISION_MISMATCH",
            `Revision ${revision} does not match stored revision ${existing.revision} for task ${taskId}`,
          );
        }
        if (epoch < existing.epoch) {
          throw ledgerError(
            "EPOCH_MISMATCH",
            `Epoch ${epoch} is lower than stored epoch ${existing.epoch} for task ${taskId}`,
          );
        }
        updateOwnership.run(revision, epoch, sinceUtc, taskId, runId);
      });
    },

    releaseOwnership(taskId, runId) {
      runInTransaction(db, () => {
        deleteOwnership.run(taskId, runId);
      });
    },

    getOwnership(taskId) {
      const row = selectOwnership.get(taskId) as Ownership | undefined;
      return row ? { ...row } : null;
    },

    registerAsset(asset, actor, at) {
      runInTransaction(db, () => {
        const { asset_id, predecessor_asset_id, baseline, hash } = asset;
        if (!asset_id.trim() || !baseline.trim() || !/^sha256:[a-f0-9]{64}$/.test(hash)) {
          throw ledgerError("ASSET_INVALID", "ASSET_INVALID");
        }
        const stream = "asset:" + asset_id;
        if (selectLastEvidence.get(stream)) throw ledgerError("ASSET_EXISTS", "ASSET_EXISTS");
        if (predecessor_asset_id !== undefined) activeAsset(predecessor_asset_id);
        append(stream, "REGISTERED", actor, { asset_id, predecessor_asset_id, baseline, hash }, at, 0);
      });
    },

    withdrawAsset(assetId, actor, at) {
      runInTransaction(db, () => {
        activeAsset(assetId);
        append("asset:" + assetId, "WITHDRAWN", actor, { asset_id: assetId }, at, 1);
      });
    },

    startAttempt(attemptId, taskId, revision, epoch, startedUtc, assets = []) {
      runInTransaction(db, () => {
        const ownership = selectOwnership.get(taskId) as Ownership | undefined;
        if (!ownership) {
          if (strictOwnership) {
            throw ledgerError(
              "OWNERSHIP_REQUIRED",
              `OWNERSHIP_REQUIRED: task ${taskId} has no ownership record`,
            );
          }
        } else {
          if (epoch !== ownership.epoch) {
            throw ledgerError(
              "EPOCH_MISMATCH",
              `EPOCH_MISMATCH: attempt epoch ${epoch} does not match ownership epoch ${ownership.epoch} for task ${taskId}`,
            );
          }
          if (revision !== ownership.revision) {
            throw ledgerError(
              "REVISION_MISMATCH",
              `REVISION_MISMATCH: attempt revision ${revision} does not match ownership revision ${ownership.revision} for task ${taskId}`,
            );
          }
        }
        const active = selectActiveAttempt.get(taskId);
        if (active) {
          throw ledgerError("ATTEMPT_ACTIVE_EXISTS", `Task ${taskId} already has an ACTIVE attempt`);
        }
        if (assets.length) {
          const pins = assets.map(({ asset_id, baseline, hash }) => {
            const registered = activeAsset(asset_id);
            if (registered.baseline !== baseline || registered.hash !== hash) {
              throw ledgerError("ASSET_MISMATCH", "ASSET_MISMATCH");
            }
            return { asset_id, baseline, hash };
          });
          append("attempt-assets:" + attemptId, "PINNED", "ledger", pins, startedUtc, 0);
        }
        try {
          insertAttempt.run(attemptId, taskId, revision, epoch, startedUtc);
        } catch (err) {
          if (isSqliteConstraint(err) && selectActiveAttempt.get(taskId)) {
            throw ledgerError("ATTEMPT_ACTIVE_EXISTS", `Task ${taskId} already has an ACTIVE attempt`);
          }
          throw err;
        }
      });
    },

    finishAttempt(attemptId, endState, endedUtc) {
      runInTransaction(db, () => {
        finishAttemptStmt.run(endState, endedUtc, attemptId);
      });
    },

    getAttempt(attemptId) {
      const row = selectAttempt.get(attemptId) as Attempt | undefined;
      return row ? { ...row } : null;
    },

    prepareHandoff(bundleId, fromAttempt, toAttempt, preparedUtc) {
      runInTransaction(db, () => {
        insertHandoff.run(bundleId, fromAttempt, toAttempt, preparedUtc);
      });
    },

    consumeHandoff(bundleId, consumedUtc) {
      runInTransaction(db, () => {
        const result = consumeHandoffStmt.run(consumedUtc, bundleId);
        if (Number(result.changes) === 0) {
          throw ledgerError("HANDOFF_ALREADY_CONSUMED", `Handoff ${bundleId} is already consumed or missing`);
        }
      });
    },

    commitHandoffTransfer({ bundleId, receiverRunId, newAttemptId, consumedUtc }) {
      try {
        return runInTransaction<CommitHandoffTransferResult>(db, () => {
          const handoff = selectHandoff.get(bundleId) as HandoffRecord | undefined;
          if (!handoff || handoff.consumed_utc !== null) {
            return { ok: false, code: "HANDOFF_ALREADY_CONSUMED" };
          }

          const fromAttempt = selectAttempt.get(handoff.from_attempt) as Attempt | undefined;
          if (!fromAttempt) {
            return { ok: false, code: "ATTEMPT_UNKNOWN" };
          }
          if (
            fromAttempt.state !== "SUCCEEDED" &&
            fromAttempt.state !== "FAILED" &&
            fromAttempt.state !== "CANCELLED"
          ) {
            return { ok: false, code: "FROM_ATTEMPT_NOT_FINISHED" };
          }

          const ownership = selectOwnership.get(fromAttempt.task_id) as Ownership | undefined;
          if (!ownership) {
            return { ok: false, code: "OWNERSHIP_REQUIRED" };
          }

          const oldRunId = ownership.run_id;
          const oldEpoch = ownership.epoch;
          const newEpoch = oldEpoch + 1;
          transferOwnership.run(receiverRunId, newEpoch, consumedUtc, fromAttempt.task_id, oldRunId);
          insertAttempt.run(newAttemptId, fromAttempt.task_id, ownership.revision, newEpoch, consumedUtc);

          const consumed = consumeHandoffStmt.run(consumedUtc, bundleId);
          if (Number(consumed.changes) === 0) {
            throw ledgerError("HANDOFF_ALREADY_CONSUMED", `Handoff ${bundleId} is already consumed or missing`);
          }

          const streamId = "handoff:" + bundleId;
          append(streamId, "HANDOFF_CONSUMED", "ledger", {
            bundle_id: bundleId,
            from: fromAttempt.attempt_id,
            to: newAttemptId,
            newEpoch,
          }, consumedUtc);
          append(streamId, "OWNERSHIP_TRANSFERRED", "ledger", {
            bundle_id: bundleId,
            task_id: fromAttempt.task_id,
            from_run: oldRunId,
            to_run: receiverRunId,
            old_epoch: oldEpoch,
            new_epoch: newEpoch,
          }, consumedUtc);
          return { ok: true, newEpoch };
        });
      } catch (err) {
        if (
          typeof err === "object" &&
          err !== null &&
          (err as { code?: unknown }).code === "HANDOFF_ALREADY_CONSUMED"
        ) {
          return { ok: false, code: "HANDOFF_ALREADY_CONSUMED" };
        }
        throw err;
      }
    },

    getHandoff(bundleId) {
      const row = selectHandoff.get(bundleId) as HandoffRecord | undefined;
      return row ? { ...row } : null;
    },

    appendEvidence(streamId, type, actor, payload, occurredUtc, expectedSequence) {
      if (/^(asset|attempt-assets):/.test(streamId)) throw ledgerError("RESERVED_STREAM", streamId);
      return runInTransaction(db, () => append(streamId, type, actor, payload, occurredUtc, expectedSequence));
    },

    getEvidence(streamId) {
      const rows = selectEvidence.all(streamId) as unknown as EvidenceEvent[];
      return rows.map((row) => ({ ...row }));
    },

    registerDelivery(deliveryId, payloadHash, firstSeenUtc) {
      return runInTransaction(db, () => {
        const existing = selectDelivery.get(deliveryId) as { payload_hash: string } | undefined;
        if (existing) {
          if (existing.payload_hash !== payloadHash) {
            throw ledgerError(
              "DELIVERY_CONFLICT",
              `Delivery ${deliveryId} already registered with a different payload hash`,
            );
          }
          return { created: false };
        }
        insertDelivery.run(deliveryId, payloadHash, firstSeenUtc);
        return { created: true };
      });
    },

    recordTime(entry) {
      runInTransaction(db, () => {
        insertTime.run(
          entry.task_id,
          entry.category,
          entry.grade,
          entry.minutes,
          entry.started_utc,
          entry.ended_utc,
          entry.evidence_ref ?? null,
        );
      });
    },

    timeTotalsByCategory(taskId) {
      const rows = (taskId === undefined ? sumTimeAll.all() : sumTimeByTask.all(taskId)) as Array<{
        category: string;
        total: number;
      }>;
      const totals: Record<string, number> = {};
      for (const row of rows) {
        totals[row.category] = Number(row.total);
      }
      return totals;
    },

    acquireDeployLock(project, environment, runId, sinceUtc) {
      runInTransaction(db, () => {
        const existing = selectDeployLock.get(project, environment) as { run_id: string } | undefined;
        if (!existing) {
          insertDeployLock.run(project, environment, runId, sinceUtc);
          return;
        }
        if (existing.run_id !== runId) {
          throw ledgerError(
            "DEPLOYMENT_LOCK_HELD",
            `Deployment lock for ${project}/${environment} is held by run ${existing.run_id}`,
          );
        }
      });
    },

    releaseDeployLock(project, environment, runId) {
      runInTransaction(db, () => {
        deleteDeployLock.run(project, environment, runId);
      });
    },

    close() {
      db.close();
    },
  };
}
