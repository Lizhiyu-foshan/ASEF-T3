// DEV-033 / R2 导出工作流三中断点恢复、G07 逐链对账、G09 操作日志与未决项、A1 取时与矩阵保护测试（新写）。
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 25 });
});
function tempDir(p = "r2-") { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; }
const sha256 = (s: string | Buffer) => "sha256:" + createHash("sha256").update(s).digest("hex");

// ── 在隔离的 globalThis.T3 / Schema / Effect mock 下驱动真实工作流生成器 ──
interface DriveHooks { afterStep?: (name: string, result: unknown) => void }
let seq = 0;
async function loadExportWorkflow() {
  void seq;
  vi.resetModules();
  return import("../../workflows/asef-export-v1.ts");
}

function setupMockT3() {
  (globalThis as any).Schema = {
    Struct: (fields: unknown) => ({ kind: "Struct", fields }),
    String: { kind: "String" }, Boolean: { kind: "Boolean" }, Unknown: { kind: "Unknown" },
  };
  (globalThis as any).Effect = {
    sync: (run: () => unknown) => ({ __sync: true, run }),
    fn: (genFn: (...a: unknown[]) => Generator) => (...args: unknown[]) => genFn(...args),
  };
  const step = function* (name: string, _opts: unknown, eff: { run: () => unknown }): Generator<{ __isStep: true; name: string; run: () => unknown }, unknown, unknown> {
    const value = yield { __isStep: true, name, run: () => eff.run() };
    return value;
  };
  (globalThis as any).T3 = {
    workflow: (name: string, cfg: unknown, handler: unknown) => ({ name, cfg, handler }),
    step,
  };
}

function drive(wf: { handler: (p: unknown) => Generator }, payload: unknown, hooks: DriveHooks = {}) {
  const gen = wf.handler(payload);
  let input: unknown = undefined;
  for (;;) {
    const n = gen.next(input);
    if (n.done) return n.value as Record<string, unknown>;
    const req = n.value as { __isStep?: boolean; name?: string; run?: () => unknown };
    if (req && req.__isStep && typeof req.run === "function") {
      const out = req.run();
      input = out;
      hooks.afterStep?.(req.name ?? "", out);
    } else {
      input = undefined;
    }
  }
}

class SimulatedPowerLoss extends Error {}

