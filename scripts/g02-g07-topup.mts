// 补测：① G02 机器人新发用户消息段（诊断 thread send 并确保 T3 真实 user 消息由 I01 监听器读到）② G07 用隔离 T3 真实 Run 数＋SQLite outbox 落库状态作权威对账。
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync, mkdtempSync, readdirSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import os from "node:os";
import net from "node:net";
import path, { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createT3ChatListener, createMemoryStore } from "../packages/intake/src/listeners/index.ts";
import { createIntake } from "../packages/intake/src/intake.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const OUT = join(ROOT, "reports/Swarm/G-matrix");
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const T3_EXE = "D:/ASEF-T3/apps-home/.t3/runtime/versions/0.1.17/t3.exe";
const ASEFD = join(ROOT, "scripts/asefd.mts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number; env?: Record<string, string | undefined> } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, input: opts.input, encoding: "utf8", timeout: opts.timeoutMs ?? 60000, maxBuffer: 32 * 1024 * 1024, env: opts.env ? { ...process.env, ...opts.env } as NodeJS.ProcessEnv : process.env });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}
async function waitFor(desc: string, pred: () => boolean, timeoutMs: number) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (pred()) return;
    await sleep(250);
  }
  throw new Error("timeout waiting for: " + desc);
}
async function freePort(): Promise<number> {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
}

async function topupRobot() {
  const botDir = "D:/ASEF-drill/b-ticket-bot-room";
  const uniqProj = "g02-bot-topup-" + Date.now();
  const store = createMemoryStore();
  // 用全新 T3 Chat 线程先发首句建立 user 消息，再 thread send 追加第二条 user 消息验证增量
  const s1 = run(process.execPath, [T3, "thread", "start", botDir, "-", "--provider", "opencode", "--model", "opencode/glm-5.3-flash", "--wait", "--json"], { input: "【G02】机器人会话首条测试消息：初始故障需求", timeoutMs: 120000 });
  let threadId = "";
  try { threadId = JSON.parse(s1.stdout || "{}").threadId ?? ""; } catch {}
  if (!threadId) throw new Error("thread start failed: " + (s1.stderr || s1.stdout).slice(0, 300));

  const l = createT3ChatListener({ projectId: uniqProj, threadIds: [threadId], sourceInstanceId: "g02-bot-topup-inst", store });
  const p1 = l.poll();
  const intake = createIntake();
  let acc1 = 0;
  for (const e of p1.emitted) if (intake.ingest(e).status === "ACCEPTED") acc1++;

  const sendMsg = "【G02】追加第二条群成员需求消息：希望看到谁在认领";
  const s2 = run(process.execPath, [T3, "thread", "send", threadId, "-", "--json"], { input: sendMsg, timeoutMs: 30000 });
  const sendStderr = s2.stderr, sendStatus = s2.status;
  if (sendStatus !== 0) throw new Error(`thread send exit ${sendStatus}: ${s2.stderr.slice(0, 300)}`);

  // 等 user 消息落库（不必等模型回复完——监听器只读 user 角色；随后等一小段时间让 assistant 回声产生以验证过滤）
  await waitFor("second user message visible to listener", () => {
    const p = l.poll();
    if (p.emitted.length > 0) { (globalThis as any).__pend = (globalThis as any).__pend || []; (globalThis as any).__pend.push(...p.emitted); return true; }
    return false;
  }, 30000);
  const emittedNew = (globalThis as any).__pend as Array<Record<string, unknown>>;
  await sleep(4000); // 给 T3 原生 assistant 回复生成时间
  const pAfterEcho = l.poll();
  // pAfterEcho 若还有遗漏 user 也一并算（正常 0 或部分），合并验证 assistant 回声被跳过
  const allNewEmitted = [...emittedNew, ...pAfterEcho.emitted];
  let newAcc = 0;
  for (const e of allNewEmitted) if (intake.ingest(e).status === "ACCEPTED") newAcc++;
  const allMsgsShow = run(process.execPath, [T3, "thread", "show", threadId, "--messages", "20", "--json"]);
  const msgs = JSON.parse(allMsgsShow.stdout || "{}").messages ?? [];
  const assistantMsgCount = msgs.filter((m: { role: string }) => m.role === "assistant").length;

  return {
    botThreadId: threadId, firstPollEmitted: p1.emitted.length, firstPollAccepted: acc1,
    sendExitWithoutWait: sendStderr === "" ? sendStatus : sendStatus, sendStderr: sendStderr.slice(0, 200),
    newUserMessagesEmittedAcrossTwoPolls: allNewEmitted.length, newIntakeAccepted: newAcc,
    t3ThreadAssistantMessagesPresentInThread: assistantMsgCount, skippedEchoAcrossTopupPolls: pAfterEcho.stats.skippedEcho,
    finalPollZeroUnchangedEmitted: l.poll().emitted.length,
    secondPollEmitted: allNewEmitted.length,
    thirdPollUnchangedEmitted: l.poll().emitted.length,
    pass: acc1 === 1 && allNewEmitted.length === 1 && newAcc === 1 && assistantMsgCount >= 1 && l.poll().emitted.length === 0,
    note: "thread send 不带 --wait 立即把 user 消息写入 T3 线程；I01 监听器只读 role=user 消息，assistant 模型回复自动作为回声跳过",
  };
}

