// M9-02 契约测试（统筹执笔 2026-12-23，backlog #M9-02＋评审 §7.3）——实现方不得修改。
// 语义来源：评审 §7.3 灰度演练通过条件（完整窗口/原始计数/预签 H4 才恢复/原故障复发为零/
// 不可逆迁移冻结）＋backlog 验收（样本不足、指标迟到、原故障复发、锁冲突、人工新部署、
// 不可逆迁移按不同分支验证）。隔离环境注入执行器，无真实流量。
import { describe, it, expect } from "vitest";
import { buildObservationSpec } from "../src/observation-spec";
import { buildReleasePlan } from "../src/release-plan";
import { buildRecoveryPlan, validateRecoveryPlan } from "../src/recovery-plan";
import { pullWindow } from "../src/metrics-adapter";

const digest = "sha256:" + "a".repeat(64);
const otherDigest = "sha256:" + "b".repeat(64);
const AT = "2026-12-23T00:00:00Z";

function spec() {
  return buildObservationSpec({
    releaseId: "rel-1",
    batches: [{ batchId: "canary", targetPercent: 5, minSamples: 500, windowMinutes: 10 }],
    metrics: { maxErrorRatePercent: 0.5, p95Ms: 800 },
    query: { source: "prometheus", stepSeconds: 30 },
  });
}

describe("ObservationSpec（窗口/阈值/查询结构化）", () => {
  it("规范构建：批次/阈值/查询逐字段可查", () => {
    const s = spec();
    expect(s.spec.batches[0]).toMatchObject({ batchId: "canary", targetPercent: 5, minSamples: 500 });
    expect(s.spec.metrics).toMatchObject({ maxErrorRatePercent: 0.5, p95Ms: 800 });
    expect(s.spec.query).toMatchObject({ source: "prometheus", stepSeconds: 30 });
  });

  it("非法规范：窗口 0 分钟／错误率负数 → INVALID_INPUT", () => {
    expect(buildObservationSpec({ releaseId: "r", batches: [{ batchId: "b", targetPercent: 5, minSamples: 1, windowMinutes: 0 }], metrics: { maxErrorRatePercent: 0.5, p95Ms: 800 }, query: { source: "s", stepSeconds: 30 } }).ok).toBe(false);
    expect(buildObservationSpec({ releaseId: "r", batches: [{ batchId: "b", targetPercent: 5, minSamples: 1, windowMinutes: 10 }], metrics: { maxErrorRatePercent: -1, p95Ms: 800 }, query: { source: "s", stepSeconds: 30 } }).ok).toBe(false);
  });
});

describe("指标适配器：完整窗口与原始计数", () => {
  it("完整窗口：原始计数逐点保留（count 与样本和一致；M9-02 裁决：Kimi 指出统筹原稿 2 点 vs 窗口需 20 步——按 SPEC 完整性语义补足 20 点）", () => {
    const points = Array.from({ length: 20 }, (_, i) => ({
      at: new Date(Date.parse(AT) + (i + 1) * 30000).toISOString(),
      errorCount: i === 3 ? 1 : 0,
      totalCount: 100,
    }));
    const w = pullWindow({ source: "prometheus", from: AT, to: "2026-12-23T00:10:00Z", stepSeconds: 30 }, () => points);
    expect(w.windowComplete).toBe(true);
    expect(w.rawPoints).toHaveLength(20);
    expect(w.totalCount).toBe(2000);
    expect(w.errorCount).toBe(1);
  });

  it("窗口缺口（预期步数缺失）→ windowComplete=false（指标迟到语义）", () => {
    const points = Array.from({ length: 19 }, (_, i) => ({
      at: new Date(Date.parse(AT) + (i + 1) * 30000).toISOString(),
      errorCount: 0,
      totalCount: 100,
    }));
    const w = pullWindow({ source: "prometheus", from: AT, to: "2026-12-23T00:10:00Z", stepSeconds: 30 }, () => points);
    expect(w.windowComplete).toBe(false);
  });
});