describe("R2-A asef-export 工作流三中断点重入：不产生新时间、不覆盖首张回执、不抛假冲突", () => {
  beforeEach(() => { setupMockT3(); });
  afterEach(() => {
    delete (globalThis as any).T3;
    delete (globalThis as any).Schema;
    delete (globalThis as any).Effect;
  });

  const mkPayload = (dir: string) => ({
    storePath: join(dir, "effects.db"), exportDir: join(dir, "exports"), contractId: "task-R2-export",
    digest: "sha256:" + "7".repeat(64),
  });
  const readEffect = (storePath: string) => {
    const db = new DatabaseSync(storePath, { readOnly: true });
    try {
      const row = db.prepare("SELECT op_key, effect_id, state, receipt_ref, attempts FROM wf_effects").get() as Record<string, unknown>;
      const outboxCount = (db.prepare("SELECT COUNT(*) AS c FROM wf_outbox").get() as { c: number | bigint }).c;
      return { row, outboxCount: Number(outboxCount) };
    } finally { db.close(); }
  };

  it("基线正常导出 + 完成后重跑：重跑返回同一张真实 sha256 回执（非字符串 already-executed），文件字节与回执不被覆盖", async () => {
    const dir = tempDir();
    const payload = mkPayload(dir);
    const wf1 = (await loadExportWorkflow()).default;
    const r1 = drive(wf1, payload);
    expect(r1.ok).toBe(true);
    const file = join(payload.exportDir, `${payload.contractId}.export.json`);
    const bytes1 = readFileSync(file, "utf8");
    const realReceipt = sha256(bytes1);
    expect(r1.receiptRef).toBe(realReceipt);
    const st1 = readEffect(payload.storePath);
    expect(st1.row.receipt_ref).toBe(realReceipt);
    expect(st1.outboxCount).toBe(0);

    const wf2 = (await loadExportWorkflow()).default;
    const r2 = drive(wf2, payload);
    expect(r2.ok).toBe(true);
    expect(r2.receiptRef).toBe(realReceipt); // 旧实现返回 "already-executed"
    expect(readFileSync(file, "utf8")).toBe(bytes1);
    const st2 = readEffect(payload.storePath);
    expect(st2.row.receipt_ref).toBe(realReceipt); // 旧实现会把 receipt_ref 覆盖成 "already-executed"
    expect(st2.row.effect_id).toBe(st1.row.effect_id);
    expect(st2.outboxCount).toBe(0);
  });

  it("中断点 1：意图落库后、写文件前掉电 → 重启重入成功导出恰好一次并落真实回执", async () => {
    const dir = tempDir();
    const payload = mkPayload(dir);
    let crashed = false;
    try {
      drive((await loadExportWorkflow()).default, payload, {
        afterStep(name) { if (name === "export_intent" && !crashed) { crashed = true; throw new SimulatedPowerLoss("power loss before file write"); } },
      });
      throw new Error("expected crash");
    } catch (e) { expect(e).toBeInstanceOf(SimulatedPowerLoss); }

    const r = drive((await loadExportWorkflow()).default, payload);
    expect(r.ok).toBe(true);
    const file = join(payload.exportDir, `${payload.contractId}.export.json`);
    const bytes = readFileSync(file, "utf8");
    expect(r.receiptRef).toBe(sha256(bytes));
    const st = readEffect(payload.storePath);
    expect(st.row.state).toBe("EXECUTED");
    expect(st.row.receipt_ref).toBe(sha256(bytes));
    expect(st.outboxCount).toBe(0);
  });

  it("中断点 2：写完文件、写回执前掉电 → 重启重入不抛 EXPORT_CONFLICT，保留原 exported_at 与原文件字节，补写同一份真实回执", async () => {
    const dir = tempDir();
    const payload = mkPayload(dir);
    let crashed = false;
    try {
      drive((await loadExportWorkflow()).default, payload, {
        afterStep(name) { if (name === "export" && !crashed) { crashed = true; throw new SimulatedPowerLoss("power loss after file write before receipt"); } },
      });
      throw new Error("expected crash");
    } catch (e) { expect(e).toBeInstanceOf(SimulatedPowerLoss); }

    const file = join(payload.exportDir, `${payload.contractId}.export.json`);
    expect(existsSync(file)).toBe(true);
    const bytesBeforeRestart = readFileSync(file, "utf8");
    expect(readEffect(payload.storePath).row.state).not.toBe("EXECUTED");
    await new Promise((r) => setTimeout(r, 35)); // 跨时间窗口，证明不重新生成时间戳

    // 旧实现这里会 throw EXPORT_CONFLICT
    const r = drive((await loadExportWorkflow()).default, payload);
    expect(r.ok).toBe(true);
    expect(readFileSync(file, "utf8")).toBe(bytesBeforeRestart);
    const expectedDigest = sha256(bytesBeforeRestart);
    expect(r.receiptRef).toBe(expectedDigest);
    expect(r.exportDigest).toBe(expectedDigest);
    const st = readEffect(payload.storePath);
    expect(st.row.state).toBe("EXECUTED");
    expect(st.row.receipt_ref).toBe(expectedDigest);
    expect(st.outboxCount).toBe(0);
  });

  it("中断点 3：回执已提交 EXECUTED 后、返回前掉电 → 重入不重写文件、不覆盖 receipt_ref，仍返回首张真实回执", async () => {
    const dir = tempDir();
    const payload = mkPayload(dir);
    let crashed = false;
    try {
      drive((await loadExportWorkflow()).default, payload, {
        afterStep(name) { if (name === "export_receipt" && !crashed) { crashed = true; throw new SimulatedPowerLoss("power loss after receipt commit"); } },
      });
      throw new Error("expected crash");
    } catch (e) { expect(e).toBeInstanceOf(SimulatedPowerLoss); }

    const file = join(payload.exportDir, `${payload.contractId}.export.json`);
    const bytesBefore = readFileSync(file, "utf8");
    const stBefore = readEffect(payload.storePath);
    expect(stBefore.row.state).toBe("EXECUTED");
    expect(stBefore.row.receipt_ref).toBe(sha256(bytesBefore));

    const r = drive((await loadExportWorkflow()).default, payload);
    expect(r.ok).toBe(true);
    expect(r.receiptRef).toBe(stBefore.row.receipt_ref);
    expect(readFileSync(file, "utf8")).toBe(bytesBefore);
    const stAfter = readEffect(payload.storePath);
    expect(stAfter.row.receipt_ref).toBe(stBefore.row.receipt_ref);
    expect(stAfter.row.effect_id).toBe(stBefore.row.effect_id);
    expect(stAfter.outboxCount).toBe(0);
  });
});

