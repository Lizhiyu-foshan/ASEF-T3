// repair-demo 可移交基线初始化器（DEV-033 / E01 基线补齐；跨平台，只依赖仓内 bundle 与 Node 自带 test runner）。
// 用法：
//   npx tsx scripts/init-repair-demo-baseline.mts --target <新目录> [--with-a1] [--with-a2]
//   --with-a1：在基线 10bb2cf 上应用仓内已签 A1 补丁（产出可运行 A1 本地集成基线）
//   --with-a2：在 A1 之上继续应用仓内 A2 补丁（产出 A2 迭代基线）
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, copyFileSync as cpSyncFile } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_SHA = "10bb2cf31c92b3002dbe85895f84346419ddae06";
const DEFAULT_BUNDLE = join(ROOT, "reports/Swarm/baselines/repair-demo-baseline-10bb2cf.bundle");

function git(args: string[], cwd?: string, allowFail = false): string {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", timeout: 30000 });
  if (!allowFail && r.status !== 0) throw new Error("git " + args.join(" ") + " failed: " + r.stderr);
  return (r.stdout || "").trim();
}

export function initRepairDemoBaseline(targetDir: string, opts: { withA1?: boolean; withA2?: boolean; bundlePath?: string } = {}) {
  const bundle = opts.bundlePath ?? DEFAULT_BUNDLE;
  if (!existsSync(bundle)) throw new Error("baseline bundle missing: " + bundle);
  const target = resolve(targetDir);
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
  mkdirSync(dirname(target), { recursive: true });
  git(["clone", "--quiet", "--no-checkout", bundle, target]);
  git(["checkout", "--quiet", BASELINE_SHA], target);
  // 隔离要求：移除指向 bundle 的 origin，防止误推远端
  git(["remote", "remove", "origin"], target);
  const head = git(["rev-parse", "HEAD"], target);
  if (head !== BASELINE_SHA) throw new Error(`BASELINE_SHA_MISMATCH: ${head}`);

  if (opts.withA1 || opts.withA2) {
    git(["apply", "--whitespace=nowarn", join(ROOT, "reports/Swarm/A1-formal/delivery/repair-demo-a1.patch")], target);
    if (opts.withA2) {
      git(["apply", "--whitespace=nowarn", join(ROOT, "reports/Swarm/A2-run/delivery/repair-demo-a2.patch")], target);
    }
    git(["add", "-A"], target);
    git(["-c", "user.name=ASEF-Init", "-c", "user.email=asef@local", "commit", "--quiet", "-m", `repair-demo baseline init (a1=${!!opts.withA1}, a2=${!!opts.withA2})`], target);
  }
  const commitSha = git(["rev-parse", "HEAD"], target);

  // 按所处阶段运行对应真实测试（A2 把 15 分钟改为 10 分钟后，旧 15 分钟假设断言自然过期，须跑 A2 保护测试）
  let testTargets: string[] = [];
  if (opts.withA2) {
    cpSyncFile(join(ROOT, "reports/Swarm/A2-run/protected-tests/reset-a2-protected.test.js"), join(target, "test/reset-a2-protected.test.js"));
    testTargets = ["test/reset-a2-protected.test.js"];
  } else if (opts.withA1) {
    cpSyncFile(join(ROOT, "reports/Swarm/A1-formal/protected-tests/a1-protected.test.js"), join(target, "test/a1-protected.test.js"));
    testTargets = ["test/server.test.js", "test/a1-protected.test.js"];
  } else {
    testTargets = ["test/server.test.js"];
  }
  const t = spawnSync(process.execPath, ["--test", ...testTargets], { cwd: target, encoding: "utf8", timeout: 60000 });
  if (t.status !== 0) throw new Error("stage tests failed after init: " + (t.stderr || t.stdout).slice(-500));

  const manifest = {
    initializedAtUtc: new Date().toISOString(), target, baseCommit: BASELINE_SHA, commitSha,
    withA1: Boolean(opts.withA1), withA2: Boolean(opts.withA2), bundleSha256: "sha256:" + createHash("sha256").update(readFileSync(bundle)).digest("hex"),
    baselineTestsExit: t.status, testTargets, nodeVersion: process.version, deliveryCap: "EXPORT_ONLY", originRemoved: true,
  };
  writeFileSync(join(target, "asef-baseline-init.json"), JSON.stringify(manifest, null, 2), "utf8");
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const ti = args.indexOf("--target");
  if (ti < 0 || !args[ti + 1]) { console.error("Usage: init-repair-demo-baseline --target <dir> [--with-a1] [--with-a2]"); process.exit(2); }
  const res = initRepairDemoBaseline(String(args[ti + 1]), { withA1: args.includes("--with-a1"), withA2: args.includes("--with-a2") });
  console.log(JSON.stringify(res, null, 2));
}
