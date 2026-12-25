// H4 恢复专用授权契约测试（统筹执笔 2026-12-25，修复 F03 误伤 AC-53：H4 不得正向发布 H3 通道，但必须可经 requestRecovery 执行已签恢复预案）——测试受保护。
import { describe, it, expect } from "vitest";
import { createProductionGate } from "../src/release";

const AT = "2026-12-25T16:00:00Z";
const EXP = "2026-12-25T17:00:00Z";
const D = "sha256:" + "1".repeat(64);
const D2 = "sha256:" + "2".repeat(64);

function setup(kind: "H3" | "H4", opts: { revoke?: boolean; exp?: string; decAt?: string; protection?: "NONE" | "STAGING" | "PROD" } = {}) {
  const g = createProductionGate();
  g.registerEnvironment("stage-1", opts.protection ?? "STAGING");
  g.bindArtifact("rel-rb", { digest: D, mergeSha: "abc123", builtAt: AT });
  g.grantDecision({ decisionId: "d-rec", kind, envId: "stage-1", digest: D, grantedTo: "user:Lizhiyu", at: opts.decAt ?? AT, expiresAt: opts.exp ?? EXP });
  if (opts.revoke) g.revokeDecision("d-rec", AT);
  return g;
}

describe("requestRecovery：H4 预案恢复授权与 H3 正向发布严格分离", () => {
  it("1. 有效 H4 预案可经 requestRecovery 获权执行恢复；但同一 H4 在 requestRelease（正向发布）仍被拒（F03 规则保持）", () => {
    const g = setup("H4");
    expect(g.requestRelease("rel-rb", "stage-1", D, AT).ok).toBe(false); // F03：H4 不得正向发布
    const r = g.requestRecovery("rel-rb", "stage-1", D, AT);
    expect(r).toEqual({ ok: true, decisionId: "d-rec" });
    const st = g.envState("stage-1");
    expect(st.ok && st.active?.releaseId).toBe("rel-rb");
    expect(g.releaseMutex("stage-1", "rel-rb", AT).ok).toBe(true);
  });

  it("2. 撤销的 H4 → DECISION_REVOKED 且不占用环境互斥锁", () => {
    const g = setup("H4", { revoke: true });
    expect(g.requestRecovery("rel-rb", "stage-1", D, AT)).toEqual({ ok: false, code: "DECISION_REVOKED" });
    const st = g.envState("stage-1");
    expect(st.ok && !st.active).toBe(true);
  });

  it("3. 过期 H4 → DECISION_EXPIRED；未来签署 H4（at > 请求时刻）→ NO_VALID_DECISION", () => {
    const ge = setup("H4", { exp: "2026-12-25T16:30:00Z" });
    expect(ge.requestRecovery("rel-rb", "stage-1", D, "2026-12-25T16:45:00Z")).toEqual({ ok: false, code: "DECISION_EXPIRED" });
    const gf = setup("H4", { decAt: "2026-12-25T16:30:00Z", exp: "2026-12-25T18:00:00Z" });
    expect(gf.requestRecovery("rel-rb", "stage-1", D, AT)).toEqual({ ok: false, code: "NO_VALID_DECISION" });
  });

  it("4. H3 正向发布授权不得反向冒用为 H4 恢复授权（NO_VALID_DECISION）", () => {
    const g = setup("H3");
    expect(g.requestRecovery("rel-rb", "stage-1", D, AT)).toEqual({ ok: false, code: "NO_VALID_DECISION" });
  });

  it("5. 制品摘要漂移 / 未登记环境 / 无保护环境 / 非法 ISO_Z 时间一律拒绝", () => {
    const g = setup("H4");
    expect(g.requestRecovery("rel-rb", "stage-1", D2, AT)).toEqual({ ok: false, code: "ARTIFACT_DRIFT" });
    expect(g.requestRecovery("rel-rb", "ghost", D, AT)).toEqual({ ok: false, code: "UNREGISTERED_ENV" });
    const gn = setup("H4", { protection: "NONE" });
    expect(gn.requestRecovery("rel-rb", "stage-1", D, AT)).toEqual({ ok: false, code: "PROTECTION_MISSING" });
    expect(g.requestRecovery("rel-rb", "stage-1", D, "2026-12-25")).toEqual({ ok: false, code: "INVALID_INPUT" });
  });

  it("6. 环境互斥：已有其他活跃发布时 H4 恢复须排队/拒绝（ENV_MUTEX_HELD），同 releaseId 幂等", () => {
    const g = setup("H4");
    // 先占用环境
    g.bindArtifact("rel-other", { digest: D2, mergeSha: "def", builtAt: AT });
    g.grantDecision({ decisionId: "d-other", kind: "H3", envId: "stage-1", digest: D2, grantedTo: "u", at: AT, expiresAt: EXP });
    expect(g.requestRelease("rel-other", "stage-1", D2, AT).ok).toBe(true);
    expect(g.requestRecovery("rel-rb", "stage-1", D, AT)).toEqual({ ok: false, code: "ENV_MUTEX_HELD" });
    g.releaseMutex("stage-1", "rel-other", AT);
    expect(g.requestRecovery("rel-rb", "stage-1", D, AT).ok).toBe(true);
    expect(g.requestRecovery("rel-rb", "stage-1", D, AT).ok).toBe(true); // 同 releaseId 幂等
  });
});
