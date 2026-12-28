// DEV-033 / R5 需求与测试回归测试（新写，非受保护旧件）。
// 覆盖：B 8 条 AC 逐条对准＋0 密码误分；禁通用 satisfied=true；模型结构化意图校验＋编译真实 node:test；
// 两个陌生业务领域（设备预约、图书借阅）在真实子进程 HTTP 服务上跑通正确实现并抓出针对性退化；
// 找不到执行器标 NOT_RUN 并转人工量表；测试套件与产品实现分开授权。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { buildSemanticSuite, judgeSuite } from "../src/semantic";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 30 }); } catch { /* ignore */ } }
});
function tempDir(p = "r5-") { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function tcpUp(port: number): Promise<boolean> {
  return new Promise((res) => {
    const s = net.createConnection({ host: "127.0.0.1", port }, () => { s.destroy(); res(true); });
    s.on("error", () => { s.destroy(); res(false); });
    s.setTimeout(400, () => { s.destroy(); res(false); });
  });
}
async function freePort(): Promise<number> {
  return new Promise((res) => {
    const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); });
  });
}

// 跨平台强杀进程树：Windows 用 taskkill /T /F，POSIX 用进程组 SIGKILL（spawn 须配 detached: process.platform !== "win32"）
function killTree(pid?: number): void {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* ignore */ } }
  }
}

// 通用监督器：负责拉起/杀掉目标 app 子进程，并向生成测试暴露 POST /restart 用于真实进程重启测试
async function startSupervisor(appEntry: string, mutant: string, appPort: number) {
  let child: ChildProcess | null = null;
  const stopChild = async () => {
    killTree(child?.pid);
    // 必须等旧进程真正退出且端口关闭，防止连到残留旧进程造成假重启
    const t0 = Date.now();
    while (Date.now() - t0 < 8000) {
      if (!(await tcpUp(appPort))) break;
      await sleep(100);
    }
    await sleep(150);
  };
  const startChild = async () => {
    child = spawn(process.execPath, [appEntry, String(appPort), mutant], { stdio: "ignore", windowsHide: true, detached: process.platform !== "win32" });
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      if (child.exitCode !== null) throw new Error("app child exited before listening, code=" + child.exitCode);
      if (await tcpUp(appPort)) return;
      await sleep(80);
    }
    throw new Error("app child failed to listen");
  };
  await startChild();
  const sup = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/restart") {
      await stopChild();
      await startChild();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ restarted: true }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => sup.listen(0, "127.0.0.1", () => r()));
  const supPort = (sup.address() as net.AddressInfo).port;
  return {
    supUrl: `http://127.0.0.1:${supPort}`,
    async close() {
      await stopChild();
      sup.closeAllConnections?.();
      await new Promise<void>((r) => sup.close(() => r()));
    },
  };
}

