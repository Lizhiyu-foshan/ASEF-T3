// M5 AC-53/AC-54 严格服务端恢复执行契约测试（统筹执笔 2026-12-25，Codex M5 交叉审计发现驱动假阳性后补真）——测试受保护。
import { describe, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createProductionGate } from "../../packages/release/src/release";
import { startStrictRecoveryEnvironment } from "../lib/strict-recovery.mts";

const sha = (b: string | Buffer) => "sha256:" + createHash("sha256").update(b).digest("hex");
const AT = new Date(Date.now() - 60_000).toISOString();
const EXP = new Date(Date.now() + 3600_000).toISOString();
const BYTES_OLD = Buffer.from("ASEF-STRICT-ROLLBACK-OLD-BYTES-v1\n".repeat(32));
const D_OLD = sha(BYTES_OLD);

let seq = 0;
async function env(extraGateSetup?: (g: ReturnType<typeof createProductionGate>) => void) {
  const dir = await mkdtemp(path.join(tmpdir(), "asef-strict-rec-"));
  const g = createProductionGate();
  g.registerEnvironment("env-strict", "STAGING");
  const basePort = 51000 + ((seq++ * 37) % 8000);
  const h = await startStrictRecoveryEnvironment({ port: basePort, unguardedPort: basePort + 1, dataDir: dir, gate: g, envId: "env-strict" });
  extraGateSetup?.(g);
  return { h, g, dir };
}

function bindH4(g: ReturnType<typeof createProductionGate>, releaseId: string, id: string, digest = D_OLD) {
  g.bindArtifact(releaseId, { digest, mergeSha: "m-" + releaseId, builtAt: AT });
  g.grantDecision({ decisionId: id, kind: "H4", envId: "env-strict", digest, grantedTo: "user:Lizhiyu", at: AT, expiresAt: EXP });
}

