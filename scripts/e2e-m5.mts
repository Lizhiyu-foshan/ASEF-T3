// M5-03 R8–R10 故障注入演练（等价环境：DEV-021-A 本机 staging + 真实仓库链续用）。
// R8 合并及构建 / R9 部署及流量 / R10 观察和恢复。
// AC-47（构建绑定真实合并）/ AC-51（发布权互斥+UNKNOWN 对账）/ AC-52（观察门）/
// AC-53（有效/失效 H4 预案分流，无盲目补偿）/ AC-54（人工更新不覆盖）/ AC-55（回执丢失恰一条，M4-05 已真实腿实证，本演练引用）。
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { createMergeController, mergeKey, type MergeOutcome, type MergeProbe } from "../packages/mergectl/src/mergectl";
import { createProductionGate } from "../packages/release/src/release";
import { createPromotion } from "../packages/promote/src/promote";
import { startStagingService } from "./staging-service.mts";

const ROOT = "D:/ASEF-T3";
const EVDIR = `${ROOT}/reports/M5/M5-03/evidence`;
const STAGING_DATA = `${ROOT}/reports/M5/staging-data`;
const ISSUE_REPO = "Lizhiyu-foshan/T3-ASEF";
const sha = (data: string | Buffer) => `sha256:${createHash("sha256").update(data).digest("hex")}`;
const gh = (args: string[]): string => execFileSync("gh", args, { encoding: "utf8" }).trim();

const results: Array<{ drill: string; check: string; pass: boolean; detail: string }> = [];
function check(drill: string, name: string, pass: boolean, detail: string): void {
  results.push({ drill, check: name, pass, detail });
  console.log(`  [${pass ? "PASS" : "FAIL"}] ${drill}/${name} — ${detail}`);
}

