// DEV-033 / R4 / P1-a 写许可账本与撤权/旧修订/旧 attempt 拒收测试。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { grantPermit, revokeActivePermits, validateCandidatePermit } from "../lib/r4-permit-ledger.mts";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string) => any };

const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true }); } catch { /* ignore */ } } });

function mkDb() {
  const d = mkdtempSync(join(tmpdir(), "permit-"));
  dirs.push(d);
  const db = new DatabaseSync(join(d, "inbox.db"));
  db.exec(`CREATE TABLE active_task (business_key TEXT PRIMARY KEY, task_id TEXT NOT NULL, project_id TEXT NOT NULL, current_revision TEXT NOT NULL, run_ids_json TEXT NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL);
           CREATE TABLE permit_revocations (business_key TEXT NOT NULL, from_revision TEXT NOT NULL, to_revision TEXT NOT NULL, revoked_at TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (business_key, from_revision, to_revision));`);
  db.prepare("INSERT INTO active_task VALUES (?, ?, ?, ?, ?, ?, ?)").run("bk-1", "task-1", "p1", "1", "[]", "ACTIVE", new Date().toISOString());
  return db;
}

describe("R4 许可账本：旧修订/旧 attempt/撤权/迟到提交一律拒收", () => {
  it("同一许可在有效期内被接受；强交旧 attempt 结果判 SUPERSEDED_ATTEMPT_RESULT", () => {
    const db = mkDb();
    try {
      const g = grantPermit(db, { businessKey: "bk-1", taskId: "task-1", permitId: "pm-1", revision: "1", packageHash: "sha256:a", contractHash: "sha256:c1", attemptId: "att-1", nowMs: 1000 });
      expect(g.ok).toBe(true);
      const ok = validateCandidatePermit(db, { businessKey: "bk-1", permitId: "pm-1", attemptId: "att-1", candidateRevision: "1", candidateFinishedAtMs: 1500 });
      expect(ok.accepted).toBe(true);

      // 新 attempt 开始后，旧 attempt 强交结果被拒
      grantPermit(db, { businessKey: "bk-1", taskId: "task-1", permitId: "pm-1b", revision: "1", packageHash: "sha256:a", contractHash: "sha256:c1", attemptId: "att-2", nowMs: 2000 });
      const staleAtt = validateCandidatePermit(db, { businessKey: "bk-1", permitId: "pm-1", attemptId: "att-1", candidateRevision: "1", candidateFinishedAtMs: 2500 });
      expect(staleAtt.accepted).toBe(false);
      expect(staleAtt.reasons.join(" ")).toContain("SUPERSEDED_ATTEMPT_RESULT");
    } finally { db.close(); }
  });

  it("来源修订前进撤销旧许可后，旧执行者迟到强交判 PERMIT_REVOKED 与 LATE_RESULT_AFTER_REVOCATION 且 STALE_REVISION_RESULT", () => {
    const db = mkDb();
    try {
      grantPermit(db, { businessKey: "bk-1", taskId: "task-1", permitId: "pm-old", revision: "1", packageHash: "sha256:a", contractHash: "sha256:c1", attemptId: "att-old", nowMs: 1000 });
      // 旧执行者还在跑（att-old），收到新修订 rev 2
      const rev = revokeActivePermits(db, "bk-1", "SPEC_REVISION_ADVANCED", 2000);
      expect(rev.revokedPermitIds).toContain("pm-old");
      db.prepare("UPDATE active_task SET current_revision = ? WHERE business_key = ?").run("2", "bk-1");

      // 旧执行者在撤权之后才完成，强行提交补丁
      const late = validateCandidatePermit(db, { businessKey: "bk-1", permitId: "pm-old", attemptId: "att-old", candidateRevision: "1", candidateFinishedAtMs: 3500 });
      expect(late.accepted).toBe(false);
      expect(late.code).toBe("STALE_REVISION_RESULT");
      expect(late.reasons.some((r) => r.startsWith("PERMIT_REVOKED"))).toBe(true);
      expect(late.reasons.some((r) => r.startsWith("LATE_RESULT_AFTER_REVOCATION"))).toBe(true);
    } finally { db.close(); }
  });

  it("新修订批准新许可后：新许可候选可验收，旧修订候选即便在新许可下仍判 STALE_REVISION_RESULT", () => {
    const db = mkDb();
    try {
      grantPermit(db, { businessKey: "bk-1", taskId: "task-1", permitId: "pm-v1", revision: "1", packageHash: "sha256:a", contractHash: "sha256:c1", attemptId: "att-1", nowMs: 1000 });
      db.prepare("UPDATE active_task SET current_revision = ? WHERE business_key = ?").run("2", "bk-1");
      revokeActivePermits(db, "bk-1", "H1_NEW_SPEC_APPROVED", 2000);
      const g2 = grantPermit(db, { businessKey: "bk-1", taskId: "task-1", permitId: "pm-v2", revision: "2", packageHash: "sha256:b", contractHash: "sha256:c2", attemptId: "att-2", nowMs: 3000 });
      expect(g2.revokedPermitIds).not.toContain("pm-v2");

      const newOk = validateCandidatePermit(db, { businessKey: "bk-1", permitId: "pm-v2", attemptId: "att-2", candidateRevision: "2", candidateFinishedAtMs: 4000 });
      expect(newOk.accepted).toBe(true);

      const oldRevOnNewPermit = validateCandidatePermit(db, { businessKey: "bk-1", permitId: "pm-v2", attemptId: "att-2", candidateRevision: "1", candidateFinishedAtMs: 4100 });
      expect(oldRevOnNewPermit.accepted).toBe(false);
      expect(oldRevOnNewPermit.reasons[0]).toContain("STALE_REVISION_RESULT");

      // 旧许可强交
      const oldPermitTry = validateCandidatePermit(db, { businessKey: "bk-1", permitId: "pm-v1", attemptId: "att-1", candidateRevision: "1", candidateFinishedAtMs: 4200 });
      expect(oldPermitTry.accepted).toBe(false);
    } finally { db.close(); }
  });
});