describe("AC-53/54 严格恢复：服务端许可＋原子 CAS＋真实磁盘读回", () => {
  it("1. 正向对照：有效 H4 恢复预案经 executeRecovery 真实落盘、槽位读回一致、释放互斥锁", async () => {
    const { h, g, dir } = await env((g) => bindH4(g, "rel-old", "h4-ok"));
    try {
      const r = await h.executeRecovery({ releaseId: "rel-old", digest: D_OLD, bytes: BYTES_OLD, expectedCurrentSha256: undefined });
      expect(r.ok).toBe(true);
      expect(r.verifiedSha256).toBe(D_OLD);
      const slot = await h.readEnvSlot();
      expect(slot.sha256).toBe(D_OLD);
      const st = g.envState("env-strict");
      expect(st.ok && !st.active).toBe(true); // 互斥锁已释放
    } finally { await h.close(); await rm(dir, { recursive: true, force: true }); }
  });

  it("2. 服务端硬拦截：绕过执行器直接 rawHttpDeploy（无许可/伪造许可）→ 403，磁盘零新增文件、环境字节不变", async () => {
    const { h, dir } = await env();
    try {
      const before = await h.listDiskFiles();
      const a = await h.rawHttpDeploy("hack-no-token", Buffer.from("evil"));
      expect(a.status).toBe(403);
      const b = await h.rawHttpDeploy("hack-bad-token", Buffer.from("evil2"), "forged-token");
      expect(b.status).toBe(403);
      const after = await h.listDiskFiles();
      expect(after.sort()).toEqual(before.sort()); // 连临时文件残留都没有
    } finally { await h.close(); await rm(dir, { recursive: true, force: true }); }
  });

  it("3. AC-53 失效预案：撤销/过期/摘要不符全部在授权层拒绝，环境字节不变、零新文件", async () => {
    // 协调者注（2026-12-25）：初版夹具把撤销与另一条有效 H4 绑定同一摘要，gate 正确选中有效决定放行；改为各用例独立摘要。
    const D_REV = sha("revoked-target-bytes");
    const D_EXP = sha("expired-target-bytes");
    const D_DRIFT_BOUND = sha("bound-artifact-bytes");
    const D_DRIFT_REQ = sha("different-request-bytes");
    const { h, g, dir } = await env((g) => {
      g.bindArtifact("rel-rev", { digest: D_REV, mergeSha: "m-rev", builtAt: AT });
      g.grantDecision({ decisionId: "h4-rev", kind: "H4", envId: "env-strict", digest: D_REV, grantedTo: "user:Lizhiyu", at: AT, expiresAt: EXP });
      g.revokeDecision("h4-rev", AT);

      g.bindArtifact("rel-exp", { digest: D_EXP, mergeSha: "m-exp", builtAt: AT });
      g.grantDecision({
        decisionId: "h4-exp", kind: "H4", envId: "env-strict", digest: D_EXP, grantedTo: "user:Lizhiyu",
        at: new Date(Date.now() - 600_000).toISOString(), expiresAt: new Date(Date.now() - 300_000).toISOString(),
      });

      g.bindArtifact("rel-drift", { digest: D_DRIFT_BOUND, mergeSha: "m-d", builtAt: AT });
      g.grantDecision({ decisionId: "h4-d", kind: "H4", envId: "env-strict", digest: D_DRIFT_BOUND, grantedTo: "user:Lizhiyu", at: AT, expiresAt: EXP });
    });
    try {
      const b0 = (await h.listDiskFiles()).sort();
      const r1 = await h.executeRecovery({ releaseId: "rel-rev", digest: D_REV, bytes: Buffer.from("revoked-target-bytes") });
      expect(r1.ok).toBe(false); expect(r1.code).toBe("DECISION_REVOKED"); expect(r1.executed).toBe(false);

      const r1b = await h.executeRecovery({ releaseId: "rel-exp", digest: D_EXP, bytes: Buffer.from("expired-target-bytes") });
      expect(r1b.ok).toBe(false); expect(r1b.code).toBe("DECISION_EXPIRED"); expect(r1b.executed).toBe(false);

      const r2 = await h.executeRecovery({ releaseId: "rel-drift", digest: D_DRIFT_REQ, bytes: Buffer.from("different-request-bytes") });
      expect(r2.ok).toBe(false); expect(r2.code).toBe("ARTIFACT_DRIFT"); expect(r2.executed).toBe(false);

      const b1 = (await h.listDiskFiles()).sort();
      expect(b1).toEqual(b0);
    } finally { await h.close(); await rm(dir, { recursive: true, force: true }); }
  });

  it("4. 令牌单次消费防重放：已核销 permit 再次 rawHttpDeploy 返回 403", async () => {
    const { h, dir } = await env((g) => bindH4(g, "rel-p", "h4-p"));
    try {
      const p = await h.issueRecoveryPermit({ releaseId: "rel-p", digest: D_OLD });
      expect(p.ok).toBe(true);
      const t = (p as { ok: true; token: string }).token;
      // 第一个 permit（未设 expectedCurrentSha256）消费一次
      const first = await h.rawHttpDeploy("rel-p", BYTES_OLD, t);
      expect(first.status).toBe(200);
      const second = await h.rawHttpDeploy("rel-p", BYTES_OLD, t);
      expect(second.status).toBe(403); // 重放同一 token 拒绝
      h.releaseMutex("rel-p");
    } finally { await h.close(); await rm(dir, { recursive: true, force: true }); }
  });

  it("5. AC-54 人工带外更新：humanUnguardedDeploy 改了环境后，带旧 expectedCurrentSha256 的执行计划拒绝覆盖且保留人工版本与旧版本", async () => {
    const { h, dir } = await env((g) => bindH4(g, "rel-rb54", "h4-54"));
    try {
      // 先有一个基线版本 v0
      await h.humanUnguardedDeploy("rel-base0", BYTES_OLD);
      expect((await h.readEnvSlot()).sha256).toBe(D_OLD);

      // 预案制定时预期当前环境 = D_OLD；随后人工带外部署了 manual-v2
      const manualBytes = Buffer.from("HUMAN-OPS-MANUAL-NEW-VERSION-v2");
      const mRes = await h.humanUnguardedDeploy("rel-manual-v2", manualBytes);
      expect(mRes.status).toBe(200);
      const mSha = sha(manualBytes);
      expect((await h.readEnvSlot()).sha256).toBe(mSha);

      const r = await h.executeRecovery({ releaseId: "rel-rb54", digest: D_OLD, bytes: BYTES_OLD, expectedCurrentSha256: D_OLD });
      expect(r.ok).toBe(false);
      expect(r.code).toBe("ENV_CHANGED_EXTERNALLY");
      expect(r.executed).toBe(false);
      // 环境仍是人工新版本；旧版本文件 rel-base0 与人工版本 rel-manual-v2 两版本均在盘保留
      expect((await h.readEnvSlot()).sha256).toBe(mSha);
      const files = await h.listDiskFiles();
      expect(files).toContain("rel-base0");
      expect(files).toContain("rel-manual-v2");
      expect(files).not.toContain("rel-rb54");
    } finally { await h.close(); await rm(dir, { recursive: true, force: true }); }
  });

  it("6. TOCTOU 竞态防线：已签发 permit 后人工带外改环境，再拿 permit 直打 HTTP → 服务端原子 CAS 拒绝（ENV_CHANGED_EXTERNALLY）", async () => {
    const { h, dir } = await env((g) => bindH4(g, "rel-toc", "h4-toc"));
    try {
      await h.humanUnguardedDeploy("rel-start", BYTES_OLD);
      const p = await h.issueRecoveryPermit({ releaseId: "rel-toc", digest: D_OLD, expectedCurrentSha256: D_OLD });
      expect(p.ok).toBe(true);
      const token = (p as { ok: true; token: string }).token;

      // permit 签发后、真正 POST 前，人工带外改了环境
      await h.humanUnguardedDeploy("rel-human-during-gap", Buffer.from("HUMAN-GAP-CHANGE"));
      const humanSha = sha(Buffer.from("HUMAN-GAP-CHANGE"));

      const res = await h.rawHttpDeploy("rel-toc", BYTES_OLD, token);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("ENV_CHANGED_EXTERNALLY");
      expect((await h.readEnvSlot()).sha256).toBe(humanSha); // 未被覆盖
      expect(await h.listDiskFiles()).not.toContain("rel-toc"); // 被拒请求零落盘
      h.releaseMutex("rel-toc");
    } finally { await h.close(); await rm(dir, { recursive: true, force: true }); }
  });

  it("7. 并发两个不同恢复任务争同一环境：恰好 1 个成功，另一个 ENV_MUTEX_HELD；随后单独执行必成功", async () => {
    const B2 = Buffer.from("SECOND-ROLLBACK-BYTES-V2");
    const D2 = sha(B2);
    const { h, g, dir } = await env((g) => {
      bindH4(g, "rel-c1", "h4-c1", D_OLD);
      bindH4(g, "rel-c2", "h4-c2", D2);
    });
    try {
      const [a, b] = await Promise.all([
        h.executeRecovery({ releaseId: "rel-c1", digest: D_OLD, bytes: BYTES_OLD }),
        h.executeRecovery({ releaseId: "rel-c2", digest: D2, bytes: B2 }),
      ]);
      const wins = [a, b].filter((r) => r.ok);
      const losers = [a, b].filter((r) => !r.ok);
      expect(wins.length).toBe(1);
      expect(losers.length).toBe(1);
      expect(losers[0]!.code).toBe("ENV_MUTEX_HELD");
      expect((await h.readEnvSlot()).sha256).toBe(wins[0]!.verifiedSha256);

      // 正常单发对照必成功
      const solo = await h.executeRecovery({ releaseId: "rel-c1", digest: D_OLD, bytes: BYTES_OLD });
      expect(solo.ok).toBe(true);
      expect(g.envState("env-strict")).toMatchObject({ ok: true });
    } finally { await h.close(); await rm(dir, { recursive: true, force: true }); }
  });
});