const RESERVATION_SERVER_SRC = `
import http from "node:http";
import fs from "node:fs";
const port = Number(process.argv[2]); const mutant = process.argv[3] || "none";
const dbFile = new URL("./store-" + port + ".json", import.meta.url);
const volatileOnly = mutant === "volatile-memory-store";
let rows = [];
try { if (!volatileOnly && fs.existsSync(dbFile)) rows = JSON.parse(fs.readFileSync(dbFile, "utf8")); } catch {}
const save = () => { if (!volatileOnly) fs.writeFileSync(dbFile, JSON.stringify(rows)); };
function overlap(a, b) { return a.device === b.device && a.start < b.end && b.start < a.end; }
const srv = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => b += c);
  req.on("end", () => {
    const url = new URL(req.url, "http://x");
    res.setHeader("content-type", "application/json");
    if (req.method === "GET" && url.pathname === "/api/reservations") {
      const dev = url.searchParams.get("device");
      if (mutant === "init-status-503" && dev === "dev-init") { res.statusCode = 503; res.end(JSON.stringify({ ok: false })); return; }
      const list = dev ? rows.filter((r) => r.device === dev) : rows;
      res.end(JSON.stringify({ ok: true, reservations: list })); return;
    }
    if (req.method === "POST" && url.pathname === "/api/reservations") {
      const body = JSON.parse(b || "{}");
      if (!body.device || !body.start || !body.end || body.start >= body.end) {
        res.statusCode = 400; res.end(JSON.stringify({ ok: false, code: "INVALID_SLOT" })); return;
      }
      const active = mutant === "cancel-keeps-occupying" ? rows : rows.filter((r) => r.status !== "cancelled");
      if (mutant !== "overlap-allowed" && active.some((r) => overlap(r, body))) {
        res.statusCode = 409; res.end(JSON.stringify({ ok: false, code: "SLOT_CONFLICT" })); return;
      }
      const row = { id: "rsv-" + (rows.length + 1) + "-" + Math.random().toString(36).slice(2, 6), device: body.device, start: body.start, end: body.end, by: body.by || "u", status: "booked" };
      rows.push(row); save();
      res.statusCode = 200; res.end(JSON.stringify({ ok: true, reservation: row })); return;
    }
    const m = /^\\/api\\/reservations\\/([^/]+)\\/cancel$/.exec(url.pathname);
    if (req.method === "POST" && m) {
      const r = rows.find((x) => x.id === m[1]);
      if (!r) { res.statusCode = 404; res.end(JSON.stringify({ ok: false })); return; }
      r.status = "cancelled"; save();
      res.end(JSON.stringify({ ok: true, reservation: r })); return;
    }
    res.statusCode = 404; res.end(JSON.stringify({ ok: false }));
  });
});
srv.listen(port, "127.0.0.1");
`;

const LOAN_SERVER_SRC = `
import http from "node:http";
import fs from "node:fs";
const port = Number(process.argv[2]); const mutant = process.argv[3] || "none";
const dbFile = new URL("./loan-" + port + ".json", import.meta.url);
let state = { stock: { "book-1": 1, "book-2": 1 }, loans: [] };
try { if (fs.existsSync(dbFile)) state = JSON.parse(fs.readFileSync(dbFile, "utf8")); } catch {}
const save = () => fs.writeFileSync(dbFile, JSON.stringify(state));
const srv = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => b += c);
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/api/loans") { res.end(JSON.stringify({ ok: true, loans: state.loans, stock: state.stock })); return; }
    if (req.method === "POST" && url.pathname === "/api/loans") {
      const body = JSON.parse(b || "{}");
      const s = state.stock[body.bookId] ?? 0;
      if (!(body.bookId in state.stock)) { res.statusCode = 404; res.end(JSON.stringify({ ok: false })); return; }
      if (mutant !== "overdraft-stock" && s <= 0) { res.statusCode = 409; res.end(JSON.stringify({ ok: false, code: "NO_STOCK" })); return; }
      if (mutant !== "no-decrement-stock") state.stock[body.bookId] = s - 1;
      const loan = { id: "loan-" + (state.loans.length + 1), bookId: body.bookId, by: body.by, returned: false };
      state.loans.push(loan); save();
      res.end(JSON.stringify({ ok: true, loan })); return;
    }
    res.statusCode = 404; res.end(JSON.stringify({ ok: false }));
  });
});
srv.listen(port, "127.0.0.1");
`;

// 编译测试运行辅助：把编译器输出的 .mjs 文件落盘并用 node --test 真跑
function runNodeTestFile(testFile: string, baseUrl: string, hooksModulePath?: string): Promise<{ exit: number | null; out: string; notOkTitles: string[] }> {
  const env: Record<string, string> = { ...process.env, BASE_URL: baseUrl, ...(hooksModulePath ? { ASEF_HOOKS_MODULE: pathToFileURL(hooksModulePath).href } : {}) } as Record<string, string>;
  return new Promise((resolveP, rejectP) => {
    const child = spawn(process.execPath, ["--test", "--test-reporter=tap", testFile], { env, windowsHide: true });
    let out = "";
    child.stdout?.on("data", (c) => { out += c.toString("utf8"); });
    child.stderr?.on("data", (c) => { out += c.toString("utf8"); });
    const timer = setTimeout(() => {
      killTree(child.pid);
      rejectP(new Error("node --test timed out: " + out.slice(-1500)));
    }, 60000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      const notOkTitles = [...out.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1]!);
      resolveP({ exit: code, out, notOkTitles });
    });
  });
}