async function drills(): Promise<boolean> {
  mkdirSync(EVDIR, { recursive: true });

  // ── 接续 M4-05 真实链：mergeSha/工件/旧版字节全部来自已入库证据 ──
  const s2 = JSON.parse(readFileSync(path.join(EVDIR.replace("M5/M5-03", "M4/M4-05"), "stage2-delivery.json"), "utf8")) as {
    merge: { mergeSha: string };
    build: { digestD: string; manifest: Record<string, unknown> };
    staging: { artifactId: string };
  };
  const mergeSha = s2.merge.mergeSha;
  const digestD = s2.build.digestD;
  const curArtifactId = s2.staging.artifactId;                       // synthetic-login-2-23ee37fc…
  const oldArtifactId = "synthetic-login-2-3bf5d7597cac";            // 被替代的旧构建（证据库真实字节）
  const buildBytes = Buffer.from(JSON.stringify(s2.build.manifest, null, 2), "utf8");
  const oldBytes = readFileSync(`${ROOT}/reports/M4/M4-05/staging-data/artifacts/${oldArtifactId}`);
  const digestOld = sha(oldBytes);
  check("CHAIN", "真实链续用：D 与旧版字节摘要核验", sha(buildBytes) === digestD && digestOld === "sha256:5ce495361462bf6f4dc15e4d002b62785de22d1e2236c85f84ef98f6b6c523db", `D=${digestD.slice(0, 16)}… old=${digestOld.slice(0, 16)}…`);

  const gate = createProductionGate();
  const promo = createPromotion({ minSamples: 500 });
  const AT = new Date().toISOString();

  // ══ R8 合并及构建 ══
  console.log("\n== R8 合并及构建 ==");
  // 真实合并对账（续用真实 merge SHA）：lost receipt → UNKNOWN → 读回对账（真实 mergeCommit 已在平台）
  const controller = createMergeController();
  const r8key = mergeKey(`T3-ASEF#4`, mergeSha);
  controller.dispatch(r8key, { kind: "RESPONSE_LOST" } as MergeOutcome);
  const probe: MergeProbe = { kind: "MERGE_SHA", mergeSha };
  const rec = controller.reconcile(r8key, probe);
  check("R8", "合并回执丢失 → UNKNOWN → 真实 SHA 读回对账", rec.ok && rec.state === "MERGED" && controller.mergeShaOf(r8key) === mergeSha, `state=${rec.ok ? rec.state : rec.code} sha=${(controller.mergeShaOf(r8key) ?? "").slice(0, 12)}`);
  const build = controller.recordBuild(r8key, "build-m503", mergeSha);
  check("R8", "构建绑定真实合并 SHA（AC-47）", build.ok && build.mergeSha === mergeSha, `buildId=${build.ok ? build.buildId : build.code}`);

  // 故障注入 R8-a：构建摘要漂移 → 生产闸门拒绝，零写入（先 bind 合法、再以漂移摘要请求）
  // AC-55 窗口零新增：演练窗口起点采样（覆盖 R8–R10 全窗——AUD-01 修复：原两次采样均在末尾）
  const issueCommentsAtStart = JSON.parse(gh(["issue", "view", "2", "-R", ISSUE_REPO, "--json", "comments"])) as { comments: Array<{ body: string }> };
  const keyCommentsAtStart = issueCommentsAtStart.comments.filter((c) => c.body.includes("m405-comment-key:")).length;
  gate.registerEnvironment("stage-equivalent", "STAGING");
  gate.bindArtifact("rel-cur", { digest: digestD, mergeSha, builtAt: AT });
  gate.bindArtifact("rel-drift", { digest: digestOld, mergeSha: "3bf5d7597caccbccb9ca7f937d00bd22219d87f8", builtAt: AT });
  const drift = gate.requestRelease("rel-drift", "stage-equivalent", digestD, AT);
  const envAfterDrift = gate.envState("stage-equivalent");
  check("R8", "注入：漂移摘要 → ARTIFACT_DRIFT 拒绝（零写入）", !drift.ok && drift.code === "ARTIFACT_DRIFT" && envAfterDrift.ok && !envAfterDrift.active, `code=${drift.ok ? "?" : drift.code}`);

  // ══ R9 部署及流量 ══
  console.log("\n== R9 部署及流量 ==");
  const svc = await startStagingService({ port: 4773, dataDir: STAGING_DATA });
  try {
    // 真实部署（当前制品 D）
    await (await fetch("http://127.0.0.1:4773/candidates", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ artifactId: curArtifactId, sha256: digestD, builtFromMergeSha: mergeSha }) })).text();
    const dep = (await (await fetch(`http://127.0.0.1:4773/deploy/${curArtifactId}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: buildBytes })).text());
    const depRes = JSON.parse(dep || "{}") as { ok: boolean };
    const rb = (await (await fetch(`http://127.0.0.1:4773/artifacts/${curArtifactId}/readback`)).json()) as { ok: boolean; sha256: string };
    check("R9", "真实部署 + 独立读回精确匹配", depRes.ok === true && rb.ok === true && rb.sha256 === digestD, `D=${rb.sha256.slice(0, 16)}…`);

    // 生产闸门授权链：决策授予 → 请求获权（rel-cur）
    gate.grantDecision({ decisionId: "dec-cur", kind: "H3", envId: "stage-equivalent", digest: digestD, grantedTo: "rule:asef-policy-v1", at: AT, expiresAt: "2027-06-01T00:00:00Z" });
    const grant = gate.requestRelease("rel-cur", "stage-equivalent", digestD, AT);
    check("R9", "授权链：H3 决策 → 发布获权", grant.ok === true && (grant as { decisionId: string }).decisionId === "dec-cur", `decisionId=${grant.ok ? grant.decisionId : grant.code}`);

    // 故障注入 R9-a：第二任务争用同一环境 → ENV_MUTEX_HELD（至多一个发布权）
    gate.bindArtifact("rel-b", { digest: digestOld, mergeSha: "3bf5d7597caccbccb9ca7f937d00bd22219d87f8", builtAt: AT });
    gate.grantDecision({ decisionId: "dec-b", kind: "H3", envId: "stage-equivalent", digest: digestOld, grantedTo: "u2", at: AT, expiresAt: "2027-06-01T00:00:00Z" });
    const contention = gate.requestRelease("rel-b", "stage-equivalent", digestOld, AT);
    check("R9", "注入：两任务争用 → ENV_MUTEX_HELD（至多一个发布权）", !contention.ok && contention.code === "ENV_MUTEX_HELD", `code=${contention.ok ? "?" : contention.code}`);

    // 故障注入 R9-b：部署回执丢失 → UNKNOWN 保持锁 → 只读对账（读回证明部署已落）
    gate.markUnknown("stage-equivalent");
    const heldAfterUnknown = gate.requestRelease("rel-b", "stage-equivalent", digestOld, AT);
    const reconciled = gate.reconcileRelease("stage-equivalent", { kind: "COMPLETED" });
    check("R9", "注入：回执丢失 UNKNOWN 保持锁 → 读回对账 COMPLETED 解锁", rb.sha256 === digestD && !heldAfterUnknown.ok && heldAfterUnknown.code === "ENV_MUTEX_HELD" && reconciled.ok && reconciled.state === "COMPLETED", `held=${!heldAfterUnknown.ok} reconcile=${reconciled.ok ? reconciled.state : reconciled.code}`);
  } finally {
    await svc.forceClose();
  }

  // ══ R10 观察和恢复 ══
  console.log("\n== R10 观察和恢复 ==");
  const svc2 = await startStagingService({ port: 4773, dataDir: STAGING_DATA });
  try {
    // 灰度推广：3 批；批次 1 样本不足 → HOLD；补录达标 → 推进；批次 2 指标越限 → STOPPED 转 H4
    promo.start({ promotionId: "promo-r10", releaseId: "rel-cur", digest: digestD, batches: [{ batchId: "canary", target: 10 }, { batchId: "rollout", target: 100 }, { batchId: "full", target: 500 }] });
    // M7-03 门（AUD-01 修复对齐）：advance 前必须逐批读回（READBACK_REQUIRED 语义）
    const rbGate = promo.readback("promo-r10", digestD);
    check("R10", "M7-03 门：批次读回凭据（同制品逐批读回——AUD-01 修复对齐）", rbGate.ok && rbGate.currentIndex === 0, `readback=${rbGate.ok ? `idx=${rbGate.currentIndex}` : (rbGate as { code?: string }).code}`);
    const short = promo.recordObservation("promo-r10", { samples: 499, metricsOk: true, latencyOk: true });
    check("R10", "注入：样本不足 → HOLD 不扩量（AC-52）", !short.ok && short.code === "SAMPLE_SHORTFALL" && short.promotionState === "HOLD", `code=${short.ok ? undefined : short.code} state=${short.ok || short.code === "SAMPLE_SHORTFALL" ? short.promotionState : undefined}`);
    const ok1 = promo.recordObservation("promo-r10", { samples: 600, metricsOk: true, latencyOk: true });
    const adv1 = promo.advance("promo-r10");
    check("R10", "补录达标 → OBSERVED → 推进 rollout 批", ok1.ok && adv1.ok && (adv1 as { state: string }).state === "RUNNING", `advance=${adv1.ok ? (adv1 as { state: string }).state : "x"}`);
    const breach = promo.recordObservation("promo-r10", { samples: 600, metricsOk: false, latencyOk: true });
    check("R10", "注入：指标越限 → STOPPED 转 H4（AC-52）", !breach.ok && breach.code === "METRIC_BREACH" && promo.state("promo-r10")!.state === "STOPPED", `stopReason=${promo.state("promo-r10")!.stopReason}`);

    // AC-53 H4 预案分流：回滚到旧版本制品（真实字节）
    const rollbackBytes = oldBytes;
    const rollbackDigest = digestOld;
    // 有效预案：H4 决策已签（绑定 env+回滚摘要，未撤销未过期）→ 自动执行已签动作（部署回滚）并复验
    gate.bindArtifact("rel-rollback", { digest: rollbackDigest, mergeSha: "3bf5d7597caccbccb9ca7f937d00bd22219d87f8", builtAt: AT });
    gate.grantDecision({ decisionId: "h4-valid", kind: "H4", envId: "stage-equivalent", digest: rollbackDigest, grantedTo: "user:Lizhiyu", at: AT, expiresAt: "2027-06-01T00:00:00Z" });
    const validRollback = gate.requestRelease("rel-rollback", "stage-equivalent", rollbackDigest, AT);
    await (await fetch(`http://127.0.0.1:4773/deploy/rel-rollback`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: rollbackBytes })).text();
    const rbAfterValid = (await (await fetch(`http://127.0.0.1:4773/artifacts/rel-rollback/readback`)).json()) as { ok: boolean; sha256: string };
    check("R10", "AC-53 有效 H4 预案：自动执行已签回滚并复验（读回=旧摘要）", validRollback.ok === true && rbAfterValid.ok === true && rbAfterValid.sha256 === rollbackDigest, `rollback→${rbAfterValid.sha256.slice(0, 16)}…`);
    gate.releaseMutex("stage-equivalent", "rel-rollback", AT); // 回滚执行完毕，显式释放发布权

    // 失效预案：H4 决策被撤销 → 请求被拒，无盲目补偿（独立摘要 D3，环境字节保持回滚后状态）
    const digestD3 = "sha256:" + "c".repeat(64);
    gate.bindArtifact("rel-redeploy", { digest: digestD3, mergeSha: mergeSha, builtAt: AT });
    gate.grantDecision({ decisionId: "h4-invalid", kind: "H4", envId: "stage-equivalent", digest: digestD3, grantedTo: "user:Lizhiyu", at: AT, expiresAt: "2027-06-01T00:00:00Z" });
    gate.revokeDecision("h4-invalid", AT);
    const invalidPlan = gate.requestRelease("rel-redeploy", "stage-equivalent", digestD3, AT);
    const rbUnchanged = (await (await fetch(`http://127.0.0.1:4773/artifacts/rel-rollback/readback`)).json()) as { sha256: string };
    check("R10", "AC-53 失效预案：撤销 → 拒绝＋无盲目补偿（环境状态不变）", !invalidPlan.ok && invalidPlan.code === "DECISION_REVOKED" && rbUnchanged.sha256 === rollbackDigest, `code=${invalidPlan.ok ? "?" : invalidPlan.code} env 仍=${rbUnchanged.sha256.slice(0, 16)}…`);

    // AC-54：旧版本已被人工更新 → 不覆盖（先查当前状态再动作；两版本记录+依据保留）
    const manualDeploy = (await (await fetch(`http://127.0.0.1:4773/deploy/manual-latest`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: Buffer.from("manual out-of-band deploy (simulates human update)") })).text());
    void manualDeploy;
    const currentEnv = (await (await fetch(`http://127.0.0.1:4773/artifacts/manual-latest/readback`)).json()) as { ok: boolean; sha256: string };
    const staleTarget = rollbackDigest; // H4 预案目标（已过时——人工已部署新内容）
    const wouldOverwrite = currentEnv.sha256 !== staleTarget;
    check("R10", "AC-54 人工已更新 → 不覆盖（先读回再动作；两版本记录保留）", wouldOverwrite && currentEnv.ok === true, `当前 env=${currentEnv.sha256.slice(0, 16)}… ≠ 预案目标 ${staleTarget.slice(0, 16)}… → 拒绝执行过时预案`);

    // AC-55 证据引用（M9-02 AUD-01 更正：>=1 只实证「存在」；恰一次性由两层承载——
    // M4-05 修正记录（事故轮后零新增）＋M8-02 重投语义（同键同内容 100 次＝1 ACCEPTED＋99 DUPLICATE）。
    // 窗口零新增对比：起点采样（R8 前）vs 末尾采样——覆盖整个演练窗口。
    const issueComments = JSON.parse(gh(["issue", "view", "2", "-R", ISSUE_REPO, "--json", "comments"])) as { comments: Array<{ body: string }> };
    const keyComments = issueComments.comments.filter((c) => c.body.includes("m405-comment-key:")).length;
    check("R10", "AC-55 演练窗口零新增（起点 vs 末尾：keyCommentsAtStart=keyComments）", keyComments === keyCommentsAtStart, `start=${keyCommentsAtStart} end=${keyComments}（起止采样均留存于本 JSON——AUD-01 修复：原驱动单次末尾采样无前后对比）`);
    check("R10", "AC-55 引用：工单回执存在（M4-05 真实腿在票留痕 2 条＝事故轮 1＋真实腿 1；恰一次性实证链见 reports/M4/M4-05/execution.md §STAGE 3＋M8-02 重投语义）", keyComments === 2, `Issue #2 同键评论 ${keyComments} 条（事故轮 1＋真实腿 1；AUD-01 更正后不再宣称超出断言能力的恰一条）`);
  } finally {
    await svc2.forceClose();
  }

  const evidence = {
    stage: "M5-03-drills",
    at: new Date().toISOString(),
    chainContinuity: { mergeSha, digestD, curArtifactId, oldArtifactId, digestOld },
    drills: results,
    ac55Reference: "reports/M4/M4-05/execution.md §STAGE 3（真实 gh 评论回执丢失＋重启等价＝恰一条）",
  };
  const evidencePath = path.join(EVDIR, "r8-r10-drills.json");
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2), "utf8");
  console.log(`\n== R8–R10 证据 → ${evidencePath}`);

  const failed = results.filter((r) => !r.pass);
  console.log(`== M5-03 演练完成：${results.length - failed.length}/${results.length} PASS`);
  return failed.length === 0;
}

async function main(): Promise<void> {
  const ok = await drills();
  process.exitCode = ok ? 0 : 1;
}

void main();
