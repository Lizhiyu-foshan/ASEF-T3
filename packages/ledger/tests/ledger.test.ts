// 验收测试（合同）——由统筹对话（OpenCode）执笔，Kimi 实现使其全绿。
// 依据 SPEC.md。这些测试不得被实现方修改。
import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { openLedger, type LedgerDb } from "../src/ledger";

// vitest(vite) 无法解析新内置模块 node:sqlite，经 createRequire 在运行时加载
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");

let db: LedgerDb;
let dbPath: string;

beforeAll(() => {
  const dir = mkdtempSync(path.join(tmpdir(), "asef-ledger-"));
  dbPath = path.join(dir, "ledger.db");
  db = openLedger(dbPath);
});

function expectCode(fn: () => void, code: string): void {
  try {
    fn();
  } catch (e) {
    const err = e as { code?: string };
    expect(`actual=${String(err?.code)}`).toBe(`actual=${code}`);
    return;
  }
  throw new Error(`expected throw with code=${code}, but no error was thrown`);
}

const T0 = "2026-12-14T00:00:00Z";

describe("ownership (AC-07 单写者)", () => {
  it("acquires when free", () => {
    db.acquireOwnership("t1", 1, "run-a", 1, T0);
    expect(db.getOwnership("t1")).toMatchObject({ task_id: "t1", revision: 1, run_id: "run-a", epoch: 1 });
  });

  it("same run re-acquire is idempotent with epoch >= old", () => {
    db.acquireOwnership("t1", 1, "run-a", 2, "2026-12-14T00:01:00Z");
    expect(db.getOwnership("t1")?.epoch).toBe(2);
  });

  it("lower epoch from same run -> EPOCH_MISMATCH", () => {
    expectCode(() => db.acquireOwnership("t1", 1, "run-a", 1, T0), "EPOCH_MISMATCH");
  });

  it("different run -> OWNERSHIP_CONFLICT", () => {
    expectCode(() => db.acquireOwnership("t1", 1, "run-b", 1, T0), "OWNERSHIP_CONFLICT");
  });

  it("release frees ownership; new run takes over", () => {
    db.releaseOwnership("t1", "run-a");
    expect(db.getOwnership("t1")).toBeNull();
    db.acquireOwnership("t1", 2, "run-b", 1, "2026-12-14T00:02:00Z");
    expect(db.getOwnership("t1")?.run_id).toBe("run-b");
  });

  it("release with non-matching run is a silent no-op", () => {
    db.releaseOwnership("t1", "run-zz");
    expect(db.getOwnership("t1")?.run_id).toBe("run-b");
  });
});

describe("attempt uniqueness (至多一个 ACTIVE)", () => {
  it("startAttempt succeeds when free", () => {
    db.startAttempt("att1", "t1", 2, 1, "2026-12-14T00:03:00Z");
    expect(db.getAttempt("att1")?.state).toBe("ACTIVE");
  });

  it("second ACTIVE on same task -> ATTEMPT_ACTIVE_EXISTS", () => {
    expectCode(() => db.startAttempt("att2", "t1", 2, 1, "2026-12-14T00:04:00Z"), "ATTEMPT_ACTIVE_EXISTS");
  });

  it("after finish, a new attempt is allowed and old state kept", () => {
    db.finishAttempt("att1", "FAILED", "2026-12-14T00:05:00Z");
    db.startAttempt("att3", "t1", 2, 1, "2026-12-14T00:06:00Z");
    expect(db.getAttempt("att3")?.state).toBe("ACTIVE");
    expect(db.getAttempt("att1")?.state).toBe("FAILED");
    expect(db.getAttempt("att1")?.ended_utc).toBe("2026-12-14T00:05:00Z");
  });
});

describe("handoff consume-once (AC-40 基础)", () => {
  it("prepare then consume once; second consume rejected", () => {
    db.prepareHandoff("b1", "att1", "att3", "2026-12-14T00:07:00Z");
    db.consumeHandoff("b1", "2026-12-14T00:08:00Z");
    expectCode(() => db.consumeHandoff("b1", "2026-12-14T00:09:00Z"), "HANDOFF_ALREADY_CONSUMED");
  });
});

