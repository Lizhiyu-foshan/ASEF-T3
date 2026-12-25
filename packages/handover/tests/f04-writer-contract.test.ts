// F04 契约测试（统筹执笔 2026-12-25，G06/G08 写权与交接边界）——实现方不得修改。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPackage, createHandoverLedger } from "../src/handover";
import { createToolGate } from "../../runtime/src/toolgate";
import { openLedger, type LedgerDb } from "../../ledger/src/ledger";

const HASH_A = "sha256:" + "a".repeat(64);

function makePkg(id: string, planHash = "plan-v1", revision?: string) {
  const payload: Record<string, unknown> = {
    packageId: id,
    planHash,
    fromHarness: "A",
    toHarness: "B",
    contextSummary: "剩余任务与证据索引",
    remainingWork: ["实现剩余模块"],
    artifacts: [{ name: "patch.diff", sha256: HASH_A }],
    unknowns: [],
    requested: { actions: ["edit"], dataDomains: ["src"], network: false },
  };
  if (revision !== undefined) payload.revision = revision;
  return buildPackage(payload as Parameters<typeof buildPackage>[0]);
}
function recvInput(epoch = 1) {
  return {
    receiverHarness: "B",
    receiverEpoch: epoch,
    currentEpoch: epoch,
    granted: { actions: ["edit"], dataDomains: ["src"], network: false },
  };
}

describe("F04-A handover 代次、跨修订与唯一写者", () => {
  it("正常对照：接收→commit→获得写权", () => {
    const l = createHandoverLedger();
    const p = makePkg("pkg-ok");
    expect(l.receive(p, recvInput(1)).ok).toBe(true);
    expect(l.commit("pkg-ok", "B", 1).ok).toBe(true);
    expect(l.hasWriteAuthority("pkg-ok")).toBe(true);
  });
  it("未来代次 receiverEpoch > currentEpoch 拒绝", () => {
    const l = createHandoverLedger();
    const r = l.receive(makePkg("pkg-fut"), { ...recvInput(2), currentEpoch: 1 });
    expect(r.ok).toBe(false);
  });
  it("跨修订/计划变更的交接包按 expectedPlanHash 拒绝", () => {
    const l = createHandoverLedger();
    const r = l.receive(makePkg("pkg-old", "plan-old"), { ...recvInput(1), expectedPlanHash: "plan-new" } as never);
    expect(r.ok).toBe(false);
  });
  it("M7-05 R09 兼容（receive epoch1→commit epoch2 成功）＋ hasWriteAuthority 代次参数校验", () => {
    const l = createHandoverLedger();
    const p = makePkg("pkg-ep");
    l.receive(p, recvInput(1));
    const c = l.commit("pkg-ep", "B", 2);
    expect(c.ok).toBe(true);
    expect(l.hasWriteAuthority("pkg-ep")).toBe(true);
    expect(l.hasWriteAuthority("pkg-ep", 2)).toBe(true);
    expect(l.hasWriteAuthority("pkg-ep", 99)).toBe(false);
  });
  it("新交接提交后旧包写权失效（单任务有效写者 ≤1）", () => {
    const l = createHandoverLedger();
    l.receive(makePkg("pkg-1"), recvInput(1));
    l.commit("pkg-1", "B", 1);
    expect(l.hasWriteAuthority("pkg-1")).toBe(true);
    l.receive(makePkg("pkg-2"), recvInput(2));
    expect(l.commit("pkg-2", "B", 2).ok).toBe(true);
    expect(l.hasWriteAuthority("pkg-1")).toBe(false);
    expect(l.hasWriteAuthority("pkg-2")).toBe(true);
  });
});