describe("R2-B G07 对账：事件 → outbox 意图 → T3 Run → 消费回执逐一匹配，DB 读错即阻断", () => {
  it("SQLite 读错（如旧脚本的 no such column: state）一律 FAIL，绝不靠 T3 有 4 个 Run 放行", async () => {
    const rec = await import("../../packages/runtime/src/daemon/reconcile.ts");
    const base = {
      expectedEventCount: 4,
      events: [1, 2, 3, 4].map((i) => ({ deliveryId: "d" + i, objectId: "o" + i, revision: "1" })),
      outboxRows: [1, 2, 3, 4].map((i) => ({ outboxId: "ob" + i, status: "SENT", runId: "run-" + i, payload: { deliveryId: "d" + i, outboxId: "ob" + i } })),
      t3Runs: [1, 2, 3, 4].map((i) => ({ runId: "run-" + i, status: "completed", input: { deliveryId: "d" + i, outboxId: "ob" + i } })),
    };
    expect(rec.reconcileDeliveryChain({ ...base, sqliteReadErrors: [] }).ok).toBe(true);
    expect(rec.reconcileDeliveryChain({ ...base, sqliteReadErrors: ["no such column: state"] }).ok).toBe(false);
    expect(rec.reconcileDeliveryChain({ ...base, readOutbox: () => { throw new Error("disk I/O error"); } } as never).ok).toBe(false);
  });

  it("缺事件对应 outbox、outbox 未 SENT、runId 不存在/未完成/错配、或重复 Run 对应同一意图均 FAIL", async () => {
    const { reconcileDeliveryChain } = await import("../../packages/runtime/src/daemon/reconcile.ts");
    const mk = () => ({
      expectedEventCount: 2,
      events: [{ deliveryId: "d1", objectId: "o1", revision: "1" }, { deliveryId: "d2", objectId: "o2", revision: "1" }],
      outboxRows: [
        { outboxId: "ob1", status: "SENT", runId: "run-1", payload: { deliveryId: "d1", outboxId: "ob1" } },
        { outboxId: "ob2", status: "SENT", runId: "run-2", payload: { deliveryId: "d2", outboxId: "ob2" } },
      ],
      t3Runs: [
        { runId: "run-1", status: "completed", input: { deliveryId: "d1", outboxId: "ob1" } },
        { runId: "run-2", status: "completed", input: { deliveryId: "d2", outboxId: "ob2" } },
      ],
    });
    expect(reconcileDeliveryChain(mk()).ok).toBe(true);
    const missOb = mk(); missOb.outboxRows.pop();
    expect(reconcileDeliveryChain(missOb).ok).toBe(false);
    const unsent = mk(); unsent.outboxRows[1]!.status = "PENDING";
    expect(reconcileDeliveryChain(unsent).ok).toBe(false);
    const missingRun = mk(); missingRun.t3Runs.pop();
    expect(reconcileDeliveryChain(missingRun).ok).toBe(false);
    const wrongRunStatus = mk(); wrongRunStatus.t3Runs[0]!.status = "failed";
    expect(reconcileDeliveryChain(wrongRunStatus).ok).toBe(false);
    const mismatchedPayload = mk(); mismatchedPayload.t3Runs[0]!.input.deliveryId = "d-SOMEONE-ELSE";
    expect(reconcileDeliveryChain(mismatchedPayload).ok).toBe(false);
    const dupRunId = mk(); dupRunId.outboxRows[1]!.runId = "run-1";
    expect(reconcileDeliveryChain(dupRunId).ok).toBe(false);
  });

  it("要求业务消费回执时：缺业务回执或回执 runId 与 outbox runId 不一致即 FAIL", async () => {
    const { reconcileDeliveryChain } = await import("../../packages/runtime/src/daemon/reconcile.ts");
    const base = {
      expectedEventCount: 1, requireBusinessReceipt: true,
      events: [{ deliveryId: "d1", objectId: "o1", revision: "1" }],
      outboxRows: [{ outboxId: "ob1", status: "SENT", runId: "run-1", payload: { deliveryId: "d1", outboxId: "ob1" } }],
      t3Runs: [{ runId: "run-1", status: "completed", input: { deliveryId: "d1", outboxId: "ob1" } }],
      businessReceipts: [{ outboxId: "ob1", runId: "run-1", stage: "BUSINESS_CONSUMED" }],
    };
    expect(reconcileDeliveryChain(base).ok).toBe(true);
    expect(reconcileDeliveryChain({ ...base, businessReceipts: [] }).ok).toBe(false);
    expect(reconcileDeliveryChain({ ...base, businessReceipts: [{ outboxId: "ob1", runId: "other", stage: "BUSINESS_CONSUMED" }] }).ok).toBe(false);
  });
});

