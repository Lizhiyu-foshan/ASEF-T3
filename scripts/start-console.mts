// 用户级「三视图持久控制台」启动脚本（DEV-033 / R6 / P1-c 手册标准入口）。
// 用法示例（PowerShell 推荐经 node --import tsx 启动）：
//   node --import tsx scripts/start-console.mts --data-dir ./console-run --port 41730 --task-state-dir <daemonDataDir>/task-state --task-runs-root <workRoot>/runs
// 浏览器直接打开控制台打印的 url（根路径自动种下 HttpOnly 会话 Cookie，前端自动获取 CSRF token）。
// 停止方式：Ctrl+C 或创建 <data-dir>/stop-console.request.json 文件（受控优雅关停，不残留进程）。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path, { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { startPersistentConsoleServer } from "../packages/gateway/src/console/persistent-server.ts";
import { createConsoleSignerGatePort } from "./lib/console-gate-port.mts";
import { createT3ConsoleGatePort } from "./lib/console-t3-gate-port.mts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const args = process.argv.slice(2);
  const get = (f: string): string | undefined => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };

  const dataDir = resolve(get("--data-dir") ?? join(ROOT, "console-runtime"));
  mkdirSync(dataDir, { recursive: true });
  const dbPath = resolve(get("--db") ?? join(dataDir, "console.db"));
  const port = Number(get("--port") ?? 0);
  const taskStateDir = get("--task-state-dir");
  const taskRunsRoot = get("--task-runs-root");
  const inboxDbPath = get("--inbox-db");
  const daemonDataDir = get("--daemon-data-dir");
  const wikiDir = get("--wiki-dir");
  const t3home = get("--t3home");
  const t3exe = get("--t3-exe") ?? join(ROOT, "apps-home/.t3/runtime/versions/0.1.17/t3.exe");

  let gateEngine: any;
  let onRevisionNotes: any;
  let t3Bridge: ReturnType<typeof createT3ConsoleGatePort> | null = null;
  let mode = "local-signer-engine";

  if (t3home) {
    t3Bridge = createT3ConsoleGatePort({
      t3Exe: t3exe, t3BaseDir: resolve(t3home),
      historyPath: join(dataDir, "t3-gate-bridge-history.json"),
    });
    gateEngine = t3Bridge.port;
    onRevisionNotes = t3Bridge.onRevisionNotes;
    mode = "t3-ask-bridge";
  } else {
    const sp = createConsoleSignerGatePort({ rootDir: join(dataDir, "gates") });
    gateEngine = sp;
    onRevisionNotes = async (input: { decisionId: string; kind: string; notes: string }) => {
      const newId = input.decisionId + "-REV-" + Date.now().toString(36);
      await sp.open({ decisionId: newId, kind: input.kind, title: `${input.kind} 修订后重审`, body: input.notes, bindingDigest: "sha256:" + createHash("sha256").update(input.notes).digest("hex") });
      return { action: "LOCAL_DESIGN_REVISED_AND_REOPENED", newDecisionId: newId };
    };
  }

  const srv = await startPersistentConsoleServer({
    dbPath,
    gateEngine,
    onRevisionNotes,
    ...(inboxDbPath ? { inboxDbPath: resolve(inboxDbPath) } : {}),
    ...(daemonDataDir ? { daemonDataDir: resolve(daemonDataDir) } : {}),
    ...(wikiDir ? { wikiDir: resolve(wikiDir) } : {}),
    defaultSources: [
      { id: "docs-dir", kind: "directory", ref: "approved-inbox", enabled: true },
      { id: "wecom-offline", kind: "bot", ref: "wecom-offline", enabled: true },
    ],
  }, port);

  // 内部同步器持有固定令牌（与浏览器会话互不影响）
  const sToken = "sync-" + Math.random().toString(36).slice(2);
  const csrfToken = "csrf-" + Math.random().toString(36).slice(2);
  void sToken; void csrfToken;
  // 从服务端内部状态直接写运行/提案需走 HTTP API：先 GET /api/session 拿本会话 Cookie + CSRF
  let cookieHeader = "";
  let csrfHeader = "";
  const initSession = async () => {
    const r = await fetch(`${srv.url}/api/session`);
    const sc = r.headers.get("set-cookie") || "";
    cookieHeader = sc.split(";")[0] || "";
    const j: any = await r.json();
    csrfHeader = String(j.csrfToken || "");
  };
  const postApi = async (p: string, body: unknown) => {
    if (!cookieHeader) await initSession();
    const r = await fetch(`${srv.url}${p}`, {
      method: "POST", headers: { "content-type": "application/json", cookie: cookieHeader, "x-csrf-token": csrfHeader, origin: srv.url },
      body: JSON.stringify(body),
    });
    if (!r.ok) await initSession();
    return r;
  };

  if (t3Bridge) t3Bridge.startPoller();

  // R4 运行状态与规格版本同步到控制台（只在新数据/变化时写，不刷版本噪音）
  const pushedSpecHashes = new Map<string, string>();
  const pushedRunJson = new Map<string, string>();
  const stageMap: Record<string, string> = {
    TASK_MAIN_RUN_ACTIVE: "RUNNING", CLARIFY_DONE: "DESIGNING", AWAITING_CLARIFICATION: "AWAITING_CLARIFY",
    AWAITING_H1: "AWAITING_H1", H1_APPROVED: "TEST_AUTHORING", AWAITING_H2: "AWAITING_H2", H2_APPROVED_CONTRACT_FROZEN: "DEV_RUNNING",
    DEV_RUNNING: "DEV_RUNNING", VERIFYING_CANDIDATE: "VERIFYING", EXPORTED_AWAITING_H3: "DELIVERED",
    H3_APPROVED_ACCEPTED_LOCAL_ONLY: "ACCEPTED", SUSPENDED_AWAITING_REVISION_NOTES: "SUSPENDED_AWAITING_REVISION_NOTES",
  };
  const syncTasks = async () => {
    try {
      if (taskStateDir && existsSync(join(taskStateDir, "tasks"))) {
        for (const f of readdirSync(join(taskStateDir, "tasks")).filter((x) => x.endsWith(".json"))) {
          const t = JSON.parse(readFileSync(join(taskStateDir, "tasks", f), "utf8"));
          const code = String(t.code ?? "");
          const stage = stageMap[code] ?? (t.state === "ACCEPTED" ? "ACCEPTED" : t.state === "DELIVERED" ? "DELIVERED" : "RUNNING");
          const acEvidence = t.contractHash ? [{ acId: "contract-binding", contractHash: t.contractHash, protectedDigest: t.protectedDigest ?? null, candidateSha: t.candidateSha ?? null }] : [];
          const payload = {
            runId: String(t.taskId), taskId: String(t.taskId),
            harness: String(t.harness ?? ""), model: String(t.model ?? ""),
            writeScope: t.writePaths ?? [], budget: { used: 0, limit: 0 },
            stage, pauseState: "NONE", pauseDetail: `${code}${t.summaryMdPath ? " | " + t.summaryMdPath : ""}`,
            acEvidence,
            deliveryReadback: t.bundlePath ? { bundlePath: t.bundlePath, exportedAtUtc: t.exportedAtUtc ?? null, target: "EXPORT_ONLY", candidateSha: t.candidateSha ?? null } : null,
          };
          const ser = JSON.stringify(payload);
          if (pushedRunJson.get(payload.runId) !== ser) {
            await postApi("/api/runs", payload);
            pushedRunJson.set(payload.runId, ser);
          }
        }
      }
      if (taskRunsRoot && existsSync(taskRunsRoot)) {
        for (const taskDir of readdirSync(taskRunsRoot)) {
          const specRoot = join(taskRunsRoot, taskDir, "spec");
          if (!existsSync(specRoot)) continue;
          for (const rDir of readdirSync(specRoot).sort()) {
            const sfp = join(specRoot, rDir, "spec.json");
            const afp = join(specRoot, rDir, "acceptance.json");
            const pfp = join(specRoot, rDir, "plan.json");
            if (!existsSync(sfp) || !existsSync(afp)) continue;
            const bundle = { round: rDir, spec: JSON.parse(readFileSync(sfp, "utf8")), acceptance: JSON.parse(readFileSync(afp, "utf8")), plan: existsSync(pfp) ? JSON.parse(readFileSync(pfp, "utf8")) : null };
            const key = `${taskDir}:${rDir}`;
            const h = createHash("sha256").update(JSON.stringify(bundle)).digest("hex");
            if (pushedSpecHashes.get(key) !== h) {
              const r = await postApi("/api/review/proposal", { id: `${taskDir}-${rDir}`, title: `${taskDir} 规格包（${rDir}）`, spec: bundle, status: "REVIEW_READY" });
              if (r.ok) pushedSpecHashes.set(key, h);
            }
          }
        }
      }
    } catch { /* 下一轮重试 */ }
  };
  await syncTasks();
  const syncTimer = setInterval(syncTasks, 2500);
  if (typeof syncTimer.unref === "function") syncTimer.unref();

  const stopFile = join(dataDir, "stop-console.request.json");
  const ready = { ready: true, port: srv.port, url: srv.url, pid: process.pid, mode, dbPath, dataDir };
  writeFileSync(join(dataDir, "console-ready.json"), JSON.stringify(ready, null, 2), "utf8");
  console.log(JSON.stringify(ready));

  const shutdown = async () => {
    clearInterval(syncTimer);
    if (t3Bridge) t3Bridge.stopPoller();
    await srv.close();
    process.exit(0);
  };
  process.on("SIGINT", () => { void shutdown(); });
  process.on("SIGTERM", () => { void shutdown(); });
  setInterval(() => { if (existsSync(stopFile)) void shutdown(); }, 1000).unref();
}

main().catch((e) => { console.error(e); process.exit(1); });
