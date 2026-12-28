// R6 三视图持久控制台服务器（DEV-033）：项目配置 / 收件评审 / 运行验收。
// 与旧 U01 内存契约 API（api.ts/http-server.ts）完全解耦、不改动旧文件：
//   - 所有状态写入 SQLite（console_kv / console_chat / console_proposals / console_runs / console_audit），进程重启后完整恢复；
//   - 正式批准只调用注入的 GateEnginePort（生产接 createMultiChannelSigner 引擎，选项固定 approve/reject）；
//   - Chat 永不代签；拒绝无意见挂起 SUSPENDED_AWAITING_REVISION_NOTES，有意见交设计修订回调；
//   - 暂停/取消必须经 runtimeControl 真实读回执行端停写/退出才显示已确认；未读回一律显示未确认。
import http from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { renderConsoleHtml } from "./ui-html";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");
type Db = InstanceType<typeof DatabaseSync>;

export interface GateView {
  decisionId: string;
  kind: string;
  title: string;
  status: string;
  finalChoice: string | null;
  executionHold: boolean;
  options: string[];
  executionAllowed?: boolean;
  revisionNotes?: string;
}

export interface GateEnginePort {
  open(input: { decisionId: string; kind: string; title: string; body: string; bindingDigest: string }): Promise<GateView>;
  vote(input: { decisionId: string; choice: string; actorRef: string; quote?: string }): Promise<GateView>;
  suspend(decisionId: string): GateView;
  recordRevisionNotes(input: { decisionId: string; notes: string }): GateView;
  get(decisionId: string): GateView | null;
  list(): GateView[];
}

export interface RuntimeControlPort {
  requestPause(runId: string): Promise<{ requested: boolean; detail?: string }>;
  readbackPause(runId: string): Promise<{ stoppedWriting: boolean; evidence: string }>;
  requestCancel(runId: string): Promise<{ requested: boolean; detail?: string }>;
  readbackCancel(runId: string): Promise<{ cancelled: boolean; status: string; evidence: string }>;
}

export interface PersistentConsoleOptions {
  dbPath: string;
  csrfToken?: string;
  sessionToken?: string;
  inboxDbPath?: string;
  daemonDataDir?: string;
  wikiDir?: string;
  defaultRoleModels?: Record<string, string>;
  defaultSources?: Array<Record<string, unknown>>;
  gateEngine?: GateEnginePort;
  runtimeControl?: RuntimeControlPort;
  onRevisionNotes?: (input: { decisionId: string; kind: string; notes: string }) => Promise<{ action: string; newDecisionId?: string } | void>;
  nowUtc?: () => string;
}

interface RunRow {
  runId: string; taskId: string; harness: string; model: string; writeScope: unknown; dependencies: unknown;
  budget: { used?: number; limit?: number } & Record<string, unknown>;
  stage: string; pauseState: string; pauseDetail: string; acEvidence: unknown[]; deliveryReadback: unknown; updatedAt: string;
}

export function computeJsonDiff(before: unknown, after: unknown, basePath = ""): Array<{ path: string; before: unknown; after: unknown }> {
  const out: Array<{ path: string; before: unknown; after: unknown }> = [];
  if (before !== null && after !== null && typeof before === "object" && typeof after === "object" && Array.isArray(before) === Array.isArray(after)) {
    const keys = new Set([...Object.keys(before as object), ...Object.keys(after as object)]);
    for (const k of [...keys].sort()) out.push(...computeJsonDiff((before as Record<string, unknown>)[k], (after as Record<string, unknown>)[k], basePath ? `${basePath}.${k}` : k));
    return out;
  }
  if (JSON.stringify(before) !== JSON.stringify(after)) out.push({ path: basePath || "$", before: before === undefined ? null : before, after: after === undefined ? null : after });
  return out;
}

const APPROVAL_CHAT_RE = /(我批准|同意上线|同意发布|同意合并|批准上线|请批准|^\s*同意\s*$|\bapprove\b|\baccept\b)/i;

