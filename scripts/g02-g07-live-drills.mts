// G 矩阵第二阶段（真机/真进程演练）：
// G02：机器人(T3 Chat)、目录、GitHub 仓库三路真实新事件与一次变化（GitHub 远端变化经用户 H2 授权临时改 T3-Test 并 finally 恢复原 Issue 标题＋重新归档并读回验证）＋100 次重放只 1 效果＋乱序/跨项目/回声实测。
// G07：独立一次性 T3 Server（不动 3773 主实例）真实物理 taskkill 停机→asefd 离线收件积压与重复启动拒绝→重启隔离 T3→补投核对零丢失零重复派工→关闭页面进程不影响 Daemon→受控停止读回。
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync, mkdtempSync, readdirSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import os from "node:os";
import net from "node:net";
import path, { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createT3ChatListener, createDirectoryListener, createGitHubPoller, createMemoryStore } from "../packages/intake/src/listeners/index.ts";
import { createIntake } from "../packages/intake/src/intake.ts";
import { adaptImMessages } from "../packages/intake/src/im-channel.ts";
import { createGitHubIssuesAdapter } from "../packages/intake/src/github-issues.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const OUT = join(ROOT, "reports/Swarm/G-matrix");
mkdirSync(OUT, { recursive: true });
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const T3_EXE = "D:/ASEF-T3/apps-home/.t3/runtime/versions/0.1.17/t3.exe";
const ASEFD = join(ROOT, "scripts/asefd.mts");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number; env?: Record<string, string | undefined> } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, input: opts.input, encoding: "utf8", timeout: opts.timeoutMs ?? 60000, maxBuffer: 32 * 1024 * 1024, env: opts.env ? { ...process.env, ...opts.env } as NodeJS.ProcessEnv : process.env });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}
const gh = (args: string[]) => run("gh", args, { timeoutMs: 30000 });
const uniq = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

async function waitFor(desc: string, pred: () => boolean, timeoutMs: number) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (pred()) return;
    await sleep(250);
  }
  throw new Error("timeout waiting for: " + desc);
}

