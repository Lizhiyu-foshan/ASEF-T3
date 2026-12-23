// M9-01 契约测试（统筹执笔 2026-12-23，backlog #M9-01＋评审 §七）——实现方不得修改。
// 语义来源：评审 §7.2 业务交付规则表（PR 侧/构建侧/发布侧）＋backlog 验收（发布者错误、零例、
// 旧 head、队列 SHA 变化、制品漂移均拦截；业务失败不签 ACCEPT；同制品预发布＋环境读回）。
import { describe, it, expect } from "vitest";
import { preDeliveryGate, runBrowserAcceptance } from "../src/delivery";
import { createDeployAdapter } from "../src/deploy";
import { createStagingRegistry } from "../../staging/src/staging";

const sha = "a".repeat(40);
const base = "b".repeat(40);
const digest = "sha256:" + "a".repeat(64);
const otherDigest = "sha256:" + "b".repeat(64);
const AT = "2026-12-23T00:00:00Z";

function gateInput(over: Record<string, unknown> = {}) {
  return {
    requiredChecks: [{ name: "ci", publisher: "github-actions", status: "pass" as const, cases: 12 }],
    headSha: sha,
    reviewedHeadSha: sha,
    baseSha: base,
    queueTargetSha: base,
    artifactDigest: digest,
    ...over,
  };
}

describe("交付门：五个负向条件全部拦截", () => {
  it("检查发布者错误 → CHECK_PUBLISHER", () => {
    const r = preDeliveryGate(gateInput({
      requiredChecks: [{ name: "ci", publisher: "unknown-bot", status: "pass", cases: 12 }],
    }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons).toContain("CHECK_PUBLISHER");
  });

  it("测试零例 → ZERO_CASES", () => {
    const r = preDeliveryGate(gateInput({
      requiredChecks: [{ name: "ci", publisher: "github-actions", status: "pass", cases: 0 }],
    }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons).toContain("ZERO_CASES");
  });

  it("旧 head（评审 head 落后当前 head）→ STALE_HEAD", () => {
    const r = preDeliveryGate(gateInput({ reviewedHeadSha: "c".repeat(40) }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons).toContain("STALE_HEAD");
  });

  it("队列目标前进 → QUEUE_TARGET_MOVED", () => {
    const r = preDeliveryGate(gateInput({ queueTargetSha: "d".repeat(40) }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons).toContain("QUEUE_TARGET_MOVED");
  });

  it("制品漂移（受测摘要≠冻结摘要）→ ARTIFACT_DRIFT（M9-01 裁决：Kimi 指出统筹原稿漏传 expectedArtifactDigest——按 SPEC 门语义补传期望摘要）", () => {
    const r = preDeliveryGate(gateInput({ artifactDigest: otherDigest, expectedArtifactDigest: digest }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons).toContain("ARTIFACT_DRIFT");
  });

  it("全绿（授权发布者＋非零例＋head 新鲜＋队列未动＋摘要一致）→ ok", () => {
    const r = preDeliveryGate(gateInput());
    expect(r.ok).toBe(true);
  });
});

describe("部署适配器：同制品预发布＋环境读回", () => {
  function adapter() {
    const registry = createStagingRegistry();
    registry.registerCandidate({ artifactId: "art-1", sha256: digest });
    return createDeployAdapter({
      registry,
      envId: "staging-1",
      readback: (artifactId: string) => ({ digest, env: "STAGING" as const, artifactId, deployedAt: AT }),
    });
  }

  it("部署 → 环境读回精确匹配制品摘要 → ok 且环境记录绑定", () => {
    const a = adapter();
    const r = a.deploy({ artifactId: "art-1", digest });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.readback.digest).toBe(digest);
    expect(a.deploymentOf("art-1")).toMatchObject({ envId: "staging-1", digest });
  });

  it("制品漂移（读回摘要≠预期）→ 拒绝且环境不变", () => {
    const registry = createStagingRegistry();
    registry.registerCandidate({ artifactId: "art-2", sha256: digest });
    const a = createDeployAdapter({
      registry,
      envId: "staging-1",
      readback: () => ({ digest: otherDigest, env: "STAGING" as const, artifactId: "art-2", deployedAt: AT }),
    });
    const r = a.deploy({ artifactId: "art-2", digest });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("ARTIFACT_DRIFT");
    expect(a.deploymentOf("art-2")).toBeUndefined();
  });

  it("同制品重部署幂等（读回一致）", () => {
    const a = adapter();
    expect(a.deploy({ artifactId: "art-1", digest }).ok).toBe(true);
    expect(a.deploy({ artifactId: "art-1", digest }).ok).toBe(true);
    expect(a.deploymentOf("art-1")).toMatchObject({ digest });
  });
});

describe("浏览器验收规范（注入执行器；真实浏览器随集成）", () => {
  const spec = {
    viewportWidth: 375,
    deadlineMs: 3000,
    maxRequests: 1,
    cases: [
      { caseId: "LOGIN-01", kind: "valid_click" as const },
      { caseId: "LOGIN-03", kind: "expired_account" as const },
    ],
  };

  it("全部达标 → PASS（含 375px/单请求/3 秒内）", () => {
    const r = runBrowserAcceptance(spec, (c) => {
      void c;
      return { viewportMatch: true, requests: 1, elapsedMs: 1200, expiredShown: true };
    });
    expect(r.passed).toBe(true);
    expect(r.verdicts.every((v) => v.passed)).toBe(true);
  });

  it("双请求（防连点失效）→ 对应用例 FAIL", () => {
    const r = runBrowserAcceptance(spec, (c) => {
      void c;
      return { viewportMatch: true, requests: 2, elapsedMs: 1200, expiredShown: true };
    });
    expect(r.passed).toBe(false);
    expect(r.verdicts.some((v) => !v.passed && v.reasons.includes("MAX_REQUESTS"))).toBe(true);
  });

  it("超 3 秒 → FAIL（DEADLINE）", () => {
    const r = runBrowserAcceptance(spec, () => ({ viewportMatch: true, requests: 1, elapsedMs: 3500, expiredShown: true }));
    expect(r.passed).toBe(false);
    expect(r.verdicts.some((v) => !v.passed && v.reasons.includes("DEADLINE"))).toBe(true);
  });

  it("视口不符（非 375px）→ FAIL（VIEWPORT）", () => {
    const r = runBrowserAcceptance(spec, () => ({ viewportMatch: false, requests: 1, elapsedMs: 1200, expiredShown: true }));
    expect(r.passed).toBe(false);
    expect(r.verdicts.some((v) => !v.passed && v.reasons.includes("VIEWPORT"))).toBe(true);
  });

  it("过期账号未展示失效提示 → 该用例 FAIL（LOGIN-03）", () => {
    const r = runBrowserAcceptance(spec, () => ({ viewportMatch: true, requests: 1, elapsedMs: 1200, expiredShown: false }));
    expect(r.passed).toBe(false);
    const v = r.verdicts.find((x) => x.caseId === "LOGIN-03");
    expect(v?.passed).toBe(false);
    expect(v?.reasons.includes("EXPIRED_NOT_SHOWN")).toBe(true);
  });
});