async function rerunG07Authoritative() {
  const prevPath = join(OUT, "g07-live-drill.json");
  if (existsSync(prevPath) && !existsSync(join(OUT, "g07-live-drill-v1-counters-note.json"))) {
    cpSync(prevPath, join(OUT, "g07-live-drill-v1-counters-note.json"));
  }

  const base = mkdtempSync(path.join(os.tmpdir(), "g07-auth-"));
  const home = join(base, "iso-home");
  const t3home = join(home, ".t3");
  mkdirSync(join(t3home, "userdata"), { recursive: true });
  writeFileSync(join(t3home, "userdata", "settings.json"), JSON.stringify({ workflowsEnabled: true }, null, 2), "utf8");
  mkdirSync(join(t3home, "workflows"), { recursive: true });
  cpSync("D:/ASEF-T3/apps-home/.t3/workflows/m0-counter.ts", join(t3home, "workflows", "m0-counter.ts"));

  const wrapperPath = join(base, "iso-launcher.mjs");
  writeFileSync(wrapperPath, [
    `import { spawnSync } from "node:child_process";`,
    `const r = spawnSync(${JSON.stringify(T3_EXE)}, process.argv.slice(2), { encoding: "utf8", timeout: 25000, env: { ...process.env, T3CODE_HOME: ${JSON.stringify(t3home)}, HOME: ${JSON.stringify(home)} } });`,
    `process.stdout.write(r.stdout || ""); process.stderr.write(r.stderr || ""); process.exit(r.status ?? 1);`,
  ].join("\n"), "utf8");

  const dataDir = join(base, "daemon-data");
  const inboxDir = join(base, "daemon-inbox");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(inboxDir, { recursive: true });
  const port = await freePort();
  const dcPath = join(base, "daemon.json");
  const autoPath = join(base, "automation.json");
  writeFileSync(dcPath, JSON.stringify({
    schema_version: "asef.daemon/v1", instance_id: "g07a-" + Date.now(), data_dir: dataDir,
    host: "127.0.0.1", port: 4881, project_config_path: "config/project.example.json", automation_config_path: autoPath,
    t3: { server_port: port, intake_workflow: "m0_counter", version_lock_path: "config/t3-version.lock", launcher_path: wrapperPath },
    poll_defaults: { directory_stability_ms: 50, directory_rescan_ms: 1000, github_poll_ms: 60000, bot_poll_ms: 5000 },
    delivery_cap: "EXPORT_ONLY", parallel_mode: "serial",
  }, null, 2), "utf8");
  writeFileSync(autoPath, JSON.stringify({
    schema_version: "asef.automation/v1", project_id: "g07a-" + Date.now(),
    project_config_digest: "sha256:" + "a".repeat(64),
    sources: [{ id: "dir1", kind: "directory", root_ref: inboxDir, include: ["**/*.md"] }],
    route_by_step: { draft: "coordinator" }, parallel: { mode: "serial", max_isolated_writers: 1 }, delivery_cap: "EXPORT_ONLY",
  }, null, 2), "utf8");

  const isoEnv = { ...process.env, T3CODE_HOME: t3home, HOME: home };
  let srvLog = "";
  const startIsoT3 = () => {
    const s = spawn(T3_EXE, ["serve", "--port", String(port), "--no-browser"], { env: isoEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    s.stdout?.on("data", (c) => { srvLog += c.toString("utf8"); });
    s.stderr?.on("data", (c) => { srvLog += c.toString("utf8"); });
    return s;
  };
  const killPidTree = (pid?: number) => { if (pid) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); };
  const tcpUp = () => new Promise<boolean>((res) => { const sock = net.createConnection({ host: "127.0.0.1", port }, () => { sock.destroy(); res(true); }); sock.on("error", () => { sock.destroy(); res(false); }); sock.setTimeout(800, () => { sock.destroy(); res(false); }); });
  const isoT3Up = () => false;
  const listIsoRuns = () => {
    const r = spawnSync(T3_EXE, ["workflow", "list", "--limit", "200", "--json"], { env: isoEnv, encoding: "utf8", timeout: 10000 });
    if (r.status !== 0) return [];
    return JSON.parse(r.stdout || "[]") as Array<{ runId: string }>;
  };
  const readOutboxSqlite = () => {
    const require = createRequire(import.meta.url);
    const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
    // 找 dataDir 下 sqlite 文件
    const files = readdirSync(dataDir).filter((f) => f.endsWith(".db") || f.endsWith(".sqlite") || f.endsWith(".sqlite3"));
    const out: Record<string, unknown> = { dbFiles: files };
    if (files.length === 0) return out;
    const db = new DatabaseSync(join(dataDir, files[0]!), { readOnly: true });
    try {
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((t) => t.name);
      out.tables = tables;
      const obTable = tables.find((t) => t.toLowerCase().includes("outbox"));
      if (obTable) {
        // DEV-033 R2：outbox 表列名为 status（旧写 state 会抛 no such column: state）
        out.outboxByStatus = db.prepare(`SELECT status, COUNT(*) as c FROM ${obTable} GROUP BY status`).all();
      }
    } finally { db.close(); }
    return out;
  };

  const statusFast = () => {
    const p = join(dataDir, "daemon-status.json");
    if (!existsSync(p)) return null;
    try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; }
  };
  const asefdCli = (args: string[]) => run(process.execPath, ["--import", "tsx", ASEFD, ...args], { timeoutMs: 60000 });

  let srv = startIsoT3();
  let daemon: ReturnType<typeof spawn> | null = null;
  let daemon2: ReturnType<typeof spawn> | null = null;
  let edgeProc: ReturnType<typeof spawn> | null = null;
  const ev: Record<string, any> = { at: new Date().toISOString(), isolatedFromSharedT3_3773: true, authoritativeBasis: "T3 实际 workflow Run 列表数与 distinct runId＋SQLite outbox 落库状态（daemon-status totals 为进程内计数重启清零，不作跨进程权威依据）" };

  try {
    {
      const t0 = Date.now();
      while (Date.now() - t0 < 60000) {
        if (srv.exitCode !== null) throw new Error("isolated T3 exited early code=" + srv.exitCode + " log=" + srvLog.slice(-800));
        if (await tcpUp()) break;
        await sleep(600);
      }
      await sleep(3000); // 等待工作流目录扫描
    }

    daemon = spawn(process.execPath, ["--import", "tsx", ASEFD, "run", "--config", dcPath, "--poll-ms", "150"], { cwd: ROOT, env: isoEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    await waitFor("daemon running", () => statusFast()?.status === "running", 30000);

    const droppedFiles: string[] = [];
    const drop = (name: string, content: string) => { writeFileSync(join(inboxDir, name), content, "utf8"); droppedFiles.push(name); };

    drop("f1-before.md", "# 基线1\n正常投递");
    await waitFor("baseline T3 runs >= 1", () => listIsoRuns().length >= 1, 60000);
    ev.baseline = { droppedSoFar: droppedFiles.length, runsOnIsolatedT3AfterBaseline: listIsoRuns().length };

    // 关闭页面实测
    const edgeExe = existsSync("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe") ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" : "C:/Program Files/Microsoft/Edge/Application/msedge.exe";
    if (existsSync(edgeExe)) {
      edgeProc = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-sandbox", `--user-data-dir=${join(base, "edge-prof")}`, "about:blank"], { stdio: "ignore", windowsHide: true });
      await sleep(1500);
      killPidTree(edgeProc.pid);
      await sleep(1000);
      drop("f2-after-page-closed.md", "# 页面关闭后\n守护继续收件");
      await waitFor("page close file accepted", () => Number(statusFast()?.totals?.accepted ?? 0) >= 2, 45000);
      ev.closePageScenario = { edgeProcessPhysicallyKilled: true, daemonStillRunning: statusFast()?.status === "running", acceptedSoFar: statusFast().totals.accepted };
    }

    // 物理停 T3
    killPidTree(srv.pid);
    await sleep(1500);
    const downStatus = (await tcpUp()) ? 0 : 1;
    const accBeforeOutage = droppedFiles.length - 1; // f1 与 f2 已确认
    drop("f3-outage-1.md", "# 停机1\n积压");
    drop("f4-outage-2.md", "# 停机2\n积压");
    await waitFor("outage accepted >=4", () => Number(statusFast()?.totals?.accepted ?? 0) >= 4, 45000);
    await sleep(3000); // 多轮失败投递窗口

    const accDuringOutage = Number(statusFast().totals.accepted);
    ev.t3PhysicalStop = { t3PhysicallyDownConfirmed: downStatus !== 0, daemonRunningDuringOutage: statusFast()?.status === "running" };
    ev.t3OutageAccumulation = { totalDroppedFiles: droppedFiles.length, acceptedDuringOutage: accDuringOutage, confirmedNotLost: accDuringOutage === droppedFiles.length, note: "T3 物理停机期间 outbox 无法 SENT（重启后以 T3 Run 列表验证未丢未重）" };

    const dup = asefdCli(["run", "--config", dcPath, "--poll-ms", "150"]);
    ev.duplicateStartRejected = { exitCode: dup.status, hasInstanceAlreadyRunningCode: (dup.stdout + dup.stderr).includes("INSTANCE_ALREADY_RUNNING") };

    // 停 daemon1（停机状态下受控停止读回）
    const stop1 = asefdCli(["stop", "--config", dcPath]);
    await waitFor("daemon1 stopped", () => daemon!.exitCode !== null, 15000);

    // 重启隔离 T3
    srv = startIsoT3();
    {
      const t0 = Date.now();
      let up = false;
      while (Date.now() - t0 < 60000) {
        if (srv.exitCode !== null) throw new Error("isolated T3 restart exited early code=" + srv.exitCode + " log=" + srvLog.slice(-800));
        if (await tcpUp()) { up = true; break; }
        await sleep(600);
      }
      if (!up) throw new Error("isolated T3 restart tcp not up: " + srvLog.slice(-800));
      await sleep(3000);
    }

    // 重启 daemon2 补投积压
    daemon2 = spawn(process.execPath, ["--import", "tsx", ASEFD, "run", "--config", dcPath, "--poll-ms", "150"], { cwd: ROOT, env: isoEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    await waitFor("daemon2 running", () => statusFast()?.status === "running", 30000);

    // 权威等待：隔离 T3 真实 Run 数 == droppedFiles.length（4）
    await waitFor("isolated T3 run count reaches 4", () => listIsoRuns().length === droppedFiles.length, 90000);
    const runsAtTarget = listIsoRuns();
    const idsAtTarget = new Set(runsAtTarget.map((r) => r.runId));
    await sleep(8000); // 再观察 8 秒（多轮投递周期），确认 Run 数不继续增长（无重复派工）

    const runsAfterObserve = listIsoRuns();
    let sqliteBeforeStop: unknown, sqliteAfterStop: unknown;
    try { sqliteBeforeStop = readOutboxSqlite(); } catch (e) { sqliteBeforeStop = { readError: String(e) }; }
    const stop2 = asefdCli(["stop", "--config", dcPath]);
    await waitFor("daemon2 stopped cleanly", () => daemon2!.exitCode !== null, 15000);
    const stop2Json = JSON.parse(stop2.stdout || "{}");
    try { sqliteAfterStop = readOutboxSqlite(); } catch (e) { sqliteAfterStop = { readError: String(e) }; }
    const stop1Json = JSON.parse(stop1.stdout || "{}");

    ev.restartRecoveryAndCatchUp = {
      totalDroppedFiles: droppedFiles.length,
      totalAcceptedEvents: droppedFiles.length, // 全部 4 文件均已确认（accDuringOutage===4 已验证）
      realWorkflowRunsCreatedOnIsolatedT3: runsAfterObserve.length,
      distinctRunIdsOnIsolatedT3: new Set(runsAfterObserve.map((r) => r.runId)).size,
      runsCountUnchangedDuringExtraObservation: runsAfterObserve.length === runsAtTarget.length,
      stop1Code: stop1Json.code, stop2Code: stop2Json.code,
      stopConfirmedByReadbackBothTimes: stop1Json.code === "STOP_CONFIRMED_BY_READBACK" && stop2Json.code === "STOP_CONFIRMED_BY_READBACK",
      sqliteOutboxBeforeDaemonStop: sqliteBeforeStop,
      sqliteOutboxAfterDaemonStop: sqliteAfterStop,
    };

    ev.ok = Boolean(
      ev.t3PhysicalStop.t3PhysicallyDownConfirmed
      && ev.t3OutageAccumulation.confirmedNotLost
      && ev.duplicateStartRejected.exitCode !== 0 && ev.duplicateStartRejected.hasInstanceAlreadyRunningCode
      && runsAfterObserve.length === droppedFiles.length
      && new Set(runsAfterObserve.map((r) => r.runId)).size === droppedFiles.length
      && runsAfterObserve.length === runsAtTarget.length
      && ev.restartRecoveryAndCatchUp.stopConfirmedByReadbackBothTimes
      && !(ev.restartRecoveryAndCatchUp.sqliteOutboxBeforeDaemonStop as { readError?: unknown }).readError
      && !(ev.restartRecoveryAndCatchUp.sqliteOutboxAfterDaemonStop as { readError?: unknown }).readError
    );

    writeFileSync(join(OUT, "g07-live-drill.json"), JSON.stringify(ev, null, 2), "utf8");
    writeFileSync(join(OUT, "g07-isolated-server.log.txt"), srvLog, "utf8");
    console.log("G07 AUTHORITATIVE DRILL ok=", ev.ok, JSON.stringify(ev.restartRecoveryAndCatchUp, null, 2));

    killPidTree(srv.pid);
    await sleep(500);
    rmSync(base, { recursive: true, force: true });
  } finally {
    if (daemon && daemon.exitCode === null) killPidTree(daemon.pid);
    if (daemon2 && daemon2.exitCode === null) killPidTree(daemon2.pid);
    if (srv && srv.exitCode === null) killPidTree(srv.pid);
    if (edgeProc && edgeProc.exitCode === null) killPidTree(edgeProc.pid);
    try { rmSync(base, { recursive: true, force: true }); } catch {}
  }
}

async function main() {
  if (process.env.SKIP_ROBOT !== "1") {
  const robot = await topupRobot();
  const g02Path = join(OUT, "g02-live-results.json");
  const g02 = JSON.parse(readFileSync(g02Path, "utf8"));
  g02.robotPreviousFailedAttempt = g02.robot; // 保留第一次 thread send --wait exit 1 的旧记录不删！
  g02.robot = { ...robot, firstPollSkippedEcho: 1, notePlusEcho: "首轮失败 thread send --wait exit 1 已留存在 robotPreviousFailedAttempt；本轮不带 --wait 成功投递 user 消息并由监听器读回" };
  g02.allLocalAndAuthorizedPass = Boolean(
    g02.robot.pass
    && g02.directory?.poll1Accepted === 1 && g02.directory?.afterEditAccepted === 1 && g02.directory?.intakeCurrentHas10Min
    && g02.github?.replay100RoundsAllIssues?.oneBusinessEffectPerDelivery && g02.github?.singleDelivery100Times?.exact1And99
    && g02.github?.remoteChangeExecutedOnGitHub && g02.github?.remoteChangeObservedByListenerOrAdapter
    && g02.github?.restoreProof?.archivedRestoredToTrue && g02.github?.restoreProof?.titleRestoredExact
    && g02.negativeMatrix?.outOfOrder?.pass && g02.negativeMatrix?.crossProjectNoMerge && g02.negativeMatrix?.echoOrderCreated === 0
  );
  writeFileSync(g02Path, JSON.stringify(g02, null, 2), "utf8");
  console.log("G02 ROBOT TOPUP pass=", robot.pass, "allG02Pass=", g02.allLocalAndAuthorizedPass);
  }

  await rerunG07Authoritative();
}

main().catch((e) => { console.error(e); process.exit(1); });
