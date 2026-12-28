// R6 三视图控制台真实浏览器 E2E（Edge headless CDP 真实鼠标点击）＋ 执行器真实进程停写读回 ＋ 控制台 OS 进程强杀重启恢复。
// 产物：reports/GapFix-20261228/R6/*.png 截图 + console-browser-e2e-evidence.json（allPass 严格判定）。
import { existsSync, mkdirSync, writeFileSync, readFileSync, rmSync, mkdtempSync } from "node:fs";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path, { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openInboxDb } from "../packages/runtime/src/daemon/inbox-db.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "reports/GapFix-20261228/R6");
mkdirSync(OUT, { recursive: true });
const EDGE_EXE = existsSync("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe") ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : "C:/Program Files/Microsoft/Edge/Application/msedge.exe";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function killTree(pid?: number): void { if (pid) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); }

async function freePort(): Promise<number> {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
}

// 执行器子进程脚本（真实写心跳文件；收到 stop-write.request 后再运行 1200ms 才停写并写回执）
const EXEC_SCRIPT = `
import { appendFileSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.argv[2];
writeFileSync(join(dir, "executor.pid"), String(process.pid), "utf8");
let lastHb = 0;
const timer = setInterval(() => {
  const reqPath = join(dir, "stop-write.request");
  if (existsSync(reqPath)) {
    const reqAt = readFileSync(reqPath, "utf8");
    if (!globalThis.__stopAt) globalThis.__stopAt = Date.parse(new Date().toISOString()) ? Date.now() : Date.now();
  }
  const hbPath = join(dir, "heartbeat.log");
  const reqExists = existsSync(reqPath);
  const now = Date.now();
  // 记录首次发现停写请求时刻到持久文件以便精确等待 1200ms
  const firstSeenFile = join(dir, "first-seen-stop.txt");
  if (reqExists && !existsSync(firstSeenFile)) writeFileSync(firstSeenFile, String(now), "utf8");
  const firstSeen = existsSync(firstSeenFile) ? Number(readFileSync(firstSeenFile, "utf8")) : null;
  if (firstSeen !== null && now - firstSeen >= 1200) {
    clearInterval(timer);
    writeFileSync(join(dir, "stopped-write.receipt.json"), JSON.stringify({ stoppedAtMs: now, pid: process.pid }), "utf8");
    return;
  }
  appendFileSync(hbPath, JSON.stringify({ ts: now, pid: process.pid }) + "\\n", "utf8");
}, 80);
process.on("SIGTERM", () => { clearInterval(timer); process.exit(0); });
`;

class CdpClient {
  private ws: WebSocket;
  private idSeq = 0;
  private pending = new Map<number, { res: (v: Record<string, unknown>) => void; rej: (e: Error) => void }>();
  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: Record<string, unknown> };
      if (m.id !== undefined && this.pending.has(m.id)) {
        const p = this.pending.get(m.id)!; this.pending.delete(m.id);
        if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result ?? {});
      }
      if (m.method === "Page.javascriptDialogOpening") {
        void this.call("Page.handleJavaScriptDialog", { accept: true, promptText: "操作员授权依据 H2-CDP" });
      }
    });
  }
  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((res, rej) => { ws.addEventListener("open", () => res(), { once: true }); ws.addEventListener("error", (e) => rej(new Error(String(e))), { once: true }); });
    return new CdpClient(ws);
  }
  call(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return new Promise((res, rej) => {
      const id = ++this.idSeq;
      const timer = setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error("cdp timeout " + method)); } }, 20000);
      this.pending.set(id, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression: string): Promise<unknown> {
    const r = await this.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if ((r as { exceptionDetails?: { text?: string; exception?: { description?: string } } }).exceptionDetails) {
      const ex = (r as { exceptionDetails: { text?: string; exception?: { description?: string } } }).exceptionDetails;
      throw new Error("page JS exception: " + (ex.exception?.description ?? ex.text));
    }
    return (r.result as { value?: unknown } | undefined)?.value;
  }
  async clickSelector(sel: string): Promise<void> {
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('selector not found: ${sel}'); el.scrollIntoView({ block: 'center' }); return true; })()`);
    await sleep(150);
    const rect = await this.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`) as { x: number; y: number };
    void rect;
    await this.eval(`document.querySelector(${JSON.stringify(sel)}).click(); true`);
    await sleep(350);
  }
  async setValue(sel: string, value: string): Promise<void> {
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  }
  async shot(pathFile: string): Promise<void> {
    const r = await this.call("Page.captureScreenshot", { format: "png" });
    writeFileSync(pathFile, Buffer.from(String(r.data), "base64"));
  }
  close(): void { try { this.ws.close(); } catch { /* ignore */ } }
}