describe("ReleasePlan＋H4 预签（命中预签才恢复）", () => {
  function plan(withPreauth: boolean) {
    return buildReleasePlan({
      releaseId: "rel-1",
      artifactDigest: digest,
      batches: [{ batchId: "canary", targetPercent: 5, minSamples: 500, windowMinutes: 10 }],
      h3AuthorizationRef: "H3-1",
      preauthorizedH4: withPreauth
        ? { condition: "REGRESSION_DETECTED", recoveryPlanId: "RP-1", signedBy: "user", at: AT }
        : undefined,
    });
  }

  it("预签 H4 命中 REGRESSION_DETECTED → 恢复被允许（recoveryAllowed=true）", () => {
    const p = plan(true) as { ok: true; plan: Parameters<typeof validateRecoveryPlan>[2] extends never ? never : { preauthorizedH4: { condition: string; recoveryPlanId: string } } };
    const rp = buildRecoveryPlan({
      planId: "RP-1",
      validForDigest: digest,
      steps: ["stop_canary", "restore_previous_artifact", "readback_verify"],
      maxRecoveryMinutes: 30,
    });
    const v = validateRecoveryPlan(rp.plan, {
      releasePlan: p.plan,
      currentDigest: digest,
      trigger: "REGRESSION_DETECTED",
      currentDeployment: { digest, irreversibleMigration: false },
    });
    expect(v).toMatchObject({ ok: true, recoveryAllowed: true });
  });

  it("未预签 H4 的同触发 → 恢复拒绝（NO_PREAUTHORIZED_H4）", () => {
    const p = plan(false) as { ok: true; plan: { preauthorizedH4?: { condition: string } } };
    const rp = buildRecoveryPlan({ planId: "RP-1", validForDigest: digest, steps: ["stop"], maxRecoveryMinutes: 30 });
    const v = validateRecoveryPlan(rp.plan, {
      releasePlan: p.plan,
      currentDigest: digest,
      trigger: "REGRESSION_DETECTED",
      currentDeployment: { digest, irreversibleMigration: false },
    });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.code).toBe("NO_PREAUTHORIZED_H4");
  });

  it("预签条件不匹配（触发≠预签条件）→ 恢复拒绝（H4_CONDITION_MISMATCH）", () => {
    const p = plan(true) as { ok: true; plan: { preauthorizedH4: { condition: string } } };
    const rp = buildRecoveryPlan({ planId: "RP-1", validForDigest: digest, steps: ["stop"], maxRecoveryMinutes: 30 });
    const v = validateRecoveryPlan(rp.plan, {
      releasePlan: p.plan,
      currentDigest: digest,
      trigger: "HUMAN_NEW_DEPLOYMENT",
      currentDeployment: { digest, irreversibleMigration: false },
    });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.code).toBe("H4_CONDITION_MISMATCH");
  });
});

describe("RecoveryPlan 绑定与不可逆迁移", () => {
  const rp = buildRecoveryPlan({ planId: "RP-1", validForDigest: digest, steps: ["stop", "restore", "verify"], maxRecoveryMinutes: 30 });

  it("恢复计划绑定旧制品摘要：当前摘要不同 → INVALID_FOR_DIGEST（只能回特定健康版本）", () => {
    const plan = buildReleasePlan({
      releaseId: "rel-1", artifactDigest: otherDigest,
      batches: [{ batchId: "b", targetPercent: 5, minSamples: 1, windowMinutes: 10 }],
      h3AuthorizationRef: "H3-1",
      preauthorizedH4: { condition: "REGRESSION_DETECTED", recoveryPlanId: "RP-1", signedBy: "user", at: AT },
    }) as { ok: true; plan: Parameters<typeof validateRecoveryPlan>[2] extends never ? never : never };
    const v = validateRecoveryPlan(rp.plan, {
      releasePlan: plan.plan,
      currentDigest: otherDigest,
      trigger: "REGRESSION_DETECTED",
      currentDeployment: { digest: otherDigest, irreversibleMigration: false },
    });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.code).toBe("INVALID_FOR_DIGEST");
  });

  it("不可逆迁移 → 恢复拒绝（IRREVERSIBLE_MIGRATION，冻结转人工）", () => {
    const plan = buildReleasePlan({
      releaseId: "rel-1", artifactDigest: digest,
      batches: [{ batchId: "b", targetPercent: 5, minSamples: 1, windowMinutes: 10 }],
      h3AuthorizationRef: "H3-1",
      preauthorizedH4: { condition: "REGRESSION_DETECTED", recoveryPlanId: "RP-1", signedBy: "user", at: AT },
    }) as { ok: true; plan: never };
    const v = validateRecoveryPlan(rp.plan, {
      releasePlan: plan.plan,
      currentDigest: digest,
      trigger: "REGRESSION_DETECTED",
      currentDeployment: { digest, irreversibleMigration: true },
    });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.code).toBe("IRREVERSIBLE_MIGRATION");
  });

  it("恢复计划摘要稳定且随步骤变化", () => {
    const a = buildRecoveryPlan({ planId: "RP-1", validForDigest: digest, steps: ["a"], maxRecoveryMinutes: 30 });
    const b = buildRecoveryPlan({ planId: "RP-1", validForDigest: digest, steps: ["a"], maxRecoveryMinutes: 30 });
    const c = buildRecoveryPlan({ planId: "RP-1", validForDigest: digest, steps: ["b"], maxRecoveryMinutes: 30 });
    expect(a.plan.digest).toBe(b.plan.digest);
    expect(a.plan.digest).not.toBe(c.plan.digest);
  });
});