describe("R2-C G09 动作/触发/授权/回执日志与未决项核对（不以 T3 待答为空冒充零未决）", () => {
  it("未完结 INTENT / UNKNOWN、CONFIRMED 但空回执、outbox 未投递、脚本发起缺授权均阻断；人类批准决定单独列示", async () => {
    const mod = await import("../../packages/ledger/src/action-journal.ts");
    expect(typeof mod.openActionJournal).toBe("function");
    expect(typeof mod.evaluateUnresolvedOperations).toBe("function");
    const dir = tempDir();
    const j = mod.openActionJournal(join(dir, "journal.db"));

    j.recordIntent({ actionId: "a-human-h1", tsUtc: "2026-12-28T00:00:01Z", triggerSource: "signer-engine", initiator: "user:operator", actorKind: "human", action: "H1_DECISION", authorizationRef: "H1-REAL-1", objectRef: "task-1", idempotencyKey: "sig-1", detail: { choice: "approve" } });
    j.recordReceipt("a-human-h1", { status: "CONFIRMED", receiptRef: "t3-run-gate-1", tsUtc: "2026-12-28T00:00:05Z", receiptJson: { choice: "approve" } });

    j.recordIntent({ actionId: "a-daemon-ob", tsUtc: "2026-12-28T00:00:02Z", triggerSource: "asefd:outbox", initiator: "daemon:inst1", actorKind: "daemon", action: "DISPATCH_WORKFLOW", authorizationRef: "daemon-config:automation.json", objectRef: "ob1", idempotencyKey: "notify:1" });
    j.recordReceipt("a-daemon-ob", { status: "CONFIRMED", receiptRef: "run-ob1", tsUtc: "2026-12-28T00:00:04Z" });

    let r = mod.evaluateUnresolvedOperations({ journal: j.listEntries(), unacknowledgedOutbox: [], t3OpenQuestions: [] });
    expect(r.pass).toBe(true);
    expect(r.unresolvedCount).toBe(0);
    expect(r.humanDecisions).toHaveLength(1); // 已批准的人类决定单独列示
    expect(r.humanDecisions[0]!.authorizationRef).toBe("H1-REAL-1");

    // 1) 脚本手工发起但缺 authorizationRef → 拒
    j.recordIntent({ actionId: "a-manual-noauth", tsUtc: "2026-12-28T00:00:03Z", triggerSource: "manual-cli", initiator: "engineer-x", actorKind: "script", action: "RUN_SCRIPT", authorizationRef: "", objectRef: "x", idempotencyKey: "k-noauth" });
    r = mod.evaluateUnresolvedOperations({ journal: j.listEntries(), unacknowledgedOutbox: [], t3OpenQuestions: [] });
    expect(r.pass).toBe(false);
    // 补授权但尚无回执（INTENT）→ 仍拒
    j.addAuthorizationRef("a-manual-noauth", "DEV-033");
    r = mod.evaluateUnresolvedOperations({ journal: j.listEntries(), unacknowledgedOutbox: [], t3OpenQuestions: [] });
    expect(r.pass).toBe(false);
    // 给 CONFIRMED 但空回执 → 仍拒
    j.recordReceipt("a-manual-noauth", { status: "CONFIRMED", receiptRef: "", tsUtc: "2026-12-28T00:00:04Z" });
    r = mod.evaluateUnresolvedOperations({ journal: j.listEntries(), unacknowledgedOutbox: [], t3OpenQuestions: [] });
    expect(r.pass).toBe(false);
    expect(j.listUnresolved().some((e: { actionId: string }) => e.actionId === "a-manual-noauth")).toBe(true);

    // 补上真实回执 → 该项关闭，且历史追加保留不删旧记录
    j.recordReceipt("a-manual-noauth", { status: "CONFIRMED", receiptRef: "exit-0-log-sha256", tsUtc: "2026-12-28T00:00:06Z" });
    expect(j.getHistory("a-manual-noauth").length).toBeGreaterThanOrEqual(3);
    r = mod.evaluateUnresolvedOperations({ journal: j.listEntries(), unacknowledgedOutbox: [], t3OpenQuestions: [] });
    expect(r.pass).toBe(true);

    // 2) 即便 T3 待答列表为 []，仍有未确认 outbox 投递 → 必须 FAIL（直击旧 G09 漏洞）
    r = mod.evaluateUnresolvedOperations({ journal: j.listEntries(), unacknowledgedOutbox: [{ outboxId: "ob-pending" }], t3OpenQuestions: [] });
    expect(r.pass).toBe(false);
    r = mod.evaluateUnresolvedOperations({ journal: j.listEntries(), unacknowledgedOutbox: [], t3OpenQuestions: [{ runId: "r", waitName: "gate" }] });
    expect(r.pass).toBe(false);
    j.close();
  });
});

