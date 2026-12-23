// M9-02 H4 联合演练（集成层）：M5 真模块（release/promote）× M9-02 四件套（observation）。
// 六分支矩阵：样本不足/指标迟到/原故障复发/锁冲突/人工新部署(不可逆)/预签 H4 命中恢复。
// 隔离环境注入执行器，无真实流量。统筹编排（用户点名 H4 演练）。
import { writeFileSync, mkdirSync } from "node:fs";
import { createProductionGate } from "../packages/release/src/release";
import { createPromotion } from "../packages/promote/src/promote";
import { buildObservationSpec } from "../packages/observation/src/observation-spec";
import { pullWindow } from "../packages/observation/src/metrics-adapter";
import { buildReleasePlan } from "../packages/observation/src/release-plan";
import { buildRecoveryPlan, validateRecoveryPlan } from "../packages/observation/src/recovery-plan";

const digest = "sha256:" + "a".repeat(40 + 24);
const oldDigest = "sha256:" + "f".repeat(64);
const AT = "2026-12-23T03:00:00Z";
const legs: Array<{ leg: string; ok: boolean; detail: Record<string, unknown> }> = [];

// 分支 1：样本不足 → HOLD（M5 promote 真模块）
{
  const p = createPromotion({ minSamples: 500 });
  p.start({ promotionId: "p1", releaseId: "rel-1", digest, batches: [{ batchId: "canary", target: 5 }] });
  const obs = p.recordObservation("p1", { samples: 499, metricsOk: true, latencyOk: true });
  const leg = !obs.ok && obs.code === "SAMPLE_SHORTFALL" && p.state("p1")?.state === "HOLD";
  legs.push({ leg: "B1-样本不足→HOLD", ok: leg, detail: { code: obs.ok ? "none" : obs.code, state: p.state("p1")?.state } });
}

// 分支 2：指标迟到（窗口不完整）→ HOLD 不扩量（M9-02 metrics-adapter）
{
  const points = Array.from({ length: 19 }, (_, i) => ({
    at: new Date(Date.parse(AT) + (i + 1) * 30000).toISOString(),
    errorCount: 0, totalCount: 100,
  }));
  const w = pullWindow({ source: "prometheus", from: AT, to: "2026-12-23T03:10:00Z", stepSeconds: 30 }, () => points);
  const leg = w.windowComplete === false;
  legs.push({ leg: "B2-指标迟到→窗口不完整", ok: leg, detail: { windowComplete: w.windowComplete, points: w.rawPoints.length } });
}

// 分支 3：原故障复发（错误率超阈）→ METRIC_BREACH STOPPED（M5 promote 真模块）
{
  const p = createPromotion({ minSamples: 500 });
  p.start({ promotionId: "p3", releaseId: "rel-3", digest, batches: [{ batchId: "canary", target: 5 }] });
  p.recordObservation("p3", { samples: 600, metricsOk: false, latencyOk: true });
  const s = p.state("p3");
  const leg = s?.state === "STOPPED" && s.stopReason === "METRIC_BREACH";
  legs.push({ leg: "B3-原故障复发→STOPPED", ok: leg, detail: { state: s?.state, stopReason: s?.stopReason } });
}

// 分支 4：锁冲突（非持有人解锁）→ NOT_HOLDER（M5 release 真模块）
{
  const g = createProductionGate();
  g.registerEnvironment("stg", "PROD");
  g.bindArtifact("r4", { digest, mergeSha: "a".repeat(40), builtAt: AT });
  g.grantDecision({ decisionId: "d4", kind: "H3", envId: "stg", digest, grantedTo: "qa", at: AT, expiresAt: "2026-12-24T00:00:00Z" });
  g.requestRelease("r4", "stg", digest, AT);
  const foreign = g.releaseMutex("stg", "other-release", AT);
  const foreignCode = (foreign as { code?: string }).code;
  const leg = foreign.ok === false && foreignCode === "NOT_HOLDER";
  legs.push({ leg: "B4-锁冲突→NOT_HOLDER", ok: leg, detail: { rejected: !foreign.ok, code: foreignCode } });
}

// 分支 5：预签 H4 命中 REGRESSION_DETECTED → 恢复允许（M9-02 四件套）
{
  const spec = buildObservationSpec({
    releaseId: "rel-5", batches: [{ batchId: "canary", targetPercent: 5, minSamples: 500, windowMinutes: 10 }],
    metrics: { maxErrorRatePercent: 0.5, p95Ms: 800 }, query: { source: "prometheus", stepSeconds: 30 },
  });
  const plan = buildReleasePlan({
    releaseId: "rel-5", artifactDigest: digest,
    batches: [{ batchId: "canary", targetPercent: 5, minSamples: 500, windowMinutes: 10 }],
    h3AuthorizationRef: "H3-86", preauthorizedH4: { condition: "REGRESSION_DETECTED", recoveryPlanId: "RP-86", signedBy: "user", at: AT },
  });
  const rp = buildRecoveryPlan({ planId: "RP-86", validForDigest: digest, steps: ["stop_canary", "restore_previous", "readback_verify"], maxRecoveryMinutes: 30 });
  const v = validateRecoveryPlan(rp.plan, {
    releasePlan: (plan as { ok: true; plan: never }).plan,
    currentDigest: digest, trigger: "REGRESSION_DETECTED",
    currentDeployment: { digest, irreversibleMigration: false },
  });
  const leg = v.ok && v.recoveryAllowed === true;
  legs.push({ leg: "B5-预签H4命中→恢复允许", ok: leg, detail: { specOk: spec.ok, verdict: v.ok ? "ALLOWED" : (v as { code?: string }).code } });
}

// 分支 6：不可逆迁移 → 恢复拒绝冻结转人工（M9-02 四件套）
{
  const plan = buildReleasePlan({
    releaseId: "rel-6", artifactDigest: digest,
    batches: [{ batchId: "canary", targetPercent: 5, minSamples: 500, windowMinutes: 10 }],
    h3AuthorizationRef: "H3-86", preauthorizedH4: { condition: "REGRESSION_DETECTED", recoveryPlanId: "RP-6", signedBy: "user", at: AT },
  }) as { ok: true; plan: never };
  const rp = buildRecoveryPlan({ planId: "RP-6", validForDigest: digest, steps: ["restore"], maxRecoveryMinutes: 30 });
  const v = validateRecoveryPlan(rp.plan, {
    releasePlan: plan.plan, currentDigest: digest, trigger: "REGRESSION_DETECTED",
    currentDeployment: { digest, irreversibleMigration: true },
  });
  const leg = v.ok === false && (v as { code?: string }).code === "IRREVERSIBLE_MIGRATION";
  legs.push({ leg: "B6-不可逆迁移→冻结转人工", ok: leg, detail: { code: v.ok ? "none" : (v as { code?: string }).code } });
}

const allOk = legs.every((l) => l.ok);
console.log(legs.map((l) => `${l.leg}=${l.ok ? "OK" : "FAIL"}`).join(" "));
console.log(allOk ? "H4 DRILL RESULT: PASS (6/6)" : "H4 DRILL RESULT: FAIL");
mkdirSync("reports/M9/M9-02/evidence", { recursive: true });
writeFileSync("reports/M9/M9-02/evidence/h4-drill.json", JSON.stringify({ at: new Date().toISOString(), legs, verdict: allOk ? "PASS" : "FAIL" }, null, 2));
process.exit(allOk ? 0 : 1);
