// asefd — ASEF 本机轻量 Daemon 入口（D01 doctor 实测＋D02 常驻收件/发件循环）。
// 边界：asefd 不决定下一业务步骤、不直接派 Harness、不回答审批；流程推进归 T3。
// run/status/stop 在 D02 接通：SQLite 持久收件箱＋outbox 按键幂等投递＋实例锁＋控制文件停止读回。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createFileStore, createStagedCursorStore, type StagedCursorStore } from "../packages/intake/src/listeners/store.ts";
import { createDirectoryListener } from "../packages/intake/src/listeners/directory.ts";
import { createWeComListener } from "../packages/intake/src/wecom-channel.ts";
import { resolveRuntimePrdDefaultStatus } from "../packages/intake/src/adapters.ts";
import { extractExplicitBusinessKey } from "../packages/intake/src/business-identity.ts";
import { createT3ChatListener } from "../packages/intake/src/listeners/t3chat.ts";
import { createGitHubPoller } from "../packages/intake/src/listeners/github-poll.ts";
import { createAsyncT3Runner } from "../packages/adapters/t3/src/t3adapter.ts";
import { runDaemonLoop, getDaemonReadout, requestDaemonStop } from "../packages/runtime/src/daemon/runner.ts";
import { openInboxDb, type ReceiveBatchInput } from "../packages/runtime/src/daemon/inbox-db.ts";
import { buildT3Command } from "../packages/runtime/src/daemon/launcher-command.ts";
import { openActionJournal } from "../packages/ledger/src/action-journal.ts";
import { resolveEffectiveIntervalMs, createIntervalGatedPoller, computeLoopIntervalMs } from "./lib/poll-schedule.mts";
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

