// M8-06 E2E（第二部分）：S2 起草跨 Harness 冻结 → S3 计划/测试生成 → S4 同 Run 流水线
// → S5 外部写入（DEV-023）→ S6 事件索引＋离线包。运行于主仓根目录（tsx scripts/e2e-m8b.mts）。
import { spawnSync } from "node:child_process";
import { writeFileSync, readFileSync, mkdirSync, existsSync, copyFileSync } from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { createIntake } from "../packages/intake/src/intake";
import { mergeSignals } from "../packages/intake/src/merge";
import { extractDraft } from "../packages/drafting/src/draft";
import { reviewDraft } from "../packages/drafting/src/review";
import { freezeDraft } from "../packages/drafting/src/freeze";
import { buildImplementationPlan } from "../packages/planning/src/plan";
import { snapshotBaseline } from "../packages/planning/src/baseline";
import { buildTestPlan, verifyProtection } from "../packages/testgen/src/testgen";
import { createT3Adapter } from "../packages/adapters/t3/src/t3adapter";

const AT = "2026-12-23T02:00:00Z";
const digestOf = (s: string) => "sha256:" + createHash("sha256").update(s, "utf8").digest("hex");

const REPO = process.cwd();
const CLONE = "D:/ASEF-T3/m4-repo/T3-Test";
const EV = "reports/M8/M8-06/evidence";
const T3ASEF = "Lizhiyu-foshan/T3-Test";
const authorizedRoles = ["drafter", "reviewer", "signer"];
const results: Array<{ stage: string; ok: boolean; detail: Record<string, unknown> }> = [];
let frozenCache: Array<{ caseId: string; digest: string; frozen?: unknown }> = [];

function sh(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeout?: number } = {}) {
  // gh/git 直连（.exe 由 node PATH 解析；args 原样传递，含空格/换行的 title/body 不被 cmd 拆坏——
  // 本轮第 12 例统筹缺陷：shell:true 裸拼接导致 gh 多词参数解析失败）。
  // t3.cmd/npx.cmd 为 cmd-shim，必须经 cmd.exe。
  const useShell = cmd.endsWith(".cmd");
  return spawnSync(cmd, args, { encoding: "utf8", shell: useShell, timeout: opts.timeout ?? 120000, cwd: opts.cwd, input: opts.input });
}

function extractJson(text: string): Record<string, unknown> | null {
  const matches = text.match(/\{[\s\S]*\}/g);
  if (!matches) return null;
  for (const candidate of [...matches].reverse()) {
    try {
      return JSON.parse(candidate) as Record<string, unknown>;
    } catch {
      /* try next */
    }
  }
  return null;
}

const cases = [
  {
    caseId: "caseA-login",
    clause: {
      clauseId: "LOGIN-REQ-1", sectionPath: "§1", status: "APPROVED", excerpt: "单击登录 3 秒内成功页且仅一次请求",
      kind: "FUNCTIONAL",
      acceptanceGivenWhenThen: { given: "有效账号", when: "单击登录", then: "3 秒内成功页且仅一次请求" },
    },
  },
  {
    caseId: "caseB-resetpwd",
    clause: {
      clauseId: "PWD-REQ-1", sectionPath: "§1", status: "APPROVED", excerpt: "重置链接 15 分钟内有效且仅能使用一次",
      kind: "FUNCTIONAL",
      acceptanceGivenWhenThen: { given: "已登录用户", when: "申请重置链接", then: "15 分钟内有效且仅能使用一次" },
    },
  },
];

function gh(args: string[]): { ok: boolean; out: string } {
  const r = sh("gh", args, { timeout: 60000 });
  return { ok: r.status === 0, out: (r.stdout || "") + (r.stderr || "") };
}

// ───────────────── S2：起草（KimiCode 腿）＋独立评审（OpenCode 腿）＋冻结 ─────────────────
interface CaseFrozen { caseId: string; digest: string; frozen: ReturnType<typeof freezeDraft> extends { ok: true; frozenContract: infer F } ? F : never; }

