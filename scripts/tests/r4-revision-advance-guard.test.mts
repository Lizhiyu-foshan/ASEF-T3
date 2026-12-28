// R4 / P1-a 运行中来源修订前进主流程守卫测试（DEV-033）：
// 1) 原 Run 第 2 轮必须同步最新修订号作为 currentBaseRevision，不得永远拿第 1 轮 loaded.revision 比对导致无限打回；
// 2) 修订前进分支必须把新修订 outbox 关联到 task_evidence，使设计角色经 collectTaskEvidence 读到新修订正文。
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { createRequire } from "node:module";
import { collectTaskEvidenceTexts, checkRevisionStateOp, grantPermitOp } from "../lib/r4-workflow-ops.mts";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ignore */ } } });

describe("R4 运行中来源修订前进：原 Run 切换新基线与吸收新正文", () => {
  it("工作流源码契约：修订前进写 task_evidence；checkRevisionState 全部用同步后的 currentBaseRevision", () => {
    const wf = readFileSync(join(ROOT, "workflows/asef-task-main-v1.ts"), "utf8");
    const idx = wf.indexOf("CHANGE_RECORDED_AWAITING_DECISION");
    expect(idx).toBeGreaterThan(0);
    const beforeChange = wf.slice(Math.max(0, idx - 1500), idx);
    expect(beforeChange).toContain("INSERT OR IGNORE INTO task_evidence");

    const chkMatches = [...wf.matchAll(/"checkRevisionState",\s*\{([^}]*)\}/g)].map((m) => m[1]);
    expect(chkMatches.length).toBeGreaterThanOrEqual(3);
    for (const body of chkMatches) {
      expect(body).not.toContain("baseRevision: loaded.revision");
    }
    expect(wf).toContain("currentBaseRevision");
    expect(wf).toContain("sync_base_rev_r");
  });

  it("程序层行为：修订 2 正文进入 task_evidence 可被 collectTaskEvidence 读取；新基线 baseRevision=2 不误判前进、旧基线=1 检出前进", () => {
    const dir = mkdtempSync(join(tmpdir(), "rev-adv-")); dirs.push(dir);
    const dbPath = join(dir, "inbox.db");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE active_task (business_key TEXT PRIMARY KEY, task_id TEXT NOT NULL, project_id TEXT NOT NULL, current_revision TEXT NOT NULL, run_ids_json TEXT NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE task_source_ref (task_id TEXT NOT NULL, source_instance TEXT NOT NULL, object_id TEXT NOT NULL, current_revision TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE task_evidence (task_id TEXT NOT NULL, outbox_id TEXT NOT NULL, delivery_id TEXT NOT NULL, inbox_event_id INTEGER NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE permit_revocations (business_key TEXT NOT NULL, from_revision TEXT NOT NULL, to_revision TEXT NOT NULL, revoked_at TEXT NOT NULL, reason TEXT NOT NULL);
      CREATE TABLE write_permits (permit_id TEXT PRIMARY KEY, business_key TEXT NOT NULL, task_id TEXT NOT NULL, revision TEXT NOT NULL, package_hash TEXT NOT NULL, contract_hash TEXT NOT NULL, active_attempt_id TEXT NOT NULL, granted_at_ms INTEGER NOT NULL, granted_at TEXT NOT NULL, revoked_at_ms INTEGER, revoke_reason TEXT);
      CREATE TABLE inbox_event (id INTEGER PRIMARY KEY, source_instance TEXT, delivery_id TEXT, payload_json TEXT, revision TEXT);
    `);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO active_task VALUES ('bk1','task-x','p1','2','[]','AWAITING_DECISION',?)").run(now);
    db.prepare("INSERT INTO task_source_ref VALUES ('task-x','dir-src','doc-1','2',?)").run(now);
    db.prepare("INSERT INTO inbox_event (id, source_instance, delivery_id, payload_json, revision) VALUES (1,'dir-src','d1',?, '1')")
      .run(JSON.stringify({ title: "工单登记", text: "工单只需支持登记标题" }));
    db.prepare("INSERT INTO inbox_event (id, source_instance, delivery_id, payload_json, revision) VALUES (2,'dir-src','d2',?, '2')")
      .run(JSON.stringify({ title: "工单登记", text: "工单增加：逾期 24 小时自动升级优先级并通知主管" }));
    // 模拟第 1 轮开发中的许可 r1 已被撤权
    grantPermitOp({ inboxDbPath: dbPath, businessKey: "bk1", taskId: "task-x", permitId: "permit-r1", revision: "1", packageHash: "sha256:a", contractHash: "sha256:c1", attemptId: "att-1" });
    db.prepare("UPDATE write_permits SET revoked_at_ms = ?, revoke_reason = 'SOURCE_REVISION_ADVANCED' WHERE permit_id = 'permit-r1'").run(Date.now() - 100);
    db.close();

    const c1 = checkRevisionStateOp({ inboxDbPath: dbPath, taskId: "task-x", baseRevision: "1" });
    expect(c1.hasAdvancedRevision).toBe(true);
    const c2 = checkRevisionStateOp({ inboxDbPath: dbPath, taskId: "task-x", baseRevision: "2" });
    expect(c2.hasAdvancedRevision).toBe(false);

    // 链接修订 2 的证据（主流程 CHANGE 分支应执行同样 INSERT OR IGNORE）
    const w = new DatabaseSync(dbPath);
    w.prepare("INSERT OR IGNORE INTO task_evidence (task_id, outbox_id, delivery_id, inbox_event_id, created_at) VALUES ('task-x','ob-r2','d2',2,?)").run(now);
    w.close();

    const items = collectTaskEvidenceTexts(dbPath, "task-x", "ob-r1");
    expect(items.some((x) => x.revision === "2" && x.text.includes("逾期 24 小时自动升级优先级"))).toBe(true);
  });

  it("runProgramStep 必须使用异步 spawn（禁止在 T3 Server 事件循环里 spawnSync 阻塞整个 Server）", () => {
    const wf = readFileSync(join(ROOT, "workflows/asef-task-main-v1.ts"), "utf8");
    const s = wf.indexOf("function runProgramStep(");
    const e = wf.indexOf("function registerProjectStep(", s);
    expect(s).toBeGreaterThan(0);
    const body = wf.slice(s, e);
    expect(body).not.toContain("spawnSync(");
    expect(body).toContain("Effect.promise(");
    expect(body).toContain("spawn(");
    expect(body).toContain("setTimeout(");
  });

  it("P1-a 跨 Run 换执行者接管护栏：continueFromRun 须核验旧 Run 终态、期望修订一致、0 未撤许可才放行接管", () => {
    const wf = readFileSync(join(ROOT, "workflows/asef-task-main-v1.ts"), "utf8");
    expect(wf).toContain("continueFromRun");
    expect(wf).toContain("verify_handover_takeover");
    expect(wf).toContain("HANDOVER_REFUSED_PREV_RUN_NOT_TERMINAL");
    expect(wf).toContain("HANDOVER_REVISION_MISMATCH");
    expect(wf).toContain("HANDOVER_ACTIVE_PERMITS_NOT_REVOKED");
    expect(wf).toContain("!owner.dispatchedNewWork && !payload.resumeFrom && !handoverVerified?.ok");
    expect(wf).toContain('":handover:"');
    const hs = wf.indexOf('step("verify_handover_takeover"');
    const he = wf.indexOf("// 非新任务", hs);
    const hBody = wf.slice(hs, he);
    expect(hBody).not.toContain("spawnSync(");
    expect(hBody).toContain("spawn(");
  });
});
