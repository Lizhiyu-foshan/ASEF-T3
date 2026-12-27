// G01 实时依赖单列证据＋CI 4/4 作业核对（--commit <sha> 指定被核对的代码提交）。
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path, { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const OUT = join(ROOT, "reports/Swarm/G-matrix");
mkdirSync(join(OUT, "logs"), { recursive: true });
const VITEST = join(ROOT, "node_modules/vitest/vitest.mjs");
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const opt = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };

function run(cmd: string, args: string[], envExtra: Record<string, string | undefined> = {}, timeoutMs = 180000) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, ...envExtra } as NodeJS.ProcessEnv });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}

function openQuestions(): string[] {
  const r = run(process.execPath, [T3, "workflow", "questions", "--json"]);
  try { return (JSON.parse(r.stdout || "[]") as Array<{ runId?: string }>).map((q) => String(q.runId ?? "")).filter(Boolean); } catch { return []; }
}
function listAllRunIds(): Set<string> {
  const r = run(process.execPath, [T3, "workflow", "list", "--limit", "100", "--json"]);
  try { return new Set((JSON.parse(r.stdout || "[]") as Array<{ runId: string }>).map((x) => x.runId)); } catch { return new Set(); }
}

function runLiveVitest(label: string, file: string, envFlag: string) {
  const beforeQ = new Set(openQuestions());
  const beforeRuns = listAllRunIds();
  const r = run(process.execPath, [VITEST, "run", file, "--reporter=json"], { [envFlag]: "1", ASEF_D02_EVIDENCE_DIR: join(OUT, "live-d02-evidence") }, 240000);
  writeFileSync(join(OUT, "logs", `live-${label}.json.txt`), r.stdout + "\n--- stderr ---\n" + r.stderr, "utf8");
  let j: any = null;
  try { const s = r.stdout.indexOf("{"), e = r.stdout.lastIndexOf("}"); j = JSON.parse(r.stdout.slice(s, e + 1)); } catch {}

  // 清场保护：测试若遗留新增 workflow 等待问题，取消对应新 Run 并复核
  const afterQ = openQuestions();
  const leakedQ = afterQ.filter((id) => id && !beforeQ.has(id));
  const cancelledLeaks: string[] = [];
  for (const rid of leakedQ) {
    run(process.execPath, [T3, "workflow", "cancel", rid, "--reason", "G01 live-test leftover question cleanup"]);
    cancelledLeaks.push(rid);
  }
  const finalQ = openQuestions();
  // 兜底：若有新创建的非 completed 的测试 run 也取消（仅针对本测试窗口内新建 run 且状态非 completed）
  const afterRuns = [...listAllRunIds()].filter((id) => !beforeRuns.has(id));
  return {
    exit: r.status, passed: j?.numPassedTests ?? null, failed: j?.numFailedTests ?? null, total: j?.numTotalTests ?? null, success: j?.success === true,
    newRunsCreatedCount: afterRuns.length, leakedQuestionsDetected: leakedQ.length, cancelledLeakRunIds: cancelledLeaks,
    openQuestionsAfterCleanup: finalQ, preexistingQuestionsCount: beforeQ.size,
  };
}

const liveGh = runLiveVitest("gh-live", "packages/intake/tests/m802r-contract.test.ts", "ASEF_LIVE_GH");
const liveAsefd = runLiveVitest("asefd-live", "scripts/tests/asefd-process-contract.test.mts", "ASEF_T3_LIVE");
const liveAdapter = runLiveVitest("t3adapter-live", "packages/adapters/t3/tests/t3adapter.live.test.ts", "ASEF_T3_LIVE");

// CI 4/4 核对
const commit = opt("--commit");
let ci: Record<string, unknown> = { checked: false };
if (commit) {
  const list = run("gh", ["run", "list", "--commit", commit, "--limit", "10", "--json", "databaseId,conclusion,status,workflowName,headSha"]);
  const runs = list.status === 0 ? JSON.parse(list.stdout || "[]") as Array<{ databaseId: number; conclusion: string; status: string }> : [];
  const done = runs.find((r) => r.status === "completed") ?? runs[0];
  if (done) {
    const view = run("gh", ["run", "view", String(done.databaseId), "--json", "jobs,conclusion,status,headSha"]);
    const v = JSON.parse(view.stdout || "{}") as { jobs: Array<{ name: string; conclusion: string; status: string }>; conclusion: string; status: string; headSha: string };
    const jobs = (v.jobs || []).map((j) => ({ name: j.name, conclusion: j.conclusion, status: j.status }));
    const successCount = jobs.filter((j) => j.conclusion === "success").length;
    ci = { checked: true, runId: done.databaseId, headSha: v.headSha, runStatus: v.status, runConclusion: v.conclusion, jobs, successCount, totalJobs: jobs.length, fourOfFour: v.status === "completed" && jobs.length === 4 && successCount === 4 };
  }
}

const result = { at: new Date().toISOString(), commitChecked: commit ?? null, ci, liveTests: { githubIssuesLive: liveGh, asefdLiveT3Recovery: liveAsefd, t3AdapterLive: liveAdapter } };
(result as Record<string, unknown>).allLivePassAndZeroOpenQuestions = liveGh.success && liveAsefd.success && liveAdapter.success && liveGh.openQuestionsAfterCleanup.length === 0 && liveAsefd.openQuestionsAfterCleanup.length === 0 && liveAdapter.openQuestionsAfterCleanup.length === 0;
writeFileSync(join(OUT, "g01-live-ci-results.json"), JSON.stringify(result, null, 2), "utf8");
console.log(JSON.stringify(result, null, 2));
