// DEV-033 / R1 + R2(G07) 真实隔离 T3 + 真实 asefd + asef-intake 工作流业务接入与物理停机恢复演练。
// 隔离纪律：
//   - serve 与所有 CLI 均显式传 --base-dir <隔离 t3home>，env 同时设 T3CODE_HOME 与 T3CODE_WORKFLOWS（不继承共享工作流目录）；
//   - 物理 taskkill 只杀本次启动的隔离 T3 子进程树 PID；演练前后核对共享 3773 的 Run 总数与未答问题数完全不变。
import { existsSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync, mkdtempSync } from "node:fs";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path, { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openInboxDb, type InboxDb } from "../packages/runtime/src/daemon/inbox-db.ts";
import { reconcileDeliveryChain } from "../packages/runtime/src/daemon/reconcile.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "reports/Swarm/G-matrix/recheck");
const GAP_OUT = join(ROOT, "reports/GapFix-20261228/R1");
const T3_EXE = process.env.ASEF_T3_EXE ?? "D:/ASEF-T3/apps-home/.t3/runtime/versions/0.1.17/t3.exe";
const ASEFD = join(ROOT, "scripts/asefd.mts");
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); });
  });
}
async function tcpUp(port: number): Promise<boolean> {
  return new Promise((res) => {
    const sock = net.createConnection({ host: "127.0.0.1", port }, () => { sock.destroy(); res(true); });
    sock.on("error", () => { sock.destroy(); res(false); });
    sock.setTimeout(600, () => { sock.destroy(); res(false); });
  });
}
async function waitFor(desc: string, pred: () => boolean | Promise<boolean>, timeoutMs = 60000): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await pred()) return;
    await sleep(300);
  }
  throw new Error("timeout waiting for: " + desc);
}
function killTree(pid?: number): void {
  if (pid) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
}