export function doctor(opts: { configPath?: string; projectConfigPath?: string; launcherPath?: string; timeoutMs?: number } = {}) {
  const envTimeout = Number(process.env.ASEF_DOCTOR_TIMEOUT_MS);
  const tVerTimeout = opts.timeoutMs ?? (envTimeout > 0 ? envTimeout : 8000);
  const tListTimeout = opts.timeoutMs ?? (envTimeout > 0 ? envTimeout : 10000);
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
  const verCmd = buildT3Command(launcher, ["--version"], process.execPath);
  const verR = existsSync(launcher) ? runCmd(verCmd.cmd, verCmd.args, tVerTimeout) : { status: 1, stdout: "", stderr: "launcher missing" };
  const cliVersion = /v?(\d+\.\d+\.\d+)/.exec(verR.stdout)?.[1] ?? "";
  checks.push({
    name: "t3_version_lock_match",
    status: verR.status === 0 && cliVersion === lockVersion ? "PASS" : "FAIL",
    detail: `cli=${cliVersion || "unknown"} lock=${lockVersion}`,
  });
  const listCmd = buildT3Command(launcher, ["workflow", "list", "--json"], process.execPath);
  const listR = runCmd(listCmd.cmd, listCmd.args, tListTimeout);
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
    const report = doctor({ configPath: getOpt("--config"), projectConfigPath: getOpt("--project-config"), launcherPath: getOpt("--launcher"), timeoutMs: getOpt("--timeout-ms") ? Number(getOpt("--timeout-ms")) : undefined });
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
    const revokedDir = join(dataDir, "revoked-sources");
    mkdirSync(cursorDir, { recursive: true });
    mkdirSync(revokedDir, { recursive: true });

    // 从 SQLite listener_kv 恢复上次已提交（与收件同事务）的游标 KV，覆盖可能未来得及落盘的文件游标
    const inboxDbPath = join(dataDir, "inbox.db");
    const kvDb = openInboxDb(inboxDbPath);
    const committedKv = kvDb.listListenerKv();
    kvDb.close();

    interface PollerEntry {
      id: string;
      sourceInstance: string;
      staged: StagedCursorStore;
      gated: { intervalMs: number; poll: () => { emitted: Array<Record<string, any>>; stats: Record<string, any> } };
    }
    const pollers: PollerEntry[] = [];
    const skippedSources: Array<{ id: string; reason: string }> = [];
    const pollDefaults = (dc.poll_defaults ?? {}) as Record<string, unknown>;

    for (const s of auto.sources ?? []) {
      const id = String(s.id ?? "src");
      const revokeFile = join(revokedDir, `${id.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
      if (s.enabled === false || s.authorization_revoked === true || s.revoked_at) {
        skippedSources.push({ id, reason: "DISABLED_OR_REVOKED_IN_CONFIG" });
        continue;
      }
      const isRevoked = () => existsSync(revokeFile);
      const backing = createFileStore(join(cursorDir, `${id.replace(/[^A-Za-z0-9_-]/g, "_")}.json`));
      for (const [k, v] of Object.entries(committedKv)) backing.set(k, v);
      const staged = createStagedCursorStore(backing);
      const explicitLoopMsArg = getOpt("--poll-ms");
      const intervalMs = resolveEffectiveIntervalMs(s, pollDefaults, {
        ...(explicitLoopMsArg !== undefined ? { explicitLoopPollMs: Number(explicitLoopMsArg) } : {}),
      });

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
          stabilityMs: Number(s.stability_ms ?? dc.poll_defaults?.directory_stability_ms ?? 2000),
          defaultDocumentStatus: resolveRuntimePrdDefaultStatus(pollDefaults),
          ...(exts && exts.length > 0 ? { includeExtensions: exts } : {}),
          store: staged,
          isRevoked,
        });
        pollers.push({ id, sourceInstance: `dir:${id}`, staged, gated: createIntervalGatedPoller({ id, intervalMs, poll: () => l.poll() }) });
      } else if (s.kind === "bot") {
        const l = createT3ChatListener({
          projectId: auto.project_id,
          threadIds: Array.isArray(s.allow_threads) ? (s.allow_threads as string[]) : undefined,
          ...(s.trigger_keyword ? { triggerKeyword: String(s.trigger_keyword) } : {}),
          projectRef: String(s.connection_ref ?? ""),
          sourceInstanceId: `t3chat:${id}`,
          store: staged,
          isRevoked,
        });
        pollers.push({ id, sourceInstance: `t3chat:${id}`, staged, gated: createIntervalGatedPoller({ id, intervalMs, poll: () => l.poll() }) });
      } else if (s.kind === "github") {
        const l = createGitHubPoller({
          projectId: auto.project_id,
          repo: String(s.repository_ref ?? ""),
          sourceInstanceId: `github:${id}`,
          store: staged,
          ...(s.branch ? { branch: String(s.branch) } : {}),
          ...(s.intake_label ? { intakeLabel: String(s.intake_label) } : {}),
          filterByIntakeLabel: s.filter_by_intake_label === true,
          isRevoked,
        });
        pollers.push({ id, sourceInstance: `github:${id}`, staged, gated: createIntervalGatedPoller({ id, intervalMs, poll: () => l.poll() }) });
      } else if (s.kind === "wecom") {
        // kind === "wecom"：企业微信加密回调 XML 离线投递目录（完整走官方 SHA1 验签 + AES-256-CBC 解密 + corpId 校验 + MsgId 幂等 + 撤回协议；
        // 只是传输载体为本地回调 XML 文件而非公网 HTTPS URL；真实公网回调 URL 未授权前线上部分标 NOT_RUN/BLOCKED）。
          let rootDir = String(s.root_ref ?? "");
          if (!isAbsolute(rootDir)) rootDir = resolve(ROOT, rootDir);
          const tokenEnv = String(s.wecom_token_env ?? "");
          const keyEnv = String(s.wecom_aes_key_env ?? "");
          const token = tokenEnv ? String(process.env[tokenEnv] ?? "") : "";
          const encodingAESKey = keyEnv ? String(process.env[keyEnv] ?? "") : "";
          const corpId = String(s.wecom_corp_id ?? "");
          if (!token || !encodingAESKey || !corpId || !s.root_ref) {
            skippedSources.push({ id, reason: "WECOM_CRYPTO_ENV_OR_ROOT_MISSING" });
            continue;
          }
          mkdirSync(rootDir, { recursive: true });
          const w = createWeComListener({
            projectId: auto.project_id,
            crypto: { token, encodingAESKey, corpId },
            botName: String(s.bot_name ?? "ASEF助手"),
            groupId: String(s.group_id ?? s.id),
            sourceInstanceId: `wecom:${id}`,
            ...(s.require_mention !== undefined ? { requireMention: Boolean(s.require_mention) } : {}),
            store: staged,
            isRevoked,
          });
          const pollWeComSpool = () => {
            const emitted: Array<Record<string, unknown>> = [];
            let rejectedFiles = 0;
            let processedFiles = 0;
            const files = readdirSync(rootDir).filter((f) => f.toLowerCase().endsWith(".xml")).sort();
            for (const f of files) {
              const fileKey = `wecom:spool:${id}:${f}`;
              const full = join(rootDir, f);
              const content = readFileSync(full, "utf8");
              const fileSha = createHash("sha256").update(content, "utf8").digest("hex");
              const prev = staged.get(fileKey) as { fileSha?: string } | undefined;
              if (prev && prev.fileSha === fileSha) continue; // 已处理且游标已提交，重推幂等
              try {
                const r = w.handleCallback({ body: content });
                for (const env of r.envelopes) emitted.push(env as unknown as Record<string, unknown>);
                processedFiles++;
                staged.set(fileKey, { fileSha, processedAt: new Date().toISOString() });
              } catch (err) {
                // 验签失败/密文损坏文件：不产信封、隔离标记，避免每轮反复重放毒文件
                rejectedFiles++;
                staged.set(fileKey, { fileSha, rejected: true, reason: String((err as Error)?.message ?? err).slice(0, 120) });
              }
            }
            return { emitted, stats: { processedFiles, rejectedFiles, emittedCount: emitted.length } };
          };
        pollers.push({ id, sourceInstance: `wecom:${id}`, staged, gated: createIntervalGatedPoller({ id, intervalMs, poll: pollWeComSpool }) });
      }
    }

    const pollSources = (): ReceiveBatchInput[] => {
      const out: ReceiveBatchInput[] = [];
      for (const p of pollers) {
        try {
          const r = p.gated.poll();
          const items = r.emitted.map((e) => {
            const explicitBk = extractExplicitBusinessKey(e);
            const doc = e.document && typeof e.document === "object" ? (e.document as Record<string, unknown>) : null;
            const isDraftDoc = doc ? String(doc.status ?? "").toUpperCase() === "DRAFT" : false;
            return {
              deliveryId: String(e.delivery_id),
              projectId: String(e.project_id),
              objectId: String(e.source_object_id),
              revision: String(e.source_revision),
              operation: (e.operation === "DELETE" ? "DELETE" : "UPSERT") as "DELETE" | "UPSERT",
              occurredAt: String(e.occurred_at),
              payload: e,
              ...(explicitBk ? { businessKey: explicitBk } : {}),
              // 运行期 DRAFT 策略（DEV-034 用户 H1 裁定）：DRAFT 草稿只作补充证据留痕，绝不派 NEW_VERSION 新任务
              ...(isDraftDoc ? { supplement: true } : {}),
            };
          });
          // 只有真实产出了事件或暂存层有游标状态（如稳定性窗口首见时间戳）才生成批次；
          // 周期未到的 skipByInterval 空轮直接跳过，避免无意义写事务。
          if (items.length === 0 && !p.staged.hasPending()) continue;
          const cursorKv = p.staged.snapshotDelta();
          const cursorValue = "cur-" + createHash("sha256").update(JSON.stringify([p.sourceInstance, items.map((i) => i.deliveryId), cursorKv])).digest("hex").slice(0, 32);
          out.push({
            sourceInstance: p.sourceInstance,
            cursorValue,
            items,
            cursorKv,
            commitCursor: () => p.staged.flush(),
            rollbackCursor: () => p.staged.discard(),
          });
        } catch (e) {
          console.error(`[asefd] source ${p.id} poll error:`, e instanceof Error ? e.message : e);
        }
      }
      return out;
    };

    const t3 = dc.t3;
    const isolatedT3Base = process.env.ASEF_T3_BASE_DIR;
    const asyncRunner = createAsyncT3Runner({
      launcherPath: t3.launcher_path ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs",
      timeoutMs: 20000,
      ...(isolatedT3Base
        ? {
          baseDir: isolatedT3Base,
          env: { T3CODE_HOME: isolatedT3Base, T3CODE_WORKFLOWS: join(isolatedT3Base, "workflows") },
        }
        : {}),
    });
    const startWorkflow = async (name: string, key: string, input: unknown): Promise<{ runId: string }> => {
      const isMainIntake = name === "asef-intake" || name === "asef-task-main";
      const effectiveInput = isMainIntake && input !== null && typeof input === "object"
        ? {
          ...(input as Record<string, unknown>),
          stateDir: join(dataDir, "task-state"),
          ...(name === "asef-task-main" && (process.env.ASEF_TASK_CONFIG_PATH || (t3 as Record<string, unknown>).task_config_path)
            ? { configPath: String(process.env.ASEF_TASK_CONFIG_PATH ?? (t3 as Record<string, unknown>).task_config_path) }
            : {}),
        }
        : input;
      const r = await asyncRunner(["start", name, "--key", key, "--input", JSON.stringify(effectiveInput ?? {}), "--json"]);
      if (r.exitCode !== 0) throw new Error(`t3 workflow start failed exit=${r.exitCode}: ${r.stderr.slice(0, 160)}`);
      const parsed = JSON.parse(r.stdout) as { run?: { runId?: string }; runId?: string };
      const runId = parsed.run?.runId ?? parsed.runId;
      if (!runId) throw new Error("t3 workflow start returned no runId");
      return { runId };
    };

    const explicitPollMsArg = getOpt("--poll-ms");
    const pollIntervalMs = explicitPollMsArg !== undefined
      ? Number(explicitPollMsArg)
      : computeLoopIntervalMs(pollers.map((p) => p.gated.intervalMs));
    const actionJournal = openActionJournal(join(dataDir, "action-journal.db"));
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

    console.log(JSON.stringify({ event: "asefd_starting", dataDir, sources: pollers.map((p) => p.id), skippedSources, workflow: t3.intake_workflow, pollIntervalMs, pid: process.pid }));
    try {
      const res = await runDaemonLoop({
        dataDir,
        workflowName: t3.intake_workflow,
        pollSources,
        startWorkflow,
        pollIntervalMs,
        actionJournal,
        daemonInstanceId: String((dc as Record<string, unknown>).instance_id ?? "local"),
        ...(maxPollsArg !== undefined ? { maxPolls: Number(maxPollsArg) } : {}),
      });
      actionJournal.close();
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

// 仅在作为 CLI 入口直接运行时执行 main；作为模块被 import（如 doctor 单元测试）时绝不触发 main / process.exit
if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
