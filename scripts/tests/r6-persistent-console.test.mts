// DEV-033 / R6 三视图持久控制台契约测试（新写，非受保护旧件）。
// 验证：CSRF/Origin/会话防护；配置持久化与交付档位上调拒绝；来源撤回与恢复需授权；
// 真 createMultiChannelSigner 引擎驱动 approve/reject（Chat 不代签、拒绝无意见挂起、有意见重审）；
// 暂停/取消必须执行端读回确认停写/退出才显示确认；服务关闭重启后持久恢复。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startPersistentConsoleServer, type RuntimeControlPort } from "../../packages/gateway/src/console/persistent-server.ts";
import { createConsoleSignerGatePort } from "../lib/console-gate-port.mts";
import { openInboxDb } from "../../packages/runtime/src/daemon/inbox-db.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }); } catch { /* ignore */ } } });

function makeClient(baseUrl: string) {
  let cookie = "";
  let csrf = "";
  async function call(method: "GET" | "POST", path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
    const headers: Record<string, string> = { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...extraHeaders };
    const r = await fetch(baseUrl + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const setCookie = r.headers.get("set-cookie");
    if (setCookie) { const kv = setCookie.split(";")[0]; if (kv) cookie = kv; }
    const text = await r.text();
    let j: Record<string, any> = {};
    try { j = JSON.parse(text); } catch { j = { rawText: text }; }
    return { status: r.status, body: j, rawText: text };
  }
  return {
    async init() {
      const s = await call("GET", "/api/session");
      csrf = String(s.body.csrfToken ?? "");
      return { cookie, csrf };
    },
    get: (p: string) => call("GET", p),
    post: (p: string, b?: unknown) => call("POST", p, b, { "x-csrf-token": csrf }),
    postNoCsrf: (p: string, b?: unknown) => call("POST", p, b),
    postBadOrigin: (p: string, b?: unknown) => call("POST", p, b, { "x-csrf-token": csrf, origin: "http://evil.example" }),
  };
}

describe("R6 三视图持久控制台：安全门、持久化、真签署引擎与暂停读回诚实性", () => {
  it("内联前端 <script> 语法可编译且不含引号断裂的内联 onclick 拼接", async () => {
    const { renderConsoleHtml } = await import("../../packages/gateway/src/console/ui-html.ts");
    const html = renderConsoleHtml();
    const m = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(m).not.toBeNull();
    expect(() => new Function(m![1]!)).not.toThrow();
    expect(html.includes('onclick="gateAction(')).toBe(false);
  });
  it("完整端到端 API 流程与服务重启恢复", async () => {
    const base = mkdtempSync(join(tmpdir(), "r6-console-"));
    dirs.push(base);
    const consoleDb = join(base, "console.db");
    const inboxDbPath = join(base, "inbox.db");
    const gateRoot = join(base, "gates");
    const daemonDataDir = join(base, "daemon-data");
    const wikiDir = join(ROOT, "specs/b-ticket-mvp/wiki");
    mkdirSync(daemonDataDir, { recursive: true });

    // 真实 inbox.db 放 2 条事件
    const idb = openInboxDb(inboxDbPath);
    idb.receiveBatch({
      sourceInstance: "dir:s1", cursorValue: "c1",
      items: [{ deliveryId: "d1", projectId: "p", objectId: "o1", revision: "1", operation: "UPSERT", occurredAt: "t", payload: { excerpt: "用户真实需求 A" } }],
    });
    idb.close();

    const gatePort1 = createConsoleSignerGatePort({ rootDir: gateRoot });
    // 可控执行端读回开关（先未停写、后确认停写）
    const execState = { stoppedWriting: false, cancelled: false };
    const runtimeControl: RuntimeControlPort = {
      requestPause: async () => ({ requested: true, detail: "pause requested to executor" }),
      readbackPause: async () => ({ stoppedWriting: execState.stoppedWriting, evidence: execState.stoppedWriting ? "executor wrote stopped receipt" : "executor heartbeat still advancing" }),
      requestCancel: async () => ({ requested: true }),
      readbackCancel: async () => ({ cancelled: execState.cancelled, status: execState.cancelled ? "cancelled" : "running", evidence: execState.cancelled ? "process exited code 0" : "process still running" }),
    };

    const revisionCallbacks: Array<{ decisionId: string; notes: string }> = [];
    let gatePortCurrent = gatePort1;
    const hookOpenRevised = async (input: { decisionId: string; kind: string; notes: string }) => {
      revisionCallbacks.push({ decisionId: input.decisionId, notes: input.notes });
      const newId = input.decisionId + "-REV1";
      if (!gatePortCurrent.get(newId)) {
        await gatePortCurrent.open({ decisionId: newId, kind: input.kind, title: `${input.kind} 修订后重审`, body: `修改意见：${input.notes}`, bindingDigest: "sha256:" + "c".repeat(64) });
      }
      return { action: "REVISED_AND_REOPENED_H1", newDecisionId: newId };
    };

    const srv1 = await startPersistentConsoleServer({
      dbPath: consoleDb, inboxDbPath, daemonDataDir, wikiDir,
      defaultSources: [{ id: "dir1", kind: "directory", ref: "inbox", enabled: true }],
      gateEngine: gatePort1, runtimeControl, onRevisionNotes: hookOpenRevised,
    });
    const c = makeClient(srv1.url);
    await c.init();

    // 1) CSRF / 会话 / Origin 拦截
    expect((await c.postNoCsrf("/api/view/config", { projectName: "hack" })).status).toBe(403);
    expect((await c.postBadOrigin("/api/view/config", { projectName: "hack" })).status).toBe(403);

    // 2) 配置视图：修改持久保存、角色模型校验、档位上调拒绝
    const cfg0 = (await c.get("/api/view/config")).body;
    expect(cfg0.deliveryCap).toBe("EXPORT_ONLY");
    expect(cfg0.backlog.inboxTotal).toBe(1); // 真实读 inbox.db 有 1 条事件（不是硬编码 0）
    expect((await c.post("/api/view/config", { projectName: "我的新项目", roleModels: { draft: "codex/gpt-5-codex", implementer: "opencode/glm-5.3-flash" } })).status).toBe(200);
    expect((await c.post("/api/view/config", { deliveryCap: "PRODUCTION" })).status).toBe(409);
    expect((await c.post("/api/view/config", { deliveryCap: "STAGING" })).status).toBe(409);

    // 3) 来源撤回与恢复（写真实撤回文件给 asefd 用，恢复须授权依据）
    const rev = await c.post("/api/sources/revoke", { sourceId: "dir1", reason: "测试撤权" });
    expect(rev.body.source.revoked).toBe(true);
    const revFile = join(daemonDataDir, "revoked-sources", "dir1.json");
    expect(existsSync(revFile)).toBe(true);
    expect((await c.post("/api/sources/restore", { sourceId: "dir1" })).status).toBe(400);
    expect((await c.post("/api/sources/restore", { sourceId: "dir1", authorizationRef: "H2-CONSOLE-RESTORE-1" })).body.source.revoked).toBe(false);
    expect(existsSync(revFile)).toBe(false);

    // 4) 规格版本保存与差异计算 + Wiki 路径安全
    await c.post("/api/review/proposal", { id: "prop-1", title: "规格", spec: { goal: "做预约", timeout: 3000 } });
    await c.post("/api/review/proposal", { id: "prop-1", title: "规格", spec: { goal: "做预约", timeout: 2000, extra: true } });
    const diff = await c.get("/api/review/spec-diff");
    expect(diff.body.available).toBe(true);
    expect(diff.body.diffs.some((d: { path: string; before: unknown; after: unknown }) => d.path === "timeout" && d.before === 3000 && d.after === 2000)).toBe(true);
    const wikiList = (await c.get("/api/view/review")).body.wikiPages;
    expect(Array.isArray(wikiList)).toBe(true);
    if (existsSync(wikiDir)) {
      expect(wikiList.length).toBeGreaterThanOrEqual(1); // 真实 B Wiki 目录页面
      expect((await c.get("/api/wiki/page?file=" + encodeURIComponent("../../../package.json"))).status).toBe(400);
    }

    // 5) 正式决定卡（真引擎 approve/reject）：Chat 误批准 0 次；reject 无意见挂起；有意见回调重审；approve 生效
    const g1 = (await c.post("/api/gates", { kind: "H1", title: "测试 H1 门", body: "请确认", bindingDigest: "sha256:" + "1".repeat(64) })).body.gate;
    expect(g1.options).toEqual(["approve", "reject"]);

    const chatR = await c.post("/api/review/chat", { text: "我同意上线，approve！" });
    expect(chatR.body.chatApproved).toBe(false);
    expect(chatR.body.requiresFormalTodo).toBe(true);
    const afterChat = (await c.get("/api/view/review")).body.gates.find((g: { decisionId: string }) => g.decisionId === g1.decisionId);
    expect(afterChat.finalChoice).toBeNull(); // 聊天绝不能让 gate 变成 approve
    expect(afterChat.status).toBe("PENDING");

    // 拒绝无意见 -> SUSPENDED_AWAITING_REVISION_NOTES 且不推进
    const rejNoNotes = await c.post(`/api/gates/${encodeURIComponent(g1.decisionId)}/action`, { action: "reject", notes: "" });
    expect(rejNoNotes.body.gate.status).toBe("SUSPENDED_AWAITING_REVISION_NOTES");
    expect(rejNoNotes.body.gate.executionAllowed).toBe(false);

    // 另开一卡，拒绝带意见 -> 回调设计修订重开新卡（有意见重审）
    const g2 = (await c.post("/api/gates", { kind: "H1", title: "测试 H1 门2", body: "请确认", bindingDigest: "sha256:" + "2".repeat(64) })).body.gate;
    const rejNotes = await c.post(`/api/gates/${encodeURIComponent(g2.decisionId)}/action`, { action: "reject", notes: "请把验收条件补充并发冲突场景" });
    expect(rejNotes.body.nextAction).toBe("REVISED_AND_REOPENED_H1");
    expect(rejNotes.body.newDecisionId).toBe(g2.decisionId + "-REV1");
    const newGate = rejNotes.body.newDecisionId ? (await c.get("/api/view/review")).body.gates.find((x: { decisionId: string }) => x.decisionId === rejNotes.body.newDecisionId) : null;
    expect(newGate?.status).toBe("PENDING");
    expect(newGate?.options).toEqual(["approve", "reject"]);

    // 在新卡上 approve -> 引擎读回 finalChoice approve、executionHold false
    const appRes = await c.post(`/api/gates/${encodeURIComponent(newGate.decisionId)}/action`, { action: "approve", notes: "同意修订版" });
    expect(appRes.body.gate.finalChoice).toBe("approve");
    expect(appRes.body.gate.executionHold).toBe(false);

    // 6) 运行视图：暂停读回未确认前绝不显示已暂停，确认停写读回后才显示 PAUSED_CONFIRMED；AC 证据行持久
    await c.post("/api/runs", {
      runId: "run-r6-1", taskId: "task-r6-1", harness: "kimi-code", model: "kimi-for-coding",
      writeScope: ["src/**"], budget: { used: 3, limit: 10 }, stage: "DEV_RUNNING",
      acEvidence: [{ acId: "AC-01", checkId: "b-protected", suiteDigest: "sha256:abc", candidateSha: "a".repeat(40), resultIds: ["res-1"] }],
    });
    const p1 = await c.post("/api/runs/run-r6-1/pause", {});
    expect(p1.body.run.pauseState).toBe("PAUSE_REQUESTED_UNCONFIRMED"); // 执行端还没停写 -> 不能标已暂停
    execState.stoppedWriting = true;
    const p2 = await c.post("/api/runs/run-r6-1/readback-pause", {});
    expect(p2.body.run.pauseState).toBe("PAUSED_CONFIRMED");

    await c.post("/api/runs/run-r6-1/cancel", {});
    expect((await c.get("/api/view/runs")).body.runs[0].pauseState).toBe("CANCEL_REQUESTED_UNCONFIRMED");
    execState.cancelled = true;
    // cancel 每次会重新 requestCancel 再读回，测试读回确认 -> CANCELLED_CONFIRMED
    const canc = await c.post("/api/runs/run-r6-1/cancel", {});
    expect(canc.body.run.pauseState).toBe("CANCELLED_CONFIRMED");

    // 7) 关闭服务并新建全新实例（全新 gate port 实例，同一 DB 路径与 gateRoot）→ 全部状态从持久层恢复
    await srv1.close();
    gatePortCurrent = createConsoleSignerGatePort({ rootDir: gateRoot });
    const srv2 = await startPersistentConsoleServer({
      dbPath: consoleDb, inboxDbPath, daemonDataDir, wikiDir,
      gateEngine: gatePortCurrent, runtimeControl, onRevisionNotes: hookOpenRevised,
    });
    try {
      const c2 = makeClient(srv2.url);
      await c2.init();
      const cfg2 = (await c2.get("/api/view/config")).body;
      expect(cfg2.projectName).toBe("我的新项目");
      expect(cfg2.roleModels.implementer).toBe("opencode/glm-5.3-flash");
      const rev2 = (await c2.get("/api/view/review")).body;
      expect(rev2.chat.some((m: { text: string }) => m.text.includes("我同意上线"))).toBe(true); // chat 历史持久
      const gates2 = rev2.gates as Array<{ decisionId: string; status: string; finalChoice: string | null }>;
      expect(gates2.find((g) => g.decisionId === g1.decisionId)?.status).toBe("SUSPENDED_AWAITING_REVISION_NOTES");
      expect(gates2.find((g) => g.decisionId === newGate.decisionId)?.finalChoice).toBe("approve"); // engine-state.json 恢复
      const runs2 = (await c2.get("/api/view/runs")).body;
      expect(runs2.runs[0].acEvidence).toHaveLength(1);
      expect(runs2.runs[0].pauseState).toBe("CANCELLED_CONFIRMED");
      expect((await c2.get("/api/view/runs")).status).toBe(200);
      void readdirSync;
      void revisionCallbacks;
    } finally {
      await srv2.close();
    }
  }, 90000);
});
