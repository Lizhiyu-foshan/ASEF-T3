// R4 写许可账本与候选许可核验（DEV-033 / R4 / P1-a）：
// 许可与来源业务修订绑定，落 SQLite（与收件/业务状态同库）；换规格版本或撤销时撤销旧许可并更新活动 attempt。
// 候选验收用 result-guard.validateCandidateForAcceptance 判定：旧修订/旧 attempt/已撤许可/撤权后迟到完成一律拒收。
import { validateCandidateForAcceptance } from "../../packages/runtime/src/flow/result-guard.ts";

interface SqlStmt { run(...p: unknown[]): { changes?: number | bigint }; get(...p: unknown[]): unknown; all(...p: unknown[]): unknown[]; }
export interface SqlDbLike { exec(sql: string): void; prepare(sql: string): SqlStmt; }

export function ensurePermitSchema(db: SqlDbLike): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS write_permits (
      permit_id TEXT PRIMARY KEY,
      business_key TEXT NOT NULL,
      task_id TEXT NOT NULL,
      revision TEXT NOT NULL,
      package_hash TEXT NOT NULL,
      contract_hash TEXT NOT NULL,
      active_attempt_id TEXT NOT NULL,
      granted_at_ms INTEGER NOT NULL,
      granted_at TEXT NOT NULL,
      revoked_at_ms INTEGER,
      revoke_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_write_permits_bk ON write_permits(business_key, revoked_at_ms);
    CREATE TABLE IF NOT EXISTS task_active_attempt (
      business_key TEXT PRIMARY KEY,
      active_attempt_id TEXT NOT NULL,
      revision TEXT NOT NULL,
      permit_id TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

export function grantPermit(db: SqlDbLike, input: {
  businessKey: string; taskId: string; permitId: string;
  revision: string; packageHash: string; contractHash: string; attemptId: string;
  nowMs?: number;
}): { ok: true; permitId: string; revokedPermitIds: string[]; grantedAtMs: number } {
  ensurePermitSchema(db);
  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const prior = db.prepare("SELECT permit_id, revision FROM write_permits WHERE business_key = ? AND revoked_at_ms IS NULL")
      .all(input.businessKey) as Array<{ permit_id: string; revision: string }>;
    const revokedPermitIds: string[] = [];
    for (const p of prior) {
      if (p.permit_id === input.permitId) continue;
      db.prepare("UPDATE write_permits SET revoked_at_ms = ?, revoke_reason = ? WHERE permit_id = ?")
        .run(nowMs, "SUPERSEDED_BY_NEW_PERMIT", p.permit_id);
      if (p.revision !== input.revision) {
        db.prepare("INSERT OR IGNORE INTO permit_revocations (business_key, from_revision, to_revision, revoked_at, reason) VALUES (?, ?, ?, ?, ?)")
          .run(input.businessKey, String(p.revision), input.revision, nowIso, "NEW_PERMIT_GRANTED_REVOKES_OLD_PERMIT");
      }
      revokedPermitIds.push(String(p.permit_id));
    }
    db.prepare(
      "INSERT INTO write_permits (permit_id, business_key, task_id, revision, package_hash, contract_hash, active_attempt_id, granted_at_ms, granted_at, revoked_at_ms, revoke_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL) ON CONFLICT(permit_id) DO NOTHING",
    ).run(input.permitId, input.businessKey, input.taskId, input.revision, input.packageHash, input.contractHash, input.attemptId, nowMs, nowIso);
    db.prepare(
      "INSERT INTO task_active_attempt (business_key, active_attempt_id, revision, permit_id, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(business_key) DO UPDATE SET active_attempt_id = excluded.active_attempt_id, revision = excluded.revision, permit_id = excluded.permit_id, updated_at = excluded.updated_at",
    ).run(input.businessKey, input.attemptId, input.revision, input.permitId, nowIso);
    db.exec("COMMIT");
    return { ok: true, permitId: input.permitId, revokedPermitIds, grantedAtMs: nowMs };
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch { /* ignore */ }
    throw e;
  }
}

export function revokeActivePermits(db: SqlDbLike, businessKey: string, reason: string, nowMs?: number): { ok: true; revokedPermitIds: string[] } {
  ensurePermitSchema(db);
  const ms = nowMs ?? Date.now();
  const rows = db.prepare("SELECT permit_id FROM write_permits WHERE business_key = ? AND revoked_at_ms IS NULL").all(businessKey) as Array<{ permit_id: string }>;
  const ids: string[] = [];
  for (const r of rows) {
    db.prepare("UPDATE write_permits SET revoked_at_ms = ?, revoke_reason = ? WHERE permit_id = ? AND revoked_at_ms IS NULL").run(ms, reason, r.permit_id);
    ids.push(String(r.permit_id));
  }
  return { ok: true, revokedPermitIds: ids };
}

export function validateCandidatePermit(db: SqlDbLike, input: {
  businessKey: string; permitId: string; attemptId: string;
  candidateRevision: string; candidateFinishedAtMs: number;
}): { accepted: boolean; ok: boolean; code: string; reasons: string[]; currentApprovedRevision: string | null } {
  ensurePermitSchema(db);
  const permit = db.prepare("SELECT * FROM write_permits WHERE permit_id = ?").get(input.permitId) as Record<string, unknown> | undefined;
  const activeTask = db.prepare("SELECT current_revision FROM active_task WHERE business_key = ?").get(input.businessKey) as { current_revision: string } | undefined;
  const activeAttempt = db.prepare("SELECT active_attempt_id FROM task_active_attempt WHERE business_key = ?").get(input.businessKey) as { active_attempt_id: string } | undefined;

  if (!permit) {
    return { accepted: false, ok: false, code: "PERMIT_NOT_FOUND", reasons: [`PERMIT_NOT_FOUND: permit ${input.permitId} does not exist`], currentApprovedRevision: activeTask?.current_revision ?? null };
  }
  const currentApprovedRevision = String(activeTask?.current_revision ?? permit.revision);
  const expectedAttempt = String(activeAttempt?.active_attempt_id ?? permit.active_attempt_id);
  const revokedAtMs = permit.revoked_at_ms === null || permit.revoked_at_ms === undefined ? null : Number(permit.revoked_at_ms);
  const res = validateCandidateForAcceptance({
    candidateRevision: input.candidateRevision,
    currentApprovedRevision,
    permitRevoked: revokedAtMs !== null,
    permitRevokedAtMs: revokedAtMs,
    candidateFinishedAtMs: input.candidateFinishedAtMs,
    attemptId: input.attemptId,
    expectedActiveAttemptId: expectedAttempt,
    expectedAttemptRevision: String(permit.revision),
  });
  return { ...res, code: String(res.code ?? (res.accepted ? "ACCEPTED_FOR_VERIFICATION" : "REJECTED")), ok: res.accepted, currentApprovedRevision };
}
