// U01 控制台安全与交互契约测试（统筹执笔 2026-12-25，G08）——测试受保护，实现方不得修改。
import { describe, it, expect } from "vitest";
import { createConsoleApi, createInMemoryConsoleState, startConsoleHttpServer, type ConsoleApiOptions } from "../src/console/index";

function mkApi(over: Partial<ConsoleApiOptions> = {}) {
  const state = createInMemoryConsoleState({
    proposals: { p1: { id: "p1", revision: 1, status: "DRAFT", goal: "工单认领与进度查询" } },
    tasks: { t1: { id: "t1", expectedVersion: 1, status: "RUNNING" } },
    decisions: { d1: { id: "d1", status: "PENDING", version: 1, expiresAt: "2026-12-26T00:00:00Z" } },
  });
  const opts: ConsoleApiOptions = {
    sessionToken: "sess-secret",
    csrfToken: "csrf-secret",
    allowedOrigins: ["http://127.0.0.1:4877"],
    nowUtc: () => "2026-12-25T12:00:00Z",
    state,
    ...over,
  };
  return { api: createConsoleApi(opts), state, opts };
}
const authHeaders = { "x-asef-session": "sess-secret", "x-asef-csrf": "csrf-secret" };

describe("U01-A 认证、CSRF 与 Origin 防护", () => {
  it("缺会话 token 一律 401（大小写混合头支持）", () => {
    const { api } = mkApi();
    expect(api.handle({ method: "GET", path: "/capabilities" }).status).toBe(401);
    expect(api.handle({ method: "GET", path: "/capabilities", headers: { "X-Asef-Session": "wrong" } }).status).toBe(401);
    expect(api.handle({ method: "GET", path: "/capabilities", headers: { "X-Asef-Session": "sess-secret" } }).status).toBe(200);
  });
  it("写请求缺 CSRF 403；跨站 Origin 拒绝 403", () => {
    const { api } = mkApi();
    expect(api.handle({ method: "POST", path: "/signals", headers: { "x-asef-session": "sess-secret" }, body: { deliveryId: "d", projectId: "p" } }).status).toBe(403);
    expect(api.handle({ method: "POST", path: "/signals", headers: { ...authHeaders, origin: "http://evil.example" }, body: { deliveryId: "d", projectId: "p" } }).status).toBe(403);
  });
});

describe("U01-B 幂等键与收件", () => {
  it("POST /signals 同幂等键重发返回原回执且不重复写；同键异内容 409", () => {
    const { api, state } = mkApi();
    const h = { ...authHeaders, "idempotency-key": "k-sig-1" };
    const r1 = api.handle({ method: "POST", path: "/signals", headers: h, body: { deliveryId: "del-1", projectId: "p", signal: { text: "故障" } } });
    const r2 = api.handle({ method: "POST", path: "/signals", headers: h, body: { deliveryId: "del-1", projectId: "p", signal: { text: "故障" } } });
    expect(r1.status).toBe(200);
    expect(r2).toEqual(r1);
    expect(state.sources).toHaveLength(1);
    const r3 = api.handle({ method: "POST", path: "/signals", headers: h, body: { deliveryId: "del-2", projectId: "p" } });
    expect(r3.status).toBe(409);
  });
  it("缺幂等键的 POST /signals 拒绝 400", () => {
    const { api } = mkApi();
    expect(api.handle({ method: "POST", path: "/signals", headers: authHeaders, body: { deliveryId: "d", projectId: "p" } }).status).toBe(400);
  });
});