describe("R2-D A1 时间门限与 #success 判定 + 已签矩阵不可覆盖保护", () => {
  it("A1 判定纯函数：location.hash='#success' 正确识别；过期案例绝不被 '#success'!=='success' 恒真漏洞放行；超时/双请求拒绝", async () => {
    const t = await import("../lib/a1-timing.mts");
    expect(t.normalizeLocationHash("#success")).toBe("success");
    expect(t.normalizeLocationHash("success")).toBe("success");
    expect(t.judgeA1LoginCase({ cdpLoginRequests: 1, locationHash: "#success", elapsedToSuccessMs: 245, message: "登录成功" }, { expectSuccess: true }).pass).toBe(true);
    // 过期场景若发生跳转到 #success，旧脚本 val2.hash !== "success" 为 true（bug！），新判定必须 false
    expect(t.judgeA1LoginCase({ cdpLoginRequests: 1, locationHash: "#success", elapsedToSuccessMs: 245, message: "登录成功" }, { expectSuccess: false }).pass).toBe(false);
    // 过期正常留登录页且显示失效提示才 PASS
    expect(t.judgeA1LoginCase({ cdpLoginRequests: 1, locationHash: "", elapsedToSuccessMs: null, message: "账号已失效" }, { expectSuccess: false }).pass).toBe(true);
    // 双请求拒绝、超时（3001ms）拒绝
    expect(t.judgeA1LoginCase({ cdpLoginRequests: 2, locationHash: "#success", elapsedToSuccessMs: 100, message: "登录成功" }, { expectSuccess: true }).pass).toBe(false);
    expect(t.judgeA1LoginCase({ cdpLoginRequests: 1, locationHash: "#success", elapsedToSuccessMs: 3001, message: "登录成功" }, { expectSuccess: true }).pass).toBe(false);
    expect(t.evaluateDeadlineMs(2999, 3000)).toBe(true);
    expect(t.evaluateDeadlineMs(3000, 3000)).toBe(true);
    expect(t.evaluateDeadlineMs(3001, 3000)).toBe(false);
    expect(t.evaluateDeadlineMs(Number.NaN, 3000)).toBe(false);
  });

  it("a1-final-evidence.mts 源码不再使用 val.hash !== 'success' 无 # 错配和固定 2999<=3000 常量比较冒充实测", () => {
    const src = readFileSync(join(ROOT, "scripts/a1-final-evidence.mts"), "utf8");
    expect(src.includes('val1.hash === "success"')).toBe(false);
    expect(src.includes('val2.hash !== "success"')).toBe(false);
    expect(src.includes("2999 <= 3000")).toBe(false);
    expect(src.includes("<T,")).toBe(true); // TS7060 修复（.mts 泛型箭头带逗号）
  });

  it("已签 g01-g09-matrix.json 受保护：写入计划自动改道 recheck 路径，绝不覆盖签署绑定文件", async () => {
    const g = await import("../lib/matrix-guard.mts");
    const dir = tempDir();
    const signedFile = join(dir, "g01-g09-matrix.json");
    writeFileSync(signedFile, '{"signed":true}');
    const signedSha = sha256(readFileSync(signedFile));
    const plan = g.planMatrixOutput({
      defaultTarget: signedFile,
      recheckTarget: join(dir, "recheck", "g01-g09-matrix-recheck.json"),
      signedMatrixSha256: signedSha,
    });
    expect(plan.redirected).toBe(true);
    expect(plan.targetPath).not.toBe(signedFile);
    // 未签署目标则原路径写入
    const plan2 = g.planMatrixOutput({
      defaultTarget: join(dir, "fresh-matrix.json"),
      recheckTarget: join(dir, "recheck2.json"),
      signedMatrixSha256: signedSha,
    });
    expect(plan2.redirected).toBe(false);
  });
});
