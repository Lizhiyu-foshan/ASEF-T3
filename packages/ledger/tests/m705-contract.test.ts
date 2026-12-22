// M7-05 契约测试·ledger 部分（统筹执笔 2026-12-23，评审 R07/R08＋§5.2 单事务交接）——实现方不得修改。
// （R09 部分见 packages/handover/tests/m705-contract.test.ts）
import { describe, it, expect } from "vitest";
import { openLedger } from "../src/ledger";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";

// vitest 无法直接解析较新的 node: 内建（与 src/ledger.ts 同款 createRequire 处理）
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");

const AT = "2026-12-22T00:00:00Z";
const LATER = "2026-12-22T01:00:00Z";

describe("R07 AC-07 startAttempt 所有权复验", () => {
  it("owner 在 epoch 2 时，旧 epoch 1 不能开始 Attempt（EPOCH_MISMATCH）", () => {
    const db = openLedger(":memory:");
    db.acquireOwnership("t", 1, "run", 2, AT);
    try {
      db.startAttempt("a2", "t", 1, 1, AT);
      expect.unreachable("must have thrown");
    } catch (e: unknown) {
      expect((e as { code?: string }).code).toBe("EPOCH_MISMATCH");
    }
  });

  it("owner 在 revision 2 时，revision 1 不能开始 Attempt（REVISION_MISMATCH）", () => {
    const db = openLedger(":memory:");
    db.acquireOwnership("t", 2, "run", 1, AT);
    expect(() => db.startAttempt("a", "t", 1, 1, AT)).toThrowError();
  });

  it("epoch 与 revision 均匹配时正常开始（现行流程不回归）", () => {
    const db = openLedger(":memory:");
    db.acquireOwnership("t", 2, "run", 1, AT);
    db.startAttempt("a", "t", 2, 1, AT);
    expect(db.getAttempt("a")?.state).toBe("ACTIVE");
  });

  it("无 ownership 行时保持旧行为允许开始（独立用途向后兼容）", () => {
    const db = openLedger(":memory:");
    db.startAttempt("solo", "orphan-task", 1, 1, AT);
    expect(db.getAttempt("solo")?.state).toBe("ACTIVE");
  });
});