export async function startPersistentConsoleServer(opts: PersistentConsoleOptions, port = 0): Promise<{
  server: http.Server;
  port: number;
  host: string;
  url: string;
  close(): Promise<void>;
}> {
  mkdirSync(path.dirname(path.resolve(opts.dbPath)), { recursive: true });
  const db: Db = new DatabaseSync(path.resolve(opts.dbPath));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS console_kv (k TEXT PRIMARY KEY, v_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS console_chat (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, text TEXT NOT NULL, ts_utc TEXT NOT NULL, requires_formal INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS console_proposals (id TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL, spec_json TEXT NOT NULL, status TEXT NOT NULL, binding_digest TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (id, revision));
    CREATE TABLE IF NOT EXISTS console_runs (run_id TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS console_audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, ts_utc TEXT NOT NULL, action TEXT NOT NULL, detail_json TEXT NOT NULL);
  `);

  const csrfToken = opts.csrfToken ?? randomBytes(24).toString("hex");
  const sessionToken = opts.sessionToken ?? randomBytes(24).toString("hex");
  const nowUtc = opts.nowUtc ?? (() => new Date().toISOString());

  function kvGet<T>(key: string): T | null {
    const r = db.prepare("SELECT v_json FROM console_kv WHERE k = ?").get(key) as { v_json: string } | undefined;
    return r ? (JSON.parse(r.v_json) as T) : null;
  }
  function kvSet(key: string, value: unknown): void {
    db.prepare("INSERT INTO console_kv (k, v_json) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v_json = excluded.v_json").run(key, JSON.stringify(value));
  }
  function audit(action: string, detail: unknown): void {
    db.prepare("INSERT INTO console_audit (ts_utc, action, detail_json) VALUES (?, ?, ?)").run(nowUtc(), action, JSON.stringify(detail ?? {}));
  }

  const defaultSources = opts.defaultSources ?? [
    { id: "dir1", kind: "directory", ref: "approved-inbox", enabled: true },
    { id: "bot1", kind: "bot", ref: "t3chat", enabled: true },
  ];
  const initialConfig = kvGet<Record<string, any>>("projectConfig") ?? {
    projectName: "ASEF Local Trial Project",
    deliveryCap: "EXPORT_ONLY",
    roleModels: opts.defaultRoleModels ?? { draft: "codex/codex", implementer: "kimi-code/kimi-for-coding", review: "opencode/glm-5.3-flash" },
    sources: defaultSources,
    lastSyncAt: nowUtc(),
  };
  if (!kvGet("projectConfig")) kvSet("projectConfig", initialConfig);

  function readInboxSafe(): { events: Array<Record<string, unknown>>; total: number; pendingOutbox: number | null; quarantined: number | null; readError: string | null } {
    if (!opts.inboxDbPath || !existsSync(opts.inboxDbPath)) {
      return { events: [], total: 0, pendingOutbox: null, quarantined: null, readError: opts.inboxDbPath ? "inbox.db file not found" : "inboxDbPath not configured (backlog unknown, not assumed zero)" };
    }
    let rdb: Db | null = null;
    try {
      rdb = new DatabaseSync(path.resolve(opts.inboxDbPath), { readOnly: true }) as unknown as Db;
      const tables = new Set((rdb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((t) => String(t.name)));
      if (!tables.has("inbox_event")) return { events: [], total: 0, pendingOutbox: null, quarantined: 0, readError: "inbox_event table not present yet" };
      const evRows = rdb.prepare("SELECT source_instance, object_id, revision, operation, state, payload_json FROM inbox_event ORDER BY id ASC LIMIT 500").all() as Array<Record<string, unknown>>;
      const events = evRows.map((r) => {
        let p: Record<string, unknown> = {};
        try { p = JSON.parse(String(r.payload_json)) as Record<string, unknown>; } catch { /* ignore */ }
        return { sourceInstance: String(r.source_instance), objectId: String(r.object_id), revision: String(r.revision ?? ""), operation: String(r.operation ?? ""), state: String(r.state), excerpt: String(p.excerpt ?? p.message ?? "").slice(0, 200), payload: p };
      });
      const total = Number((rdb.prepare("SELECT COUNT(*) AS c FROM inbox_event").get() as { c: number | bigint }).c);
      const pendingOutbox = tables.has("outbox") ? Number((rdb.prepare("SELECT COUNT(*) AS c FROM outbox WHERE status = 'PENDING'").get() as { c: number | bigint }).c) : null;
      const quarantined = tables.has("inbox_quarantine") ? Number((rdb.prepare("SELECT COUNT(*) AS c FROM inbox_quarantine").get() as { c: number | bigint }).c) : 0;
      return { events, total, pendingOutbox, quarantined, readError: null };
    } catch (e) {
      return { events: [], total: 0, pendingOutbox: null, quarantined: null, readError: e instanceof Error ? e.message : String(e) };
    } finally {
      try { rdb?.close(); } catch { /* ignore */ }
    }
  }

  function configView() {
    const cfg = kvGet<Record<string, any>>("projectConfig")!;
    const inbox = readInboxSafe();
    const gaps: string[] = [];
    if (inbox.readError) gaps.push("收件箱读取异常：" + inbox.readError + "（不当作 0 积压放行）");
    if ((inbox.pendingOutbox ?? 0) > 0) gaps.push(`仍有 ${inbox.pendingOutbox} 条 outbox 待投递积压`);
    if ((inbox.quarantined ?? 0) > 0) gaps.push(`有 ${inbox.quarantined} 条隔离/冲突事件待人工仲裁`);
    for (const s of cfg.sources ?? []) if (s.revoked) gaps.push(`来源 ${String(s.id)} 已撤回停用`);
    const proposals = (db.prepare("SELECT COUNT(*) AS c FROM console_proposals").get() as { c: number | bigint });
    if (Number(proposals.c) === 0) gaps.push("尚未有持久化 Spec-Package 版本进入评审库");
    return {
      projectName: cfg.projectName, deliveryCap: cfg.deliveryCap, roleModels: cfg.roleModels, sources: cfg.sources,
      lastSyncAt: cfg.lastSyncAt,
      backlog: { pendingOutbox: inbox.pendingOutbox, quarantined: inbox.quarantined ?? 0, inboxTotal: inbox.total, readError: inbox.readError },
      gaps,
    };
  }

  function wikiPagesList() {
    if (!opts.wikiDir || !existsSync(opts.wikiDir)) return [];
    const out: Array<{ file: string; title: string; url: string }> = [];
    for (const f of readdirSync(opts.wikiDir)) {
      if (!f.endsWith(".md")) continue;
      const text = readFileSync(path.join(opts.wikiDir, f), "utf8");
      const title = (/^#\s+(.+)$/m.exec(text)?.[1] ?? f).trim();
      out.push({ file: f, title, url: `/api/wiki/page?file=${encodeURIComponent(f)}` });
    }
    return out;
  }

  function readRun(row: { payload_json: string }): RunRow {
    return JSON.parse(row.payload_json) as RunRow;
  }

  async function handleApi(method: string, urlPath: string, query: URLSearchParams, body: any, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const send = (status: number, obj: unknown) => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify(obj));
    };

    if (method === "GET" && urlPath === "/api/session") {
      res.setHeader("set-cookie", `asef_session=${sessionToken}; Path=/; HttpOnly; SameSite=Strict`);
      send(200, { ok: true, csrfToken });
      return;
    }
    if (method === "GET" && urlPath === "/api/wiki/page") {
      const f = String(query.get("file") ?? "");
      if (!opts.wikiDir || !/^[\w\-.一-鿿]+\.md$/.test(f) || f.includes("..")) { send(400, { error: "INVALID_WIKI_FILENAME" }); return; }
      const fp = path.resolve(opts.wikiDir, f);
      if (!fp.startsWith(path.resolve(opts.wikiDir) + path.sep) || !existsSync(fp)) { send(404, { error: "WIKI_PAGE_NOT_FOUND" }); return; }
      res.statusCode = 200; res.setHeader("content-type", "text/plain; charset=utf-8"); res.end(readFileSync(fp, "utf8"));
      return;
    }

    if (method === "POST") {
      const tokenOk = req.headers["x-csrf-token"] === csrfToken;
      const cookie = String(req.headers.cookie ?? "");
      const sessionOk = cookie.split(";").some((c) => c.trim() === `asef_session=${sessionToken}`);
      const origin = typeof req.headers.origin === "string" ? req.headers.origin : null;
      const originOk = !origin || origin === `http://127.0.0.1:${portActual}` || origin === `http://localhost:${portActual}`;
      if (!tokenOk || !sessionOk || !originOk) {
        send(403, { error: "CSRF_OR_ORIGIN_OR_SESSION_REJECTED" });
        return;
      }
    }

    try {
      if (method === "GET" && urlPath === "/api/view/config") { send(200, configView()); return; }

      if (method === "POST" && urlPath === "/api/view/config") {
        const cfg = kvGet<Record<string, any>>("projectConfig")!;
        if (body?.deliveryCap !== undefined && body.deliveryCap !== cfg.deliveryCap) {
          if (!["EXPORT_ONLY", "PR_ONLY", "STAGING", "PRODUCTION"].includes(String(body.deliveryCap))) { send(400, { error: "INVALID_DELIVERY_CAP" }); return; }
          if (body.deliveryCap === "PRODUCTION" || body.deliveryCap === "STAGING") {
            audit("DELIVERY_CAP_ESCALATION_BLOCKED", { attempted: body.deliveryCap });
            send(409, { error: "DELIVERY_CAP_ESCALATION_REQUIRES_SEPARATE_H2_AUTHORIZATION", code: "CAP_ESCALATION_BLOCKED" });
            return;
          }
          // 只允许下调到 EXPORT_ONLY
          cfg.deliveryCap = body.deliveryCap;
        }
        if (body?.projectName !== undefined) cfg.projectName = String(body.projectName).slice(0, 200);
        if (body?.roleModels !== undefined) {
          if (!body.roleModels || typeof body.roleModels !== "object" || Array.isArray(body.roleModels) || !Object.values(body.roleModels).every((v) => typeof v === "string" && v.trim().length > 0)) {
            send(400, { error: "ROLE_MODELS_MUST_BE_NONEMPTY_STRING_MAP" }); return;
          }
          cfg.roleModels = body.roleModels;
        }
        cfg.lastSyncAt = nowUtc();
        kvSet("projectConfig", cfg);
        audit("CONFIG_UPDATED", { projectName: cfg.projectName, deliveryCap: cfg.deliveryCap, roleModels: cfg.roleModels });
        send(200, configView());
        return;
      }

      if (method === "POST" && (urlPath === "/api/sources/revoke" || urlPath === "/api/sources/restore")) {
        const cfg = kvGet<Record<string, any>>("projectConfig")!;
        const srcId = String(body?.sourceId ?? "");
        const src = (cfg.sources ?? []).find((s: Record<string, unknown>) => String(s.id) === srcId);
        if (!src) { send(404, { error: "SOURCE_NOT_FOUND" }); return; }
        const revDir = opts.daemonDataDir ? path.join(opts.daemonDataDir, "revoked-sources") : null;
        const revFile = revDir ? path.join(revDir, `${srcId.replace(/[^A-Za-z0-9_-]/g, "_")}.json`) : null;

        if (urlPath === "/api/sources/revoke") {
          src.revoked = true;
          src.revokedAtUtc = nowUtc();
          src.revokeReason = String(body?.reason ?? "operator revoke");
          if (revDir && revFile) {
            mkdirSync(revDir, { recursive: true });
            writeFileSync(revFile, JSON.stringify({ revokedAtUtc: src.revokedAtUtc, reason: src.revokeReason, by: "console" }, null, 2), "utf8");
          }
          audit("SOURCE_AUTHORIZATION_REVOKED", { sourceId: srcId, reason: src.revokeReason, revocationFileWritten: Boolean(revFile) });
          kvSet("projectConfig", cfg);
          send(200, { ok: true, source: src, revocationFilePath: revFile });
          return;
        } else {
          const authRef = String(body?.authorizationRef ?? "").trim();
          if (!authRef) { send(400, { error: "RESTORE_REQUIRES_AUTHORIZATION_REF" }); return; }
          src.revoked = false;
          src.restoredWithAuthorization = authRef;
          src.restoredAtUtc = nowUtc();
          if (revFile && existsSync(revFile)) {
            try { (await import("node:fs")).rmSync(revFile, { force: true }); } catch { /* ignore */ }
          }
          audit("SOURCE_AUTHORIZATION_RESTORED", { sourceId: srcId, authorizationRef: authRef });
          kvSet("projectConfig", cfg);
          send(200, { ok: true, source: src });
          return;
        }
      }

      if (method === "GET" && urlPath === "/api/view/review") {
        const inbox = readInboxSafe();
        const proposals = (db.prepare("SELECT id, revision, title, status, binding_digest AS bindingDigest, created_at AS createdAt FROM console_proposals ORDER BY created_at DESC, revision DESC LIMIT 50").all() as Array<Record<string, unknown>>);
        const chat = (db.prepare("SELECT id, role, text, ts_utc AS tsUtc, requires_formal AS requiresFormal FROM console_chat ORDER BY id DESC LIMIT 60").all() as Array<Record<string, unknown>>).map((c) => ({ ...c, requiresFormal: Boolean(c.requiresFormal) })).reverse();
        send(200, {
          inbox: { events: inbox.events, total: inbox.total, pendingOutbox: inbox.pendingOutbox, readError: inbox.readError },
          proposals, specDiffsAvailable: proposals.length >= 2, wikiPages: wikiPagesList(), chat,
          gates: opts.gateEngine ? opts.gateEngine.list() : [],
          gateEngineConfigured: Boolean(opts.gateEngine),
        });
        return;
      }

      if (method === "POST" && urlPath === "/api/review/chat") {
        const text = String(body?.text ?? "").trim();
        if (!text) { send(400, { error: "CHAT_TEXT_REQUIRED" }); return; }
        const looksLikeApproval = APPROVAL_CHAT_RE.test(text);
        const r = db.prepare("INSERT INTO console_chat (role, text, ts_utc, requires_formal) VALUES ('user', ?, ?, ?)")
          .run(text, nowUtc(), looksLikeApproval ? 1 : 0);
        audit("CHAT_MESSAGE", { id: Number(r.lastInsertRowid), requiresFormalTodo: looksLikeApproval, chatApproved: false });
        send(200, { ok: true, requiresFormalTodo: looksLikeApproval, chatApproved: false, note: looksLikeApproval ? "聊天中的批准话术不代签；请使用正式签署卡 approve。" : "已记录" });
        return;
      }

      if (method === "POST" && urlPath === "/api/review/proposal") {
        const id = String(body?.id ?? "").trim();
        if (!id || body?.spec === undefined) { send(400, { error: "PROPOSAL_ID_AND_SPEC_REQUIRED" }); return; }
        const prev = db.prepare("SELECT MAX(revision) AS m FROM console_proposals WHERE id = ?").get(id) as { m: number | null };
        const revision = Number(prev.m ?? 0) + 1;
        const specJson = JSON.stringify(body.spec);
        const digest = "sha256:" + createHash("sha256").update(specJson, "utf8").digest("hex");
        db.prepare("INSERT INTO console_proposals (id, revision, title, spec_json, status, binding_digest, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(id, revision, String(body.title ?? id), specJson, String(body.status ?? "DRAFT"), digest, nowUtc());
        audit("PROPOSAL_REVISION_SAVED", { id, revision, digest });
        send(200, { ok: true, id, revision, bindingDigest: digest });
        return;
      }

      if (method === "GET" && urlPath === "/api/review/spec-diff") {
        const rows = db.prepare("SELECT id, revision, spec_json FROM console_proposals ORDER BY created_at DESC, revision DESC LIMIT 10").all() as Array<{ id: string; revision: number; spec_json: string }>;
        if (rows.length < 2) { send(200, { available: false, reason: "fewer than 2 revisions", diffs: [] }); return; }
        const latestId = rows[0]!.id;
        const same = rows.filter((r) => r.id === latestId).slice(0, 2);
        if (same.length < 2) {
          // 取全库最新两条不同版本兜底
          const two = rows.slice(0, 2);
          const diffs = computeJsonDiff(JSON.parse(two[1]!.spec_json), JSON.parse(two[0]!.spec_json));
          send(200, { available: true, fromRevision: two[1]!.revision, toRevision: two[0]!.revision, diffs });
          return;
        }
        const diffs = computeJsonDiff(JSON.parse(same[1]!.spec_json), JSON.parse(same[0]!.spec_json));
        send(200, { available: true, proposalId: latestId, fromRevision: same[1]!.revision, toRevision: same[0]!.revision, diffs });
        return;
      }

      if (method === "POST" && urlPath === "/api/gates") {
        if (!opts.gateEngine) { send(503, { error: "GATE_ENGINE_NOT_CONFIGURED" }); return; }
        const decisionId = String(body?.decisionId ?? ("GATE-" + nowUtc().slice(0, 10).replace(/-/g, "") + "-" + randomBytes(5).toString("hex")));
        const g = await opts.gateEngine.open({
          decisionId, kind: String(body?.kind ?? "H1"), title: String(body?.title ?? "决定"), body: String(body?.body ?? ""),
          bindingDigest: /^sha256:[0-9a-f]{64}$/.test(String(body?.bindingDigest ?? "")) ? String(body.bindingDigest) : "sha256:" + createHash("sha256").update(String(body?.title ?? "") + decisionId).digest("hex"),
        });
        audit("GATE_OPENED", { decisionId, kind: g.kind });
        send(200, { ok: true, gate: g });
        return;
      }

      if (method === "POST" && urlPath.startsWith("/api/gates/") && urlPath.endsWith("/action")) {
        if (!opts.gateEngine) { send(503, { error: "GATE_ENGINE_NOT_CONFIGURED" }); return; }
        const decisionId = decodeURIComponent(urlPath.slice("/api/gates/".length, -"/action".length));
        const existing = opts.gateEngine.get(decisionId);
        if (!existing) { send(404, { error: "GATE_NOT_FOUND" }); return; }
        const action = String(body?.action ?? "");
        const notes = String(body?.notes ?? "").trim();
        if (action !== "approve" && action !== "reject") { send(400, { error: "CHOICE_MUST_BE_APPROVE_OR_REJECT" }); return; }

        if (action === "approve") {
          await opts.gateEngine.vote({ decisionId, choice: "approve", actorRef: "user:operator", quote: notes || "console approve" });
          const g = opts.gateEngine.get(decisionId) ?? existing;
          audit("GATE_VOTE_SUBMITTED", { decisionId, choice: "approve", resultingStatus: g.status });
          send(200, { ok: true, gate: g });
          return;
        }

        // reject：真实记录拒绝投票；无修改意见 -> 挂起 SUSPENDED_AWAITING_REVISION_NOTES，不推进
        await opts.gateEngine.vote({ decisionId, choice: "reject", actorRef: "user:operator", quote: notes || "reject without notes yet" });
        if (!notes) {
          const suspended = opts.gateEngine.suspend(decisionId);
          audit("GATE_REJECTED_SUSPENDED", { decisionId, status: suspended.status });
          send(200, { ok: true, gate: suspended, nextAction: "WAIT_FOR_REVISION_NOTES", executionAllowed: false });
          return;
        }
        const noted = opts.gateEngine.recordRevisionNotes({ decisionId, notes });
        let hookResult: { action: string; newDecisionId?: string } | void;
        try {
          hookResult = await opts.onRevisionNotes?.({ decisionId, kind: existing.kind, notes });
        } catch (e) {
          audit("REVISION_CALLBACK_FAILED", { decisionId, error: e instanceof Error ? e.message : String(e) });
          send(202, { ok: true, gate: opts.gateEngine.get(decisionId) ?? noted, nextAction: "REVISION_CALLBACK_FAILED_RETRY_NEEDED", revisionNotes: notes, callbackError: e instanceof Error ? e.message : String(e) });
          return;
        }
        audit("GATE_REVISION_NOTES_RECEIVED", { decisionId, notes, hookAction: hookResult?.action });
        send(200, {
          ok: true, gate: opts.gateEngine.get(decisionId) ?? noted,
          nextAction: hookResult?.action ?? "DESIGN_AGENT_REVISE_SPEC_AND_REOPEN",
          revisionNotes: notes, ...(hookResult?.newDecisionId ? { newDecisionId: hookResult.newDecisionId } : {}),
        });
        return;
      }

      if (method === "GET" && urlPath === "/api/view/runs") {
        const rows = db.prepare("SELECT payload_json FROM console_runs ORDER BY updated_at DESC LIMIT 100").all() as Array<{ payload_json: string }>;
        const runs = rows.map(readRun);
        const activeRuns = runs.filter((r) => ["RUNNING", "EXECUTING", "DEV_RUNNING"].includes(r.stage) && !["PAUSED_CONFIRMED", "CANCELLED_CONFIRMED"].includes(r.pauseState));
        const activeWriters = [...new Set(activeRuns.map((r) => `${r.runId}:${r.harness}`))];
        let used = 0, limit = 0;
        for (const r of runs) {
          if (typeof r.budget?.used === "number") used += r.budget.used;
          if (typeof r.budget?.limit === "number") limit += r.budget.limit;
        }
        send(200, {
          runs, activeWriters,
          budget: { used, limit: limit || null, remaining: limit ? Math.max(0, limit - used) : null },
          gates: opts.gateEngine ? opts.gateEngine.list() : [],
        });
        return;
      }

      if (method === "POST" && urlPath === "/api/runs") {
        const runId = String(body?.runId ?? "").trim();
        if (!runId) { send(400, { error: "RUN_ID_REQUIRED" }); return; }
        const old = db.prepare("SELECT payload_json FROM console_runs WHERE run_id = ?").get(runId) as { payload_json: string } | undefined;
        const prev = old ? readRun(old) : null;
        const row: RunRow = {
          runId, taskId: String(body?.taskId ?? prev?.taskId ?? ""), harness: String(body?.harness ?? prev?.harness ?? ""),
          model: String(body?.model ?? prev?.model ?? ""), writeScope: body?.writeScope ?? prev?.writeScope ?? [],
          dependencies: body?.dependencies ?? prev?.dependencies ?? [],
          budget: body?.budget ?? prev?.budget ?? { used: 0, limit: 0 },
          stage: String(body?.stage ?? prev?.stage ?? "RUNNING"),
          pauseState: String(body?.pauseState ?? prev?.pauseState ?? "NONE"),
          pauseDetail: String(body?.pauseDetail ?? prev?.pauseDetail ?? ""),
          acEvidence: Array.isArray(body?.acEvidence) ? body.acEvidence : (prev?.acEvidence ?? []),
          deliveryReadback: body?.deliveryReadback ?? prev?.deliveryReadback ?? null,
          updatedAt: nowUtc(),
        };
        db.prepare("INSERT INTO console_runs (run_id, payload_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(run_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at")
          .run(runId, JSON.stringify(row), row.updatedAt);
        send(200, { ok: true, run: row });
        return;
      }

      if (method === "POST" && /^\/api\/runs\/[^/]+\/(pause|readback-pause|cancel)$/.test(urlPath)) {
        const m = /^\/api\/runs\/([^/]+)\/(pause|readback-pause|cancel)$/.exec(urlPath)!;
        const runId = decodeURIComponent(m[1]!);
        const kind = m[2]!;
        const old = db.prepare("SELECT payload_json FROM console_runs WHERE run_id = ?").get(runId) as { payload_json: string } | undefined;
        if (!old) { send(404, { error: "RUN_NOT_FOUND" }); return; }
        const row = readRun(old);

        if (kind === "pause") {
          if (opts.runtimeControl) await opts.runtimeControl.requestPause(runId);
        }
        if (kind === "pause" || kind === "readback-pause") {
          const rb = opts.runtimeControl ? await opts.runtimeControl.readbackPause(runId) : { stoppedWriting: false, evidence: "no runtimeControl port configured; cannot confirm stopped writing" };
          row.pauseState = rb.stoppedWriting ? "PAUSED_CONFIRMED" : "PAUSE_REQUESTED_UNCONFIRMED";
          row.pauseDetail = rb.evidence;
          if (rb.stoppedWriting) row.stage = "PAUSED";
        } else if (kind === "cancel") {
          if (opts.runtimeControl) await opts.runtimeControl.requestCancel(runId);
          const rb = opts.runtimeControl ? await opts.runtimeControl.readbackCancel(runId) : { cancelled: false, status: "UNKNOWN", evidence: "no runtimeControl port configured" };
          row.pauseState = rb.cancelled ? "CANCELLED_CONFIRMED" : "CANCEL_REQUESTED_UNCONFIRMED";
          row.pauseDetail = rb.evidence;
          row.stage = rb.cancelled ? "CANCELLED" : "CANCEL_PENDING";
        }
        row.updatedAt = nowUtc();
        db.prepare("UPDATE console_runs SET payload_json = ?, updated_at = ? WHERE run_id = ?").run(JSON.stringify(row), row.updatedAt, runId);
        audit("RUN_CONTROL_ACTION", { runId, kind, pauseState: row.pauseState, evidence: row.pauseDetail });
        send(200, { ok: true, run: row });
        return;
      }

      send(404, { error: "NOT_FOUND", path: urlPath });
    } catch (e) {
      send(500, { error: "INTERNAL_ERROR", message: e instanceof Error ? e.message : String(e) });
    }
  }

  let portActual = port;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && (u.pathname === "/" || u.pathname === "/index.html")) {
      res.setHeader("set-cookie", `asef_session=${sessionToken}; Path=/; HttpOnly; SameSite=Strict`);
      res.statusCode = 200; res.setHeader("content-type", "text/html; charset=utf-8"); res.end(renderConsoleHtml());
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => { if (chunks.reduce((a, b) => a + b.length, 0) < 4 * 1024 * 1024) chunks.push(c); });
    req.on("end", () => {
      let body: unknown = {};
      const raw = Buffer.concat(chunks).toString("utf8");
      if (raw) { try { body = JSON.parse(raw); } catch { body = { text: raw }; } }
      void handleApi(req.method ?? "GET", u.pathname, u.searchParams, body, req, res);
    });
  });

  await new Promise<void>((resolveP, rejectP) => {
    const onErr = (e: Error) => rejectP(e);
    server.once("error", onErr);
    server.listen(port, "127.0.0.1", () => { server.off("error", onErr); resolveP(); });
  });
  portActual = (server.address() as { port: number }).port;

  return {
    server, port: portActual, host: "127.0.0.1", url: `http://127.0.0.1:${portActual}`,
    close: () => new Promise<void>((resolveP) => {
      server.closeAllConnections?.();
      server.close(() => { try { db.close(); } catch { /* ignore */ } resolveP(); });
    }),
  };
}