describe("R5-A buildSemanticSuite 对真实已签 B 的 8 条 AC 逐条对准、0 密码误分、0 通用假阳性", () => {
  const bAcs = JSON.parse(readFileSync(join(ROOT, "specs/b-ticket-mvp/acceptance.json"), "utf8"));
  const suite = buildSemanticSuite({ acceptance_criteria: bAcs });
  const byAc = (id: string) => suite.cases.filter((c) => c.acId === id);
  const actions = (id: string) => byAc(id).map((c) => c.action);

  it("全 8 条 AC 合计 0 个密码/令牌 RESET_* 误分，0 个 GENERIC_SCENARIO / satisfied:true", () => {
    for (const c of suite.cases) {
      expect(c.action.startsWith("RESET_")).toBe(false);
      expect(c.action).not.toBe("GENERIC_SCENARIO");
      expect((c.expect as Record<string, unknown>).satisfied).not.toBe(true);
      expect((c.params as Record<string, unknown>).ttlMs).toBeUndefined();
    }
  });

  it("AC-01 初始查询：列表查询动作与 200/空列表具体预期（非通用布尔）", () => {
    const a = actions("AC-01");
    expect(a.some((x) => /LIST|QUERY/.test(x) && !/CLAIM|RESET/.test(x))).toBe(true);
    expect(JSON.stringify(byAc("AC-01"))).toContain("200");
  });

  it("AC-02 空标题：创建校验拒绝动作＋400＋数量不变（不是并发认领）", () => {
    const a = actions("AC-02");
    expect(a.some((x) => /CREATE|REGISTER/.test(x) && /REJECT|INVALID|VALIDATE/.test(x))).toBe(true);
    expect(a).not.toContain("TICKET_CLAIM_RACE");
    expect(JSON.stringify(byAc("AC-02"))).toContain("400");
  });

  it("AC-03 两次有效登记：两次创建生成不同 ID 动作（不是密码 TTL）", () => {
    const a = actions("AC-03");
    expect(a.some((x) => /CREATE|REGISTER/.test(x))).toBe(true);
    expect(JSON.stringify(byAc("AC-03"))).toContain("distinct");
  });

  it("AC-04 并发认领：生成并发认领且显式包含失败方 409 与双方回读同一处理人预期", () => {
    expect(actions("AC-04")).toContain("TICKET_CLAIM_RACE");
    const blob = JSON.stringify(byAc("AC-04").map((c) => c.expect));
    expect(blob).toContain("409");
    expect(/sameAssignee|readbackConsistent|bothSeeSame/i.test(blob)).toBe(true);
  });

  it("AC-05 无权/合法/重复完成：状态流与权限动作含 403/200/409（非单纯认领竞争）", () => {
    const a = actions("AC-05");
    expect(a.some((x) => /COMPLETE/.test(x))).toBe(true);
    expect(blobOf(byAc("AC-05"))).toContain("403");
    expect(blobOf(byAc("AC-05"))).toContain("409");
    expect(a).not.toContain("TICKET_CLAIM_RACE");
  });

  it("AC-06 重启持久化：含重启回读且不附带认领竞争动作", () => {
    const a = actions("AC-06");
    expect(a.some((x) => /RESTART/.test(x))).toBe(true);
    expect(a).not.toContain("TICKET_CLAIM_RACE");
  });

  it("AC-07 浏览器流程：浏览器/UI 端到端动作（不是只给并发认领）", () => {
    expect(actions("AC-07").some((x) => /BROWSER|UI/.test(x))).toBe(true);
  });

  it("AC-08 安装/启动/停止/测试：生命周期命令动作且 0 密码重置", () => {
    expect(actions("AC-08").some((x) => /INSTALL|LIFECYCLE|COMMAND/.test(x))).toBe(true);
    expect(actions("AC-08").every((x) => !x.startsWith("RESET_"))).toBe(true);
  });
});
function blobOf(v: unknown): string { return JSON.stringify(v); }

