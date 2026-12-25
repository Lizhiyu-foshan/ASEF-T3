// asefd — ASEF 本机轻量 Daemon 入口（Wave 0 D01 骨架＋doctor 实测）。
// 边界：asefd 不决定下一业务步骤、不直接派 Harness、不回答审批；流程推进归 T3。
// D01 交付：doctor（只读体检）＋配置 Schema 绑定；run/status/stop 属 D02，显式 NOT_IMPLEMENTED_IN_D01（不假装运行）。
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "doctor";
  if (cmd === "doctor") {
    const getOpt = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    const report = doctor({ configPath: getOpt("--config"), projectConfigPath: getOpt("--project-config"), launcherPath: getOpt("--launcher") });
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  }
  if (cmd === "run" || cmd === "status" || cmd === "stop") {
    console.log(JSON.stringify({
      action: cmd,
      status: "NOT_IMPLEMENTED_IN_D01",
      scheduledTask: "D02",
      note: "Daemon 主循环/状态投影/停止握手在 Wave 1 D02 交付；本命令绝不伪装为运行中或已停止。",
    }));
    process.exit(3);
  }
  console.error("Usage: npx tsx scripts/asefd.mts doctor|run|status|stop [options]");
  process.exit(2);
}

main();