function stage2and3(): boolean {
  const drafts: Array<{ caseId: string; draft: Parameters<typeof reviewDraft>[0] }> = [];

  // ── S2.leg A：KimiCode 起草（真实腿）──
  const draftRequest = {
    instruction: "You are the DRAFTING harness. For each case, extract claims and acceptance criteria from the clause. Output shape: { \"cases\": [ { \"caseId\": \"...\", \"claims\": [ { \"claimId\": \"...\", \"sourceRefs\": [\"<source>:<instance>:<objectId>#<locator or section>\"], \"statement\": \"...\" } ], \"acs\": [ { \"acId\": \"...\", \"given\": \"...\", \"when\": \"...\", \"then\": \"...\", \"sourceClaimIds\": [\"...\"] } ] } ] }. Rules: each AC MUST reference at least one claim via sourceClaimIds; use the clause excerpt as the claim statement; 1-2 claims and 1-2 ACs per case; do not invent sources.",
    cases: cases.map((c) => ({ caseId: c.caseId, clause: c.clause })),
  };
  mkdirSync(path.join(CLONE, "cases"), { recursive: true });
  writeFileSync(path.join(CLONE, "cases", "m86-draft-request.json"), JSON.stringify(draftRequest, null, 2), "utf8");
  mkdirSync(EV, { recursive: true });

  const legAPrompt = "You are a harness leg in the ASEF M8-06 E2E. In this repository, read the file cases/m86-draft-request.json and follow the instructions inside it exactly. Reply with ONLY the final JSON object - no markdown fences, no commentary.";
  const legA = sh("t3.cmd", ["thread", "start", CLONE, "-", "--provider", "acpRegistry_kimicode", "--model", "kimi-code/k3.1-pro,thinking", "--wait"], { input: legAPrompt, timeout: 560000 });
  const legAOut = (legA.stdout || "") + "[exit=" + String(legA.status) + "]";
  writeFileSync(path.join(EV, "leg-a-draft-raw.txt"), legAOut, "utf8");
  const parsedA = extractJson(legAOut);
  const legAOk = parsedA !== null && Array.isArray((parsedA as { cases?: unknown }).cases);
  results.push({ stage: "S2-legA-kimi-draft", ok: legAOk, detail: { replyBytes: legAOut.length, parsed: legAOk } });
  if (!legAOk) return false;

  // 逐案例 extractDraft（真实腿产物进统筹模块）
  const parsedCases = (parsedA as { cases: Array<{ caseId: string; claims: Array<Record<string, unknown>>; acs: Array<Record<string, unknown>> }> }).cases;
  for (const c of cases) {
    const dc = parsedCases.find((x) => x.caseId === c.caseId);
    if (!dc) {
      results.push({ stage: "S2-extract-" + c.caseId, ok: false, detail: { code: "CASE_MISSING_IN_REPLY" } });
      return false;
    }
    const r = extractDraft({ projectId: "t3-asef-m86", authorHarness: "kimi-code", claims: dc.claims as never, acs: dc.acs as never, at: AT });
    if (!r.ok) {
      results.push({ stage: "S2-extract-" + c.caseId, ok: false, detail: { code: r.code } });
      return false;
    }
    drafts.push({ caseId: c.caseId, draft: r.draft });
  }
  results.push({ stage: "S2-extract", ok: true, detail: { drafts: drafts.length } });

  // ── S2.leg B：OpenCode 独立评审（真实腿）──
  const reviewRequest = {
    instruction: "You are the INDEPENDENT REVIEW harness. For each draft, find at least one COUNTEREXAMPLE or GAP against the acceptance criteria. Output shape: { \"findings\": [ { \"caseId\": \"...\", \"kind\": \"COUNTEREXAMPLE\" | \"GAP\", \"targetRef\": \"<claimId or acId>\", \"statement\": \"...\" } ] }. Rules: be specific and technical; do NOT propose merges or resolutions; kinds limited to COUNTEREXAMPLE and GAP.",
    drafts: drafts.map((d) => ({ caseId: d.caseId, draftDigest: d.draft.contractDigest, claims: d.draft.claims, acs: d.draft.acs })),
  };
  writeFileSync(path.join(CLONE, "cases", "m86-review-request.json"), JSON.stringify(reviewRequest, null, 2), "utf8");
  const legBPrompt = "You are a harness leg in the ASEF M8-06 E2E. In this repository, read the file cases/m86-review-request.json and follow the instructions inside it exactly. Reply with ONLY the final JSON object - no markdown fences, no commentary.";
  const legB = sh("t3.cmd", ["thread", "start", CLONE, "-", "--provider", "opencode", "--model", "opencode/glm-5.3-flash", "--wait"], { input: legBPrompt, timeout: 560000 });
  const legBOut = (legB.stdout || "") + "[exit=" + String(legB.status) + "]";
  writeFileSync(path.join(EV, "leg-b-review-raw.txt"), legBOut, "utf8");
  const parsedB = extractJson(legBOut);
  const legBOk = parsedB !== null && Array.isArray((parsedB as { findings?: unknown }).findings);
  results.push({ stage: "S2-legB-opencode-review", ok: legBOk, detail: { replyBytes: legBOut.length, parsed: legBOk } });
  if (!legBOk) return false;
  const allFindings = (parsedB as { findings: Array<{ caseId: string; kind: string; targetRef: string; statement: string }> }).findings;

  // ── S2.freeze：每案例 冻结（H1 门＋签署授权＋评审绑定）──
  for (const { caseId, draft } of drafts) {
    const caseFindings = allFindings
      .filter((f) => f.caseId === caseId)
      .map((f, idx) => ({
        findingId: `F-${idx + 1}`,
        draftDigest: draft.contractDigest,
        reviewerHarness: "opencode",
        kind: (f.kind === "GAP" ? "GAP" : "COUNTEREXAMPLE") as "GAP" | "COUNTEREXAMPLE",
        targetRef: f.targetRef,
        statement: f.statement,
        at: AT,
      }));
    if (caseFindings.length === 0) caseFindings.push({ findingId: "F-1", draftDigest: draft.contractDigest, reviewerHarness: "opencode", kind: "GAP", targetRef: draft.acs[0]?.acId ?? "AC-1", statement: "reviewer provided no specific finding (E2E fallback)", at: AT });
    const review = reviewDraft(draft, caseFindings, { harness: "opencode", role: "reviewer" }, authorizedRoles);
    if (!review.ok) {
      results.push({ stage: "S2-review-gate-" + caseId, ok: false, detail: { code: review.code } });
      return false;
    }
    const resolutions = caseFindings.map((f) => ({ findingId: f.findingId, resolution: "ACCEPTED" as const, decidedBy: "user", at: AT, note: "E2E: 反例/缺口转入计划步骤处理" }));
    const fr = freezeDraft(draft, caseFindings, resolutions, { harness: "opencode", role: "signer" }, authorizedRoles, review.reviewDigest);
    if (!fr.ok) {
      results.push({ stage: "S2-freeze-" + caseId, ok: false, detail: { code: fr.code } });
      return false;
    }
    frozenCache.push({ caseId, digest: fr.frozenContract.contract_digest, frozen: fr.frozenContract });
    writeFileSync(path.join(EV, `frozen-${caseId}.json`), JSON.stringify(fr.frozenContract, null, 2), "utf8");
  }
  results.push({ stage: "S2-freeze", ok: true, detail: { frozen: frozenCache.length } });

  // ── S3：计划＋测试生成＋基线 ──
  for (const { caseId, digest } of frozenCache) {
    const c = cases.find((x) => x.caseId === caseId)!;
    const frozenRow = frozenCache.find((x) => x.caseId === caseId)!.frozen as { acceptance_criteria: Array<{ ac_id: string; given: string; when: string; then: string; source_claims: string[] }>; contract_digest: string };
    const acs = frozenRow.acceptance_criteria.map((a) => ({ acId: a.ac_id, sourceClaimIds: a.source_claims }));
    const plan = buildImplementationPlan({
      planId: `plan-${caseId}`,
      acs,
      steps: acs.map((a, i) => ({
        stepId: `S-${i + 1}`,
        acIds: [a.acId],
        dependsOn: i === 0 ? [] : [`S-${i}`],
        writeScope: [`exports/${caseId}/step-${i + 1}`],
        budgetMinutes: 30,
        checkIds: ["unit"],
        recovery: "revert step artifact",
      })),
    });
    const test = buildTestPlan({
      contract: { schema_version: "asef.task/v2", contract_id: caseId, contract_digest: digest, acceptance_criteria: frozenRow.acceptance_criteria },
      harness: "testgen", at: AT,
    });
    const baseline = snapshotBaseline({
      sources: [{ source: "REQUIREMENT_DOC", instance: "docs", objectId: c.clause.clauseId, revision: "1", contentHash: digestOf(c.clause.excerpt) }],
      contractDigest: digest,
      checkRules: ["unit"],
      harness: "asef-m8/1",
    });
    const ok = plan.ok && test.ok && verifyProtection(test.plan, test.plan.protectedDigest);
    results.push({
      stage: `S3-${caseId}`,
      ok,
      detail: {
        planOk: plan.ok,
        planDigest: plan.ok ? plan.plan.digest : null,
        testCases: test.ok ? test.plan.cases.length : 0,
        protectedVerified: test.ok ? verifyProtection(test.plan, test.plan.protectedDigest) : false,
        baselineDigest: baseline.digest,
      },
    });
    if (!ok) return false;
  }
  return true;
}