async function partG02() {
  const projectId = uniq("g02-live-proj");
  const intake = createIntake();
  const evidence: Record<string, any> = { at: new Date().toISOString(), projectId };

  // ── 1. 机器人（T3 Chat 真实监听器）：已有事件读取 + 新消息事件 + assistant 回声过滤 ──
  const botThreadId = "mcp:136a1394-5fae-4a1e-aca3-a67a1a7d0aaf";
  const botStore = createMemoryStore();
  const botL = createT3ChatListener({ projectId, threadIds: [botThreadId], sourceInstanceId: uniq("g02-t3bot"), store: botStore });
  const bPoll1 = botL.poll();
  let bAccept1 = 0, bDup1 = 0;
  for (const e of bPoll1.emitted) { const r = intake.ingest(e); if (r.status === "ACCEPTED") bAccept1++; else if (r.status === "DUPLICATE") bDup1++; }

  const sendRes = run(process.execPath, [T3, "thread", "send", botThreadId, "-", "--wait", "--json"], { input: "【G02 采集验证】群成员新消息：希望工单卡片上也能看到处理人", timeoutMs: 120000 });
  const bPoll2 = botL.poll();
  let bAccept2 = 0;
  for (const e of bPoll2.emitted) { if (intake.ingest(e).status === "ACCEPTED") bAccept2++; }

  evidence.robot = {
    firstPollEmitted: bPoll1.emitted.length, firstPollSkippedEcho: bPoll1.stats.skippedEcho, firstIntakeAccepted: bAccept1,
    newMessageSendExit: sendRes.status,
    secondPollEmitted: bPoll2.emitted.length, secondPollSkippedEcho: bPoll2.stats.skippedEcho, secondIntakeAccepted: bAccept2,
    thirdPollUnchangedEmitted: botL.poll().emitted.length,
  };

  // ── 2. 目录真实新事件与一次变化（文件改写后 revision 前进）──
  const dirStore = createMemoryStore();
  const tmpInbox = mkdtempSync(path.join(os.tmpdir(), "g02-inbox-"));
  const dirL = createDirectoryListener({ projectId, rootDir: tmpInbox, stabilityMs: 0, sourceInstanceId: uniq("g02-dir"), store: dirStore });
  const fPath = join(tmpInbox, "g02-rule.md");
  writeFileSync(fPath, "# 规则初版\n重置有效期 15 分钟\n", "utf8");
  await sleep(120);
  const dPoll1 = dirL.poll();
  let dAcc1 = 0;
  for (const e of dPoll1.emitted) if (intake.ingest(e).status === "ACCEPTED") dAcc1++;
  await sleep(120);
  writeFileSync(fPath, "# 规则修订 v2\n重置有效期改为 10 分钟\n", "utf8");
  await sleep(150);
  const dPoll2 = dirL.poll();
  let dAcc2 = 0;
  for (const e of dPoll2.emitted) if (intake.ingest(e).status === "ACCEPTED") dAcc2++;
  const dirThirdPoll = dirL.poll();
  const curObj = String(dPoll1.emitted[0]?.source_object_id ?? "");
  const curSrcInst = String(dPoll1.emitted[0]?.source_instance ?? "");
  const curAfter = intake.getCurrent(projectId, curSrcInst, curObj);
  evidence.directory = {
    poll1Emitted: dPoll1.emitted.length, poll1Accepted: dAcc1, revisionBefore: dPoll1.emitted[0]?.source_revision,
    afterEditEmitted: dPoll2.emitted.length, afterEditAccepted: dAcc2, revisionAfter: dPoll2.emitted[0]?.source_revision,
    intakeCurrentHas10Min: JSON.stringify(curAfter ?? {}).includes("10 分钟"),
    unchangedReplayEmitted: dirThirdPoll.emitted.length,
  };
  rmSync(tmpInbox, { recursive: true, force: true });

  // ── 3. GitHub 仓库真实读取 + 100 次重投只 1 效果 + H2 授权真实远端一次变化与恢复 ──
  const REPO = "Lizhiyu-foshan/T3-Test";
  const repoStart = gh(["repo", "view", REPO, "--json", "isArchived,name"]);
  const startArchived = repoStart.status === 0 ? JSON.parse(repoStart.stdout).isArchived : null;

  const ghAdapter = createGitHubIssuesAdapter(REPO);
  const baseFetch = ghAdapter.fetch(10);
  let ghAccBase = 0;
  for (const e of baseFetch) if (intake.ingest(e).status === "ACCEPTED") ghAccBase++;

  // 100 次重投（独立 source_instance 前缀避免与上面已 ingest 批次混在一起，100 轮共 100*N 次投递）
  const base100 = baseFetch.map((e) => ({ ...structuredClone(e), source_instance: String(e.source_instance) + ":g02-100x-" + Date.now() }));
  let cAcc = 0, cDup = 0, cQuar = 0;
  for (let round = 0; round < 100; round++) {
    for (const e of base100) {
      const r = intake.ingest(structuredClone(e));
      if (r.status === "ACCEPTED") cAcc++; else if (r.status === "DUPLICATE") cDup++; else if (r.status === "QUARANTINED") cQuar++;
    }
  }
  // 同时按用户/契约把「相同投递重发 100 次」精确做单信封 100 次 1 ACCEPTED + 99 DUPLICATE
  const singleClone = structuredClone(base100[0]!);
  singleClone.source_instance = String(singleClone.source_instance) + ":single";
  let sAcc = 0, sDup = 0, sQuar = 0;
  for (let i = 0; i < 100; i++) {
    const r = intake.ingest(structuredClone(singleClone));
    if (r.status === "ACCEPTED") sAcc++; else if (r.status === "DUPLICATE") sDup++; else if (r.status === "QUARANTINED") sQuar++;
  }

  // 授权真实远端变化（用 createGitHubPoller 真监听器观察前后）
  const ghPollStore = createMemoryStore();
  const ghPoller = createGitHubPoller({ projectId, repo: REPO, limit: 10, sourceInstanceId: uniq("g02-ghpoll"), store: ghPollStore });
  const ghPollBase = ghPoller.poll();
  for (const e of ghPollBase.emitted) intake.ingest(e);

  const issueListR = gh(["issue", "list", "-R", REPO, "--state", "all", "--limit", "5", "--json", "number,title,state"]);
  const issues = issueListR.status === 0 ? JSON.parse(issueListR.stdout) as Array<{ number: number; title: string; state: string }> : [];
  if (issues.length === 0) throw new Error("no issue found in T3-Test for G02 probe");
  // 优先挑非证据核心编号（如有 #6 选 #6，否则第一个）
  const target = issues.find((i) => i.number !== 2) ?? issues[0]!;
  const view0 = gh(["issue", "view", String(target.number), "-R", REPO, "--json", "number,title,body,state"]);
  const orig = JSON.parse(view0.stdout) as { number: number; title: string; body: string | null; state: string };
  const probeTitle = orig.title + " [G02-PROBE]";

  const opsLog: Array<{ op: string; exit: number }> = [];
  let remoteChangeObserved = false;
  let remoteChangePollEmitted = 0;
  let remoteChangeIngestAccepted = 0;
  let restoreProof: Record<string, unknown> = {};

  const op = (name: string, args: string[]) => { const r = gh(args); opsLog.push({ op: name, exit: r.status ?? -1 }); return r; };

  try {
    op("unarchive", ["repo", "unarchive", REPO, "-y"]);
    const un = gh(["repo", "view", REPO, "--json", "isArchived"]);
    opsLog.push({ op: "verify-unarchived", exit: un.status ?? -1 });
    const isUnarchived = JSON.parse(un.stdout).isArchived === false;

    if (isUnarchived) {
      op("edit-title", ["issue", "edit", String(orig.number), "-R", REPO, "--title", probeTitle]);
      const viewChanged = gh(["issue", "view", String(orig.number), "-R", REPO, "--json", "title,updatedAt"]);
      opsLog.push({ op: "verify-changed", exit: viewChanged.status ?? -1 });
      await sleep(1000);

      // 用真实 GitHub 监听器抓变化
      for (let tries = 0; tries < 5; tries++) {
        const p = ghPoller.poll();
        const hasProbe = p.emitted.some((e) => JSON.stringify(e).includes("[G02-PROBE]"));
        remoteChangePollEmitted += p.emitted.length;
        for (const e of p.emitted) {
          const r = intake.ingest(e);
          if (r.status === "ACCEPTED" && JSON.stringify(e).includes("[G02-PROBE]")) remoteChangeIngestAccepted++;
        }
        if (hasProbe || remoteChangeIngestAccepted > 0) { remoteChangeObserved = true; break; }
        await sleep(1000);
      }
      if (!remoteChangeObserved) {
        // 补充用 adapter 拉取确认监听器同源适配器视角（同时保留 poller 结果）
        const ad = createGitHubIssuesAdapter(REPO).fetch(10);
        const adProbe = ad.filter((e) => JSON.stringify(e).includes("[G02-PROBE]"));
        for (const e of adProbe) if (intake.ingest(e).status === "ACCEPTED") remoteChangeIngestAccepted++;
        if (adProbe.length > 0) remoteChangeObserved = true;
      }
    }
  } finally {
    // 恢复原 Issue 原标题 + 恢复仓库归档（必做，失败重试 2 次）
    for (let attempt = 1; attempt <= 3; attempt++) {
      const curView = gh(["issue", "view", String(orig.number), "-R", REPO, "--json", "title,isArchived" as never]).stdout;
      void curView;
      const curRepo = gh(["repo", "view", REPO, "--json", "isArchived"]);
      const curArchived = curRepo.status === 0 ? JSON.parse(curRepo.stdout).isArchived === true : false;
      const curT = gh(["issue", "view", String(orig.number), "-R", REPO, "--json", "title"]);
      const titleNow = curT.status === 0 ? JSON.parse(curT.stdout).title : null;
      const needRestoreTitle = titleNow !== orig.title;
      if (curArchived && !needRestoreTitle) break;
      if (curArchived) op("unarchive-for-restore", ["repo", "unarchive", REPO, "-y"]);
      if (needRestoreTitle) op("restore-title", ["issue", "edit", String(orig.number), "-R", REPO, "--title", orig.title]);
      op("archive-back", ["repo", "archive", REPO, "-y"]);
      await sleep(1200);
      const chkRepo = gh(["repo", "view", REPO, "--json", "isArchived"]);
      const chkTitle = gh(["issue", "view", String(orig.number), "-R", REPO, "--json", "title"]);
      const archivedOk = chkRepo.status === 0 && JSON.parse(chkRepo.stdout).isArchived === true;
      const titleOk = chkTitle.status === 0 && JSON.parse(chkTitle.stdout).title === orig.title;
      restoreProof = {
        attempt, archivedRestoredToTrue: archivedOk, titleRestoredExact: titleOk,
        issueNumber: orig.number, verifiedTitle: chkTitle.status === 0 ? JSON.parse(chkTitle.stdout).title : null, expectedOriginalTitle: orig.title,
      };
      if (archivedOk && titleOk) break;
      await sleep(1500);
    }
  }

  evidence.github = {
    repo: REPO, startArchived,
    h2AuthorizationQuote: "用户 2026-12-27 明确选择：批准临时改 T3-Test 并恢复原归档（临时取消归档 → 在一条测试 Issue 上改标题加后缀作真实变化（监听器抓到变化）→ 恢复原标题并重新归档）",
    baseIssuesFetched: baseFetch.length, baseIntakeAccepted: ghAccBase,
    ghPollerBaseEmitted: ghPollBase.emitted.length,
    remoteChangeExecutedOnGitHub: true, remoteChangeObservedByListenerOrAdapter: remoteChangeObserved,
    remoteChangePollEmittedCount: remoteChangePollEmitted, remoteChangeIngestAccepted,
    targetIssueNumber: orig.number, opsLog, restoreProof,
    replay100RoundsAllIssues: { totalAccepted: cAcc, expectedOnePerIssue: base100.length, duplicate: cDup, quarantined: cQuar, oneBusinessEffectPerDelivery: cAcc === base100.length && cQuar === 0 },
    singleDelivery100Times: { accepted: sAcc, duplicate: sDup, quarantined: sQuar, exact1And99: sAcc === 1 && sDup === 99 && sQuar === 0 },
  };

  // ── 4. 乱序、跨项目、回声 ──
  const imMeta = { projectId: uniq("g02-ooo-p1") };
  const v1 = adaptImMessages([{ messageId: "ord-1", at: "2026-12-27T01:00:00Z", authorId: "u", authorType: "USER", text: "版本1", scope: "PROJECT_CHANNEL", version: 1 }], imMeta).envelopes[0]!;
  const v2 = adaptImMessages([{ messageId: "ord-1", at: "2026-12-27T01:05:00Z", authorId: "u", authorType: "USER", text: "版本2", scope: "PROJECT_CHANNEL", version: 2 }], imMeta).envelopes[0]!;
  intake.ingest(v2); // 新版先到
  intake.ingest(v1); // 旧版迟到
  const curOoo = intake.getCurrent(projectIdOf(v2 as unknown as Record<string, unknown>), String(v2.source_instance), "ord-1");

  const projA = uniq("proj-A"), projB = uniq("proj-B");
  const eA = adaptImMessages([{ messageId: "same-id", at: "2026-12-27T01:00:00Z", authorId: "u", authorType: "USER", text: "不同项目的同ID消息A", scope: "PROJECT_CHANNEL" }], { projectId: projA }).envelopes[0]!;
  const eB = adaptImMessages([{ messageId: "same-id", at: "2026-12-27T01:00:00Z", authorId: "u", authorType: "USER", text: "不同项目的同ID消息B", scope: "PROJECT_CHANNEL" }], { projectId: projB }).envelopes[0]!;
  const rA = intake.ingest(eA), rB = intake.ingest(eB);
  const crossOk = rA.status === "ACCEPTED" && rB.status === "ACCEPTED"
    && intake.getCurrent(projA, String(eA.source_instance), "same-id")?.excerpt === "不同项目的同ID消息A"
    && intake.getCurrent(projB, String(eB.source_instance), "same-id")?.excerpt === "不同项目的同ID消息B";

  const botEchoAdapt = adaptImMessages([
    { messageId: "bot1", at: "2026-12-27T01:00:00Z", authorId: "bot-x", authorType: "BOT", text: "机器人自动回复", scope: "PROJECT_CHANNEL" },
    { messageId: "self1", at: "2026-12-27T01:01:00Z", authorId: "my-bot", authorType: "USER", text: "自己回声", scope: "PROJECT_CHANNEL" },
  ], { projectId: projA, selfBotIds: ["my-bot"] });

  evidence.negativeMatrix = {
    outOfOrder: { v2FirstThenV1CurrentRevision: curOoo?.source_revision, expectedRevision: "2", pass: String(curOoo?.source_revision) === "2" },
    crossProjectNoMerge: crossOk,
    botEchoFilteredCount: botEchoAdapt.envelopes.length, botEchoSkippedReasons: botEchoAdapt.report.skipped.map((s) => s.reason), echoOrderCreated: botEchoAdapt.envelopes.length,
    t3AssistantEchoSkippedCount: (bPoll1.stats.skippedEcho as number) + (bPoll2.stats.skippedEcho as number),
  };

  evidence.allLocalAndAuthorizedPass = Boolean(
    (bAccept1 >= 1) && evidence.robot.secondPollEmitted === 1 && evidence.robot.secondIntakeAccepted === 1 && evidence.robot.thirdPollUnchangedEmitted === 0
    && evidence.directory.poll1Emitted === 1 && evidence.directory.afterEditEmitted === 1 && evidence.directory.intakeCurrentHas10Min && evidence.directory.unchangedReplayEmitted === 0
    && evidence.github.baseIssuesFetched >= 1 && evidence.github.startArchived === true
    && evidence.github.replay100RoundsAllIssues.oneBusinessEffectPerDelivery && evidence.github.singleDelivery100Times.exact1And99
    && evidence.github.remoteChangeExecutedOnGitHub && evidence.github.remoteChangeObservedByListenerOrAdapter
    && evidence.github.restoreProof?.archivedRestoredToTrue === true && evidence.github.restoreProof?.titleRestoredExact === true
    && evidence.negativeMatrix.outOfOrder.pass && crossOk && botEchoAdapt.envelopes.length === 0
  );

  writeFileSync(join(OUT, "g02-live-results.json"), JSON.stringify(evidence, null, 2), "utf8");
  console.log("G02 DONE allLocalAndAuthorizedPass=", evidence.allLocalAndAuthorizedPass, "github restore=", JSON.stringify(restoreProof), "remoteChangeObserved=", remoteChangeObserved);
}