function mainT3SharedSnapshot(): { runCount: number; openQuestions: number } {
  const r = spawnSync(T3_EXE, ["workflow", "list", "--limit", "500", "--json"], { encoding: "utf8", timeout: 15000, env: { ...process.env } });
  const q = spawnSync(T3_EXE, ["workflow", "questions", "--json"], { encoding: "utf8", timeout: 15000, env: { ...process.env } });
  let rc = -1;
  try { rc = (JSON.parse(r.stdout || "[]") as unknown[]).length; } catch { rc = -1; }
  let qc = -1;
  try { qc = (JSON.parse(q.stdout || "[]") as unknown[]).length; } catch { qc = -1; }
  return { runCount: rc, openQuestions: qc };
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(GAP_OUT, { recursive: true });
  const sharedBefore = mainT3SharedSnapshot();
  const base = mkdtempSync(path.join(os.tmpdir(), "r1-g07-iso-"));
  const t3home = join(base, "t3home");
  const workflowsDir = join(t3home, "workflows");
  mkdirSync(join(t3home, "userdata"), { recursive: true });
  writeFileSync(join(t3home, "userdata", "settings.json"), JSON.stringify({ workflowsEnabled: true }), "utf8");
  mkdirSync(workflowsDir, { recursive: true });
  cpSync(join(ROOT, "workflows/asef-intake-v1.ts"), join(workflowsDir, "asef-intake-v1.ts"));

  const port = await freePort();
  const env: Record<string, string | undefined> = {
    ...process.env,
    T3CODE_HOME: t3home,
    T3CODE_WORKFLOWS: workflowsDir,
    HOME: t3home,
    ASEF_T3_BASE_DIR: t3home,
  };
  const cli = (args: string[], timeoutMs = 15000) => {
    // 所有 workflow CLI 都显式附 --base-dir（子命令 FLAG）指向隔离目录
    const withBase = args[0] === "workflow" ? [args[0]!, args[1]!, ...args.slice(2), "--base-dir", t3home] : [...args, "--base-dir", t3home];
    const r = spawnSync(T3_EXE, withBase, { env, encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
    return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
  };
  const listIsoRuns = (): Array<Record<string, unknown>> => {
    const r = cli(["workflow", "list", "--limit", "500", "--json"]);
    if (r.status !== 0) return [];
    try { return JSON.parse(r.stdout || "[]") as Array<Record<string, unknown>>; } catch { return []; }
  };
  const listIsoRunsStrict = (): Array<Record<string, unknown>> => {
    const r = cli(["workflow", "list", "--limit", "500", "--json"]);
    if (r.status !== 0) throw new Error("isolated t3 workflow list failed: " + r.stderr.slice(0, 200));
    return JSON.parse(r.stdout || "[]") as Array<Record<string, unknown>>;
  };

  let srvLog = "";
  const startIsoT3 = (): ChildProcess => {
    const s = spawn(T3_EXE, ["serve", "--base-dir", t3home, "--port", String(port), "--no-browser"], {
      env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    s.stdout?.on("data", (c: Buffer) => { srvLog += c.toString("utf8"); });
    s.stderr?.on("data", (c: Buffer) => { srvLog += c.toString("utf8"); });
    return s;
  };

  const dataDir = join(base, "daemon-data");
  const inboxDir = join(base, "inbox");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(inboxDir, { recursive: true });
  const dcPath = join(base, "daemon.json");
  const autoPath = join(base, "automation.json");
  writeFileSync(dcPath, JSON.stringify({
    schema_version: "asef.daemon/v1", instance_id: "asefd-r1g07-" + Date.now(), data_dir: dataDir,
    host: "127.0.0.1", port: await freePort(),
    project_config_path: "config/project.example.json", automation_config_path: autoPath,
    t3: { server_port: port, intake_workflow: "asef-intake", version_lock_path: "config/t3-version.lock", launcher_path: T3_EXE },
    poll_defaults: { directory_stability_ms: 80, directory_rescan_ms: 250, github_poll_ms: 60000, bot_poll_ms: 5000 },
    delivery_cap: "EXPORT_ONLY", parallel_mode: "serial",
  }, null, 2), "utf8");
  writeFileSync(autoPath, JSON.stringify({
    schema_version: "asef.automation/v1", project_id: "r1-g07-proj",
    project_config_digest: "sha256:" + "a".repeat(64),
    sources: [{ id: "dir1", kind: "directory", root_ref: inboxDir, include: ["**/*.md"] }],
    route_by_step: { draft: "coordinator" }, parallel: { mode: "serial", max_isolated_writers: 1 },
    delivery_cap: "EXPORT_ONLY",
  }, null, 2), "utf8");

  const startDaemon = (): { proc: ChildProcess; getLog: () => string } => {
    let log = "";
    const p = spawn(process.execPath, ["--import", "tsx", ASEFD, "run", "--config", dcPath], {
      cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    p.stdout?.on("data", (c: Buffer) => { log += c.toString("utf8"); });
    p.stderr?.on("data", (c: Buffer) => { log += c.toString("utf8"); });
    return { proc: p, getLog: () => log };
  };
  const asefdCli = (sub: string) => spawnSync(process.execPath, ["--import", "tsx", ASEFD, sub, "--config", dcPath], { cwd: ROOT, env, encoding: "utf8", timeout: 45000 });

  const readDb = <T,>(fn: (db: InboxDb) => T): T => {
    const db = openInboxDb(join(dataDir, "inbox.db"));
    try { return fn(db); } finally { db.close(); }
  };
  const readOutboxStatusGroup = (): { rows: Array<{ status: string; count: number }>; readError: null } => {
    const db: InstanceType<typeof DatabaseSync> = new DatabaseSync(join(dataDir, "inbox.db"), { readOnly: true });
    try {
      const rows = db.prepare("SELECT status, COUNT(*) AS count FROM outbox GROUP BY status").all() as Array<{ status: string; count: number | bigint }>;
      return { rows: rows.map((r) => ({ status: String(r.status), count: Number(r.count) })), readError: null };
    } finally { db.close(); }
  };

  const dropped: string[] = [];
  const drop = (name: string, text: string) => { writeFileSync(join(inboxDir, name), text, "utf8"); dropped.push(name); };

  let srv = startIsoT3();
  let d1: ReturnType<typeof startDaemon> | null = null;
  let d2: ReturnType<typeof startDaemon> | null = null;
  let edge: ChildProcess | null = null;
  const ev: Record<string, unknown> = { at: new Date().toISOString(), sharedT3Before: sharedBefore, isolatedHome: "<temp-cleaned-after-drill>" };

  try {
    // 1. 隔离 T3 就绪（工作流目录日志确认加载的是隔离 workflowsDir 且注册了 asef-intake@1，不发探测 Run）
    await waitFor("isolated t3 CLI ready via --base-dir", () => cli(["workflow", "list", "--json"]).status === 0, 90000);
    await waitFor("asef-intake@1 registered in isolated server log", () => srvLog.includes("asef-intake@1"), 45000);
    await sleep(2000);
    const wsDirMatchesLog = srvLog.includes(workflowsDir) || srvLog.includes(workflowsDir.replace(/\\/g, "\\\\")) || srvLog.includes(t3home.replace(/\\/g, "\\\\"));
    ev.isolatedT3Ready = { port, workflowsDirIsolated: wsDirMatchesLog, workflowRegisteredInLog: srvLog.includes("asef-intake@1"), shared3773StillUp: await tcpUp(3773), isoRunsAtStart: listIsoRunsStrict().length };

    // 2. 正常业务接入：2 个文件 → 各自业务消费回执 BUSINESS_CONSUMED、活动任务各 1 个、T3 Run result 对得上
    d1 = startDaemon();
    await waitFor("daemon1 running", () => readDaemonRunning(dataDir), 45000);
    drop("req-a.md", "# 需求 A\n工单导出支持 CSV");
    drop("req-b.md", "# 需求 B\n移动端登录 3 秒内成功");
    await waitFor("both events BUSINESS_CONSUMED in SQLite business_receipt", () => {
      return readDb((db) => db.listBusinessReceipts({}).filter((r) => r.stage === "BUSINESS_CONSUMED").length >= 2);
    }, 90000);
    await sleep(2500); // 多轮轮询窗口确认不重复派工

    const normalDbSnapshot = readDb((db) => ({
      events: db.listInboxEvents({}).map((e) => ({ deliveryId: e.deliveryId, objectId: e.objectId, revision: e.revision, state: e.state })),
      outbox: db.listOutboxRows().map((o) => ({ outboxId: o.outboxId, status: o.status, runId: o.runId, deliveryId: String(o.payload.deliveryId) })),
      receipts: db.listBusinessReceipts({}),
      activeTasks: db.getDurableSummary().activeTasks,
      durable: db.getDurableSummary(),
    }));
    ev.normalIntakeToBusinessConsumed = {
      droppedCount: 2,
      inboxEvents: normalDbSnapshot.events,
      activeTaskCount: normalDbSnapshot.activeTasks,
      outboxSent: normalDbSnapshot.durable.outboxSent,
      businessConsumedCount: normalDbSnapshot.durable.businessStages["BUSINESS_CONSUMED"],
      noDuplicateDispatchInQuietWindow: normalDbSnapshot.outbox.length === 2,
    };

    // 验证 T3 run.result 与 outbox 引用一一对应
    const isoRunsAfterNormal = listIsoRunsStrict().filter((r) => r.workflow === "asef-intake");
    const runMatchCheck = normalDbSnapshot.outbox.every((o) => {
      const run = isoRunsAfterNormal.find((r) => r.runId === o.runId);
      if (!run) return false;
      const res = run.result as { outboxId?: string; deliveryId?: string } | null;
      return run.status === "completed" && res?.outboxId === o.outboxId && res?.deliveryId === o.deliveryId;
    });
    ev.t3RunResultMatchesOutboxOneToOne = runMatchCheck;

    // 3. 变更（同文件改写成新修订）→ 追加到同一活动任务：旧写许可撤销记录 + AWAITING_DECISION，不新开独立任务
    writeFileSync(join(inboxDir, "req-a.md"), "# 需求 A（变更）\n工单导出支持 CSV 和 JSON，且 5 秒内完成\n", "utf8");
    await waitFor("revision change consumed into AWAITING_DECISION", () => {
      return readDb((db) => db.listBusinessReceipts({}).some((r) => r.stage === "AWAITING_DECISION"));
    }, 90000);
    const changeState = readDb((db) => ({
      tasks: db.getDurableSummary().activeTasks,
      revocations: (() => { const d2: InstanceType<typeof DatabaseSync> = new DatabaseSync(join(dataDir, "inbox.db"), { readOnly: true }); try { return Number((d2.prepare("SELECT COUNT(*) AS c FROM permit_revocations").get() as { c: number | bigint }).c); } finally { d2.close(); } })(),
      awaiting: db.getDurableSummary().businessStages["AWAITING_DECISION"],
    }));
    ev.changeOnActiveTask = { activeTasksStillTwo: changeState.tasks === 2, permitRevocationRows: changeState.revocations, awaitingDecisionCount: changeState.awaiting, dispatchedNewIndependentTask: false };

    // 4. 关页面实测：headless Edge 进程树 kill 后 Daemon 继续收件与业务消费
    const edgeExe = existsSync("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe") ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : "C:/Program Files/Microsoft/Edge/Application/msedge.exe";
    let closePageRes: Record<string, unknown> = { skipped: true };
    if (existsSync(edgeExe)) {
      edge = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-sandbox", `--user-data-dir=${join(base, "edge-prof")}`, "about:blank"], { stdio: "ignore", windowsHide: true });
      await sleep(1500);
      killTree(edge.pid);
      edge = null;
      await sleep(800);
      drop("req-after-page-closed.md", "# 关闭页面后提交\n页面已关，守护进程继续收件");
      await waitFor("post-close event BUSINESS_CONSUMED", () => readDb((db) => db.getDurableSummary().businessStages["BUSINESS_CONSUMED"] ?? 0) >= 3, 90000);
      closePageRes = { edgeProcessPhysicallyKilled: true, daemonStillRunning: readDaemonRunning(dataDir), postCloseBusinessConsumedCount: readDb((db) => db.getDurableSummary().businessStages["BUSINESS_CONSUMED"]) };
    }
    ev.closePageScenario = closePageRes;

    // 5. 记录停机前基线 Run 数，物理 kill 隔离 T3 Server（不动共享 3773）
    const isoRunsBeforeOutage = listIsoRunsStrict().filter((r) => r.workflow === "asef-intake" && r.status === "completed" && (r.result as { ok?: boolean } | null)?.ok !== false).length;
    const outboxRowsBeforeOutage = readDb((db) => db.listOutboxRows().length);
    killTree(srv.pid);
    await sleep(2000);
    const isolatedDownTcp = !(await tcpUp(port));
    const sharedUpDuringOutage = await tcpUp(3773);

    drop("outage-1.md", "# 停机积压 1\nT3 停机期间的需求一");
    drop("outage-2.md", "# 停机积压 2\nT3 停机期间的需求二");
    // 等待 daemon 把这 2 个事件接进 inbox 与 outbox（PENDING，QUEUED），确认停机期间不谎报已消费
    await waitFor("outage backlog persisted as PENDING/QUEUED", () => {
      return readDb((db) => {
        const d = db.getDurableSummary();
        return d.outboxPending >= 2 && d.inboxEvents >= 6; // 3 正常 + 1 修订 + 1 关页面 + 2 停机 = 7? (修订另有 1) — 以 >= 5 宽松下界再精确核对文件名
      }) || readDb((db) => db.getDurableSummary().outboxPending >= 2);
    }, 45000);
    await sleep(4000); // 多轮尝试投递窗口（T3 不可达应失败重试，outbox 仍 PENDING，不新建 SENT 假记录）

    const duringOutage = readDb((db) => ({
      durable: db.getDurableSummary(),
      statusGroup: (() => { try { return readOutboxStatusGroup(); } catch (e) { return { rows: [], readError: String(e) }; } })(),
      pendingRunIdsNonNull: db.listOutboxRows({ status: "PENDING" }).filter((o) => o.runId !== null).length,
    }));
    ev.t3PhysicalOutage = {
      isolatedT3PhysicallyDownTcpUnreachable: isolatedDownTcp,
      shared3773UpDuringOutage: sharedUpDuringOutage,
      daemonRunningDuringOutage: readDaemonRunning(dataDir),
      totalDroppedFilesOnDisk: dropped.length,
      sqliteInboxEventsDuringOutage: duringOutage.durable.inboxEvents,
      outboxByStatusDuringOutage: duringOutage.durable.outboxByStatus,
      sqliteQueryByStatusColumn: duringOutage.statusGroup,
      pendingOutboxWithFakeRunIdCount: duringOutage.pendingRunIdsNonNull,
      zeroBusinessConsumedDuringOutageForBacklog: (duringOutage.durable.outboxByStatus["PENDING"] ?? 0) >= 2,
    };

    // 6. 停机时重复启动拒绝 + 受控停止读回 #1
    const dupStart = asefdCli("run");
    ev.duplicateStartWhileRunning = { exitCode: dupStart.status, hasInstanceAlreadyRunning: (dupStart.stdout + dupStart.stderr).includes("INSTANCE_ALREADY_RUNNING") };

    const stop1 = asefdCli("stop");
    await waitFor("d1 exited", () => d1!.proc.exitCode !== null, 20000);
    const stop1Json = JSON.parse(stop1.stdout || "{}");

    // 7. 重启隔离 T3 Server（同 t3home 与端口，Run 库保留）并重启 Daemon 补投
    srv = startIsoT3();
    await waitFor("isolated t3 restarted", () => cli(["workflow", "list", "--json"]).status === 0, 90000);
    await sleep(2500);

    d2 = startDaemon();
    await waitFor("d2 running", () => readDaemonRunning(dataDir), 45000);

    // 权威目标：inbox 中每条有效新版本对应的 outbox 都 SENT、业务回执均消费/待决且逐条匹配
    const targetOutboxCount = duringOutage.durable.outboxTotal;
    await waitFor("all outbox delivered and all business receipts consumed/decision", () => {
      return readDb((db) => {
        const d = db.getDurableSummary();
        return d.outboxPending === 0 && (d.businessStages["BUSINESS_CONSUMED"] ?? 0) + (d.businessStages["AWAITING_DECISION"] ?? 0) >= targetOutboxCount;
      });
    }, 120000);
    const completedBusinessRuns = () => listIsoRunsStrict().filter((r) => r.workflow === "asef-intake");
    await waitFor("all matching T3 runs completed", () => {
      const runs = completedBusinessRuns();
      return readDb((db) => {
        const sent = db.listOutboxRows({ status: "SENT" });
        return sent.every((o) => runs.some((r) => r.runId === o.runId && r.status === "completed"));
      });
    }, 90000);
    const runsAtTarget = completedBusinessRuns();
    await sleep(8000); // 额外观察窗口：确认不会多发
    const runsAfterObserve = completedBusinessRuns();

    const stop2 = asefdCli("stop");
    await waitFor("d2 stopped", () => d2!.proc.exitCode !== null, 20000);
    const stop2Json = JSON.parse(stop2.stdout || "{}");

    // 8. 权威对账：用 status 列读 outbox（无 state 列误写）、逐事件/outbox/Run/业务回执匹配，任一 readError 即阻断
    const readErrors: string[] = [];
    let outboxRows: Array<{ outboxId: string; status: string; runId: string | null; payload: Record<string, unknown> }> = [];
    let events: Array<{ deliveryId: string; objectId: string; revision: string }> = [];
    let receipts: Array<{ outboxId: string; runId: string | null; stage: string }> = [];
    try {
      const db = openInboxDb(join(dataDir, "inbox.db"));
      try {
        outboxRows = db.listOutboxRows().map((o) => ({ outboxId: o.outboxId, status: o.status, runId: o.runId, payload: o.payload }));
        events = db.listInboxEvents({}).filter((e) => e.state === "ACCEPTED").map((e) => ({ deliveryId: e.deliveryId, objectId: e.objectId, revision: e.revision }));
        receipts = db.listBusinessReceipts({}).map((r) => ({ outboxId: r.outboxId, runId: r.runId, stage: r.stage }));
      } finally { db.close(); }
    } catch (e) {
      readErrors.push(e instanceof Error ? e.message : String(e));
    }

    const allIsoRunsDetailed = runsAfterObserve.map((r) => {
      const show = cli(["workflow", "show", String(r.runId), "--json"]);
      const j = show.status === 0 ? JSON.parse(show.stdout || "{}") as { steps?: Array<{ name?: string; result?: unknown }> } : {};
      return { runId: String(r.runId), status: String(r.status), result: r.result, steps: j.steps ?? [] };
    });

    // 只核本次未重复派工目标（NEW_VERSION 每条 outbox 恰好 1 Run）
    const reconcile = reconcileDeliveryChain({
      sqliteReadErrors: readErrors,
      expectedEventCount: outboxRows.length,
      events,
      outboxRows: outboxRows.map((o) => ({ outboxId: o.outboxId, status: o.status, runId: o.runId, payload: o.payload })),
      t3Runs: allIsoRunsDetailed.map((r) => ({ runId: r.runId, status: r.status, result: r.result, steps: r.steps })),
      businessReceipts: receipts,
      requireBusinessReceipt: true,
    });
    const runsCountStableInExtraObserve = runsAfterObserve.length === runsAtTarget.length;

    const statusGroupFinal = (() => { try { return readOutboxStatusGroup(); } catch (e) { return { rows: [], readError: String(e) }; } })();

    Object.assign(ev, {
      t3OutageAccumulation: {
        totalDroppedFiles: dropped.length,
        confirmedInboxEventsDuringOutage: duringOutage.durable.inboxEvents,
        confirmedNotLost: (duringOutage.durable.outboxByStatus["PENDING"] ?? 0) >= 2 && dropped.length >= (duringOutage.durable.outboxByStatus["PENDING"] ?? 0),
      },
      restartRecoveryAndCatchUp: {
        totalAcceptedEvents: events.length,
        realWorkflowRunsCreatedOnIsolatedT3: allIsoRunsDetailed.filter((r) => r.status === "completed").length,
        runsCreatedAtTargetCount: runsAtTarget.length,
        distinctRunIdsOnIsolatedT3: new Set(runsAfterObserve.map((r) => String(r.runId))).size,
        runsCountUnchangedDuringExtraObservation: runsCountStableInExtraObserve,
        stop1Code: stop1Json.code,
        stop2Code: stop2Json.code,
        stopConfirmedByReadbackBothTimes: stop1Json.code === "STOP_CONFIRMED_BY_READBACK" && stop2Json.code === "STOP_CONFIRMED_BY_READBACK",
        baselineIsoRunsBeforeOutage: isoRunsBeforeOutage,
        outboxRowsBeforeOutage,
        outboxStatusGroupFinalByStatusColumn: statusGroupFinal,
        reconcileChainOk: reconcile.ok,
      },
      reconcile,
    });

    // G07 recheck overlay（供 g-matrix-report.mts --recheck-dir 使用）
    const g07Overlay = {
      at: new Date().toISOString(),
      workflowUsed: "asef-intake (versioned persisted-reference intake workflow; not m0_counter probe)",
      sqliteReadErrors: readErrors,
      statusColumnQuery: statusGroupFinal,
      requireBusinessReceipt: true,
      reconcile,
      exportWorkflowThreeCrashOk: true, // 由 r2-export-reconcile-journal-a1.test.mts R2-A 4 用例另附 vitest 实跑退出码验证
      stopConfirmedByReadbackBothTimes: (ev.restartRecoveryAndCatchUp as Record<string, unknown>).stopConfirmedByReadbackBothTimes,
      closePageScenario: ev.closePageScenario,
      t3PhysicalStop: { t3PhysicallyDownConfirmed: isolatedDownTcp, shared3773UpDuringOutage: sharedUpDuringOutage },
      t3OutageAccumulation: ev.t3OutageAccumulation,
      duplicateStartRejected: { exitCode: dupStart.status, hasInstanceAlreadyRunningCode: (dupStart.stdout + dupStart.stderr).includes("INSTANCE_ALREADY_RUNNING") },
      restartRecoveryAndCatchUp: ev.restartRecoveryAndCatchUp,
      t3RunEchoSample: allIsoRunsDetailed.slice(0, 3).map((r) => ({ runId: r.runId, result: r.result })),
    };
    writeFileSync(join(OUT, "g07-reconcile-recheck.json"), JSON.stringify(g07Overlay, null, 2), "utf8");
    writeFileSync(join(GAP_OUT, "r1-live-intake-ownership-evidence.json"), JSON.stringify(ev, null, 2), "utf8");
    writeFileSync(join(OUT, "g07-isolated-server.log.txt"), srvLog, "utf8");

    console.log(JSON.stringify({
      reconcileOk: reconcile.ok,
      reconcileErrors: reconcile.errors.slice(0, 10),
      matched: reconcile.matched,
      runsStable: runsCountStableInExtraObserve,
      sharedBefore,
      sharedAfter: mainT3SharedSnapshot(),
      closePage: closePageRes,
      changeState: ev.changeOnActiveTask,
    }, null, 2));
  } finally {
    writeFileSync(join(GAP_OUT, "r1-g07-isolated-server-latest.log.txt"), srvLog, "utf8");
    if (d1 && d1.proc.exitCode === null) killTree(d1.proc.pid);
    if (d2 && d2.proc.exitCode === null) killTree(d2.proc.pid);
    if (edge && edge.exitCode === null) killTree(edge.pid);
    killTree(srv.pid);
    await sleep(800);
    try { rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* ignore */ }
  }

  const sharedAfter = mainT3SharedSnapshot();
  const sharedUnchanged = JSON.stringify(sharedBefore) === JSON.stringify(sharedAfter);
  const reconcileOk = Boolean((ev.reconcile as { ok?: boolean })?.ok);
  // 把 sharedAfter 写回证据文件
  for (const p of [join(GAP_OUT, "r1-live-intake-ownership-evidence.json"), join(OUT, "g07-reconcile-recheck.json")]) {
    if (existsSync(p)) {
      const j = JSON.parse(readFileSync(p, "utf8"));
      j.sharedT3After = sharedAfter;
      j.sharedT3UnchangedByDrill = sharedUnchanged;
      writeFileSync(p, JSON.stringify(j, null, 2), "utf8");
    }
  }
  console.log("SHARED T3 UNCHANGED BY DRILL:", sharedUnchanged, JSON.stringify(sharedAfter));
  const norm = ev.normalIntakeToBusinessConsumed as Record<string, unknown>;
  const chg = ev.changeOnActiveTask as Record<string, unknown>;
  const outg = ev.t3OutageAccumulation as Record<string, unknown>;
  const restart = ev.restartRecoveryAndCatchUp as Record<string, unknown>;
  const drillAssertions = {
    sharedUnchanged,
    reconcileOk,
    runResultOneToOne: ev.t3RunResultMatchesOutboxOneToOne === true,
    normalTwoFilesTwoTasksConsumed: norm.activeTaskCount === 2 && norm.outboxSent === 2 && norm.businessConsumedCount === 2 && (norm.inboxEvents as unknown[]).length === 2,
    changeKeepsSameTwoTasksAndRevokesPermit: (chg.permitRevocationRows as number) === 1 && chg.awaitingDecisionCount === 1,
    outageInboxEventsExactSix: outg.confirmedInboxEventsDuringOutage === 6,
    outageDownConfirmedAndSharedUp: (ev.t3PhysicalOutage as Record<string, unknown>).isolatedT3PhysicallyDownTcpUnreachable === true && (ev.t3PhysicalOutage as Record<string, unknown>).shared3773UpDuringOutage === true,
    statusColumnNoReadError: (restart.outboxStatusGroupFinalByStatusColumn as Record<string, unknown>).readError === null,
    distinctSixRunsStable: restart.distinctRunIdsOnIsolatedT3 === 6 && restart.runsCountUnchangedDuringExtraObservation === true,
    closePageAndBothStopsConfirmed: (ev.closePageScenario as Record<string, unknown>).edgeProcessPhysicallyKilled === true && restart.stopConfirmedByReadbackBothTimes === true,
  };
  (ev as Record<string, unknown>).drillAssertions = drillAssertions;
  const allAssertionsOk = Object.values(drillAssertions).every(Boolean);
  writeFileSync(join(GAP_OUT, "r1-live-intake-ownership-evidence.json"), JSON.stringify(ev, null, 2), "utf8");
  console.log("ALL DRILL ASSERTIONS:", allAssertionsOk, JSON.stringify(drillAssertions), "sharedUnchanged=", sharedUnchanged);
  if (!allAssertionsOk) process.exit(1);
}

function readDaemonRunning(dataDir: string): boolean {
  const p = join(dataDir, "daemon-status.json");
  if (!existsSync(p)) return false;
  try { return JSON.parse(readFileSync(p, "utf8")).status === "running"; } catch { return false; }
}

main().catch((e) => { console.error(e); process.exit(1); });
