// R4 人工门 I/O 桥（DEV-033 / R4；纯 I/O，绝不做任何业务判断，绝不自动回答 H1/H2/H3 或澄清问题）：
// 职责：
//   - pending：读取隔离 T3 Server 的开放 ask 问题（t3 workflow questions），输出精简列表供统筹向用户提问；
//   - answer：把用户在对话中亲自给出的答案（choice + 可选 reason + 用户原话引用 quote）用 t3 workflow signal 投回原 Run 原 ask；
//   - cancel：取消指定 Run 并用 thread show 读回 activeRunId === null（验证旧执行者已停写）；
//   - readback：从 inbox.db 读回 outbox / business_receipt / active_task / write_permits 真实状态。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path, { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);

export interface GateBridgeOpts {
  t3Exe: string;
  t3BaseDir: string;
  t3NodeScript?: string;
}

export function inferGateKind(askName: string, req: Record<string, unknown>): string {
  const d = req.data as Record<string, unknown> | undefined;
  if (d && typeof d.gate === "string") return d.gate;
  if (askName.startsWith("h1_")) return "H1";
  if (askName.startsWith("h2_")) return "H2";
  if (askName.startsWith("h3_")) return "H3";
  if (askName.startsWith("clarify_")) return "CLARIFY";
  return "OTHER";
}

export function buildAnswerPayload(choice: string, reason?: string): Record<string, string> {
  const c = String(choice ?? "").trim();
  if (!c) throw new Error("choice must be non-empty");
  const payload: Record<string, string> = { choice: c };
  if (reason !== undefined && String(reason).trim() !== "") payload.reason = String(reason).trim();
  return payload;
}