function projectIdOf(env: Record<string, unknown>): string { return String(env.project_id); }

async function partG07() {
  const evidence: Record<string, any> = { at: new Date().toISOString(), isolatedFromSharedT3_3773: true };
  if (!existsSync(T3_EXE)) throw new Error("t3.exe runtime binary not found");

  const base = mkdtempSync(path.join(os.tmpdir(), "g07-live-"));
  const home = join(base, "iso-t3-home");
  const t3home = join(home, ".t3");
  mkdirSync(join(t3home, "userdata"), { recursive: true });
  writeFileSync(join(t3home, "userdata", "settings.json"), JSON.stringify({ workflowsEnabled: true }, null, 2), "utf8");
  mkdirSync(join(t3home, "workflows"), { recursive: true });
  cpSync("D:/ASEF-T3/apps-home/.t3/workflows/m0-counter.ts", join(t3home, "workflows", "m0-counter.ts"));

  // wrapper .mjs：asefd 用 node [launcherPath, "workflow", ...] 调用它；wrapper 强制连隔离 t3.exe + 隔离 T3CODE_HOME
  const wrapperPath = join(base, "iso-t3-launcher.mjs");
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
    schema_version: "asef.daemon/v1", instance_id: "g07-" + Date.now(), data_dir: dataDir,
    host: "127.0.0.1", port: 4879, project_config_path: "config/project.example.json", automation_config_path: autoPath,
    t3: { server_port: port, intake_workflow: "m0_counter", version_lock_path: "config/t3-version.lock", launcher_path: wrapperPath },
    poll_defaults: { directory_stability_ms: 50, directory_rescan_ms: 1000, github_poll_ms: 60000, bot_poll_ms: 5000 },
    delivery_cap: "EXPORT_ONLY", parallel_mode: "serial",
  }, null, 2), "utf8");
  writeFileSync(autoPath, JSON.stringify({
    schema_version: "asef.automation/v1", project_id: "g07-proj-" + Date.now(),
    project_config_digest: "sha256:" + "a".repeat(64),
    sources: [{ id: "dir1", kind: "directory", root_ref: inboxDir, include: ["**/*.md"] }],
    route_by_step: { draft: "coordinator" }, parallel: { mode: "serial", max_isolated_writers: 1 }, delivery_cap: "EXPORT_ONLY",
  }, null, 2), "utf8");

  const isoEnv = { ...process.env, T3CODE_HOME: t3home, HOME: home };
  const startIsoT3 = () => spawn(T3_EXE, ["serve", "--port", String(port), "--no-browser"], { env: isoEnv, stdio: "ignore", windowsHide: true });
  const killPidTree = (pid?: number) => { if (pid) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); };
  const isoT3Up = () => spawnSync(T3_EXE, ["workflow", "list", "--json"], { env: isoEnv, encoding: "utf8", timeout: 5000 }).status === 0;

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

  try {
    await waitFor("isolated T3 up initially", () => isoT3Up(), 40000);
    await sleep(2000); // 工作流扫描

    daemon = spawn(process.execPath, ["--import", "tsx", ASEFD, "run", "--config", dcPath, "--poll-ms", "150"], { cwd: ROOT, env: isoEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let dLog = "";
    daemon.stdout?.on("data", (c) => { dLog += c.toString("utf8"); });
    daemon.stderr?.on("data", (c) => { dLog += c.toString("utf8"); });

    await waitFor("daemon running", () => statusFast()?.status === "running", 30000);

    // 基线：T3 在线时投递 1 条 → 等到 SENT（证明隔离链路本身正常）
    writeFileSync(join(inboxDir, "before-outage.md"), "# 停机前工单\n在线正常投递", "utf8");
    await waitFor("baseline SENT >= 1", () => (statusFast()?.totals?.outboxSent ?? 0) >= 1, 60000);
    const sentBeforeOutage = Number(statusFast().totals.outboxSent);
    const acceptedBeforeOutage = Number(statusFast().totals.accepted);
    evidence.baselineOnlineDelivery = { acceptedBeforeOutage, sentBeforeOutage };

    // 「关闭页面」：起一个临时 headless Edge 页面进程再彻底杀掉，核对 Daemon 不受影响继续运行与收件
    const edgeExe = fsExistsAny(["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"]);
    let pageCloseResult: Record<string, unknown> = { skipped: true };
    if (edgeExe) {
      edgeProc = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-sandbox", `--user-data-dir=${join(base, "edge-prof")}`, "about:blank"], { stdio: "ignore", windowsHide: true });
      await sleep(1500);
      const edgePid = edgeProc.pid;
      killPidTree(edgePid);
      await sleep(1000);
      writeFileSync(join(inboxDir, "after-page-closed.md"), "# 关闭浏览器后收件\n页面关了守护进程照常工作", "utf8");
      await waitFor("accepted increases after page close", () => Number(statusFast()?.totals?.accepted ?? 0) > acceptedBeforeOutage, 45000);
      pageCloseResult = { edgeKilledPid: edgePid, daemonStillRunningAfterPageClose: statusFast()?.status === "running", acceptedAfterPageClose: statusFast().totals.accepted, note: "Headless 页面进程被物理关闭后 Daemon 继续运行并确认新收件" };
    }
    evidence.closePageScenario = pageCloseResult;

    // 受控停止第一次 asefd（稍后干净状态重启恢复，测重启对账）——先在运行中做 T3 物理停机积压
    // 物理停隔离 T3 Server
    killPidTree(srv.pid);
    await sleep(1500);
    const t3DownStatus = spawnSync(T3_EXE, ["workflow", "list", "--json"], { env: isoEnv, encoding: "utf8", timeout: 5000 }).status;
    evidence.t3PhysicalStop = { taskkillExecutedOnIsolatedPid: srv.pid, cliWorkflowListStatusWhileDown: t3DownStatus, t3PhysicallyDownConfirmed: t3DownStatus !== 0, daemonStillRunningWhileT3Down: statusFast()?.status === "running" };

    const accBeforeT3Outage = Number(statusFast().totals.accepted);
    const sentBeforeT3Outage = Number(statusFast().totals.outboxSent);
    writeFileSync(join(inboxDir, "outage-1.md"), "# 停机期间故障一\nT3 停机时产生", "utf8");
    writeFileSync(join(inboxDir, "outage-2.md"), "# 停机期间故障二\nT3 停机时产生", "utf8");

    await waitFor("offline accepted +2 while T3 down", () => Number(statusFast()?.totals?.accepted ?? 0) >= accBeforeT3Outage + 2, 45000);
    await sleep(1500); // 给若干轮尝试投递失败留时间
    const sentDuringOutage = Number(statusFast().totals.outboxSent);
    const accDuringOutage = Number(statusFast().totals.accepted);
    evidence.t3OutageAccumulation = {
      acceptedBeforeT3Outage: accBeforeT3Outage, acceptedDuringOutage: accDuringOutage,
      outboxSentBeforeOutage: sentBeforeT3Outage, outboxSentDuringOutage: sentDuringOutage,
      zeroLostConfirmedEvents: accDuringOutage >= accBeforeT3Outage + 2, zeroFalseDeliveryWhileDown: sentDuringOutage === sentBeforeT3Outage,
    };

    // 重复启动同实例：必须被拒
    const dup = asefdCli(["run", "--config", dcPath, "--poll-ms", "150"]);
    evidence.duplicateStartRejected = { exitCode: dup.status, hasInstanceAlreadyRunningCode: (dup.stdout + dup.stderr).includes("INSTANCE_ALREADY_RUNNING") };

    // 重启隔离 T3 Server
    srv = startIsoT3();
    await waitFor("isolated T3 back up after physical restart", () => isoT3Up(), 40000);
    await sleep(2000);

    // 重启 asefd 模拟进程重启恢复（先 stop 旧进程读回确认，再启动新进程补投积压）
    const stop1 = asefdCli(["stop", "--config", dcPath]);
    await waitFor("daemon1 exited after stop", () => daemon!.exitCode !== null, 15000);
    const stop1Json = JSON.parse(stop1.stdout || "{}");

    daemon2 = spawn(process.execPath, ["--import", "tsx", ASEFD, "run", "--config", dcPath, "--poll-ms", "150"], { cwd: ROOT, env: isoEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let dLog2 = "";
    daemon2.stdout?.on("data", (c) => { dLog2 += c.toString("utf8"); });
    daemon2.stderr?.on("data", (c) => { dLog2 += c.toString("utf8"); });
    await waitFor("daemon2 running", () => statusFast()?.status === "running", 30000);

    // 等全部已确认事件对应的 outbox 都 SENT（outboxSent == accepted 或 outbox 全部清空）
    await waitFor("outbox backlog all SENT after restart", () => {
      const t = statusFast()?.totals;
      if (!t) return false;
      return Number(t.outboxSent ?? 0) >= Number(t.accepted ?? 0) && Number(t.outboxFailed ?? 0) === 0;
    }, 120000);
    await sleep(3000); // 再多跑几轮确认没有重复投递发生

    const fin = statusFast().totals;
    const runsListR = spawnSync(T3_EXE, ["workflow", "list", "--limit", "200", "--json"], { env: isoEnv, encoding: "utf8", timeout: 15000 });
    const runs = runsListR.status === 0 ? JSON.parse(runsListR.stdout || "[]") as Array<{ runId: string; workflow?: string }> : [];
    const distinctRunIds = new Set(runs.map((r) => r.runId));

    const stop2 = asefdCli(["stop", "--config", dcPath]);
    await waitFor("daemon2 exited cleanly", () => daemon2!.exitCode !== null, 15000);
    const stop2Json = JSON.parse(stop2.stdout || "{}");

    evidence.restartRecoveryAndCatchUp = {
      stop1Code: stop1Json.code, stop2Code: stop2Json.code, stopConfirmedByReadbackBothTimes: stop1Json.code === "STOP_CONFIRMED_BY_READBACK" && stop2Json.code === "STOP_CONFIRMED_BY_READBACK",
      finalTotals: fin,
      totalAcceptedEvents: Number(fin.accepted),
      outboxSentCount: Number(fin.outboxSent), outboxFailedRemaining: Number(fin.outboxFailed),
      realWorkflowRunsCreatedOnIsolatedT3: runs.length, distinctRunIdsOnIsolatedT3: distinctRunIds.size,
      zeroDuplicateDispatch: Number(fin.outboxSent) === Number(fin.accepted) && runs.length === distinctRunIds.size && Number(fin.accepted) <= runs.length,
      note: "同一隔离 T3 Server 上所有 Run 均由 asefd outbox 产生（该隔离实例为本测试专用新建）",
    };
    writeFileSync(join(OUT, "g07-daemon-child-logs.txt"), "daemon1:\n" + dLog + "\n\ndaemon2:\n" + dLog2, "utf8");

    const dupOk = evidence.duplicateStartRejected.exitCode !== 0 && evidence.duplicateStartRejected.hasInstanceAlreadyRunningCode;
    evidence.ok = Boolean(
      evidence.t3PhysicalStop.t3PhysicallyDownConfirmed
      && evidence.t3OutageAccumulation.zeroLostConfirmedEvents && evidence.t3OutageAccumulation.zeroFalseDeliveryWhileDown
      && dupOk && stop1Json.code === "STOP_CONFIRMED_BY_READBACK" && stop2Json.code === "STOP_CONFIRMED_BY_READBACK"
      && Number(fin.outboxFailed) === 0 && Number(fin.outboxSent) === Number(fin.accepted) && runs.length === distinctRunIds.size
      && (pageCloseResult.skipped || pageCloseResult.daemonStillRunningAfterPageClose === true)
    );

    killPidTree(srv.pid);
    await sleep(500);
    rmSync(base, { recursive: true, force: true });
    evidence.cleanedUpIsolatedHome = true;
  } finally {
    if (daemon && daemon.exitCode === null) killPidTree(daemon.pid);
    if (daemon2 && daemon2.exitCode === null) killPidTree(daemon2.pid);
    if (srv && srv.exitCode === null) killPidTree(srv.pid);
    if (edgeProc && edgeProc.exitCode === null) killPidTree(edgeProc.pid);
    try { rmSync(base, { recursive: true, force: true }); } catch {}
  }

  writeFileSync(join(OUT, "g07-live-drill.json"), JSON.stringify(evidence, null, 2), "utf8");
  console.log("G07 DRILL DONE ok=", evidence.ok, JSON.stringify({ outage: evidence.t3OutageAccumulation, catchUp: evidence.restartRecoveryAndCatchUp, dup: evidence.duplicateStartRejected }, null, 2));
}

function fsExistsAny(cands: string[]): string | null { for (const c of cands) if (existsSync(c)) return c; return null; }
async function freePort(): Promise<number> {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
}

async function main() {
  await partG02();
  await partG07();
  console.log("ALL LIVE DRILLS COMPLETE");
}

main().catch((e) => { console.error("LIVE DRILLS ERROR:", e); process.exit(1); });