describe("evidence stream (NFR-03 追加链)", () => {
  it("assigns sequences and links previous_hash", () => {
    const e1 = db.appendEvidence("s1", "TASK_CONTRACTED", "asef/contracts", { k: 1 }, "2026-12-14T00:10:00Z");
    expect(e1.sequence).toBe(0);
    expect(e1.previous_hash).toBe("genesis");
    const e2 = db.appendEvidence("s1", "PLAN_APPROVED", "asef/policy", { k: 2 }, "2026-12-14T00:11:00Z");
    expect(e2.sequence).toBe(1);
    expect(e2.previous_hash).toBe(e1.event_hash);
    const all = db.getEvidence("s1");
    expect(all).toHaveLength(2);
    expect(all[1]!.previous_hash).toBe(all[0]!.event_hash);
  });

  it("(stream, sequence) uniqueness is enforced at the DB level", () => {
    const e1 = db.getEvidence("s1")[0]!;
    void e1;
    // 直接对同一 DB 文件做原生重复插入，UNIQUE(stream_id, sequence) 必须拒绝
    const raw = new DatabaseSync(dbPath);
    expect(() =>
      raw
        .prepare(
          "INSERT INTO evidence (stream_id, sequence, type, actor, payload, occurred_utc, previous_hash, event_hash) VALUES ('s1', 0, 'REPLAY', 'attacker', '{}', '2026-12-14T00:12:00Z', 'genesis', 'sha256:" +
            "0".repeat(64) +
            "')",
        )
        .run(),
    ).toThrow();
    raw.close();
  });
});

describe("delivery dedup (AC-18)", () => {
  it("first insert created; same key+hash not created; same key different hash -> DELIVERY_CONFLICT", () => {
    expect(db.registerDelivery("d1", "hash1", "2026-12-14T00:13:00Z")).toEqual({ created: true });
    expect(db.registerDelivery("d1", "hash1", "2026-12-14T00:13:01Z")).toEqual({ created: false });
    expectCode(() => db.registerDelivery("d1", "hash2", "2026-12-14T00:13:02Z"), "DELIVERY_CONFLICT");
  });
});

describe("time ledger (AC-29)", () => {
  it("records and totals by category with task filter", () => {
    db.recordTime({ task_id: "t1", category: "APPROVAL", grade: "J1", minutes: 10, started_utc: T0, ended_utc: T0 });
    db.recordTime({ task_id: "t1", category: "DIRECT_CONTROL", grade: "J2", minutes: 25, started_utc: T0, ended_utc: T0 });
    db.recordTime({ task_id: "t2", category: "APPROVAL", grade: "J1", minutes: 5, started_utc: T0, ended_utc: T0 });
    expect(db.timeTotalsByCategory("t1")).toEqual({ APPROVAL: 10, DIRECT_CONTROL: 25 });
    expect(db.timeTotalsByCategory()).toEqual({ APPROVAL: 15, DIRECT_CONTROL: 25 });
  });

  it("rejects invalid category (CHECK constraint)", () => {
    expect(() =>
      db.recordTime({ task_id: "t1", category: "FLYING", grade: "J1", minutes: 1, started_utc: T0, ended_utc: T0 }),
    ).toThrow();
  });

  it("rejects invalid grade (CHECK constraint)", () => {
    expect(() =>
      db.recordTime({ task_id: "t1", category: "APPROVAL", grade: "J9", minutes: 1, started_utc: T0, ended_utc: T0 }),
    ).toThrow();
  });
});

describe("deployment lock (AC-51 基础)", () => {
  it("held lock rejects other run; re-entrant for holder; release frees", () => {
    db.acquireDeployLock("p1", "staging", "run-a", T0);
    expectCode(() => db.acquireDeployLock("p1", "staging", "run-b", T0), "DEPLOYMENT_LOCK_HELD");
    db.acquireDeployLock("p1", "staging", "run-a", "2026-12-14T00:14:00Z");
    db.releaseDeployLock("p1", "staging", "run-a");
    db.acquireDeployLock("p1", "staging", "run-b", "2026-12-14T00:15:00Z");
    db.releaseDeployLock("p1", "staging", "run-b");
  });
});
