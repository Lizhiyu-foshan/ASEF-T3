// DEV-033 / R1 asefd.mts 真实子进程接线测试（跨平台；T3 不可达离线环境即可跑，验证收件/游标落盘/撤权/周期/动作日志）。
import { describe, it, expect, afterEach } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openInboxDb } from "../../packages/runtime/src/daemon/inbox-db.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ASEFD = join(ROOT, "scripts/asefd.mts");
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }); } catch { /* ignore */ } }
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(desc: string, pred: () => boolean, timeoutMs: number) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (pred()) return; await sleep(150); }
  throw new Error("timeout: " + desc);
}

describe("R1 asefd 子进程：游标落盘、运行时撤权停采且不偷跑游标、恢复补采、动作日志、受控停止", () => {
  it("端到端真实子进程验证 R1 接线", async () => {
    const base = mkdtempSync(join(tmpdir(), "asefd-wire-"));
    dirs.push(base);
    const dataDir = join(base, "data"), inboxDir = join(base, "inbox");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(inboxDir, { recursive: true });
    const dcPath = join(base, "daemon.json"), autoPath = join(base, "auto.json");
    writeFileSync(dcPath, JSON.stringify({
      schema_version: "asef.daemon/v1", instance_id: "wire-test-1", data_dir: dataDir, host: "127.0.0.1", port: 4878,
      project_config_path: "config/project.example.json", automation_config_path: autoPath,
      t3: { server_port: 3773, intake_workflow: "asef-intake", version_lock_path: "config/t3-version.lock", launcher_path: join(base, "missing-t3-launcher.mjs") },
      // DEV-034 用户 H1 裁定：运行入口默认 prd_default_status=DRAFT 不进提案（DRAFT 走 SUPPLEMENT）。
      // 本用例专测已批准来源（APPROVED）的游标/撤权/补采/受控停止接线，故显式声明 APPROVED；默认 DRAFT 行为由 r6-asefd-draft-and-wecom-spool 专项测试覆盖。
      poll_defaults: { directory_stability_ms: 50, directory_rescan_ms: 200, github_poll_ms: 60000, bot_poll_ms: 5000, prd_default_status: "APPROVED" },
      delivery_cap: "EXPORT_ONLY", parallel_mode: "serial",
    }, null, 2), "utf8");
    writeFileSync(autoPath, JSON.stringify({
      schema_version: "asef.automation/v1", project_id: "wire-proj", project_config_digest: "sha256:" + "a".repeat(64),
      sources: [{ id: "dir1", kind: "directory", root_ref: inboxDir, include: ["**/*.md"], poll_interval_ms: 200 }],
      route_by_step: { draft: "coordinator" }, parallel: { mode: "serial", max_isolated_writers: 1 }, delivery_cap: "EXPORT_ONLY",
    }, null, 2), "utf8");

    const asefdArgs = (sub: string) => ["--import", "tsx", ASEFD, sub, "--config", dcPath];
    const proc = spawn(process.execPath, [...asefdArgs("run"), "--poll-ms", "150"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let childErr = "";
    proc.stderr?.on("data", (c) => { childErr += c.toString(); });
    afterEach(() => { if (proc.exitCode === null) { try { spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" }); } catch { try { proc.kill("SIGKILL"); } catch { /* ignore */ } } } });

    const statusFile = join(dataDir, "daemon-status.json");
    await waitFor("asefd running", () => existsSync(statusFile) && JSON.parse(readFileSync(statusFile, "utf8")).status === "running", 30000);

    const readInboxCount = () => {
      const db = openInboxDb(join(dataDir, "inbox.db"));
      try { return db.listInboxEvents({}).filter((e) => e.state === "ACCEPTED").length; } finally { db.close(); }
    };

    writeFileSync(join(inboxDir, "f1.md"), "# 正常事件一\n撤权前第一条", "utf8");
    await waitFor("f1 accepted & business staged", () => readInboxCount() === 1, 20000);
    await waitFor("outbox PENDING attempts and listener file cursor flushed", () => {
      const db = openInboxDb(join(dataDir, "inbox.db"));
      try { return db.listOutboxRows({ status: "PENDING" }).length === 1 && (db.getDurableSummary().inboxEvents === 1); } finally { db.close(); }
    }, 15000);

    // 游标文件已刷盘且 SQLite listener_kv 也有键
    const cursorFile = join(dataDir, "listener-cursors", "dir1.json");
    expect(existsSync(cursorFile)).toBe(true);
    expect(Object.keys(JSON.parse(readFileSync(cursorFile, "utf8"))).some((k) => k.startsWith("dir:obj:"))).toBe(true);
    const dbChk = openInboxDb(join(dataDir, "inbox.db"));
    expect(Object.keys(dbChk.listListenerKv()).some((k) => k.startsWith("dir:obj:"))).toBe(true);
    dbChk.close();

    // 运行时撤权：写入 revoked-sources/dir1.json → 新文件不应被采
    const revDir = join(dataDir, "revoked-sources");
    mkdirSync(revDir, { recursive: true });
    writeFileSync(join(revDir, "dir1.json"), JSON.stringify({ revokedAtUtc: new Date().toISOString(), reason: "test revocation" }), "utf8");
    await sleep(500);
    writeFileSync(join(inboxDir, "f2.md"), "# 撤权期间文件\n不该入库直到授权恢复", "utf8");
    await sleep(1800); // 多个周期窗口
    expect(readInboxCount()).toBe(1); // 撤权期间 0 新收件

    // 移除撤权文件（恢复授权）→ 撤权期间落下的 f2 被补采（证明撤权没有偷跑游标）
    rmSync(join(revDir, "dir1.json"), { force: true });
    await waitFor("f2 ingested after re-authorization", () => readInboxCount() === 2, 15000);

    // 动作日志已记录 outbox 投递意图
    expect(existsSync(join(dataDir, "action-journal.db"))).toBe(true);

    // 受控停止读回
    const st = spawnSync(process.execPath, asefdArgs("stop"), { cwd: ROOT, encoding: "utf8", timeout: 30000 });
    expect(st.status).toBe(0);
    expect(JSON.parse(st.stdout || "{}").code).toBe("STOP_CONFIRMED_BY_READBACK");
    await waitFor("asefd child exited", () => proc.exitCode !== null, 15000);
    expect(childErr).not.toContain("uncaught");
  }, 120000);
});