describe("F04-B toolgate 写时重查写权/取消位＋写域边界", () => {
  const dirs: string[] = [];
  afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });
  function mkDir() { const d = mkdtempSync(join(tmpdir(), "f04-tg-")); dirs.push(d); return d; }

  it("writeGuard 拒绝时 edit 抛错且不写文件", () => {
    const wt = mkDir();
    const tg = createToolGate({ worktree: wt, tools: ["edit"], writeGuard: () => ({ ok: false, code: "WRITE_REVOKED" }) } as never);
    expect(() => tg.edit("a.txt", "x")).toThrow();
    expect(existsSync(join(wt, "a.txt"))).toBe(false);
  });
  it("取消位中途置位：每次写入重查（第1次成功、第2次拒绝）", () => {
    const wt = mkDir();
    let calls = 0;
    const tg = createToolGate({
      worktree: wt, tools: ["edit"],
      writeGuard: () => (++calls === 1 ? { ok: true } : { ok: false, code: "CANCELLED" }),
    } as never);
    tg.edit("first.txt", "ok");
    expect(existsSync(join(wt, "first.txt"))).toBe(true);
    expect(() => tg.edit("second.txt", "no")).toThrow();
    expect(existsSync(join(wt, "second.txt"))).toBe(false);
  });
  it("writeScope 目录边界：允许 src/*，拒绝 other/*、src-evil/* 与 .. 逃逸", () => {
    const wt = mkDir();
    const tg = createToolGate({ worktree: wt, tools: ["edit"], writeScope: ["src"] } as never);
    tg.edit("src/ok.ts", "export {};");
    expect(existsSync(join(wt, "src/ok.ts"))).toBe(true);
    for (const bad of ["other/out.ts", "src-evil/x.ts", "src/../escape.ts"]) {
      expect(() => tg.edit(bad, "x")).toThrow();
    }
    expect(existsSync(join(wt, "escape.ts"))).toBe(false);
    expect(existsSync(join(wt, "other/out.ts"))).toBe(false);
  });
  it("writeGuard 同时约束 runLocal", () => {
    const wt = mkDir();
    const tg = createToolGate({
      worktree: wt, tools: ["approved_local_command"],
      localCommands: [{ name: "say", command: process.execPath, args: ["-e", "console.log('hi')"] }],
      writeGuard: () => ({ ok: false, code: "WRITE_REVOKED" }),
    } as never);
    expect(() => tg.runLocal("say")).toThrow();
  });
});

describe("F04-C ledger 写权前置", () => {
  const dbs: LedgerDb[] = [];
  const dirs: string[] = [];
  afterEach(() => {
    while (dbs.length) { try { dbs.pop()!.close(); } catch { /* ignore */ } }
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });
  function openDb(strict: boolean = true) {
    const d = mkdtempSync(join(tmpdir(), "f04-db-")); dirs.push(d);
    const db = openLedger(join(d, "l.db"), { strictOwnership: strict }); dbs.push(db); return db;
  }
  it("正常对照：取得 ownership 后可 startAttempt", () => {
    const db = openDb();
    db.acquireOwnership("t1", 1, "run-1", 1, "2026-12-25T00:00:00Z");
    db.startAttempt("att-1", "t1", 1, 1, "2026-12-25T00:01:00Z");
    expect(db.getAttempt("att-1")?.state).toBe("ACTIVE");
  });
  it("strictOwnership 严格模式下无 ownership 拒绝，默认模式保持 M7-05 向后兼容", () => {
    const strictDb = openDb(true);
    expect(() => strictDb.startAttempt("att-no", "t-orphan", 1, 1, "2026-12-25T00:01:00Z")).toThrow();
    const defaultDb = openDb(false);
    expect(() => defaultDb.startAttempt("att-ok", "t-legacy", 1, 1, "2026-12-25T00:01:00Z")).not.toThrow();
  });
  it("同 runId 同 epoch 静默修改/回退 revision 拒绝", () => {
    const db = openDb();
    db.acquireOwnership("t2", 2, "run-1", 1, "2026-12-25T00:00:00Z");
    expect(() => db.acquireOwnership("t2", 1, "run-1", 1, "2026-12-25T00:05:00Z")).toThrow();
    expect(() => db.acquireOwnership("t2", 3, "run-1", 1, "2026-12-25T00:05:00Z")).toThrow();
    expect(db.getOwnership("t2")?.revision).toBe(2);
  });
});
