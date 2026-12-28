// 独立候选服务监督器进程（纯 JS ESM，零依赖，直接 node 运行）：
// 托管被测 HTTP 子进程的启动/真实重启/关停，供 node --test 中的 restart_process 钩子经 HTTP 调用（避免 spawnSync 父进程事件循环阻塞死锁）。
// 用法: node candidate-supervisor.mjs <configJsonPath>
// config: { appCommand: string, appArgs: string[], env?: Record<string,string>, cwd: string, port: number, readyPath?: string }
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import net from "node:net";

const cfg = JSON.parse(readFileSync(process.argv[2], "utf8"));
const appPort = Number(cfg.port);
let appChild = null;
let restartCount = 0;

function tcpUp(port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host: "127.0.0.1", port }, () => { s.destroy(); resolve(true); });
    s.on("error", () => { s.destroy(); resolve(false); });
    s.setTimeout(timeoutMs, () => { s.destroy(); resolve(false); });
  });
}
async function httpReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${appPort}${cfg.readyPath || "/"}`);
      if (r.status < 500) return true;
    } catch { /* not ready yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

function resolveTemplates(v, portStr) {
  if (typeof v === "string") return v.replace(/\{\{PORT\}\}/g, portStr).replace(/\{\{APP_PORT\}\}/g, portStr);
  if (Array.isArray(v)) return v.map((x) => resolveTemplates(x, portStr));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveTemplates(x, portStr)]));
  return v;
}

async function killApp() {
  if (appChild && appChild.exitCode === null && appChild.pid) {
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(appChild.pid), "/T", "/F"], { stdio: "ignore" });
    else { try { process.kill(-appChild.pid, "SIGKILL"); } catch { try { appChild.kill("SIGKILL"); } catch { /* ignore */ } } }
  }
  // 等旧进程退出与端口释放
  const t0 = Date.now();
  while (Date.now() - t0 < 8000) {
    const up = await tcpUp(appPort, 250);
    if (!up) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  await new Promise((r) => setTimeout(r, 150));
}

async function startApp() {
  const env = { ...process.env, PORT: String(appPort), ...(resolveTemplates(cfg.env || {}, String(appPort))) };
  const args = resolveTemplates(cfg.appArgs || [], String(appPort));
  appChild = spawn(cfg.appCommand, args, {
    cwd: cfg.cwd, env, stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32", windowsHide: true,
  });
  appChild.stdout?.on("data", (d) => { try { process.stdout.write("[app:out] " + d); } catch { /* ignore */ } });
  appChild.stderr?.on("data", (d) => { try { process.stderr.write("[app:err] " + d); } catch { /* ignore */ } });
  const ok = await httpReady();
  if (!ok) throw new Error("candidate app failed to become ready on port " + appPort);
  return { pid: appChild.pid, port: appPort };
}

await startApp();

const server = http.createServer(async (req, res) => {
  res.setHeader("content-type", "application/json");
  try {
    if (req.method === "GET" && req.url === "/health") {
      res.end(JSON.stringify({ ok: true, port: appPort, restartCount, pid: appChild?.pid }));
      return;
    }
    if (req.method === "POST" && req.url === "/restart") {
      await killApp();
      const info = await startApp();
      restartCount += 1;
      res.end(JSON.stringify({ restarted: true, restartCount, ...info }));
      return;
    }
    if (req.method === "POST" && req.url === "/shutdown") {
      res.end(JSON.stringify({ shuttingDown: true }));
      setTimeout(async () => {
        await killApp();
        server.close(() => process.exit(0));
      }, 50);
      return;
    }
    res.statusCode = 404; res.end(JSON.stringify({ ok: false }));
  } catch (e) {
    res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
  }
});

server.listen(cfg.controlPort, "127.0.0.1", () => {
  writeFileSync(cfg.readyMarkerPath, JSON.stringify({ ready: true, pid: process.pid, controlPort: cfg.controlPort, appPort }));
});