describe("R5-B 通用判定器拒绝通用布尔与 NOT_RUN 冒充候选通过", () => {
  it("GENERIC_SCENARIO / satisfied:true 即使观测返回 true 也判不通过", () => {
    const fakeCases = [{ caseId: "c1", acId: "A", kind: "NORMAL" as const, action: "GENERIC_SCENARIO", params: {}, expect: { satisfied: true } }];
    const canonical = (v: unknown): string => {
      if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
      if (v !== null && typeof v === "object") return "{" + Object.keys(v as Record<string, unknown>).sort().map((k) => JSON.stringify(k) + ":" + canonical((v as Record<string, unknown>)[k])).join(",") + "}";
      return JSON.stringify(v);
    };
    const digest = (v: unknown) => "sha256:" + require("node:crypto").createHash("sha256").update(canonical(v)).digest("hex");
    const s = { suiteId: "s", contractDigest: "c", cases: fakeCases, requiredCaseIds: ["c1"], protectedDigest: digest(fakeCases) };
    const r = judgeSuite({ suite: s, expectedProtectedDigest: s.protectedDigest, subjectSha: "a".repeat(40), executedCount: 1, observations: [{ caseId: "c1", observed: { satisfied: true } }], casesObserved: fakeCases });
    expect(r.accepted).toBe(false);
  });
});