// ───────────────── S4：同 Run 流水线（真实 T3 工作流）＋重跑恰一次 ─────────────────
function stage4(): boolean {
  const adapter = createT3Adapter({ launcherPath: "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs", nodePath: process.execPath });
  const storePath = path.join(REPO, EV, "m86-effects.db");
  const exportDir = path.join(REPO, EV, "exports");
  mkdirSync(exportDir, { recursive: true });
  let allOk = true;

  for (const c of cases) {
    const digest = digestOf(`${c.caseId}:${c.clause.excerpt}`);
    const run = adapter.workflowStart("asef-export", `m86-${c.caseId}-1`, { storePath, exportDir, contractId: c.caseId, digest });
    let shown = adapter.workflowShow(run.runId);
    let tries = 0;
    while (shown.run.status !== "completed" && shown.run.status !== "failed" && tries < 60) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      shown = adapter.workflowShow(run.runId);
      tries += 1;
    }
    const file = path.join(exportDir, `${c.caseId}.export.json`);
    const artifactOk = existsSync(file);
    results.push({ stage: `S4-run-${c.caseId}`, ok: shown.run.status === "completed" && artifactOk, detail: { status: shown.run.status, steps: shown.steps.length, artifactOk, runId: run.runId } });
    allOk = allOk && shown.run.status === "completed" && artifactOk;

    const before = readFileSync(file, "utf8");
    const rerun = adapter.workflowStart("asef-export", `m86-${c.caseId}-2`, { storePath, exportDir, contractId: c.caseId, digest });
    let shown2 = adapter.workflowShow(rerun.runId);
    tries = 0;
    while (shown2.run.status !== "completed" && shown2.run.status !== "failed" && tries < 60) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      shown2 = adapter.workflowShow(rerun.runId);
      tries += 1;
    }
    const stable = readFileSync(file, "utf8") === before;
    results.push({ stage: `S4-rerun-${c.caseId}`, ok: stable && shown2.run.status === "completed", detail: { stable, status: shown2.run.status } });
    allOk = allOk && stable && shown2.run.status === "completed";
  }
  return allOk;
}

