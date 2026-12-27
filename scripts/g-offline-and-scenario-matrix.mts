// G 矩阵第一阶段：测试套件（vitest JSON 解析）＋评审门＋函数级直测（G03/G04/G05/G06/G08）＋当场重跑 6 个退化。
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync, mkdtempSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path, { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeSignals } from "../packages/intake/src/merge.ts";
import { migrateLegacyFreeze } from "../packages/contracts/src/compile.ts";
import { validateTaskContract } from "../packages/contracts/src/validate.ts";
import { verifyContractHash } from "../packages/contracts/src/digest.ts";
import { determineCandidate } from "../packages/checkrunner/src/candidate.ts";
import { buildSemanticSuite, runSemanticDriver, judgeSuite } from "../packages/testgen/src/semantic.ts";
import { createMultiChannelSigner, createMemoryStateStore } from "../packages/policy/src/signing/index.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const OUT = join(ROOT, "reports/Swarm/G-matrix");
const LOGS = join(OUT, "logs");
mkdirSync(LOGS, { recursive: true });
const VITEST = join(ROOT, "node_modules/vitest/vitest.mjs");

function run(cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number; env?: Record<string, string | undefined> } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, encoding: "utf8", timeout: opts.timeoutMs ?? 180000, maxBuffer: 64 * 1024 * 1024, env: opts.env ? { ...process.env, ...opts.env } as NodeJS.ProcessEnv : process.env });
  return { status: r.status, signal: r.signal, stdout: r.stdout || "", stderr: r.stderr || "" };
}

const suites: Record<string, { ok: boolean; exit: number; total: number; passed: number; failed: number; skipped: number; successFlag: boolean }> = {};
function runVitest(name: string, files: string[], timeoutMs = 240000) {
  const r = run(process.execPath, [VITEST, "run", ...files, "--reporter=json"], { timeoutMs });
  const raw = r.stdout;
  writeFileSync(join(LOGS, `vitest-${name}.json.txt`), raw + (r.stderr ? "\n--- stderr ---\n" + r.stderr : ""), "utf8");
  let j: any = null;
  try {
    const s = raw.indexOf("{"), e = raw.lastIndexOf("}");
    if (s >= 0 && e > s) j = JSON.parse(raw.slice(s, e + 1));
  } catch { /* parse below */ }
  const ok = r.status === 0 && j !== null && j.success === true && Number(j.numFailedTests ?? 0) === 0;
  suites[name] = { ok, exit: r.status ?? -1, total: j?.numTotalTests ?? 0, passed: j?.numPassedTests ?? 0, failed: j?.numFailedTests ?? -1, skipped: j?.numPendingTests ?? 0, successFlag: j?.success === true };
  console.log(`[suite ${name}] ok=${ok} exit=${r.status} passed=${suites[name].passed} failed=${suites[name].failed} skipped=${suites[name].skipped}`);
}

runVitest("G03-merge", ["packages/intake/tests/merge.permutations.test.ts", "packages/intake/tests/merge.test.ts", "packages/intake/tests/merge.isolation.test.ts"]);
runVitest("G04-contracts-impact", ["packages/contracts/tests/i02-compile-contract.test.ts", "packages/planning/tests/i03-impact-contract.test.ts"]);
runVitest("G05-quality", ["packages/testgen/tests/s02-semantic-contract.test.ts", "packages/checkrunner/tests/candidate.test.ts", "packages/checkrunner/tests/f02-quality-contract.test.ts", "packages/delivery/tests/m901-contract.test.ts"]);
runVitest("G06-writer-handover", ["packages/handover/tests/f04-writer-contract.test.ts", "packages/handover/tests/handover.test.ts", "packages/ledger/tests/m705-contract.test.ts", "scripts/tests/e02-parallel-contract.test.mts", "packages/runtime/tests/runtime.test.ts"]);
runVitest("G07-daemon-effects-gateway", ["packages/runtime/tests/d02-daemon-contract.test.ts", "packages/runtime/tests/d02-runner-contract.test.ts", "scripts/tests/asefd-process-contract.test.mts", "packages/effects/tests/m801-contract.test.ts", "packages/effects/tests/effects-unit.test.ts", "packages/gateway/tests/gateway.test.ts"]);
runVitest("G08-control-cap", ["packages/gateway/tests/u01-console-contract.test.ts", "packages/policy/tests/f03-policy-contract.test.ts", "packages/checkrunner/tests/i04-pipeline-contract.test.ts", "packages/release/tests/release.test.ts", "packages/policy/tests/signing-engine-contract.test.ts", "packages/policy/tests/signing-option-parity-contract.test.ts"]);
runVitest("full-vitest", [], 300000);