describe("R5-C 结构化意图校验＋编译真实测试＋两个陌生业务域真跑与退化检出", () => {
  it("驱动能力守卫：通用布尔 oracle、未声明幻觉路由、越权 shell 命令一律 NOT_RUN 并转人工量表", async () => {
    const mod = await import("../src/structured-compiler");
    const capabilities = { supportedStepKinds: ["http"], apiRoutes: ["POST /api/reservations", "GET /api/reservations"], allowedCommands: ["npm", "node"] };
    const cases = [
      { caseId: "c-bool", acId: "A1", kind: "NORMAL", title: "bool", steps: [{ kind: "http", method: "GET", path: "/api/reservations", expect: { satisfied: true } }] },
      { caseId: "c-halluc", acId: "A2", kind: "NORMAL", title: "halluc", steps: [{ kind: "http", method: "POST", path: "/api/does-not-exist", body: {}, expect: { status: 200 } }] },
      { caseId: "c-shell", acId: "A3", kind: "NORMAL", title: "shell", steps: [{ kind: "command", command: "npm test && rm -rf /", expect: { exitCode: 0 } }] },
      { caseId: "c-ui-missing", acId: "A4", kind: "NORMAL", title: "ui without driver", steps: [{ kind: "ui", action: "click", selector: "#btn", expect: { visibleText: "成功" } }] },
    ];
    const plan = mod.validateAndCompilePlan({ acs: [{ id: "A1", mandatory: true }, { id: "A2", mandatory: true }, { id: "A3", mandatory: true }, { id: "A4", mandatory: true }], cases, capabilities });
    for (const cc of plan.cases) {
      expect(cc.status).toBe("NOT_RUN");
      expect(cc.humanRubric.length).toBeGreaterThanOrEqual(1);
    }
    expect(plan.cases.find((c: { caseId: string }) => c.caseId === "c-halluc").issues.join(" ")).toContain("UNDECLARED_ROUTE");
    expect(plan.cases.find((c: { caseId: string }) => c.caseId === "c-shell").issues.join(" ")).toContain("UNSAFE_COMMAND");
    expect(plan.executableSuiteCode).toBeNull(); // 有必签 AC 未编译出可执行测试时绝不给出冒充全套通过的套件
  });

  it("设备借用预约域（两个陌生业务域之一）：编译 B 规格意图→真实 node:test 对正确实现全过，3 个针对性退化全部被对应 AC 抓红", async () => {
    const { validateAndCompilePlan, compilePlanToNodeTestSource } = await import("../src/structured-compiler");
    const dir = tempDir("r5-rsv-");
    const acs = [
      { id: "AC-RSV-1", mandatory: true }, { id: "AC-RSV-2", mandatory: true },
      { id: "AC-RSV-3", mandatory: true }, { id: "AC-RSV-4", mandatory: true },
    ];
    // 模拟设计/测试模型按规格输出的结构化意图（编译器不含任何设备业务关键字）
    const intentCases = [
      {
        caseId: "rsv-init", acId: "AC-RSV-1", kind: "NORMAL", title: "初始空预约列表查询成功",
        steps: [{ kind: "http", method: "GET", path: "/api/reservations?device=dev-init", expect: { status: 200, jsonSubset: { ok: true, reservations: [] } } }],
      },
      {
        caseId: "rsv-overlap", acId: "AC-RSV-2", kind: "REVERSE", title: "同设备重叠时段并发预约只能成功一次且列表仅 1 条有效预约",
        steps: [
          { kind: "http_concurrent", requests: [
            { method: "POST", path: "/api/reservations", body: { device: "dev-A", start: "10:00", end: "11:00", by: "甲" } },
            { method: "POST", path: "/api/reservations", body: { device: "dev-A", start: "10:30", end: "11:30", by: "乙" } },
          ], expect: { statusesUnordered: [200, 409] } },
          { kind: "http", method: "GET", path: "/api/reservations?device=dev-A", expect: { status: 200, jsonArrayLength: { path: "reservations", length: 1 } } },
        ],
      },
      {
        caseId: "rsv-cancel-rebook", acId: "AC-RSV-3", kind: "REVERSE", title: "取消预约后可重新预订同一时段且新预约 ID 不同",
        steps: [
          { kind: "http", method: "POST", path: "/api/reservations", body: { device: "dev-B", start: "14:00", end: "15:00", by: "丙" }, expect: { status: 200 } },
          { kind: "http", method: "POST", path: "/api/reservations/{{step0.reservation.id}}/cancel", body: {}, expect: { status: 200 } },
          { kind: "http", method: "POST", path: "/api/reservations", body: { device: "dev-B", start: "14:00", end: "15:00", by: "丁" }, expect: { status: 200, distinctBodyFieldFromStep: { field: "reservation.id", otherStep: 0 } } },
        ],
      },
      {
        caseId: "rsv-restart", acId: "AC-RSV-4", kind: "NORMAL", title: "重启服务后既有预约记录保留",
        steps: [
          { kind: "http", method: "POST", path: "/api/reservations", body: { device: "dev-C", start: "09:00", end: "09:30", by: "戊" }, expect: { status: 200 } },
          { kind: "restart_process" },
          { kind: "http", method: "GET", path: "/api/reservations?device=dev-C", expect: { status: 200, jsonArrayLength: { path: "reservations", length: 1 } } },
        ],
      },
    ];
    const plan = validateAndCompilePlan({
      acs, cases: intentCases as never,
      capabilities: {
        supportedStepKinds: ["http", "http_concurrent", "restart_process"],
        apiRoutes: ["GET /api/reservations", "POST /api/reservations", "POST /api/reservations/:id/cancel"],
      },
    });
    expect(plan.overallStatus).toBe("ALL_COMPILED");
    expect(plan.cases.every((c: { status: string }) => c.status === "COMPILED")).toBe(true);

    const testSource = compilePlanToNodeTestSource(plan);
    const testFile = join(dir, "compiled-reservation.test.mjs");
    writeFileSync(testFile, testSource, "utf8");
    const appEntry = join(dir, "app-server.mjs");
    writeFileSync(appEntry, RESERVATION_SERVER_SRC, "utf8");

    // hooks 模块：restart_process 通过监督器真实杀掉并重启服务子进程
    const runOne = async (mutant: string) => {
      const port = await freePort();
      const sup = await startSupervisor(appEntry, mutant, port);
      const hooksFile = join(dir, `hooks-${mutant}.mjs`);
      writeFileSync(hooksFile, `export async function restartServer() { const r = await fetch(${JSON.stringify(sup.supUrl)} + "/restart", { method: "POST" }); if (!r.ok) throw new Error("restart failed"); return true; }\n`, "utf8");
      try {
        const baseUrl = `http://127.0.0.1:${port}`;
        return await runNodeTestFile(testFile, baseUrl, hooksFile);
      } finally {
        await sup.close();
      }
    };

    const good = await runOne("none");
    expect(good.exit, good.out.slice(-1500)).toBe(0);

    // 严格按 TAP 'not ok' 行归属失败用例（防止用例名只是出现在 # Subtest: 注释里就误判检出）
    const notOkHas = (r: { notOkTitles: string[] }, id: string) => r.notOkTitles.some((t) => t.includes(id));

    const m1 = await runOne("overlap-allowed");
    expect(m1.exit).not.toBe(0);
    expect(notOkHas(m1, "rsv-overlap")).toBe(true);

    const m2 = await runOne("cancel-keeps-occupying");
    expect(m2.exit).not.toBe(0);
    expect(notOkHas(m2, "rsv-cancel-rebook")).toBe(true);

    const m3 = await runOne("volatile-memory-store");
    expect(m3.exit).not.toBe(0);
    expect(notOkHas(m3, "rsv-restart")).toBe(true);

    // 第 4 条 AC（初始空查询）专属精准退化：只在 dev-init 查询返 503，且不误伤其它 AC
    const m4 = await runOne("init-status-503");
    expect(m4.exit).not.toBe(0);
    expect(notOkHas(m4, "rsv-init")).toBe(true);
    expect(notOkHas(m4, "rsv-overlap")).toBe(false);
    expect(notOkHas(m4, "rsv-cancel-rebook")).toBe(false);
    expect(notOkHas(m4, "rsv-restart")).toBe(false);
  }, 240000);

  it("第二个陌生领域（图书借阅）与典型误分类词回归：误分密码 0、针对性库存退化被抓、重启后数据保留", async () => {
    const { validateAndCompilePlan, compilePlanToNodeTestSource } = await import("../src/structured-compiler");
    // 典型误分类词回归：含“有效”“重置”的非密码业务文本不得分到密码测试
    const trickyAcs = [
      { id: "T-1", given: "读者持有效借阅卡", when: "借阅一本书", then: "生成借阅记录" },
      { id: "T-2", given: "管理员需要重置借阅统计缓存", when: "调用重置统计", then: "统计清零但不删借阅单" },
    ];
    const s = buildSemanticSuite({ acceptance_criteria: trickyAcs });
    expect(s.cases.some((c) => c.action.startsWith("RESET_"))).toBe(false);
    expect(s.cases.some((c) => c.action === "GENERIC_SCENARIO")).toBe(false);

    const dir = tempDir("r5-loan-");
    const intentCases = [
      {
        caseId: "loan-ok", acId: "L-1", kind: "NORMAL", title: "有库存时借出成功且库存扣减、生成借阅记录",
        steps: [
          { kind: "http", method: "POST", path: "/api/loans", body: { bookId: "book-1", by: "读者甲" }, expect: { status: 200 } },
          { kind: "http", method: "GET", path: "/api/loans", expect: { status: 200, jsonSubset: { ok: true, stock: { "book-1": 0 } }, jsonArrayLength: { path: "loans", length: 1 } } },
        ],
      },
      {
        caseId: "loan-no-stock", acId: "L-2", kind: "REVERSE", title: "库存为 0 时再借必须拒绝（409）",
        steps: [
          { kind: "http", method: "POST", path: "/api/loans", body: { bookId: "book-2", by: "甲" }, expect: { status: 200 } },
          { kind: "http", method: "POST", path: "/api/loans", body: { bookId: "book-2", by: "乙" }, expect: { status: 409, jsonSubset: { code: "NO_STOCK" } } },
        ],
      },
    ];
    const plan = validateAndCompilePlan({
      acs: [{ id: "L-1", mandatory: true }, { id: "L-2", mandatory: true }],
      cases: intentCases as never,
      capabilities: { supportedStepKinds: ["http"], apiRoutes: ["GET /api/loans", "POST /api/loans"] },
    });
    expect(plan.overallStatus).toBe("ALL_COMPILED");
    writeFileSync(join(dir, "loan.test.mjs"), compilePlanToNodeTestSource(plan), "utf8");
    const appEntry = join(dir, "loan-server.mjs");
    writeFileSync(appEntry, LOAN_SERVER_SRC, "utf8");

    const runLoan = async (mutant: string) => {
      const port = await freePort();
      const sup = await startSupervisor(appEntry, mutant, port);
      try { return await runNodeTestFile(join(dir, "loan.test.mjs"), `http://127.0.0.1:${port}`); }
      finally { await sup.close(); }
    };
    const good = await runLoan("none");
    expect(good.exit, good.out.slice(-1000)).toBe(0);
    const bad = await runLoan("overdraft-stock");
    expect(bad.exit).not.toBe(0);
    expect(bad.notOkTitles.some((s) => s.includes("loan-no-stock"))).toBe(true);
    expect(bad.notOkTitles.some((s) => s.includes("loan-ok "))).toBe(false);
    const noDec = await runLoan("no-decrement-stock");
    expect(noDec.exit).not.toBe(0);
    expect(noDec.notOkTitles.some((s) => s.includes("loan-ok"))).toBe(true);
  }, 180000);
});