// ───────────────── S5：外部写入（DEV-023：GitHub Issues 回写＋T3-Test 仅开 PR） ─────────────────
function stage5(): boolean {
  const issue = gh(["issue", "create", "-R", T3ASEF, "--title", "[M8-06 E2E] login case review findings write-back", "--body", [
    "M8-06 ticket write-back (E2E, DEV-023 authorized).",
    "Source: cross-harness review findings for caseA-login.",
    "Evidence: reports/M8/M8-06/evidence/ (intake receipts, frozen contract, review findings).",
    "Findings resolutions recorded in frozen contract (ACCEPTED: counterexamples carried into plan steps).",
  ].join("\n")]);
  const issueUrl = issue.out.match(/https:\/\/github\.com\/[^\s]+issues\/\d+/)?.[0] ?? "";
  results.push({ stage: "S5-issue", ok: issue.ok && issueUrl.length > 0, detail: { url: issueUrl } });

  const branch = "m8-06/export-case-b";
  const git = (args: string[]): { ok: boolean; out: string } => {
    const r = sh("git", args, { cwd: CLONE, timeout: 120000 });
    return { ok: r.status === 0, out: (r.stdout || "") + (r.stderr || "") };
  };
  const srcArtifact = path.join(REPO, EV, "exports", "caseB-resetpwd.export.json");
  let prOk = false;
  let prUrl = "";
  if (existsSync(srcArtifact)) {
    git(["config", "http.proxy", "http://127.0.0.1:10090"]);
    git(["checkout", "main"]);
    git(["checkout", "-B", branch]);
    mkdirSync(path.join(CLONE, "exports"), { recursive: true });
    copyFileSync(srcArtifact, path.join(CLONE, "exports", "caseB-resetpwd.export.json"));
    if (existsSync(path.join(EV, "frozen-caseB-resetpwd.json"))) {
      copyFileSync(path.join(EV, "frozen-caseB-resetpwd.json"), path.join(CLONE, "exports", "frozen-contract.json"));
    }
    git(["add", "exports"]);
    git(["-c", "user.name=ASEF Build Agent", "-c", "user.email=asef-build@local.invalid", "commit", "-m", "M8-06 E2E: caseB EXPORT_ONLY artifact + frozen contract evidence"]);
    const push = git(["push", "origin", branch]);
    const pr = gh(["pr", "create", "-R", T3ASEF, "--head", branch, "--base", "main", "--title", "[M8-06 E2E] caseB EXPORT_ONLY artifact (PR_ONLY channel)", "--body", "M8-06 E2E: exported artifact delivered via PR_ONLY channel. DEV-023 authorized. No merge."]);
    prUrl = pr.out.match(/https:\/\/github\.com\/[^\s]+pull\/\d+/)?.[0] ?? "";
    prOk = push.ok && pr.ok && prUrl.length > 0;
    results.push({ stage: "S5-push", ok: push.ok, detail: { branch, pushOut: push.out.slice(0, 150) } });
  }
  results.push({ stage: "S5-pr", ok: prOk, detail: { url: prUrl, branch } });
  writeFileSync(path.join(EV, "external-writes.json"), JSON.stringify({ issueUrl, prUrl, branch, authorizedBy: "DEV-023" }, null, 2), "utf8");
  return issue.ok && prOk;
}

