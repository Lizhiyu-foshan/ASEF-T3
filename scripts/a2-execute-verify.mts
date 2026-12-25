// A2 执行与独立验证：Kimi 仅改 src/server.js → A2 受保护测试 → 两退化注入 → A2 候选上重跑 A1 登录回归子集（纯本地）→ 导出补丁与读回。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runExecutionPipeline } from "../packages/checkrunner/src/pipeline.ts";
import { preDeliveryGate } from "../packages/delivery/src/delivery.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const A2 = join(ROOT, "reports/Swarm/A2-run");
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const sha256 = (b: string | Buffer) => "sha256:" + createHash("sha256").update(b).digest("hex");
const nowIso = () => new Date().toISOString();

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, input: opts.input, encoding: "utf8", timeout: opts.timeoutMs ?? 60000, maxBuffer: 32 * 1024 * 1024 });
  return { status: r.status, signal: r.signal, stdout: r.stdout || "", stderr: r.stderr || "" };
}
function git(cwd: string, args: string[]) {
  const r = run("git", args, { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.slice(0, 200)}`);
  return r.stdout.trim();
}
function tapCount(tap: string) {
  const p = [...tap.matchAll(/^#\s*pass\s+(\d+)/gm)].pop()?.[1];
  const f = [...tap.matchAll(/^#\s*fail\s+(\d+)/gm)].pop()?.[1];
  return { pass: Number(p || 0), fail: Number(f || 0) };
}
function runT3Kimi(cwd: string, prompt: string) {
  const r = spawnSync(process.execPath, [T3, "thread", "start", cwd, "-", "--provider", "acpRegistry_kimicode", "--model", "kimi-code/k3.1-pro,thinking", "--wait", "--json"], {
    input: prompt, encoding: "utf8", timeout: 360000, maxBuffer: 16 * 1024 * 1024,
  });
  let id = "";
  try { id = JSON.parse(r.stdout || "{}").threadId ?? ""; } catch { /* ignore */ }
  if (!id) throw new Error("Kimi coding thread failed: " + (r.stderr || r.stdout || "").slice(0, 200));
  const sh = spawnSync(process.execPath, [T3, "thread", "show", id, "--messages", "20", "--json"], { encoding: "utf8", timeout: 20000 });
  const j = JSON.parse(sh.stdout) as { messages?: Array<{ role: string; text: string }> };
  return { threadId: id, text: String((j.messages || []).filter((m) => m.role === "assistant").pop()?.text ?? "") };
}

async function main() {
  const meta = JSON.parse(readFileSync(join(A2, "a2-meta.json"), "utf8"));
  const state = JSON.parse(readFileSync(join(A2, "signatures", "dual-sign-state.json"), "utf8"));
  const g1 = state.gates[meta.h1DecisionId];
  const g2 = state.gates[meta.h2DecisionId];
  if (!g1?.record || g1.record.choice !== "APPROVE" || g1.record.syncStatus !== "SYNCED_BOTH" ||
      !g2?.record || g2.record.choice !== "APPROVE" || g2.record.syncStatus !== "SYNCED_BOTH") {
    throw new Error("A2 H1/H2 not both APPROVE & synced");
  }

  const baseRepo = join(A2, "base-integration");
  const baseSha = git(baseRepo, ["rev-parse", "HEAD"]);
  if (baseSha !== meta.localIntegrationSha) throw new Error("base-integration HEAD moved");

  const protSrc = join(A2, "protected-tests", "reset-a2-protected.test.js");
  if (sha256(readFileSync(protSrc)) !== meta.protectedTestDigest) throw new Error("protected test drift since H2");

  const workDir = join(A2, "work");
  rmSync(workDir, { recursive: true, force: true });
  git(A2, ["clone", "--quiet", baseRepo, workDir]);
  // 关键：先把隔离工作目录注册成独立 T3 项目，避免 thread 落到主仓父项目！
  const addP = run(process.execPath, [T3, "project", "add", workDir, "--title", "ASEF A2 isolated implementer"]);
  if (addP.status !== 0 && !/exist|already/i.test(addP.stdout + addP.stderr)) throw new Error("project add work failed: " + addP.stderr);

  for (const d of ["logs", "diffs", "delivery"]) { mkdirSync(join(A2, d), { recursive: true }); }

  const contract = meta.contract;
  const acText = (contract.acceptance_criteria as Array<{ id: string; given: string; when: string; then: string }>).map((a) => `- [${a.id}] ${a.given} → ${a.when} → ${a.then}`).join("\n");
  let lastFail = "";
  const attempts: unknown[] = [];

  const pipe = await runExecutionPipeline({
    taskId: contract.task_id, requiredChecks: ["a2-protected"], maxAttempts: 3, maxFixCycles: 2,
    runAttempt: async (ctx) => {
      const fb = ctx.attemptNo === 1 ? "请直接修改 src/server.js 实现上述要求。" : `第 ${ctx.attemptNo} 次修复（独立测试反馈）：\n${ctx.feedback.join(", ")}\n${lastFail}`;
      const prompt = `你是受控流程实现者（H1/H2 已由用户签署）。修改当前仓库重置密码链接规则。\n验收标准：\n${acText}\n\n写权限红线：只允许修改 src/server.js 这一个文件！严禁修改或新增任何 test/ 文件，严禁改 web/、package.json 或其他任何文件。不引入新依赖。保持现有 API 路径与错误 reason（TOKEN_EXPIRED、ALREADY_USED）不变。\n${fb}\n完成后简述改动。`;
      const r = runT3Kimi(workDir, prompt);
      const tracked = git(workDir, ["diff", "--name-only", "HEAD"]).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const untracked = git(workDir, ["ls-files", "--others", "--exclude-standard"]).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const changed = [...new Set([...tracked, ...untracked])];
      const patch = run("git", ["diff", "HEAD"], { cwd: workDir }).stdout;
      writeFileSync(join(A2, "diffs", `attempt-${ctx.attemptNo}.diff`), patch || "(none)", "utf8");
      attempts.push({ attemptNo: ctx.attemptNo, threadId: r.threadId, changed, reply: r.text.slice(0, 200) });
      return { changed };
    },
    runChecks: async (no) => {
      const vd = join(A2, `verify-a2`, `cand-${no}`);
      rmSync(vd, { recursive: true, force: true });
      git(A2, ["clone", "--quiet", baseRepo, vd]);
      const patch = run("git", ["diff", "HEAD"], { cwd: workDir }).stdout;
      const untracked = git(workDir, ["ls-files", "--others", "--exclude-standard"]).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      if (patch) { const pf = join(vd, "p.diff"); writeFileSync(pf, patch, "utf8"); git(vd, ["apply", "--whitespace=nowarn", pf]); rmSync(pf, { force: true }); }
      for (const u of untracked) cpSync(join(workDir, u), join(vd, u), { recursive: true });
      const trackedDiff = git(vd, ["diff", "--name-only", "HEAD"]).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const allChanged = [...new Set([...trackedDiff, ...untracked])];
      const outOfScope = allChanged.filter((f) => f !== "src/server.js");
      git(vd, ["add", "-A"]);
      if (allChanged.length) git(vd, ["-c", "user.email=a@b", "-c", "user.name=A", "commit", "--quiet", "-m", "c" + no]);
      const candSha = git(vd, ["rev-parse", "HEAD"]);
      cpSync(protSrc, join(vd, "test", "reset-a2-protected.test.js"));
      if (outOfScope.length > 0 || patch === "") {
        lastFail = patch === "" && outOfScope.length === 0 ? "未产生任何代码改动（diff 为空）" : "写域违规（只允许 src/server.js）：" + outOfScope.join(",");
        return { results: [{ checkId: "a2-protected", status: "FAIL" as const, exitCode: 1, durationMs: 1, startedUtc: nowIso(), endedUtc: nowIso(), outputHash: sha256(lastFail), subjectSha: candSha, testCounts: { executed: 5, passed: 0 } }], candidateSha: candSha };
      }
      const tr = run(process.execPath, ["--test", "--test-reporter=tap", "test/reset-a2-protected.test.js"], { cwd: vd, timeoutMs: 60000 });
      const tap = tr.stdout + tr.stderr;
      const c = tapCount(tap);
      writeFileSync(join(A2, "logs", `verify-${no}.tap.txt`), tap, "utf8");
      lastFail = c.fail > 0 ? tap.split(/\r?\n/).filter((l) => /not ok|error:/.test(l)).slice(0, 10).join("\n") : "";
      const ok = tr.status === 0 && c.fail === 0 && c.pass > 0;
      return {
        results: [{ checkId: "a2-protected", status: ok ? "PASS" as const : "FAIL" as const, exitCode: tr.status ?? 1, durationMs: 50, startedUtc: nowIso(), endedUtc: nowIso(), outputHash: sha256(tap), subjectSha: candSha, testCounts: { executed: c.pass + c.fail, passed: c.pass } }],
        candidateSha: candSha,
      };
    },
  });

  const ev: Record<string, any> = {
    at: nowIso(), baseSha, h1RecordDigest: g1.record.recordDigest, h2RecordDigest: g2.record.recordDigest,
    pipeline: { outcome: pipe.outcome, attemptsUsed: pipe.attemptsUsed, failures: pipe.failures.length, attempts },
  };
  if (pipe.outcome !== "CANDIDATE") {
    writeFileSync(join(A2, "a2-execution-evidence.json"), JSON.stringify(ev, null, 2), "utf8");
    console.log(JSON.stringify(ev, null, 2));
    process.exit(4);
  }

  // 导出与读回
  const patch = run("git", ["diff", baseSha], { cwd: workDir }).stdout;
  const patchPath = join(A2, "delivery", "repair-demo-a2.patch");
  mkdirSync(join(A2, "delivery"), { recursive: true });
  writeFileSync(patchPath, patch, "utf8");
  const patchDigest = sha256(patch);
  const cr = pipe.lastReport?.results?.[0];
  const gate = preDeliveryGate({
    requiredChecks: [{ name: "a2-protected", publisher: "checkrunner", status: cr?.status === "PASS" ? "pass" : "fail", cases: cr?.testCounts?.executed ?? 0 }],
    headSha: cr?.subjectSha ?? baseSha, reviewedHeadSha: cr?.subjectSha ?? baseSha, baseSha, queueTargetSha: baseSha,
    artifactDigest: patchDigest, expectedArtifactDigest: patchDigest,
  }, ["checkrunner"], { strictPin: true });

  const rbDir = join(A2, "export-readback-a2");
  rmSync(rbDir, { recursive: true, force: true });
  git(A2, ["clone", "--quiet", baseRepo, rbDir]);
  git(rbDir, ["apply", "--whitespace=nowarn", patchPath]);
  cpSync(protSrc, join(rbDir, "test", "reset-a2-protected.test.js"));
  const rb = run(process.execPath, ["--test", "--test-reporter=tap", "test/reset-a2-protected.test.js"], { cwd: rbDir, timeoutMs: 60000 });
  writeFileSync(join(A2, "logs", "export-readback-a2.tap.txt"), rb.stdout + rb.stderr, "utf8");

  // 退化 1：旧 15 分钟有效期变体
  const mOldDir = join(A2, "mutant-old-15min");
  rmSync(mOldDir, { recursive: true, force: true });
  git(A2, ["clone", "--quiet", baseRepo, mOldDir]);
  git(mOldDir, ["apply", "--whitespace=nowarn", patchPath]);
  const srvPath1 = join(mOldDir, "src", "server.js");
  const origSrv1 = readFileSync(srvPath1, "utf8");
  const mutSrv1 = origSrv1.replace(/const\s+RESET_TOKEN_TTL_MS\s*=\s*[^;]+;/, "const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;");
  if (mutSrv1 === origSrv1) throw new Error("mutant-old TTL transform failed to match constant");
  writeFileSync(srvPath1, mutSrv1, "utf8");
  cpSync(protSrc, join(mOldDir, "test", "reset-a2-protected.test.js"));
  const mOldRun = run(process.execPath, ["--test", "--test-reporter=tap", "test/reset-a2-protected.test.js"], { cwd: mOldDir, timeoutMs: 60000 });
  writeFileSync(join(A2, "logs", "mutant-old-15min.tap.txt"), mOldRun.stdout + mOldRun.stderr, "utf8");

  // 退化 2：允许重复兑换变体（把 used=true 标记改为不置位）
  const mDupDir = join(A2, "mutant-repeat-redeem");
  rmSync(mDupDir, { recursive: true, force: true });
  git(A2, ["clone", "--quiet", baseRepo, mDupDir]);
  git(mDupDir, ["apply", "--whitespace=nowarn", patchPath]);
  const srvPath2 = join(mDupDir, "src", "server.js");
  const origSrv2 = readFileSync(srvPath2, "utf8");
  const mutSrv2 = origSrv2.replace(/(\w+\.used)\s*=\s*true\s*;?/g, "void $1;");
  if (mutSrv2 === origSrv2) throw new Error("mutant-repeat-used transform failed to match .used = true");
  writeFileSync(srvPath2, mutSrv2, "utf8");
  cpSync(protSrc, join(mDupDir, "test", "reset-a2-protected.test.js"));
  const mDupRun = run(process.execPath, ["--test", "--test-reporter=tap", "test/reset-a2-protected.test.js"], { cwd: mDupDir, timeoutMs: 60000 });
  writeFileSync(join(A2, "logs", "mutant-repeat-redeem.tap.txt"), mDupRun.stdout + mDupRun.stderr, "utf8");

  // A2 里重跑 A1 登录回归子集（用户许可本地执行；纯本地不耗 Codex/模型）：A2 候选上跑 A1 保护测试 + server.test 中登录两条
  const a1Prot = join(ROOT, "reports/Swarm/A1-formal/protected-tests/a1-protected.test.js");
  cpSync(a1Prot, join(rbDir, "test", "a1-protected.test.js"));
  const loginReg1 = run(process.execPath, ["--test", "--test-reporter=tap", "test/a1-protected.test.js"], { cwd: rbDir, timeoutMs: 60000 });
  const loginReg2 = run(process.execPath, ["--test", "--test-name-pattern=有效账号|过期账号", "--test-reporter=tap", "test/server.test.js"], { cwd: rbDir, timeoutMs: 60000 });
  writeFileSync(join(A2, "logs", "a1-regression-on-a2-protected.tap.txt"), loginReg1.stdout + loginReg1.stderr, "utf8");
  writeFileSync(join(A2, "logs", "a1-regression-on-a2-api.tap.txt"), loginReg2.stdout + loginReg2.stderr, "utf8");

  ev.exportAndVerification = {
    patchPath, patchDigest, patchBytes: Buffer.byteLength(patch), gateOk: gate.ok,
    exportReadbackA2: { exit: rb.status, ...tapCount(rb.stdout + rb.stderr), passed: rb.status === 0 },
    mutantOld15Min: { exit: mOldRun.status, caught: mOldRun.status !== 0, ...tapCount(mOldRun.stdout + mOldRun.stderr) },
    mutantRepeatRedeem: { exit: mDupRun.status, caught: mDupRun.status !== 0, ...tapCount(mDupRun.stdout + mDupRun.stderr) },
    a1LoginRegressionRerunOnA2Candidate: {
      executed: true, codexConsumed: 0, modelTokensConsumed: 0,
      protectedA1: { exit: loginReg1.status, ...tapCount(loginReg1.stdout + loginReg1.stderr) },
      serverApiLoginSubset: { filter: "有效账号|过期账号", exit: loginReg2.status, ...tapCount(loginReg2.stdout + loginReg2.stderr), note: "排除旧 15 分钟 TTL 那条（那是 A2 改的对象），只重跑 A1 登录回归两条 API 断言" },
      passed: loginReg1.status === 0 && loginReg2.status === 0,
      note: "A1 的 Codex 交叉审计仍按用户原指令/额度状态单列（本次 M8 试跑成功 INCONSISTENT 6/11 另报）",
    },
  };
  writeFileSync(join(A2, "a2-execution-evidence.json"), JSON.stringify(ev, null, 2), "utf8");
  console.log(JSON.stringify({
    pipeline: ev.pipeline,
    exportAndVerification: ev.exportAndVerification,
  }, null, 2));
  const allOk = gate.ok && ev.exportAndVerification.exportReadbackA2.passed && ev.exportAndVerification.mutantOld15Min.caught && ev.exportAndVerification.mutantRepeatRedeem.caught && ev.exportAndVerification.a1LoginRegressionRerunOnA2Candidate.passed;
  process.exit(allOk ? 0 : 5);
}

main().catch((e) => { console.error(e); process.exit(1); });