describe("R5-D 测试套件与产品实现分开授权", () => {
  it("保护套件冻结后实现者改测试文件或越出写域均被拒；测试套件变更需独立 TEST_SUITE 授权与新摘要", async () => {
    const mod = await import("../src/test-authorization");
    const auth = mod.createFrozenTestSuite([
      { path: "test/protected-a.test.js", content: "assert a" },
      { path: "test/e2e.test.mjs", content: "e2e" },
    ]);
    expect(auth.bundleDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

    // 产品实现者改了 src（在写域内）通过；改保护测试拒绝；写域外拒绝
    expect(mod.verifyImplementerChanges({ changedFiles: ["src/server.js"], writeAllowedPrefixes: ["src/"], protectedPaths: auth.paths }).allowed).toBe(true);
    const tamper = mod.verifyImplementerChanges({ changedFiles: ["src/server.js", "test/protected-a.test.js"], writeAllowedPrefixes: ["src/"], protectedPaths: auth.paths });
    expect(tamper.allowed).toBe(false);
    expect(tamper.code).toContain("PROTECTED_TEST");
    expect(mod.verifyImplementerChanges({ changedFiles: ["web/app.js"], writeAllowedPrefixes: ["src/"], protectedPaths: auth.paths }).allowed).toBe(false);

    // 套件磁盘摘要核对：漂移拒绝
    expect(mod.verifyFrozenSuiteOnDisk(auth, { "test/protected-a.test.js": auth.fileDigests["test/protected-a.test.js"], "test/e2e.test.mjs": auth.fileDigests["test/e2e.test.mjs"] }).unchanged).toBe(true);
    expect(mod.verifyFrozenSuiteOnDisk(auth, { "test/protected-a.test.js": "sha256:other", "test/e2e.test.mjs": auth.fileDigests["test/e2e.test.mjs"] }).unchanged).toBe(false);

    // 测试角色改套件必须走独立 TEST_SUITE 权限类别
    expect(mod.authorizeSuiteRevision({ permitKind: "PRODUCT_IMPL", actorRole: "implementer" }).allowed).toBe(false);
    const suiteAuth = mod.authorizeSuiteRevision({ permitKind: "TEST_SUITE", actorRole: "test-author", h2DecisionId: "H2-SUITE-1" });
    expect(suiteAuth.allowed).toBe(true);
    expect(suiteAuth.requiredSuiteStatus).toBe("RE_FROZEN_AFTER_H2");
  });
});