describe("R08 AC-40 同刻并发消费", () => {
  it("两个独立任务的交接可在同一时刻各消费一次", () => {
    const db = openLedger(":memory:");
    for (const id of ["a", "b"]) {
      db.acquireOwnership(id, 1, "run-" + id, 1, AT);
      db.startAttempt("from-" + id, id, 1, 1, AT);
      db.finishAttempt("from-" + id, "SUCCEEDED", AT);
      db.prepareHandoff(id, "from-" + id, "to-" + id, AT);
      db.consumeHandoff(id, LATER);
    }
    // 同一 bundle 二次消费仍拒绝（消费一次语义不回归）
    expect(() => db.consumeHandoff("a", LATER)).toThrowError();
  });

  it("迁移：旧库带全局 consumed_utc 唯一索引时，openLedger 后同刻消费不再冲突", () => {
    const dir = mkdtempSync(tmpdir() + "/m705-");
    const dbPath = dir + "/old.db";
    const raw = new DatabaseSync(dbPath);
    raw.exec(`CREATE TABLE handoff (
      bundle_id TEXT PRIMARY KEY,
      from_attempt TEXT NOT NULL,
      to_attempt TEXT NOT NULL,
      prepared_utc TEXT NOT NULL,
      consumed_utc TEXT
    );
    CREATE UNIQUE INDEX idx_handoff_consumed_once ON handoff (consumed_utc) WHERE consumed_utc IS NOT NULL;`);
    raw.prepare("INSERT INTO handoff VALUES ('legacy','fa','ta','x','2026-01-01T00:00:00Z')").run();
    raw.close();
    const db = openLedger(dbPath);
    db.acquireOwnership("n", 1, "run-n", 1, AT);
    db.startAttempt("from-n", "n", 1, 1, AT);
    db.finishAttempt("from-n", "SUCCEEDED", AT);
    db.prepareHandoff("n1", "from-n", "to-n", AT);
    db.consumeHandoff("n1", "2026-01-01T00:00:00Z"); // 与 legacy 行同刻——旧索引下会炸
    expect(() => db.consumeHandoff("n1", LATER)).toThrowError();
    // M7-05 裁决（统筹，2026-12-23）：KimiCode 实现轮抓到统筹测试 Windows 缺陷——
    // SQLite 连接未关闭即 rmSync → EPERM（Linux 不暴露）。裁决：ledger 增加 close()
    // （文件型账本的资源管理本就需要），测试先关闭再清理。历史版本见主仓 git。
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("M7-05 单事务交接提交（评审 §5.2 交接只有一次提交）", () => {
  function seed(db: ReturnType<typeof openLedger>) {
    db.acquireOwnership("t", 1, "run-a", 1, AT);
    db.startAttempt("from", "t", 1, 1, AT);
    db.finishAttempt("from", "SUCCEEDED", AT);
    db.prepareHandoff("bundle1", "from", "to", AT);
  }

  it("一次提交：消费＋交权＋新 epoch＋新 Attempt＋事件全部生效", () => {
    const db = openLedger(":memory:");
    seed(db);
    const r = db.commitHandoffTransfer({
      bundleId: "bundle1",
      receiverRunId: "run-b",
      newAttemptId: "to",
      consumedUtc: LATER,
    });
    expect(r).toMatchObject({ ok: true, newEpoch: 2 });
    expect(db.getOwnership("t")).toMatchObject({ run_id: "run-b", epoch: 2, revision: 1 });
    expect(db.getAttempt("to")).toMatchObject({ state: "ACTIVE", epoch: 2 });
    expect(db.getHandoff("bundle1")).toMatchObject({ consumed_utc: LATER });
    const events = db.getEvidence("handoff:bundle1");
    expect(events.length).toBeGreaterThanOrEqual(1);
  });

  it("bundle 已消费时整单拒绝且零副作用（事务回滚）", () => {
    const db = openLedger(":memory:");
    seed(db);
    db.consumeHandoff("bundle1", LATER); // 预先消费
    const before = db.getOwnership("t");
    const r = db.commitHandoffTransfer({
      bundleId: "bundle1",
      receiverRunId: "run-b",
      newAttemptId: "to",
      consumedUtc: LATER,
    });
    expect(r.ok).toBe(false);
    expect(db.getOwnership("t")).toEqual(before);
    expect(db.getAttempt("to")).toBeNull();
    expect(db.getEvidence("handoff:bundle1")).toHaveLength(0);
  });

  it("from Attempt 仍 ACTIVE 时拒绝且零副作用", () => {
    const db = openLedger(":memory:");
    db.acquireOwnership("t", 1, "run-a", 1, AT);
    db.startAttempt("from", "t", 1, 1, AT); // 未 finish
    db.prepareHandoff("bundle2", "from", "to", AT);
    const r = db.commitHandoffTransfer({
      bundleId: "bundle2",
      receiverRunId: "run-b",
      newAttemptId: "to",
      consumedUtc: LATER,
    });
    expect(r.ok).toBe(false);
    expect(db.getOwnership("t")).toMatchObject({ run_id: "run-a", epoch: 1 });
    expect(db.getAttempt("to")).toBeNull();
    expect(db.getHandoff("bundle2")).toMatchObject({ consumed_utc: null });
  });

  it("双连接：另一连接提交后本连接读回一致", () => {
    const dir = mkdtempSync(tmpdir() + "/m705-conc-");
    const dbPath = dir + "/conc.db";
    const dbA = openLedger(dbPath);
    seed(dbA);
    const dbB = openLedger(dbPath);
    const r = dbB.commitHandoffTransfer({
      bundleId: "bundle1",
      receiverRunId: "run-b",
      newAttemptId: "to",
      consumedUtc: LATER,
    });
    expect(r).toMatchObject({ ok: true, newEpoch: 2 });
    expect(dbA.getOwnership("t")).toMatchObject({ run_id: "run-b", epoch: 2 });
    // M7-05 裁决（统筹，2026-12-23）：同上——Windows 下先关闭全部连接再清理临时目录。
    dbA.close();
    dbB.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