describe("U01-C Chat 侧栏与正式决定严格隔离（G08 误批准 0 次）", () => {
  it("Chat 里说『同意』『我批准』绝不创建或解决任何决定，也不改提案状态", () => {
    const { api, state } = mkApi();
    const beforeDecisions = JSON.stringify(state.decisions);
    for (const text of ["同意", "我批准 H1 和 H2", "ACCEPT 上线吧", "approve release"]) {
      const r = api.handle({ method: "POST", path: "/proposals/p1/messages", headers: authHeaders, body: { message: text, expectedRevision: 1 } });
      expect(r.status).toBe(200);
      expect(r.body.requiresFormalTodo).toBe(true);
      expect(String(r.body.reply)).toContain("待办");
    }
    expect(state.proposals.p1!.status).toBe("DRAFT");
    expect(state.proposals.p1!.revision).toBe(1);
    expect(JSON.stringify(state.decisions)).toBe(beforeDecisions);
  });

  it("Chat 普通追问不改提案内容；expectedRevision 过期返回 409", () => {
    const { api, state } = mkApi();
    const snap = JSON.stringify(state.proposals.p1);
    const r = api.handle({ method: "POST", path: "/proposals/p1/messages", headers: authHeaders, body: { message: "为什么要这个约束？", expectedRevision: 1 } });
    expect(r.status).toBe(200);
    expect(r.body.requiresFormalTodo).toBe(false);
    expect(JSON.stringify(state.proposals.p1)).toBe(snap);
    expect(api.handle({ method: "POST", path: "/proposals/p1/messages", headers: authHeaders, body: { message: "hi", expectedRevision: 0 } }).status).toBe(409);
  });

  it("正式决定：正确角色与版本仅首个生效；并发/旧版本第二次拒绝且原决定不被覆盖", () => {
    const { api, state } = mkApi();
    const r1 = api.handle({ method: "POST", path: "/decisions/d1:resolve", headers: authHeaders, body: { option: "ACCEPT", actorRole: "owner", decisionRole: "owner", expectedVersion: 1, expiresAt: "2026-12-26T00:00:00Z" } });
    expect(r1.status).toBe(200);
    expect(state.decisions.d1!.option).toBe("ACCEPT");
    // 第二次拿旧卡片改 REJECT
    const r2 = api.handle({ method: "POST", path: "/decisions/d1:resolve", headers: authHeaders, body: { option: "REJECT", actorRole: "owner", decisionRole: "owner", expectedVersion: 1, expiresAt: "2026-12-26T00:00:00Z" } });
    expect(r2.status).toBe(409);
    expect(state.decisions.d1!.option).toBe("ACCEPT");
  });

  it("角色不符 403、过期决定 409 拒绝", () => {
    const { api } = mkApi();
    expect(api.handle({ method: "POST", path: "/decisions/d1:resolve", headers: authHeaders, body: { option: "ACCEPT", actorRole: "guest", decisionRole: "owner", expectedVersion: 1 } }).status).toBe(403);
    expect(api.handle({ method: "POST", path: "/decisions/d1:resolve", headers: authHeaders, body: { option: "ACCEPT", actorRole: "owner", decisionRole: "owner", expectedVersion: 1, expiresAt: "2026-12-25T11:00:00Z" } }).status).toBe(409);
  });
});

describe("U01-D 暂停/取消不谎报已停止＋HTTP 回环绑定", () => {
  it("不支持原生暂停时返回 PAUSE_PENDING_CHECKPOINT 且 confirmed=false；预期版本不符 409", () => {
    const { api, state } = mkApi();
    const r = api.handle({ method: "POST", path: "/tasks/t1:pause", headers: authHeaders, body: { commandId: "c1", expectedVersion: 1 } });
    expect(r.status).toBe(202);
    expect(r.body.confirmed).toBe(false);
    expect(state.tasks.t1!.status).toBe("PAUSE_PENDING_CHECKPOINT");
    expect(state.tasks.t1!.status).not.toBe("PAUSED");
    expect(api.handle({ method: "POST", path: "/tasks/t1:pause", headers: authHeaders, body: { commandId: "c2", expectedVersion: 1 } }).status).toBe(409);
  });

  it("HTTP 服务只绑 127.0.0.1，真实 fetch 携带会话可访问、未带 token 401", async () => {
    const { api } = mkApi();
    const s = await startConsoleHttpServer(api, 0);
    try {
      expect(s.host).toBe("127.0.0.1");
      const url = `http://127.0.0.1:${s.port}`;
      const r1 = await fetch(url + "/capabilities");
      expect(r1.status).toBe(401);
      const r2 = await fetch(url + "/capabilities", { headers: { "x-asef-session": "sess-secret" } });
      expect(r2.status).toBe(200);
      const j = await r2.json() as { ok: boolean };
      expect(j.ok).toBe(true);
    } finally {
      await s.close();
    }
  });
});