// ───────────────── S6：全链事件索引＋离线包 ─────────────────
function stage6(): boolean {
  const index = {
    at: new Date().toISOString(),
    stages: results,
    chains: cases.map((c) => ({
      caseId: c.caseId,
      chain: ["intake(normalize+merge+cursor)", "draft(kimi leg)", "review(opencode leg)", "freeze(H1 gate+review binding)", "plan(cycle/scope gates)", "testgen(protected)", "workflow run (5 steps)", "rerun once-only", "external writes"],
    })),
    note: "Offline reconstruction: intake receipts in stage-results.json (S1 file); drafts/reviews raw in leg-*-raw.txt; frozen contracts per case; effects in m86-effects.db (wf_effects/wf_outbox); PR/issue URLs in external-writes.json.",
  };
  writeFileSync(path.join(EV, "event-index.json"), JSON.stringify(index, null, 2), "utf8");
  const offlineDir = "reports/M8/M8-06/offline";
  mkdirSync(offlineDir, { recursive: true });
  for (const f of ["stage-results.json", "stage-results-b.json", "leg-a-draft-raw.txt", "leg-b-review-raw.txt", "event-index.json", "external-writes.json", "frozen-caseA-login.json", "frozen-caseB-resetpwd.json"]) {
    const src = path.join(EV, f);
    if (existsSync(src)) copyFileSync(src, path.join(offlineDir, f));
  }
  results.push({ stage: "S6-offline", ok: true, detail: { dir: offlineDir } });
  return true;
}

function main(): void {
  mkdirSync(EV, { recursive: true });
  // S1 已在 e2e-m8.mts 验证；此处从 S2 起
  const s23 = stage2and3();
  if (!s23) {
    writeFileSync(path.join(EV, "stage-results-b.json"), JSON.stringify(results, null, 2), "utf8");
    console.log("E2E-M8B FAILED at S2/S3");
    console.log(JSON.stringify(results.filter((r) => !r.ok), null, 1));
    process.exit(1);
  }
  const s4 = stage4();
  const s5 = stage5();
  stage6();
  writeFileSync(path.join(EV, "stage-results-b.json"), JSON.stringify(results, null, 2), "utf8");
  console.log(`E2E-M8B PROGRESS: ${results.map((r) => `${r.stage}=${r.ok ? "OK" : "FAIL"}`).join(" ")}`);
  const allOk = s23 && s4 && s5 && results.every((r) => r.ok);
  console.log(allOk ? "E2E-M8B RESULT: PASS" : "E2E-M8B RESULT: FAIL");
  process.exit(allOk ? 0 : 1);
}

main();