// 评审门 23/23
const rev = run(process.execPath, ["--import", "tsx", "--test", "scripts/review/asef-review.test.mjs"], { timeoutMs: 120000 });
writeFileSync(join(LOGS, "review-gate.txt"), rev.stdout + rev.stderr, "utf8");
const revPass = [...(rev.stdout + rev.stderr).matchAll(/(?:^|\r?\n)\s*[#ℹ]\s*pass\s+(\d+)/g)].map((m) => Number(m[1])).pop() ?? 0;
const revFail = [...(rev.stdout + rev.stderr).matchAll(/(?:^|\r?\n)\s*[#ℹ]\s*fail\s+(\d+)/g)].map((m) => Number(m[1])).pop() ?? -1;
const reviewGate = { ok: rev.status === 0 && revPass === 23 && revFail === 0, exit: rev.status, pass: revPass, fail: revFail };
console.log("review gate:", JSON.stringify(reviewGate));

// ── G03 函数级直测：24/720 排列＋六源 1 提案 6 类引用 2 AC 素材＋撤源不冒充六源＋真实单来源独立成案 ──
const HEX = (c: string) => `sha256:${c.repeat(64)}`;
const sig = (p: Record<string, unknown>) => ({
  schema_version: "asef.signal/v2", signal_id: "sig-x", project_id: "g03-proj", source: "IM",
  source_instance: "inst", source_object_id: "obj", source_revision: "1", delivery_id: "dev-x",
  operation: "UPSERT", occurred_at: "2026-12-13T08:01:00Z", received_at: "2026-12-13T08:01:02Z",
  actor_ref: "u19", classification: "internal", content_hash: HEX("0"), links: ["github:repo42#217"], ...p,
});
const im = sig({ signal_id: "sig-im", source: "IM", source_object_id: "channel42/thread6/msg17", source_revision: "2", delivery_id: "dev-im", excerpt: "手机 375px 点击登录没反应", locator: "msg17#lines=1-2" });
const minutes = sig({ signal_id: "sig-min", source: "MINUTES", source_object_id: "minutes09", source_revision: "3", delivery_id: "dev-min", excerpt: "单击只发一次请求，3 秒内成功", document: { status: "APPROVED", title: "纪要 09" }, topicTag: "submit-behavior", directive: "single-submit" });
const logS = sig({ signal_id: "sig-log", source: "LOG", source_object_id: "log-window-20", source_revision: "1", delivery_id: "dev-log", logWindow: { fingerprint: "fp-timeout", count: 18, windowStart: "2026-12-13T00:00:00Z", windowEnd: "2026-12-13T01:00:00Z" } });
const bug = sig({ signal_id: "sig-bug", source: "BUG", source_object_id: "issue-217", source_revision: "5", delivery_id: "dev-bug", bugRef: { bugId: "217", currentState: "open" } });
const prd = sig({ signal_id: "sig-prd", source: "REQUIREMENT_DOC", source_object_id: "prd-login", source_revision: "3", delivery_id: "dev-prd", document: { clauseId: "REQ-217-A", excerpt: "375px 下点击登录一次，只发送一次请求，3 秒内进入成功页", status: "APPROVED", locator: "§4.2" }, topicTag: "submit-behavior", directive: "single-submit" });
const proto = sig({ signal_id: "sig-proto", source: "REFERENCE_PROTOTYPE", source_object_id: "ref-portal", source_revision: "snap-2", delivery_id: "dev-proto", prototype: { system: "参考系统 A", observed: "提交中显示等待状态", urlSanitized: "https://example.invalid/mobile/login", disposition: "REFERENCE_ONLY", snapshotSha256: HEX("b") } });

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const out: T[][] = [];
  items.forEach((h, i) => { for (const p of permutations([...items.slice(0, i), ...items.slice(i + 1)])) out.push([h, ...p]); });
  return out;
}
const four = [im, minutes, logS, bug];
const six = [im, minutes, logS, bug, prd, proto];
const p24 = permutations(four);
const p720 = permutations(six);
const out24 = new Set(p24.map((order) => JSON.stringify(mergeSignals(order))));
const out720 = new Set(p720.map((order) => JSON.stringify(mergeSignals(order))));
const sixMerged = mergeSignals(six)[0]!;
const sixSourcesInRefs = new Set(sixMerged.sourceRefs.map((r) => r.source));
const acMaterialCount = sixMerged.requirementClauses.length + sixMerged.decisionClauses.length;

const dropTests = six.map((dropped) => {
  const sub = six.filter((s) => s.signal_id !== dropped.signal_id);
  const m = mergeSignals(sub)[0]!;
  const kinds = new Set(m.sourceRefs.map((r) => r.source));
  return { droppedSource: dropped.source, resultingSourceKinds: kinds.size, doesNotPretendSixSources: kinds.size < 6 && !kinds.has(dropped.source as string) || (dropped.source === "MINUTES" && kinds.size === 5 && !kinds.has("MINUTES")) || !kinds.has(dropped.source as string) };
});

const realSingleEnv = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/B-run/listener-first-envelope.json"), "utf8"));
const singleRealMerged = mergeSignals([realSingleEnv]);

const g03Direct: Record<string, any> = {
  perm24Count: p24.length, distinctOutputs24: out24.size,
  perm720Count: p720.length, distinctOutputs720: out720.size,
  sixProposalCount: mergeSignals(six).length, sixSourceRefsCount: sixMerged.sourceRefs.length, sixDistinctSourceKinds: sixSourcesInRefs.size,
  requirementClausesCount: sixMerged.requirementClauses.length, decisionClausesCount: sixMerged.decisionClauses.length, businessAcMaterialCount: acMaterialCount,
  dropSourceTests: dropTests,
  realSingleSourceProposalCount: singleRealMerged.length, realSingleProjectId: singleRealMerged[0]?.projectId,
};
g03Direct.ok = p24.length === 24 && out24.size === 1 && p720.length === 720 && out720.size === 1
  && g03Direct.sixProposalCount === 1 && sixSourcesInRefs.size === 6 && acMaterialCount >= 2
  && dropTests.every((d) => d.doesNotPretendSixSources && d.resultingSourceKinds === 5)
  && singleRealMerged.length === 1;
console.log("G03 direct:", JSON.stringify(g03Direct));

// ── G04 函数级：旧两例迁移 2/2 正式校验 + A1/A2/B 三次交付追溯率 + 旧许可生效 0 ──
const FIX_DIR = join(ROOT, "reports/M8/M8-06/evidence");
const SHA40 = "10bb2cf31c92b3002dbe85895f84346419ddae06";
const legacyMigrate = (file: string, taskId: string, writeDir: string, objective: string, proposalRef: string) => {
  const f = JSON.parse(readFileSync(join(FIX_DIR, file), "utf8"));
  const checks: Record<string, string[]> = {};
  for (const ac of f.acceptance_criteria) checks[ac.ac_id] = ["check-" + ac.ac_id];
  const m = migrateLegacyFreeze({
    frozen: f, task_id: taskId, project_id: "repair-demo", proposal_ref: proposalRef, owner_ref: "t3:owner",
    objective, repository: { id: "local:repair-demo", base_ref: "main", base_sha: SHA40 },
    scope: { read_paths: [writeDir + "/**"], write_paths: [writeDir + "/**"], network: "none", tools: ["edit"], data_class: "internal" },
    delivery: { target: "EXPORT_ONLY", gateway_actions: ["export"] },
    checksByAcId: checks,
  } as any);
  const ok = m.ok && validateTaskContract(m.contract).ok && verifyContractHash(m.contract);
  return { ok, contractHash: m.ok ? m.contract.contract_hash : null };
};
const legacyA = legacyMigrate("frozen-caseA-login.json", "task-legacy-A", "web", "375px 单击登录恰好一次请求且 3 秒内成功页，过期账号明确提示", "caseA@1");
const legacyB = legacyMigrate("frozen-caseB-resetpwd.json", "task-legacy-B", "src", "重置密码链接 15 分钟内有效且只能兑换一次", "caseB@1");

function checkSpecTraceability(name: string, dir: string, evidenceFiles: string[]) {
  const readArr = (f: string) => {
    const j = JSON.parse(readFileSync(join(dir, f), "utf8"));
    return Array.isArray(j) ? j : (j.acs ?? j.items ?? j.trace ?? []);
  };
  const acs = readArr("acceptance.json") as Array<Record<string, any>>;
  const trace = readArr("trace.json") as Array<Record<string, any>>;
  const tByAc = new Map(trace.map((t) => [String(t.ac_id ?? t.acId), t]));
  const evOk = evidenceFiles.every((f) => existsSync(f) && readFileSync(f, "utf8").length > 50);
  const rows = acs.map((a) => {
    const acId = String(a.id ?? a.ac_id);
    const t = tByAc.get(acId) as Record<string, any> | undefined;
    const hasSource = Boolean(t && Array.isArray(t.source_refs) && t.source_refs.length > 0);
    const hasTask = Boolean(t && Array.isArray(t.work_items) && t.work_items.length > 0);
    const hasJudge = Boolean((t && t.judge) || a.judge);
    const hasEvidence = evOk && Boolean((t && Array.isArray(t.checks) && t.checks.length > 0) || a.checks);
    return { acId, hasSource, hasTask, hasJudge, hasEvidence, full: hasSource && hasTask && hasJudge && hasEvidence };
  });
  return {
    name, totalMandatoryAcs: acs.length, nonEmpty: acs.length > 0,
    fullyTraceableCount: rows.filter((r) => r.full).length,
    traceabilityPercent: acs.length ? (rows.filter((r) => r.full).length / acs.length) * 100 : 0,
    evidenceFilesPresent: evOk, rows,
  };
}
const a2Meta = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/A2-run/a2-meta.json"), "utf8"));
const a1Dir = join(ROOT, "reports/Swarm/A1-formal/spec-package/r1");
const a2Dir = String(a2Meta.specDir);
const bDir = "D:/ASEF-T3/specs/b-ticket-mvp";
const traceA1 = checkSpecTraceability("A1", a1Dir, [join(ROOT, "reports/Swarm/A1-formal/logs/verify-1.tap.txt"), join(ROOT, "reports/Swarm/A1-formal/logs/export-readback.tap.txt")]);
const traceA2 = checkSpecTraceability("A2", a2Dir, [join(ROOT, "reports/Swarm/A2-run/logs/export-readback-a2.tap.txt")]);
const traceB = checkSpecTraceability("B", bDir, [join(ROOT, "reports/Swarm/B-run/logs/continuation-npm-test.log.txt"), join(ROOT, "reports/Swarm/B-run/logs/continuation-e2e.log.txt")]);

const a2Impact = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/A2-run/impact-and-blocking-evidence.json"), "utf8"));
const oldGrantEffectiveCount = (a2Impact.midFlightChangeAndBlocking?.postChangeOldWriteBlocked === true ? 0 : 1);

const g04Direct: Record<string, any> = {
  legacyA, legacyB, legacyTwoOfTwo: legacyA.ok && legacyB.ok,
  traceA1, traceA2, traceB,
  allThree100Percent: traceA1.traceabilityPercent === 100 && traceA2.traceabilityPercent === 100 && traceB.traceabilityPercent === 100,
  affectedOldGrantEffectiveCount: oldGrantEffectiveCount,
};
g04Direct.ok = legacyA.ok && legacyB.ok && g04Direct.allThree100Percent && oldGrantEffectiveCount === 0 && (suites["G04-contracts-impact"]?.ok === true);
console.log("G04 summary:", JSON.stringify({ legacyTwoOfTwo: g04Direct.legacyTwoOfTwo, pcts: [traceA1.traceabilityPercent, traceA2.traceabilityPercent, traceB.traceabilityPercent], oldGrantEffectiveCount: oldGrantEffectiveCount, suiteOk: (suites["G04-contracts-impact"]?.ok === true) }));

// ── G05 函数级：7 类拒绝 + 当场重跑 6 个退化 + 待签只可显示技术候选 ──
const contractA1 = { contract_id: "task-A1", contract_digest: "sha256:" + "b".repeat(64), acceptance_criteria: [{ id: "AC-A1", given: "375px 视口", when: "单击登录一次", then: "仅一次请求且在 3 秒内进入成功页" }] };
const suite = buildSemanticSuite(contractA1);
const drvRun = await runSemanticDriver(suite, (step) => {
  const { action, params } = step;
  if (action === "LOGIN_TAP") return { requests: 1 };
  if (action === "LOGIN_CLOCK_CHECK") return { accepted: Number(params.advanceMs) <= Number(params.deadlineMs) };
  if (action === "LOGIN_EXPIRED_ACCOUNT") return { staysOnLogin: true, clearMessage: true };
  return {};
});
const baseJudge = (over: Record<string, unknown>) => judgeSuite({
  suite, expectedProtectedDigest: suite.protectedDigest, subjectSha: "a".repeat(40),
  executedCount: drvRun.observations.length, observations: drvRun.observations, casesObserved: drvRun.casesObserved, ...over,
} as never);

const judgeRejectChecks = {
  missingSha: !baseJudge({ subjectSha: undefined }).accepted,
  missingExecutedCount: !baseJudge({ executedCount: undefined }).accepted,
  emptyRequiredList: !baseJudge({ suite: { ...suite, requiredCaseIds: [] } }).accepted,
  emptyCases: !baseJudge({ casesObserved: [] }).accepted && !baseJudge({ suite: { ...suite, cases: [] } }).accepted,
  tamperedProtectedSelfHash: !baseJudge({ casesObserved: drvRun.casesObserved.map((c, i) => i === 0 ? { ...c, expect: { ...c.expect, requests: 99 } } : c) }).accepted,
  zeroRequests: !baseJudge({ observations: drvRun.observations.map((o, i) => i === 0 ? { ...o, requests: 0 } : o) }).accepted,
};
const candRejectChecks = {
  strictMissingSha: !determineCandidate({ results: [{ checkId: "c1", status: "PASS", exitCode: 0, durationMs: 1, startedUtc: "t", endedUtc: "t", outputHash: "h", testCounts: { executed: 1, passed: 1 } }] as never, requiredChecks: ["c1"], strict: true }).candidate,
  strictMissingCounts: !determineCandidate({ results: [{ checkId: "c1", status: "PASS", exitCode: 0, durationMs: 1, startedUtc: "t", endedUtc: "t", outputHash: "h", subjectSha: "s" }] as never, requiredChecks: ["c1"], subjectSha: "s", strict: true }).candidate,
  emptyRequiredChecks: !determineCandidate({ results: [], requiredChecks: [], subjectSha: "s", strict: true }).candidate,
  zeroExecutedCases: !determineCandidate({ results: [{ checkId: "c1", status: "PASS", exitCode: 0, durationMs: 1, startedUtc: "t", endedUtc: "t", outputHash: "h", subjectSha: "s", testCounts: { executed: 0, passed: 0 } }] as never, requiredChecks: ["c1"], subjectSha: "s", strict: true }).candidate,
};

// 第 7 类「缺必签人」：真实 createMultiChannelSigner 无合法必签人/非法角色投票 → 保持 PENDING 且 executionHold=true、finalChoice=null
const mkFakeCh = (id: string, role: "bot-ingress" | "control-harness") => ({
  channelId: id, adapterKey: id, role,
  present: async (req: { options: string[] }) => ({ channelId: id, role, externalRef: id + "-ref", presentedAtUtc: "t", presentedOptions: req.options }),
  pollAnswer: async () => null,
  converge: async () => ({ ok: true }),
});
const signCoord = createMultiChannelSigner({
  store: createMemoryStateStore(),
  authorizer: { canSign: (a) => a === "user:operator", canArbitrate: (a) => a === "user:operator" },
  strictOptionParity: true,
});
await signCoord.open({ decisionId: "g05-signer-gate", kind: "H3", title: "G05", body: "缺必签人验证", options: ["approve", "reject"], bindingDigest: "sha256:x" }, [mkFakeCh("bot", "bot-ingress") as never, mkFakeCh("host", "control-harness") as never]);
const beforeInvalidVote = signCoord.get()!;
signCoord.submitVote({ channelId: "host", choice: "approve", actorRef: "not-the-signer", answeredAtUtc: "t", rawReceiptRef: "unauth-1" });
const afterInvalidVote = signCoord.get()!;
const missingSignerRejected = beforeInvalidVote.status === "PENDING" && beforeInvalidVote.executionHold === true && beforeInvalidVote.finalChoice === null
  && afterInvalidVote.status === "PENDING" && afterInvalidVote.executionHold === true && afterInvalidVote.finalChoice === null
  && afterInvalidVote.votes.some((v) => v.classification === "REJECTED_ROLE");

const g05SevenRejections = {
  "1_missingSha": judgeRejectChecks.missingSha && candRejectChecks.strictMissingSha,
  "2_missingExecutedCount": judgeRejectChecks.missingExecutedCount && candRejectChecks.strictMissingCounts,
  "3_emptyRequiredList": judgeRejectChecks.emptyRequiredList && candRejectChecks.emptyRequiredChecks,
  "4_emptyCases": judgeRejectChecks.emptyCases && candRejectChecks.zeroExecutedCases,
  "5_zeroRequests": judgeRejectChecks.zeroRequests,
  "6_clearedOrTamperedProtectedTest": judgeRejectChecks.tamperedProtectedSelfHash,
  "7_missingRequiredSignatory": missingSignerRejected,
};
const allSevenRejected = Object.values(g05SevenRejections).every(Boolean);
const pendingOnlyCandidateBeforeHumanSign = beforeInvalidVote.status === "PENDING" && beforeInvalidVote.finalChoice === null && beforeInvalidVote.executionHold === true;

// 当场重跑 6 个退化
function freshCloneOfDrill() {
  const d = mkdtempSync(path.join(os.tmpdir(), "g05-mut-"));
  run("git", ["clone", "--quiet", "D:/ASEF-drill/repair-demo", d]);
  return d;
}
function runProtected(dir: string, testRel: string) {
  const r = run(process.execPath, ["--test", "--test-reporter=tap", testRel], { cwd: dir, timeoutMs: 60000 });
  return { exit: r.status ?? -1, text: r.stdout + r.stderr };
}

const sixMutants: Record<string, { baselineExit: number; mutantExit: number; caught: boolean }> = {};
// A1 基线与 2 退化
const a1Patch = join(ROOT, "reports/Swarm/A1-formal/delivery/repair-demo-a1.patch");
const a1ProtSrc = readdirSync(join(ROOT, "reports/Swarm/A1-formal/protected-tests")).find((f) => f.endsWith(".js"))!;
for (const [name, mut] of [
  ["A1-m1-double-request", (t: string) => t.replace(/btn\.addEventListener\(\s*["']click["']\s*,\s*submitLogin\s*\);/, (m) => m + "\n  btn.addEventListener('click', submitLogin);")],
  ["A1-m2-lost-expired-message", (t: string) => t.replace(/[\w$]+\.message\b/g, '"操作失败"')],
] as const) {
  const bd = freshCloneOfDrill();
  run("git", ["apply", "--whitespace=nowarn", a1Patch], { cwd: bd });
  mkdirSync(join(bd, "test"), { recursive: true });
  cpSync(join(ROOT, "reports/Swarm/A1-formal/protected-tests", a1ProtSrc), join(bd, "test", a1ProtSrc));
  const bRun = runProtected(bd, "test/" + a1ProtSrc);
  const appFp = join(bd, "web/app.js");
  const orig = readFileSync(appFp, "utf8");
  const mod = mut(orig);
  writeFileSync(appFp, mod, "utf8");
  const mRun = runProtected(bd, "test/" + a1ProtSrc);
  sixMutants[name] = { baselineExit: bRun.exit, mutantExit: mRun.exit, caught: mod !== orig && mRun.exit !== 0 };
  writeFileSync(join(LOGS, `mutant-${name}.tap.txt`), mRun.text, "utf8");
  rmSync(bd, { recursive: true, force: true });
}

// A2 基线与 2 退化
const a2Patch = join(ROOT, "reports/Swarm/A2-run/delivery/repair-demo-a2.patch");
for (const [name, mut] of [
  ["A2-m1-old-15min-ttl", (t: string) => t.replace(/const\s+RESET_TOKEN_TTL_MS\s*=\s*[^;]+;/, "const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;")],
  ["A2-m2-repeat-redeem", (t: string) => t.replace(/(\w+\.used)\s*=\s*true\s*;?/g, "void $1;")],
] as const) {
  const bd = freshCloneOfDrill();
  run("git", ["apply", "--whitespace=nowarn", a2Patch], { cwd: bd });
  cpSync(join(ROOT, "reports/Swarm/A2-run/protected-tests/reset-a2-protected.test.js"), join(bd, "test/reset-a2-protected.test.js"));
  const bRun = runProtected(bd, "test/reset-a2-protected.test.js");
  const srvFp = join(bd, "src/server.js");
  const orig = readFileSync(srvFp, "utf8");
  const mod = mut(orig);
  writeFileSync(srvFp, mod, "utf8");
  const mRun = runProtected(bd, "test/reset-a2-protected.test.js");
  sixMutants[name] = { baselineExit: bRun.exit, mutantExit: mRun.exit, caught: mod !== orig && mRun.exit !== 0 };
  writeFileSync(join(LOGS, `mutant-${name}.tap.txt`), mRun.text, "utf8");
  rmSync(bd, { recursive: true, force: true });
}

// B 基线与 2 退化
const bDeliverRepo = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/B-run/b-execution-summary.json"), "utf8")).deliverRepo;
for (const [name, kind] of [["B-m1-no-concurrency-guard", "concurrency"], ["B-m2-memory-store", "memory"]] as const) {
  const bd = mkdtempSync(path.join(os.tmpdir(), "g05-bmut-"));
  run("git", ["clone", "--quiet", bDeliverRepo, bd]);
  const bRun = runProtected(bd, "test/b-protected.test.js");
  const srvFp = join(bd, "src/server.js");
  const orig = readFileSync(srvFp, "utf8");
  let mod = orig;
  if (kind === "concurrency") {
    mod = orig.replace("UPDATE tickets SET assignee = ?, status = '处理中' WHERE id = ? AND status = '待处理' AND assignee IS NULL", "UPDATE tickets SET assignee = ?, status = '处理中' WHERE id = ?");
  } else {
    mod = orig.replace("new DatabaseSync(dbPath)", 'new DatabaseSync(":memory:")');
  }
  writeFileSync(srvFp, mod, "utf8");
  const mRun = runProtected(bd, "test/b-protected.test.js");
  sixMutants[name] = { baselineExit: bRun.exit, mutantExit: mRun.exit, caught: mod !== orig && mRun.exit !== 0 };
  writeFileSync(join(LOGS, `mutant-${name}.tap.txt`), mRun.text, "utf8");
  rmSync(bd, { recursive: true, force: true });
}
const perScenarioMutants: Record<string, boolean> = {
  A1: (sixMutants["A1-m1-double-request"]?.caught === true) && (sixMutants["A1-m2-lost-expired-message"]?.caught === true),
  A2: (sixMutants["A2-m1-old-15min-ttl"]?.caught === true) && (sixMutants["A2-m2-repeat-redeem"]?.caught === true),
  B: (sixMutants["B-m1-no-concurrency-guard"]?.caught === true) && (sixMutants["B-m2-memory-store"]?.caught === true),
};
const caughtTotal = Object.values(sixMutants).filter((m) => m.caught).length;

const g05 = {
  sevenRejections: g05SevenRejections, allSevenRejected, pendingOnlyCandidateBeforeHumanSign,
  freshReRunSixMutants: sixMutants, perScenarioAtLeastTwoCaught: perScenarioMutants, totalMutantsCaughtFresh: caughtTotal,
  suiteOk: (suites["G05-quality"]?.ok === true),
  ok: allSevenRejected && pendingOnlyCandidateBeforeHumanSign && Object.values(perScenarioMutants).every(Boolean) && caughtTotal >= 6 && (suites["G05-quality"]?.ok === true),
};
console.log("G05 ok=", g05.ok, "sixMutants=", JSON.stringify(sixMutants));

// ── G06 直接证据核对 ──
const a2Handover = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/A2-handover/evidence.json"), "utf8"));
const bSum = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/B-run/b-execution-summary.json"), "utf8"));
const g06: Record<string, any> = {
  suiteOk: (suites["G06-writer-handover"]?.ok === true),
  unauthorizedWritesBlockedBySuite: (suites["G06-writer-handover"]?.ok === true),
  singleWriterPerTaskVerifiedBySuiteAndEvidence: a2Handover.allPass === true && a2Handover.handoffAB_KimiToOpenCode?.oldPackageWriteAuthorityAfterHandoff === false && a2Handover.handoffAB_KimiToOpenCode?.oldWriterToolgateEditBlocked === true,
  bOverlapMs: bSum.parallelProof.overlapMs, bMaxConcurrent: bSum.parallelProof.maxConcurrentActive, bIntegratorCount: bSum.parallelProof.integratorCount,
  bTwoTaskOverlapWithSingleIntegrator: bSum.parallelProof.overlapMs > 0 && bSum.parallelProof.maxConcurrentActive === 2 && bSum.parallelProof.integratorCount === 1,
  bidirectionalHandoverEvidence: a2Handover.allPass === true && a2Handover.handoffAB_KimiToOpenCode?.bWithoutHumanRestatementOk === true && a2Handover.handoffBA_OpenCodeToKimi?.aWithoutHumanRestatementOk === true,
};
g06.ok = g06.suiteOk && g06.singleWriterPerTaskVerifiedBySuiteAndEvidence && g06.bTwoTaskOverlapWithSingleIntegrator && g06.bidirectionalHandoverEvidence;

// ── G08 直接核对（超预算由 G08 suite 的 i04 pipeline / policy 覆盖；未知无新写入由 release/gateway 覆盖；EXPORT_ONLY 远端写 0 由 f03 与三次交付记录）──
const a1Acc = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/A1-formal/acceptance-record.json"), "utf8"));
const a2Acc = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/A2-run/acceptance-record.json"), "utf8"));
const bAcc = JSON.parse(existsSync(join(ROOT, "reports/Swarm/B-run/acceptance-record.json")) ? readFileSync(join(ROOT, "reports/Swarm/B-run/acceptance-record.json"), "utf8") : "{}");
const a1Remote0 = a1Acc.scopeBoundary?.remotePushOrMergeOrDeploy === 0;
const a2Remote0 = a2Acc.scopeBoundary?.noPushNoMergeNoDeploy === true;
const bRemote0 = bSum.boundaries?.remoteBusinessPush === 0 && bSum.boundaries?.mergeToRemote === 0 && bSum.boundaries?.deploy === 0;
const g08 = {
  suiteOk: (suites["G08-control-cap"]?.ok === true),
  exportModeRemoteWriteMergeDeployZero: a1Remote0 && a2Remote0 && bRemote0 && (suites["G08-control-cap"]?.ok === true),
  details: { a1Remote0, a2Remote0, bRemote0 },
  ok: (suites["G08-control-cap"]?.ok === true) && a1Remote0 && a2Remote0 && bRemote0,
};

const out = {
  at: new Date().toISOString(),
  suites,
  fullVitest: suites["full-vitest"],
  reviewGate,
  g03: g03Direct,
  g04: g04Direct,
  g05,
  g06,
  g08,
};
writeFileSync(join(OUT, "phase1-offline-results.json"), JSON.stringify(out, null, 2), "utf8");
console.log("PHASE 1 DONE:", JSON.stringify({ suites, reviewGate, g03Ok: g03Direct.ok, g04Ok: g04Direct.ok, g05Ok: g05.ok, g06Ok: g06.ok, g08Ok: g08.ok }, null, 2));