export function runT3Cli(opts: GateBridgeOpts, args: string[], timeoutMs = 20000): { status: number | null; stdout: string; stderr: string } {
  const full = [...args, "--base-dir", opts.t3BaseDir];
  const env = { ...process.env, T3CODE_HOME: opts.t3BaseDir, T3CODE_WORKFLOWS: join(opts.t3BaseDir, "workflows") };
  const r = opts.t3NodeScript
    ? spawnSync(process.execPath, [opts.t3NodeScript, ...full], { env, encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 })
    : spawnSync(opts.t3Exe, full, { env, encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout || "", stderr: (r.stderr || "") + (r.error ? String(r.error) : "") };
}

export function listPendingQuestions(opts: GateBridgeOpts): Array<Record<string, unknown>> {
  const r = runT3Cli(opts, ["workflow", "questions", "--json"]);
  if (r.status !== 0) throw new Error("t3 workflow questions failed: " + r.stderr.slice(0, 400));
  const raw = JSON.parse(r.stdout || "[]") as Array<Record<string, unknown>>;
  return raw.map((q) => {
    const req = (q.request ?? {}) as Record<string, unknown>;
    const askName = String(q.name ?? "");
    return {
      runId: String(q.runId ?? ""),
      name: askName,
      gate: inferGateKind(askName, req),
      title: String(req.title ?? ""),
      choices: Array.isArray(req.choices) ? req.choices : [],
      choiceDetails: req.choiceDetails ?? null,
      data: req.data ?? null,
      askedAt: q.askedAt ?? null,
    };
  });
}

export function deliverHumanAnswer(opts: GateBridgeOpts, input: {
  runId: string; askName: string; choice: string; reason?: string; idempotencyKey: string; userQuote: string;
}): { ok: boolean; stdout: string; stderr: string; signalJson: Record<string, string>; auditPath: string } {
  if (!input.userQuote || !input.userQuote.trim()) throw new Error("REFUSE_NO_USER_QUOTE: 记录人工回答必须附用户原话引用，不伪造签字");
  const signalJson = buildAnswerPayload(input.choice, input.reason);
  const r = runT3Cli(opts, [
    "workflow", "signal", JSON.stringify(signalJson),
    "--run", input.runId, "--wait", input.askName, "--id", input.idempotencyKey,
  ]);
  const ok = r.status === 0 && (/Delivered\.|Already delivered\./.test(r.stdout));
  const auditPath = join(opts.t3BaseDir, "human-bridge-audit.jsonl");
  fs.mkdirSync(path.dirname(auditPath), { recursive: true });
  fs.appendFileSync(auditPath, JSON.stringify({
    recordedAtUtc: new Date().toISOString(),
    runId: input.runId, askName: input.askName,
    signalJson, idempotencyKey: input.idempotencyKey,
    userQuoteVerbatim: input.userQuote,
    t3Exit: r.status, t3Stdout: r.stdout.trim(), t3Stderr: r.stderr.trim().slice(0, 400), ok,
  }) + "\n", "utf8");
  return { ok, stdout: r.stdout.trim(), stderr: r.stderr.trim(), signalJson, auditPath };
}

export function cancelRunAndVerifyStopped(opts: GateBridgeOpts, runId: string, reason: string): { ok: boolean; runStatus: string | null; threads: Array<{ threadId: string; status: string | null; activeRunId: string | null }>; allStopped: boolean } {
  runT3Cli(opts, ["workflow", "cancel", runId, "--reason", reason || "R4 变更中断"]);
  const sh = runT3Cli(opts, ["workflow", "show", runId, "--json"]);
  const show = JSON.parse(sh.stdout || "{}");
  const runStatus = show.run?.status ?? null;
  const tids = new Set<string>();
  for (const s of show.steps ?? []) {
    if (s.threadId && String(s.threadId).startsWith("workflow:")) tids.add(String(s.threadId));
  }
  const threads: Array<{ threadId: string; status: string | null; activeRunId: string | null }> = [];
  for (const tid of tids) {
    const tr = runT3Cli(opts, ["thread", "show", tid, "--json"]);
    try {
      const tj = JSON.parse(tr.stdout || "{}");
      const th = tj.thread ?? tj;
      threads.push({ threadId: tid, status: th.status ?? null, activeRunId: th.activeRunId ?? null });
    } catch { threads.push({ threadId: tid, status: "UNPARSED", activeRunId: "unknown" }); }
  }
  const allStopped = (runStatus === "cancelled" || runStatus === "stopped" || runStatus === "completed") && threads.every((t) => t.activeRunId === null);
  return { ok: allStopped, runStatus, threads, allStopped };
}

export function readInboxBusinessState(inboxDbPath: string): Record<string, unknown> {
  const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string) => { prepare(s: string): { all(...a: unknown[]): unknown[]; get(...a: unknown[]): unknown }; close(): void } };
  const db = new DatabaseSync(inboxDbPath);
  try {
    const safeAll = (sql: string) => { try { return db.prepare(sql).all(); } catch { return []; } };
    return {
      outbox: safeAll("SELECT outbox_id, status, run_id, created_at, updated_at FROM outbox ORDER BY created_at"),
      businessReceipts: safeAll("SELECT outbox_id, business_key, stage, run_id, detail_json, updated_at FROM business_receipt ORDER BY updated_at"),
      activeTasks: safeAll("SELECT business_key, task_id, current_revision, state, updated_at FROM active_task"),
      taskSourceRefs: safeAll("SELECT task_id, source_instance, object_id, current_revision FROM task_source_ref"),
      writePermits: safeAll("SELECT permit_id, business_key, revision, active_attempt_id, granted_at_ms, revoked_at_ms, revoke_reason FROM write_permits"),
      permitRevocations: safeAll("SELECT business_key, from_revision, to_revision, revoked_at, reason FROM permit_revocations"),
    };
  } finally { db.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const get = (flag: string): string | undefined => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const cmd = argv[0];
  const t3Exe = get("--t3-exe") ?? "D:/ASEF-T3/apps-home/.t3/runtime/versions/0.1.17/t3.exe";
  const t3BaseDir = get("--t3home") ?? process.env.ASEF_T3_BASE_DIR ?? "";
  const opts: GateBridgeOpts = { t3Exe, t3BaseDir };

  try {
    if (cmd === "pending") {
      console.log(JSON.stringify(listPendingQuestions(opts), null, 2));
    } else if (cmd === "answer") {
      const res = deliverHumanAnswer(opts, {
        runId: String(get("--run") ?? ""), askName: String(get("--wait") ?? ""),
        choice: String(get("--choice") ?? ""), ...(get("--reason") !== undefined ? { reason: get("--reason")! } : {}),
        idempotencyKey: get("--id") ?? `bridge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        userQuote: String(get("--quote") ?? ""),
      });
      console.log(JSON.stringify(res, null, 2));
      process.exit(res.ok ? 0 : 1);
    } else if (cmd === "cancel") {
      console.log(JSON.stringify(cancelRunAndVerifyStopped(opts, String(get("--run") ?? ""), String(get("--reason") ?? "R4 bridge cancel")), null, 2));
    } else if (cmd === "readback") {
      console.log(JSON.stringify(readInboxBusinessState(String(get("--db") ?? "")), null, 2));
    } else {
      console.error("Usage: r4-gate-bridge.mts pending|answer|cancel|readback --t3home <dir> [--t3-exe <exe>] ...");
      process.exit(2);
    }
  } catch (e) {
    console.error(JSON.stringify({ ok: false, error: String((e as Error)?.message ?? e) }));
    process.exit(1);
  }
}
