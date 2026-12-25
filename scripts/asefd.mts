// asefd — ASEF 本机轻量 Daemon 入口（D01 doctor 实测＋D02 常驻收件/发件循环）。
// 边界：asefd 不决定下一业务步骤、不直接派 Harness、不回答审批；流程推进归 T3。
// run/status/stop 在 D02 接通：SQLite 持久收件箱＋outbox 按键幂等投递＋实例锁＋控制文件停止读回。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createFileStore } from "../packages/intake/src/listeners/store.ts";
import { createDirectoryListener } from "../packages/intake/src/listeners/directory.ts";
import { createT3ChatListener } from "../packages/intake/src/listeners/t3chat.ts";
import { createGitHubPoller } from "../packages/intake/src/listeners/github-poll.ts";
import { createAsyncT3Runner } from "../packages/adapters/t3/src/t3adapter.ts";
import { runDaemonLoop, getDaemonReadout, requestDaemonStop } from "../packages/runtime/src/daemon/runner.ts";
import type { ReceiveBatchInput } from "../packages/runtime/src/daemon/inbox-db.ts";
import { resolveInboxDir } from "./lib/resolve-inbox.mts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

interface CheckItem {
  name: string;
  status: "PASS" | "FAIL" | "WARN";
  detail: string;
}

function readJson(p: string): Record<string, unknown> {
  return JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
}

function runCmd(cmd: string, args: string[], timeoutMs: number) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: timeoutMs });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