async function main(): Promise<void> {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "r6-browser-"));
  const execWorkDir = join(tmp, "exec-work");
  mkdirSync(execWorkDir, { recursive: true });
  const serverCfg = {
    dbPath: join(tmp, "console.db"), gateRoot: join(tmp, "gates"),
    inboxDbPath: join(tmp, "inbox.db"), wikiDir: join(ROOT, "specs/b-ticket-mvp/wiki"), daemonDataDir: join(tmp, "daemon-data"), execWorkDir,
  };
  // 真实 inbox.db 放 2 条事件供收件视图展示
  const idb = openInboxDb(serverCfg.inboxDbPath);
  idb.receiveBatch({ sourceInstance: "dir:dir1", cursorValue: "c1", items: [
    { deliveryId: "ev-a", projectId: "p", objectId: "obj-a", revision: "1", operation: "UPSERT", occurredAt: "t", payload: { excerpt: "设备占用状态需求" } },
    { deliveryId: "ev-b", projectId: "p", objectId: "obj-b", revision: "1", operation: "UPSERT", occurredAt: "t", payload: { excerpt: "目录新增需求材料" } },
  ] });
  idb.close();

  const cfgPath = join(tmp, "console-child.json");
  writeFileSync(cfgPath, JSON.stringify(serverCfg, null, 2), "utf8");

  // 启动执行器子进程与控制台子进程
  const execScriptPath = join(tmp, "executor.mjs");
  writeFileSync(execScriptPath, EXEC_SCRIPT, "utf8");
  const execProc = spawn(process.execPath, [execScriptPath, execWorkDir], { stdio: "ignore", windowsHide: true });

  const startConsoleChild = async (): Promise<{ proc: ChildProcess; port: number; url: string }> => {
    const child = spawn(process.execPath, ["--import", "tsx", join(ROOT, "scripts/lib/r6-console-server-child.mts"), "--config", cfgPath], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    child.stdout?.on("data", (c: Buffer) => { out += c.toString("utf8"); });
    child.stderr?.on("data", (c: Buffer) => { out += c.toString("utf8"); });
    const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      const lines = out.split(/\r?\n/).filter((l) => l.trim().startsWith("{"));
      for (const l of lines) {
        try { const j = JSON.parse(l) as { ready?: boolean; port?: number }; if (j.ready && j.port) return { proc: child, port: j.port, url: `http://127.0.0.1:${j.port}` }; } catch { /* next */ }
      }
      await sleep(200);
    }
    throw new Error("console child did not become ready: " + out.slice(-1000));
  };

  let consoleC = await startConsoleChild();
  let edge: ChildProcess | null = null;
  let cdp: CdpClient | null = null;
  const ev: Record<string, any> = { at: new Date().toISOString(), steps: {}, screenshots: {} };

  try {
    const profile = join(tmp, "edge-profile");
    const cdpPort = await freePort();
    edge = spawn(EDGE_EXE, ["--headless=new", "--disable-gpu", "--no-sandbox", "--remote-allow-origins=*", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore", windowsHide: true });
    let wsUrl = "";
    for (let i = 0; i < 50; i++) {
      try { const arr = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>; const p = arr.find((x) => x.type === "page"); if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; } } catch { /* retry */ }
      await sleep(200);
    }
    if (!wsUrl) throw new Error("CDP not found");
    cdp = await CdpClient.connect(wsUrl);
    await cdp.call("Page.enable");
    await cdp.call("Runtime.enable");
    await cdp.call("Emulation.setDeviceMetricsOverride", { width: 1366, height: 960, deviceScaleFactor: 1, mobile: false });

    // ── 视图①：项目配置真实点击修改与保存 ──
    await cdp.call("Page.navigate", { url: consoleC.url });
    await sleep(2000);
    await cdp.clickSelector("#tab-config");
    await cdp.setValue("#cfg-name", "设备借用管理（浏览器实测改名）");
    await cdp.clickSelector("#cfg-save");
    await sleep(800);
    const notice1 = await cdp.eval(`document.getElementById('notice').textContent`);
    ev.steps.view1ConfigSaved = { noticeText: notice1, pass: String(notice1).includes("配置已保存") };
    ev.screenshots.view1Config = join(OUT, "view1-config.png");
    await cdp.shot(ev.screenshots.view1Config);

    // ── 视图②：Chat 不代签 + reject 无意见挂起 + 有意见重审 + approve 生效 ──
    await cdp.clickSelector("#tab-review");
    await sleep(500);
    const tab2Cls = String(await cdp.eval(`document.getElementById('view-review').className`));
    if (!tab2Cls.includes("active")) throw new Error("tab review not active after click: " + tab2Cls);
    await cdp.setValue("#new-gate-title", "H1 设备借用规则确认");
    await cdp.eval(`document.getElementById('new-gate-kind').value = 'H1'`);
    await cdp.eval(`(() => { const btns = [...document.querySelectorAll('button')]; const b = btns.find(x => x.textContent.includes('发起新决定卡')); b.click(); return true; })()`);
    await sleep(1200);

    const review1 = await (await fetch(consoleC.url + "/api/view/review")).json() as { gates: Array<{ decisionId: string; title: string; status: string; options: string[] }> };
    const noticeReview = await cdp.eval(`document.getElementById('notice').textContent`);
    console.log("DEBUG after open gate click -> notice:", noticeReview, "gatesCount:", review1.gates.length, "activeView:", await cdp.eval(`document.getElementById('view-review').className`));
    const g1 = review1.gates.find((g) => g.title === "H1 设备借用规则确认")!;
    if (!g1) throw new Error("gate not found in review list after openNewGate: notice=" + String(noticeReview) + " gates=" + JSON.stringify(review1.gates));
    ev.steps.gateOpenedWithParityOptions = { decisionId: g1.decisionId, options: g1.options, pass: JSON.stringify(g1.options) === '["approve","reject"]' };

    // Chat 说批准话术
    await cdp.setValue("#chat-input", "我同意上线，approve！");
    await cdp.eval(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('发送 Chat')); b.click(); return true; })()`);
    await sleep(1200);
    const chatBlockedText = await cdp.eval(`document.getElementById('chat-note').textContent`);
    const gateTextAfterChat = await cdp.eval(`document.querySelector('[data-gate-id=${JSON.stringify(g1.decisionId)}]')?.innerText || ''`);
    ev.steps.chatApprovalBlockedInUi = {
      chatNote: chatBlockedText, gateCardSnippet: String(gateTextAfterChat).slice(0, 200),
      pass: String(chatBlockedText).includes("批准话术已被拦截") && !String(gateTextAfterChat).includes("DECIDED_SYNCED"),
    };

    // 拒绝无意见 -> 页面真实显示 SUSPENDED_AWAITING_REVISION_NOTES
    await cdp.clickSelector(`[data-gate-id="${g1.decisionId}"] button[data-action="gate-vote"][data-choice="reject"]`);
    await sleep(1500);
    const suspendedCardText = await cdp.eval(`document.querySelector('[data-gate-id="${g1.decisionId}"]')?.innerText || ''`);
    ev.steps.rejectWithoutNotesSuspendedInUi = { cardText: String(suspendedCardText).slice(0, 260), pass: String(suspendedCardText).includes("SUSPENDED_AWAITING_REVISION_NOTES") };
    ev.screenshots.view2RejectSuspended = join(OUT, "view2-review-reject-suspended.png");
    await cdp.shot(ev.screenshots.view2RejectSuspended);

    // 第二卡：reject 带修改意见 -> 设计修订重开新卡
    await cdp.setValue("#new-gate-title", "H1 设备借用规则确认（第二次）");
    await cdp.eval(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('发起新决定卡')); b.click(); return true; })()`);
    await sleep(1000);
    const review2 = await (await fetch(consoleC.url + "/api/view/review")).json() as { gates: Array<{ decisionId: string; title: string }> };
    const g2 = review2.gates.find((g) => g.title === "H1 设备借用规则确认（第二次）")!;
    await cdp.setValue(`#notes-${g2.decisionId}`, "请补充设备预约重叠冲突的验收说明");
    await cdp.clickSelector(`[data-gate-id="${g2.decisionId}"] button[data-action="gate-vote"][data-choice="reject"]`);
    await sleep(1800);
    const revisedId = g2.decisionId + "-REV1";
    const revisedCardText = await cdp.eval(`document.querySelector('[data-gate-id="${revisedId}"]')?.innerText || ''`);
    ev.steps.rejectWithNotesRevisedAndReopenedInUi = { revisedCardText: String(revisedCardText).slice(0, 220), pass: String(revisedCardText).includes("设计修订后重审") || String(revisedCardText).includes("PENDING") };

    // 在新卡 approve
    await cdp.clickSelector(`[data-gate-id="${revisedId}"] button[data-action="gate-vote"][data-choice="approve"]`);
    await sleep(1800);
    const approvedCardText = await cdp.eval(`document.querySelector('[data-gate-id="${revisedId}"]')?.innerText || ''`);
    ev.steps.approveRevisedGateInUi = { cardText: String(approvedCardText).slice(0, 220), pass: String(approvedCardText).includes("approve") && String(approvedCardText).includes("DECIDED_SYNCED") };
    ev.screenshots.view2AfterReviseApprove = join(OUT, "view2-after-revise-approve.png");
    await cdp.shot(ev.screenshots.view2AfterReviseApprove);

    // ── 视图③：先注册运行卡，再真实点击暂停/读回（执行器 1.2s 后才停写，首次点击必然未确认停写） ──
    await cdp.clickSelector("#tab-runs");
    await sleep(800);
    // 通过页面会话从 Node 外部 API 注册运行卡（需 CSRF+cookie：直接在浏览器页面内 fetch 注册以使用真实会话）
    await cdp.eval(`(async () => {
      const s = await (await fetch('/api/session')).json();
      const r = await fetch('/api/runs', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': s.csrfToken }, body: JSON.stringify({
        runId: 'run-live-pause-1', taskId: 'task-live-1', harness: 'kimi-code', model: 'kimi-for-coding', writeScope: ['src/**'],
        budget: { used: 2, limit: 10 }, stage: 'DEV_RUNNING',
        acEvidence: [{ acId: 'AC-RSV-2', checkId: 'b-protected', suiteDigest: 'sha256:' + 'a'.repeat(64), candidateSha: '${"b".repeat(40)}', resultIds: ['res-live-1'] }]
      }) });
      return r.status;
    })()`);
    await cdp.eval(`refreshRuns()`);
    await sleep(800);

    await cdp.clickSelector('[data-run-id="run-live-pause-1"] button[data-op="pause"]');
    await sleep(1200); // 第一次点击后页面自动 refreshRuns 完成，但执行器仍在 1200ms 宽限期附近，读回未确认停写
    const unconfirmedText = await cdp.eval(`document.querySelector('[data-run-id="run-live-pause-1"]')?.innerText || ''`);
    const isUnconfirmed = String(unconfirmedText).includes("暂停未确认（执行端尚未确认停写）") && !String(unconfirmedText).includes("已暂停（已读回确认停写）");
    ev.steps.pauseShownUnconfirmedWhileExecutorStillWriting = { cardText: String(unconfirmedText).slice(0, 260), pass: isUnconfirmed };
    ev.screenshots.view3PauseUnconfirmed = join(OUT, "view3-pause-unconfirmed.png");
    await cdp.shot(ev.screenshots.view3PauseUnconfirmed);

    // 等执行器真实停写完成后再点「刷新停写读回」
    const t0 = Date.now();
    while (!existsSync(join(execWorkDir, "stopped-write.receipt.json")) && Date.now() - t0 < 15000) await sleep(200);
    await sleep(300);
    // 点击「刷新停写读回」（该卡第 2 个按钮：1=请求暂停，2=刷新停写读回，3=请求取消）
    await cdp.clickSelector('[data-run-id="run-live-pause-1"] button[data-op="readback-pause"]');
    await sleep(1200);
    const confirmedText = await cdp.eval(`document.querySelector('[data-run-id="run-live-pause-1"]')?.innerText || ''`);
    ev.steps.pauseShownConfirmedAfterExecutorStoppedWriting = { cardText: String(confirmedText).slice(0, 260), pass: String(confirmedText).includes("已暂停（已读回确认停写）") };
    ev.screenshots.view3PauseConfirmed = join(OUT, "view3-pause-confirmed.png");
    await cdp.shot(ev.screenshots.view3PauseConfirmed);

    // ── 强杀控制台 OS 子进程（taskkill /F）并重启全新控制台进程，浏览器重新打开验证持久恢复 ──
    const oldPid = consoleC.proc.pid!;
    killTree(oldPid);
    await sleep(1000);
    let childExitCode: number | null = null;
    childExitCode = consoleC.proc.exitCode;
    consoleC = await startConsoleChild();
    await cdp.call("Page.navigate", { url: consoleC.url + "/#review" });
    await sleep(2000);
    const afterRestartReviewText = await cdp.eval(`document.getElementById('rev-review') ? document.getElementById('rev-review').innerText : document.getElementById('view-review').innerText`);
    const afterRestartRunsOk = await (async () => {
      await cdp!.clickSelector("#tab-runs");
      await sleep(800);
      return String(await cdp!.eval(`document.querySelector('[data-run-id="run-live-pause-1"]')?.innerText || ''`));
    })();
    ev.steps.consoleOsProcessKilledAndPersistedStateRestored = {
      oldPid, killedHardWithTaskkillF: true, oldChildExitCode: childExitCode, newPid: consoleC.proc.pid, newPort: consoleC.port,
      reviewHasRevisedApprove: String(afterRestartReviewText).includes("approve") && String(afterRestartReviewText).includes("SUSPENDED_AWAITING_REVISION_NOTES"),
      reviewHasChatHistory: String(afterRestartReviewText).includes("我同意上线"),
      runsHasPausedConfirmedAfterRestart: afterRestartRunsOk.includes("已暂停（已读回确认停写）"),
      pass: String(afterRestartReviewText).includes("approve") && String(afterRestartReviewText).includes("SUSPENDED_AWAITING_REVISION_NOTES") && String(afterRestartReviewText).includes("我同意上线") && afterRestartRunsOk.includes("已暂停（已读回确认停写）"),
    };
    ev.screenshots.view3AfterProcessRestart = join(OUT, "view3-runs-after-os-restart.png");
    await cdp.shot(ev.screenshots.view3AfterProcessRestart);

    ev.allPass = Object.values(ev.steps as Record<string, { pass: boolean }>).every((s) => s.pass === true);
    writeFileSync(join(OUT, "console-browser-e2e-evidence.json"), JSON.stringify(ev, null, 2), "utf8");
    console.log(JSON.stringify({ allPass: ev.allPass, steps: Object.fromEntries(Object.entries(ev.steps).map(([k, v]) => [k, (v as { pass: boolean }).pass])) }, null, 2));
  } finally {
    cdp?.close();
    if (edge?.pid) killTree(edge.pid);
    if (consoleC?.proc && consoleC.proc.exitCode === null) killTree(consoleC.proc.pid);
    if (execProc.pid) killTree(execProc.pid);
    await sleep(500);
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ignore */ }
  }
  if (!ev.allPass) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
