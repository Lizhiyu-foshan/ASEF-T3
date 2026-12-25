// D02 第二批：asefd 真实子进程端到端测试（统筹执笔 2026-12-25）——测试受保护，实现方不得修改。
// 离线组（CI 可跑）：T3 不可达（坏 launcher）下进程仍收件、重复启动被拒、status/stop 真实读回。
// LIVE 组（ASEF_T3_LIVE=1）：T3 恢复后重启补投积压到真实 T3 workflow，核对真实 runId 存在并取消清场。
import { describe, it, expect, afterAll } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const ROOT = resolve(import.meta.dirname, "..", "..");
const ASEFD = join(ROOT, "scripts", "asefd.mts");
const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");

const live = process.env.ASEF_T3_LIVE === "1";
const realLauncher = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const evidenceDir = process.env.ASEF_D02_EVIDENCE_DIR;

const cleanups: Array<() => void | Promise<void>> = [];
afterAll(async () => {
  for (const fn of cleanups.reverse()) { try { await fn(); } catch { /* ignore */ } }
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Setup { base: string; dataDir: string; inboxDir: string; dcPath: string; autoPath: string; badLauncher: string }

function setupDaemonFiles(): Setup {
  const base = mkdtempSync(join(tmpdir(), "asefd-e2e-"));
  const dataDir = join(base, "data");
  const inboxDir = join(base, "inbox");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(inboxDir, { recursive: true });
  const badLauncher = join(base, "nonexistent-t3-launcher.mjs");
  const dcPath = join(base, "daemon.json");
  const autoPath = join(base, "automation.json");
  const writeCfg = (launcher: string) => {
    writeFileSync(dcPath, JSON.stringify({
      schema_version: "asef.daemon/v1",
      instance_id: "e2e-" + Date.now(),
      data_dir: dataDir,
      host: "127.0.0.1",
      port: 4877,
      project_config_path: "config/project.example.json",
      automation_config_path: autoPath,
      t3: { server_port: 3773, intake_workflow: "m0_counter", version_lock_path: "config/t3-version.lock", launcher_path: launcher },
      poll_defaults: { directory_stability_ms: 200, directory_rescan_ms: 300000, github_poll_ms: 60000, bot_poll_ms: 5000 },
      delivery_cap: "EXPORT_ONLY",
      parallel_mode: "serial",
    }, null, 2), "utf8");
  };
  writeCfg(badLauncher);
  writeFileSync(autoPath, JSON.stringify({
    schema_version: "asef.automation/v1",
    project_id: "e2e-proj-" + Date.now(),
    project_config_digest: "sha256:" + "a".repeat(64),
    sources: [{ id: "dir1", kind: "directory", root_ref: inboxDir, include: ["**/*.md"] }],
    route_by_step: { draft: "coordinator" },
    parallel: { mode: "serial", max_isolated_writers: 1 },
    delivery_cap: "EXPORT_ONLY",
  }, null, 2), "utf8");
  return { base, dataDir, inboxDir, dcPath, autoPath, badLauncher, writeCfg } as Setup & { writeCfg: (l: string) => void };
}

function asefdSync(args: string[]) {
  const r = spawnSync(process.execPath, ["--import", "tsx", ASEFD, ...args], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}
function statusJson(dcPath: string) {
  const r = asefdSync(["status", "--config", dcPath]);
  try { return { exit: r.status, parsed: JSON.parse(r.stdout) }; } catch { return { exit: r.status, parsed: null }; }
}
// 等待期用轻量文件直读（避免全量并行负载下每 250ms 新起 tsx 进程抢 CPU）；CLI status 仍在关键点核验
function readStatusFast(dataDir: string): { running: boolean; status?: { totals?: Record<string, number>; status?: string } } | null {
  const p = join(dataDir, "daemon-status.json");
  if (!existsSync(p)) return null;
  try {
    const j = JSON.parse(readFileSync(p, "utf8"));
    return { running: j.status === "running", status: j };
  } catch { return null; }
}
async function waitFor(desc: string, pred: () => boolean, timeoutMs: number) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (pred()) return;
    await sleep(250);
  }
  throw new Error("timeout waiting for: " + desc);
}

describe("D02 进程级端到端：离线收件、互斥、停止读回", () => {
  it("T3 不可达时 asefd 子进程仍收件入库（outbox 保持 PENDING），单实例互斥，stop 真实读回", async () => {
    const s = setupDaemonFiles();
    const proc = spawn(process.execPath, ["--import", "tsx", ASEFD, "run", "--config", s.dcPath, "--poll-ms", "150"], {
      cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
    });
    let childLog = "";
    proc.stdout?.on("data", (c) => { childLog += c; });
    proc.stderr?.on("data", (c) => { childLog += c; });
    cleanups.push(async () => {
      if (proc.exitCode === null) { try { proc.kill("SIGKILL"); } catch { /* ignore */ } }
      try { rmSync(s.base, { recursive: true, force: true }); } catch { /* ignore */ }
    });

    await waitFor("daemon running via status file", () => readStatusFast(s.dataDir)?.running === true, 30000);
    // CLI status 关键点核验一次（验证 status 子命令本身可用且与文件一致）
    const cliStatus = statusJson(s.dcPath);
    expect(cliStatus.exit).toBe(0);
    expect(cliStatus.parsed?.running).toBe(true);

    writeFileSync(join(s.inboxDir, "故障报告.md"), "# 故障 移动端登录单击发了两次请求", "utf8");

    await waitFor("offline inbox accepted >= 1 and outbox failed >= 1", () => {
      const t = readStatusFast(s.dataDir)?.status?.totals;
      return Boolean(t && (t.accepted ?? 0) >= 1 && (t.outboxFailed ?? 0) >= 1 && (t.outboxSent ?? 0) === 0);
    }, 60000);

    // 重复启动同实例：必须非零退出且报 INSTANCE_ALREADY_RUNNING
    const dup = asefdSync(["run", "--config", s.dcPath, "--poll-ms", "150"]);
    expect(dup.status).not.toBe(0);
    expect(dup.stderr + dup.stdout).toContain("INSTANCE_ALREADY_RUNNING");

    // stop 命令读回确认
    const st = asefdSync(["stop", "--config", s.dcPath]);
    expect(st.status).toBe(0);
    const stopParsed = JSON.parse(st.stdout);
    expect(stopParsed.stopped).toBe(true);
    expect(stopParsed.code).toBe("STOP_CONFIRMED_BY_READBACK");

    await waitFor("child process exited", () => proc.exitCode !== null, 10000);
    const after = statusJson(s.dcPath).parsed;
    expect(after.running).toBe(false);

    if (evidenceDir) {
      mkdirSync(evidenceDir, { recursive: true });
      writeFileSync(join(evidenceDir, "offline-process-e2e.json"), JSON.stringify({
        at: new Date().toISOString(),
        offlineAccepted: stopParsed.status.totals.accepted,
        offlineOutboxFailed: stopParsed.status.totals.outboxFailed,
        offlineOutboxSent: stopParsed.status.totals.outboxSent,
        duplicateStartExit: dup.status,
        stopCode: stopParsed.code,
        childExitCode: proc.exitCode,
      }, null, 2), "utf8");
    }
    expect(childLog).not.toContain("uncaught");
  }, 150000);
});

describe("LIVE D02：T3 恢复后重启补投真实 T3 workflow（ASEF_T3_LIVE=1）", () => {
  it.skipIf(!live)("离线积压→换正常 launcher 重启→真实 T3 Run 创建→run_id 读回存在→取消清场零遗留", async () => {
    const s = setupDaemonFiles() as Setup & { writeCfg: (l: string) => void };
    const createdRunIds: string[] = [];
    const cleanupT3 = () => {
      for (const rid of createdRunIds) {
        try { spawnSync(process.execPath, [realLauncher, "workflow", "cancel", rid], { encoding: "utf8", timeout: 15000 }); } catch { /* ignore */ }
      }
    };
    cleanups.push(async () => { cleanupT3(); try { rmSync(s.base, { recursive: true, force: true }); } catch { /* ignore */ } });

    // 阶段 A：离线积压 2 个文件
    const p1 = spawn(process.execPath, ["--import", "tsx", ASEFD, "run", "--config", s.dcPath, "--poll-ms", "150"], { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] });
    await waitFor("p1 running", () => readStatusFast(s.dataDir)?.running === true, 30000);
    writeFileSync(join(s.inboxDir, "a.md"), "第一份离线需求文档 A", "utf8");
    writeFileSync(join(s.inboxDir, "b.md"), "第二份离线需求文档 B", "utf8");
    await waitFor("2 offline items accepted", () => ((readStatusFast(s.dataDir)?.status?.totals?.accepted ?? 0) >= 2), 60000);
    expect(asefdSync(["stop", "--config", s.dcPath]).status).toBe(0);
    await waitFor("p1 exited", () => p1.exitCode !== null, 10000);

    // 阶段 B：恢复 T3 正常 launcher，重启同一 dataDir 续跑补投
    s.writeCfg(realLauncher);
    const p2 = spawn(process.execPath, ["--import", "tsx", ASEFD, "run", "--config", s.dcPath, "--poll-ms", "150"], { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] });
    try {
      await waitFor("p2 drains outbox to real T3", () => {
        const t = readStatusFast(s.dataDir)?.status?.totals;
        return Boolean(t && (t.outboxSent ?? 0) >= 2);
      }, 90000);
      expect(asefdSync(["stop", "--config", s.dcPath]).status).toBe(0);
      await waitFor("p2 exited", () => p2.exitCode !== null, 10000);
    } finally {
      if (p2.exitCode === null) { try { p2.kill("SIGKILL"); } catch { /* ignore */ } }
    }

    // 直接读 SQLite outbox 取得投递回执 run_id 与 intent_key
    const db = new DatabaseSync(join(s.dataDir, "inbox.db"));
    const rows = db.prepare("SELECT intent_key, run_id, status, attempts FROM outbox ORDER BY created_at").all() as Array<{ intent_key: string; run_id: string; status: string; attempts: number }>;
    db.close();
    for (const r of rows) if (r.run_id) createdRunIds.push(r.run_id);

    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.every((r) => r.status === "SENT")).toBe(true);
    expect(new Set(rows.map((r) => r.intent_key)).size).toBe(rows.length);
    expect(new Set(rows.map((r) => r.run_id)).size).toBe(rows.length);

    // 用真实 T3 CLI 验证每个 runId 确实存在
    const t3Statuses: Array<{ runId: string; status: string; showExit: number | null }> = [];
    for (const rid of createdRunIds) {
      const show = spawnSync(process.execPath, [realLauncher, "workflow", "show", rid, "--json"], { encoding: "utf8", timeout: 20000 });
      expect(show.status).toBe(0);
      const parsed = JSON.parse(show.stdout);
      t3Statuses.push({ runId: rid, status: parsed.run.status, showExit: show.status });
    }

    // 取消清理所有测试创建的 Run，确认用户 Needs you 无遗留
    cleanupT3();
    await sleep(1500);
    let leftover = 0;
    for (const rid of createdRunIds) {
      const q = spawnSync(process.execPath, [realLauncher, "workflow", "questions", "--json"], { encoding: "utf8", timeout: 20000 });
      const arr = JSON.parse(q.stdout || "[]") as Array<{ runId: string }>;
      leftover += arr.filter((x) => x.runId === rid).length;
    }
    expect(leftover).toBe(0);

    if (evidenceDir) {
      mkdirSync(evidenceDir, { recursive: true });
      writeFileSync(join(evidenceDir, "live-recovery-e2e.json"), JSON.stringify({
        at: new Date().toISOString(),
        summary: "T3 离线积压→重启换正常 launcher→补投到真实 T3 workflow（同 intentKey 作 --key）→SQLite run_id 读回→T3 show 存在→全部 cancel 清场",
        outboxRows: rows,
        t3StatusesAfterCancelAttempt: t3Statuses.map((t) => t.status),
        verifiedRealRunIds: createdRunIds,
        leftoverOpenQuestions: leftover,
      }, null, 2), "utf8");
    }
  }, 150000);
});