export function doctor(opts: { configPath?: string; projectConfigPath?: string; launcherPath?: string } = {}) {
  const checks: CheckItem[] = [];
  const daemonCfgPath = resolve(ROOT, opts.configPath ?? "config/daemon.config.example.json");
  const vScript = resolve(ROOT, "scripts/validate-daemon-config.mjs");

  // 1. daemon / automation 配置 Schema
  const dv = runCmd(process.execPath, [vScript, "--config", daemonCfgPath], 15000);
  checks.push({
    name: "daemon_config_schema",
    status: dv.status === 0 ? "PASS" : "FAIL",
    detail: (dv.stdout + dv.stderr).trim().slice(0, 240),
  });

  const dc = readJson(daemonCfgPath);
  const automationPath = resolve(ROOT, String(dc.automation_config_path ?? "config/automation.config.example.json"));
  const av = runCmd(process.execPath, [vScript, "--config", automationPath], 15000);
  checks.push({
    name: "automation_config_schema",
    status: av.status === 0 ? "PASS" : "FAIL",
    detail: (av.stdout + av.stderr).trim().slice(0, 240),
  });

  // 2. 交付上限与并行模式核对（近期仅导出；并行串行锁）
  const projectCfgPath = resolve(ROOT, opts.projectConfigPath ?? String(dc.project_config_path ?? "config/project.example.json"));
  const pc = readJson(projectCfgPath) as { delivery?: { target?: string } };
  const projCap = pc.delivery?.target ?? "EXPORT_ONLY";
  const order = ["EXPORT_ONLY", "PR_ONLY", "STAGING", "PRODUCTION"];
  const capOk = order.indexOf(String(dc.delivery_cap)) <= order.indexOf(projCap);
  checks.push({
    name: "delivery_cap_boundary",
    status: capOk && dc.delivery_cap === "EXPORT_ONLY" ? "PASS" : capOk ? "WARN" : "FAIL",
    detail: `daemon delivery_cap=${String(dc.delivery_cap)}, project target=${projCap}（近期上限 EXPORT_ONLY）`,
  });
  checks.push({
    name: "parallel_mode_boundary",
    status: dc.parallel_mode === "serial" ? "PASS" : "FAIL",
    detail: `parallel_mode=${String(dc.parallel_mode)}（未经 H1 基线修订批准必须 serial）`,
  });

  // 3. T3 可达与版本锁一致
  const t3Cfg = dc.t3 as { launcher_path?: string; server_port?: number; version_lock_path?: string };
  const launcher = opts.launcherPath ?? process.env.ASEF_T3_LAUNCHER ?? t3Cfg.launcher_path ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
  const lockPath = resolve(ROOT, String(t3Cfg.version_lock_path ?? "config/t3-version.lock"));
  const lockText = readFileSync(lockPath, "utf8");
  const lockVersion = /release_version:\s*(\S+)/.exec(lockText)?.[1] ?? "";
  const verR = existsSync(launcher) ? runCmd(process.execPath, [launcher, "--version"], 8000) : { status: 1, stdout: "", stderr: "launcher missing" };
  const cliVersion = /v?(\d+\.\d+\.\d+)/.exec(verR.stdout)?.[1] ?? "";
  checks.push({
    name: "t3_version_lock_match",
    status: verR.status === 0 && cliVersion === lockVersion ? "PASS" : "FAIL",
    detail: `cli=${cliVersion || "unknown"} lock=${lockVersion}`,
  });
  const listR = runCmd(process.execPath, [launcher, "workflow", "list", "--json"], 10000);
  let runCount = -1;
  try { runCount = (JSON.parse(listR.stdout) as unknown[]).length; } catch { runCount = -1; }
  checks.push({
    name: "t3_server_reachable",
    status: listR.status === 0 && runCount >= 0 ? "PASS" : "FAIL",
    detail: `exit=${listR.status}, runs_visible=${runCount}`,
  });

  // 4. gh CLI 与认证（不输出任何 token）
  const ghR = runCmd("gh", ["auth", "status"], 8000);
  checks.push({
    name: "gh_auth",
    status: ghR.status === 0 ? "PASS" : "FAIL",
    detail: ghR.status === 0 ? "gh authenticated (account hidden from summary)" : (ghR.stderr || ghR.stdout).slice(0, 120),
  });

  // 5. 双 Harness 在位：优先按 T3 实际生效 settings 的 provider binaryPath（M0 lock 路径可能随安装器升级漂移），如实记录漂移
  const settingsPaths = ["C:/Users/home/.t3/userdata/settings.json", resolve(ROOT, "apps-home/.t3/userdata/settings.json")];
  const settings = settingsPaths.filter(existsSync).map((p) => { try { return readJson(p); } catch { return {}; } })[0] ?? {};
  const providerInstances = (settings.providerInstances ?? {}) as Record<string, { config?: { binaryPath?: string } }>;
  const harnessLines = [...lockText.matchAll(/-\s+id:\s*(\S+)[\s\S]*?executable:\s*(\S+)[\s\S]*?version:\s*(\S+)/g)];
  const hDetails: string[] = [];
  let hFail = false;
  for (const m of harnessLines) {
    const id = m[1] ?? "", lockExe = m[2] ?? "", lockVer = m[3] ?? "";
    const effectiveExe = providerInstances[id]?.config?.binaryPath ?? lockExe;
    const exists = existsSync(effectiveExe);
    const drift = effectiveExe !== lockExe ? " (effective differs from lock)" : "";
    if (!exists) { hFail = true; hDetails.push(`${id}: MISSING ${effectiveExe}`); continue; }
    const v = runCmd(effectiveExe, ["--version"], 8000);
    const vOut = (v.stdout + v.stderr).trim().slice(0, 60);
    hDetails.push(`${id}: ok '${vOut}' at ${effectiveExe}${drift}, lock_version=${lockVer}`);
  }
  checks.push({
    name: "dual_harness_effective_binaries",
    status: harnessLines.length >= 2 && !hFail ? "PASS" : "FAIL",
    detail: hDetails.join(" | ") || "no lock harness entries found",
  });

  const ok = checks.every((c) => c.status !== "FAIL");
  return { ok, checks };
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "doctor";
  const getOpt = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };

  if (cmd === "doctor") {
    const report = doctor({ configPath: getOpt("--config"), projectConfigPath: getOpt("--project-config"), launcherPath: getOpt("--launcher") });
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  }

  if (cmd === "run" || cmd === "status" || cmd === "stop") {
    const configPath = resolve(ROOT, getOpt("--config") ?? "config/daemon.config.example.json");
    const dc = readJson(configPath) as Record<string, unknown> & {
      data_dir: string;
      project_config_path: string;
      automation_config_path: string;
      t3: { intake_workflow: string; launcher_path?: string; server_port: number };
      poll_defaults: { directory_stability_ms: number };
      delivery_cap: string;
    };
    const dataDir = resolve(getOpt("--data-dir") ?? dc.data_dir);

    if (cmd === "status") {
      const r = getDaemonReadout(dataDir);
      console.log(JSON.stringify({ dataDir, ...r }, null, 2));
      process.exit(r.running ? 0 : 1);
    }
    if (cmd === "stop") {
      const r = await requestDaemonStop(dataDir, 15000);
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.stopped ? 0 : 1);
    }

    // ── cmd === "run" ──
    const automationPath = resolve(ROOT, getOpt("--automation") ?? dc.automation_config_path);
    const projectPath = resolve(ROOT, dc.project_config_path);
    const auto = readJson(automationPath) as { project_id: string; sources: Array<Record<string, unknown>> };
    const proj = readJson(projectPath) as { project?: { paths?: { workspace: string; inbox?: string } } };
    const projectPaths = proj.project?.paths ?? { workspace: dataDir };
    const cursorDir = join(dataDir, "listener-cursors");
    mkdirSync(cursorDir, { recursive: true });

    type PollFn = () => { emitted: Array<Record<string, any>>; stats: Record<string, unknown> };
    const pollers: Array<{ id: string; poll: PollFn }> = [];

    for (const s of auto.sources ?? []) {
      const id = String(s.id ?? "src");
      const store = createFileStore(join(cursorDir, `${id.replace(/[^A-Za-z0-9_-]/g, "_")}.json`));
      if (s.kind === "directory") {
        let rootDir = String(s.root_ref ?? "");
        if (rootDir === "project-inbox") {
          rootDir = resolveInboxDir(projectPaths);
        } else if (!isAbsolute(rootDir)) {
          rootDir = resolve(ROOT, rootDir);
        }
        mkdirSync(rootDir, { recursive: true });
        const exts = Array.isArray(s.include)
          ? (s.include as string[]).map((g) => /\.([a-z0-9]+)$/i.exec(g)?.[0]).filter((x): x is string => Boolean(x))
          : undefined;
        const l = createDirectoryListener({
          projectId: auto.project_id,
          rootDir,
          sourceInstanceId: `dir:${id}`,
          stabilityMs: dc.poll_defaults?.directory_stability_ms ?? 2000,
          ...(exts && exts.length > 0 ? { includeExtensions: exts } : {}),
          store,
        });
        pollers.push({ id, poll: () => l.poll() });
      } else if (s.kind === "bot") {
        // DEV-024 D-B：当前机器人连接器为 T3 Chat Room（t3 thread 读取），后续优先替换/新增企业微信连接器。
        const l = createT3ChatListener({
          projectId: auto.project_id,
          threadIds: Array.isArray(s.allow_threads) ? (s.allow_threads as string[]) : undefined,
          ...(s.trigger_keyword ? { triggerKeyword: String(s.trigger_keyword) } : {}),
          projectRef: String(s.connection_ref ?? ""),
          sourceInstanceId: `t3chat:${id}`,
          store,
        });
        pollers.push({ id, poll: () => l.poll() });
      } else if (s.kind === "github") {
        const l = createGitHubPoller({
          projectId: auto.project_id,
          repo: String(s.repository_ref ?? ""),
          sourceInstanceId: `github:${id}`,
          store,
        });
        pollers.push({ id, poll: () => l.poll() });
      }
    }

    let cursorSeq = 0;
    const pollSources = (): ReceiveBatchInput[] => {
      const grouped = new Map<string, ReceiveBatchInput["items"]>();
      for (const p of pollers) {
        try {
          const r = p.poll();
          for (const e of r.emitted) {
            const src = String(e.source_instance ?? `src:${p.id}`);
            const item = {
              deliveryId: String(e.delivery_id),
              projectId: String(e.project_id),
              objectId: String(e.source_object_id),
              revision: String(e.source_revision),
              operation: e.operation === "DELETE" ? "DELETE" as const : "UPSERT" as const,
              occurredAt: String(e.occurred_at),
              payload: e,
            };
            if (!grouped.has(src)) grouped.set(src, []);
            grouped.get(src)!.push(item);
          }
        } catch (e) {
          console.error(`[asefd] source ${p.id} poll error:`, e instanceof Error ? e.message : e);
        }
      }
      return [...grouped.entries()].map(([src, items]) => ({
        sourceInstance: src, cursorValue: String(++cursorSeq), items,
      }));
    };

    const t3 = dc.t3;
    const asyncRunner = createAsyncT3Runner({
      launcherPath: t3.launcher_path ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs",
      timeoutMs: 20000,
    });
    const startWorkflow = async (name: string, key: string, input: unknown): Promise<{ runId: string }> => {
      const r = await asyncRunner(["start", name, "--key", key, "--input", JSON.stringify(input ?? {}), "--json"]);
      if (r.exitCode !== 0) throw new Error(`t3 workflow start failed exit=${r.exitCode}: ${r.stderr.slice(0, 160)}`);
      const parsed = JSON.parse(r.stdout) as { run?: { runId?: string } };
      if (!parsed.run?.runId) throw new Error("t3 workflow start returned no runId");
      return { runId: parsed.run.runId };
    };

    const pollIntervalMs = Number(getOpt("--poll-ms") ?? 1500);
    const maxPollsArg = getOpt("--max-polls");
    const onSignal = () => {
      // 信号转成与 stop 命令一致的受控停止文件，统一走 stopToken 校验与 stopped 读回
      try {
        const status = getDaemonReadout(dataDir).status;
        if (status?.stopToken) {
          writeFileSync(join(dataDir, "stop.request.json"), JSON.stringify({ token: status.stopToken, requestedAt: new Date().toISOString() }), "utf8");
        }
      } catch { /* ignore */ }
    };
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);

    console.log(JSON.stringify({ event: "asefd_starting", dataDir, sources: pollers.map((p) => p.id), workflow: t3.intake_workflow, pid: process.pid }));
    try {
      const res = await runDaemonLoop({
        dataDir,
        workflowName: t3.intake_workflow,
        pollSources,
        startWorkflow,
        pollIntervalMs,
        ...(maxPollsArg !== undefined ? { maxPolls: Number(maxPollsArg) } : {}),
      });
      console.log(JSON.stringify({ event: "asefd_stopped", ...res }));
      process.exit(0);
    } catch (e) {
      const err = e as Error & { code?: string };
      console.error(JSON.stringify({ event: "asefd_start_failed", code: err.code ?? "ERROR", message: err.message }));
      process.exit(4);
    }
  }

  console.error("Usage: npx tsx scripts/asefd.mts doctor|run|status|stop [options]");
  process.exit(2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
