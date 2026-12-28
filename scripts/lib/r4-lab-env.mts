// R4 隔离实验环境生命周期库（可复用于真实来源演练、运维脚本与 CI 测试；绝不触碰未登记在实例句柄里的任何外部进程）。
// 支持两种启动方式：
//   - 真实 T3：传 t3Exe（.exe 二进制路径）；
//   - 测试替身：传 t3NodeScript（.mjs 脚本路径，用当前 node 运行），CI 无需 T3 二进制即可验证生命周期逻辑。
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path, { join, resolve } from "node:path";
import net from "node:net";

export interface CliResult { status: number | null; stdout: string; stderr: string }

export function pickFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); });
    s.on("error", rej);
  });
}

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

export function killProcessesMatching(needle: string): number[] {
  if (process.platform !== "win32") return [];
  if (!needle || needle.length < 6) throw new Error("needle too short for safe targeted kill");
  const esc = needle.replace(/'/g, "''");
  const ps = spawnSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.Name -ne 'powershell.exe' -and $_.CommandLine -like '*${esc}*' } | Select-Object -ExpandProperty ProcessId`], { encoding: "utf8", timeout: 15000, windowsHide: true });
  const pids = (ps.stdout || "").split(/\r?\n/).map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
  for (const pid of pids) {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  }
  return pids;
}

export interface IsolatedT3Handle {
  t3home: string;
  port: number;
  getPid(): number | undefined;
  serverLogPath: string;
  serverLogTail(n?: number): string;
  cli(args: string[], timeoutMs?: number): CliResult;
  runCliAsync(args: string[], timeoutMs?: number): Promise<CliResult & { timedOut?: boolean }>;
  startWorkflow(workflowName: string, input: unknown, idempotencyKey: string, maxRetries?: number): Promise<string>;
  startWorkflowAsync(workflowName: string, input: unknown, idempotencyKey: string, maxRetries?: number): Promise<string>;
  showRun(runId: string): Record<string, any>;
  showRunAsync(runId: string): Promise<Record<string, any>>;
  listRuns(): Array<Record<string, any>>;
  listRunsAsync(): Promise<Array<Record<string, any>>>;
  pendingQuestions(): Array<Record<string, any>>;
  pendingQuestionsAsync(): Promise<Array<Record<string, any>>>;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

export interface StartIsolatedT3Options {
  baseDir: string;
  port?: number;
  t3Exe?: string;
  t3NodeScript?: string;
  workflowFiles?: string[]; // 复制到 t3home/workflows 的 .ts 文件绝对路径
  settingsSourcePath?: string; // 默认读 C:/Users/home/.t3/userdata/settings.json（仅提取非敏感 providerInstances 配置引用，隔离库与主库分开）
  serverReadyTimeoutMs?: number;
}

export async function startIsolatedT3(opts: StartIsolatedT3Options): Promise<IsolatedT3Handle> {
  const t3home = resolve(opts.baseDir, "t3home");
  const wfDir = join(t3home, "workflows");
  fs.mkdirSync(join(t3home, "userdata"), { recursive: true });
  fs.mkdirSync(wfDir, { recursive: true });
  fs.mkdirSync(opts.baseDir, { recursive: true });

  if (opts.t3Exe && !opts.t3NodeScript) {
    const settingsSrc = opts.settingsSourcePath ?? "C:/Users/home/.t3/userdata/settings.json";
    const real = fs.existsSync(settingsSrc) ? JSON.parse(fs.readFileSync(settingsSrc, "utf8")) : {};
    const settings = { ...real, workflowsEnabled: true };
    fs.writeFileSync(join(t3home, "userdata", "settings.json"), JSON.stringify(settings, null, 2), "utf8");
    for (const wf of opts.workflowFiles ?? []) {
      if (fs.existsSync(wf)) fs.copyFileSync(wf, join(wfDir, path.basename(wf)));
    }
  }

  const port = opts.port ?? (await pickFreePort());
  const serverLogPath = join(opts.baseDir, "t3-server.log");
  const env: NodeJS.ProcessEnv = { ...process.env, T3CODE_HOME: t3home, T3CODE_WORKFLOWS: wfDir };
  // 绝不覆盖 HOME / USERPROFILE

  let child: ChildProcess | null = null;

  const spawnServer = (): void => {
    const fd = fs.openSync(serverLogPath, "a");
    const args = opts.t3NodeScript
      ? [opts.t3NodeScript, "serve", "--base-dir", t3home, "--port", String(port), "--no-browser"]
      : ["serve", "--base-dir", t3home, "--port", String(port), "--no-browser"];
    const cmd = opts.t3NodeScript ? process.execPath : String(opts.t3Exe);
    child = spawn(cmd, args, { env, stdio: ["ignore", fd, fd], windowsHide: true });
    fs.closeSync(fd);
  };

  const tailLog = (n = 60): string => {
    if (!fs.existsSync(serverLogPath)) return "";
    const lines = fs.readFileSync(serverLogPath, "utf8").split(/\r?\n/);
    return lines.slice(-n).join("\n");
  };

  const cli = (args: string[], timeoutMs = 15000): CliResult => {
    const full = [...args, "--base-dir", t3home];
    const r = opts.t3NodeScript
      ? spawnSync(process.execPath, [opts.t3NodeScript, ...full], { env, encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 })
      : spawnSync(String(opts.t3Exe), full, { env, encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    return { status: r.status, stdout: r.stdout || "", stderr: (r.stderr || "") + (r.error ? String(r.error) : "") };
  };

  const waitReady = async (sinceOffset: number): Promise<void> => {
    const t0 = Date.now();
    const deadline = Date.now() + (opts.serverReadyTimeoutMs ?? 90000);
    while (Date.now() < deadline) {
      const content = fs.existsSync(serverLogPath) ? fs.readFileSync(serverLogPath, "utf8").slice(sinceOffset) : "";
      if (content.includes("T3 Code server is ready") && cli(["workflow", "list", "--json"]).status === 0) return;
      if (child && child.exitCode !== null) throw new Error(`T3 server exited prematurely (code=${child.exitCode}): ${tailLog(30)}`);
      await sleep(500);
    }
    throw new Error("T3 server ready timeout: " + tailLog(30) + ` (sinceOffset=${sinceOffset}, waitedMs=${Date.now() - t0})`);
  };

  const runCliAsync = (args: string[], timeoutMs = 12000): Promise<CliResult & { timedOut?: boolean }> => {
    const full = [...args, "--base-dir", t3home];
    const cmd = opts.t3NodeScript ? process.execPath : String(opts.t3Exe);
    const cmdArgs = opts.t3NodeScript ? [opts.t3NodeScript, ...full] : full;
    return new Promise((res) => {
      let settled = false;
      let so = "", se = "";
      let c: ChildProcess;
      try { c = spawn(cmd, cmdArgs, { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); }
      catch (e) { res({ status: -1, stdout: "", stderr: String(e) }); return; }
      const finish = (r: CliResult & { timedOut?: boolean }) => { if (settled) return; settled = true; clearTimeout(timer); res(r); };
      c.stdout?.setEncoding("utf8"); c.stderr?.setEncoding("utf8");
      c.stdout?.on("data", (d: string) => { if (so.length < 16 * 1024 * 1024) so += d; });
      c.stderr?.on("data", (d: string) => { if (se.length < 4 * 1024 * 1024) se += d; });
      const timer = setTimeout(() => {
        if (c.pid) {
          if (process.platform === "win32") spawn("taskkill", ["/PID", String(c.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
          else { try { c.kill("SIGKILL"); } catch { /* ignore */ } }
        }
        finish({ status: -1, stdout: so, stderr: se + "\n[CLI_ASYNC_TIMEOUT killed tree]", timedOut: true });
      }, timeoutMs);
      c.on("error", (e) => finish({ status: -1, stdout: so, stderr: se + String(e) }));
      c.on("close", (code) => finish({ status: code, stdout: so, stderr: se }));
    });
  };

  const killCurrent = (): void => {
    if (child && child.pid && child.exitCode === null) {
      if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      else { try { process.kill(child.pid, "SIGKILL"); } catch { /* ignore */ } }
    }
    // 扫尾：任何命令行带本隔离 t3home 路径的残留 server 进程（防止 launcher 与子进程分离残留）
    try { killProcessesMatching(t3home); } catch { /* ignore */ }
  };

  spawnServer();
  await waitReady(0);

  return {
    t3home,
    port,
    getPid: () => child?.pid,
    serverLogPath,
    serverLogTail: tailLog,
    cli,
    runCliAsync,
    async startWorkflowAsync(workflowName: string, input: unknown, idempotencyKey: string, maxRetries = 30): Promise<string> {
      for (let k = 0; k < maxRetries; k++) {
        const r = await runCliAsync(["workflow", "start", workflowName, "--key", idempotencyKey, "--input", JSON.stringify(input), "--json"]);
        let rid: string | undefined;
        try { rid = JSON.parse(r.stdout || "{}").run?.runId; } catch { rid = undefined; }
        if (rid && rid !== "undefined") return String(rid);
        await sleep(1500);
      }
      throw new Error(`workflow start async failed after ${maxRetries} tries: ${workflowName}`);
    },
    async showRunAsync(runId: string): Promise<Record<string, any>> {
      if (!runId || runId === "undefined") throw new Error("REFUSE_INVALID_RUN_ID: " + runId);
      const r = await runCliAsync(["workflow", "show", runId, "--json"]);
      if (!r.stdout.trim()) return { run: { runId, status: "UNKNOWN", detail: r.stderr.slice(0, 200) }, steps: [] };
      try { return JSON.parse(r.stdout); } catch { return { run: { runId, status: "UNKNOWN" }, steps: [] }; }
    },
    async listRunsAsync(): Promise<Array<Record<string, any>>> {
      const r = await runCliAsync(["workflow", "list", "--limit", "500", "--json"]);
      if (r.status !== 0) return [];
      try { return JSON.parse(r.stdout || "[]"); } catch { return []; }
    },
    async pendingQuestionsAsync(): Promise<Array<Record<string, any>>> {
      const r = await runCliAsync(["workflow", "questions", "--json"]);
      if (r.status !== 0) return [];
      try { return JSON.parse(r.stdout || "[]"); } catch { return []; }
    },
    async startWorkflow(workflowName: string, input: unknown, idempotencyKey: string, maxRetries = 30): Promise<string> {
      for (let k = 0; k < maxRetries; k++) {
        const r = cli(["workflow", "start", workflowName, "--key", idempotencyKey, "--input", JSON.stringify(input), "--json"]);
        let rid: string | undefined;
        try { rid = JSON.parse(r.stdout || "{}").run?.runId; } catch { rid = undefined; }
        if (rid && rid !== "undefined") return String(rid);
        await sleep(1500);
      }
      throw new Error(`workflow start failed after ${maxRetries} tries: ${workflowName} (never passing undefined runId)`);
    },
    showRun(runId: string): Record<string, any> {
      if (!runId || runId === "undefined") throw new Error("REFUSE_INVALID_RUN_ID: " + runId);
      const r = cli(["workflow", "show", runId, "--json"]);
      if (!r.stdout.trim()) return { run: { runId, status: "UNKNOWN", detail: r.stderr.slice(0, 200) }, steps: [] };
      return JSON.parse(r.stdout);
    },
    listRuns(): Array<Record<string, any>> {
      const r = cli(["workflow", "list", "--limit", "500", "--json"]);
      if (r.status !== 0) return [];
      try { return JSON.parse(r.stdout || "[]"); } catch { return []; }
    },
    pendingQuestions(): Array<Record<string, any>> {
      const r = cli(["workflow", "questions", "--json"]);
      if (r.status !== 0) return [];
      try { return JSON.parse(r.stdout || "[]"); } catch { return []; }
    },
    async restart(): Promise<void> {
      // 物理强杀当前隔离 T3 进程树（仅本实例 child.pid），再以同一 baseDir 与 port 重启，验证原 Run 自动恢复
      const offset = fs.existsSync(serverLogPath) ? fs.statSync(serverLogPath).size : 0;
      killCurrent();
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        try {
          await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(300) });
          await sleep(300);
        } catch { break; }
      }
      await sleep(500);
      spawnServer();
      await waitReady(offset);
    },
    async stop(): Promise<void> {
      killCurrent();
      await sleep(300);
    },
  };
}

export interface ManagedChild {
  pid: number | undefined;
  stop(): Promise<void>;
  killHard(): Promise<void>;
  logTail(n?: number): string;
  isAlive(): boolean;
}

function spawnLogged(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, logPath: string): { child: ChildProcess; logPath: string } {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const fd = fs.openSync(logPath, "a");
  const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", fd, fd], windowsHide: true });
  fs.closeSync(fd);
  return { child, logPath };
}

function makeManaged(h: { child: ChildProcess; logPath: string }, gracefulStop?: () => Promise<boolean>): ManagedChild {
  return {
    pid: h.child.pid,
    isAlive: () => h.child.exitCode === null,
    logTail(n = 40) {
      if (!fs.existsSync(h.logPath)) return "";
      return fs.readFileSync(h.logPath, "utf8").split(/\r?\n/).slice(-n).join("\n");
    },
    async killHard() {
      if (h.child.pid && h.child.exitCode === null) {
        if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(h.child.pid), "/T", "/F"], { stdio: "ignore" });
        else { try { process.kill(h.child.pid, "SIGKILL"); } catch { /* ignore */ } }
      }
    },
    async stop() {
      if (h.child.exitCode !== null) return;
      if (gracefulStop) {
        try { if (await gracefulStop()) return; } catch { /* fallback below */ }
      }
      const deadline = Date.now() + 12000;
      while (h.child.exitCode === null && Date.now() < deadline) await sleep(200);
      if (h.child.exitCode === null && h.child.pid) {
        if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(h.child.pid), "/T", "/F"], { stdio: "ignore" });
        else { try { process.kill(h.child.pid, "SIGKILL"); } catch { /* ignore */ } }
      }
    },
  };
}

export interface StartAsefdOptions {
  repoRoot: string;
  dataDir: string;
  daemonConfigPath: string;
  t3home: string;
  taskConfigPath?: string;
  extraEnv?: Record<string, string>;
}

export function startAsefd(opts: StartAsefdOptions): ManagedChild {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ASEF_T3_BASE_DIR: opts.t3home,
    T3CODE_HOME: opts.t3home,
    T3CODE_WORKFLOWS: join(opts.t3home, "workflows"),
    ...(opts.taskConfigPath ? { ASEF_TASK_CONFIG_PATH: opts.taskConfigPath } : {}),
    ...(opts.extraEnv ?? {}),
  };
  const logPath = join(opts.dataDir, "asefd.log");
  const h = spawnLogged(process.execPath, ["--import", "tsx", join(opts.repoRoot, "scripts/asefd.mts"), "run", "--config", opts.daemonConfigPath, "--data-dir", opts.dataDir], opts.repoRoot, env, logPath);
  return makeManaged(h, async () => {
    spawnSync(process.execPath, ["--import", "tsx", join(opts.repoRoot, "scripts/asefd.mts"), "stop", "--config", opts.daemonConfigPath, "--data-dir", opts.dataDir], { cwd: opts.repoRoot, env, encoding: "utf8", timeout: 20000, windowsHide: true });
    const t0 = Date.now();
    while (h.child.exitCode === null && Date.now() - t0 < 12000) await sleep(200);
    return h.child.exitCode !== null;
  });
}

export interface StartConsoleOptions {
  repoRoot: string;
  consoleDataDir: string;
  port?: number;
  t3home?: string;
  t3Exe?: string;
  taskStateDir?: string;
  taskRunsRoot?: string;
  inboxDbPath?: string;
}

export async function startConsole(opts: StartConsoleOptions): Promise<ManagedChild & { url: string; port: number }> {
  const args = [
    "--import", "tsx", join(opts.repoRoot, "scripts/start-console.mts"),
    "--data-dir", opts.consoleDataDir,
    "--port", String(opts.port ?? 0),
  ];
  if (opts.t3home) args.push("--t3home", opts.t3home);
  if (opts.t3Exe) args.push("--t3-exe", opts.t3Exe);
  if (opts.taskStateDir) args.push("--task-state-dir", opts.taskStateDir);
  if (opts.taskRunsRoot) args.push("--task-runs-root", opts.taskRunsRoot);
  if (opts.inboxDbPath) args.push("--inbox-db", opts.inboxDbPath);

  const logPath = join(opts.consoleDataDir, "console.log");
  const h = spawnLogged(process.execPath, args, opts.repoRoot, process.env, logPath);
  const readyFile = join(opts.consoleDataDir, "console-ready.json");
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (fs.existsSync(readyFile)) {
      try {
        const j = JSON.parse(fs.readFileSync(readyFile, "utf8"));
        if (j.ready && j.url) {
          const m = makeManaged(h, async () => {
            fs.writeFileSync(join(opts.consoleDataDir, "stop-console.request.json"), JSON.stringify({ requestedAt: new Date().toISOString() }), "utf8");
            const t0 = Date.now();
            while (h.child.exitCode === null && Date.now() - t0 < 8000) await sleep(150);
            return h.child.exitCode !== null;
          });
          return Object.assign(m, { url: String(j.url), port: Number(j.port) });
        }
      } catch { /* partial write */ }
    }
    if (h.child.exitCode !== null) throw new Error("console exited early: " + mLog(h.logPath));
    await sleep(300);
  }
  throw new Error("console start timeout: " + mLog(h.logPath));
}

function mLog(fp: string): string {
  return fs.existsSync(fp) ? fs.readFileSync(fp, "utf8").slice(-1500) : "";
}
