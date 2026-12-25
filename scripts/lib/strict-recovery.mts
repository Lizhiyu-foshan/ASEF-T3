// AC-53/AC-54 严格恢复执行环境（统筹执笔 2026-12-25）：
// - 守卫实例：仅接受服务端登记的一次性部署许可（permit），并在原子同步临界区内核验 sha256 与槽位 CAS（防 TOCTOU）、单次消费防重放。
// - 带外实例：同一 dataDir/slot 上无 deployGuard 的服务（模拟人工/运维控制台绕过 Agent 门禁直接部署），用于验证环境被外部更新后拒绝覆盖。
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import type { ProductionGate } from "../../packages/release/src/release.ts";
import { startStagingService, type StagingServiceHandle } from "../staging-service.mts";

interface Permit {
  artifactId: string;
  sha256: string;
  expectedCurrentSha256?: string;
}

export interface RecoveryResult {
  ok: boolean;
  code: string | null;
  decisionId?: string;
  executed: boolean;
  verifiedSha256?: string;
}

export interface StrictRecoveryHandle {
  port: number;
  unguardedPort: number;
  baseUrl: string;
  slotArtifactId: string;
  executeRecovery(input: { releaseId: string; digest: string; bytes: Buffer; expectedCurrentSha256?: string; at?: string }): Promise<RecoveryResult>;
  issueRecoveryPermit(input: { releaseId: string; digest: string; expectedCurrentSha256?: string; at?: string }): Promise<{ ok: true; token: string } | { ok: false; code: string }>;
  releaseMutex(releaseId: string, at?: string): { ok: boolean; code?: string };
  rawHttpDeploy(artifactId: string, bytes: Buffer, permitToken?: string): Promise<{ status: number; body: Record<string, unknown> }>;
  humanUnguardedDeploy(artifactId: string, bytes: Buffer): Promise<{ status: number; body: Record<string, unknown> }>;
  readEnvSlot(): Promise<{ ok: boolean; sha256?: string }>;
  listDiskFiles(): Promise<string[]>;
  close(): Promise<void>;
}

export async function startStrictRecoveryEnvironment(opts: {
  port: number;
  unguardedPort: number;
  dataDir: string;
  gate: ProductionGate;
  envId: string;
  slotArtifactId?: string;
}): Promise<StrictRecoveryHandle> {
  const slotId = opts.slotArtifactId ?? "env-current";
  const baseUrl = `http://127.0.0.1:${opts.port}`;
  const unguardedBase = `http://127.0.0.1:${opts.unguardedPort}`;
  const permits = new Map<string, Permit>();

  const guarded: StagingServiceHandle = await startStagingService({
    port: opts.port,
    dataDir: opts.dataDir,
    slotArtifactId: slotId,
    deployGuard: (req) => {
      if (!req.permitToken) return { ok: false, code: "PERMIT_REQUIRED" };
      const p = permits.get(req.permitToken);
      if (!p || p.artifactId !== req.artifactId || p.sha256 !== req.sha256) {
        return { ok: false, code: "PERMIT_INVALID_OR_MISMATCH" };
      }
      if (p.expectedCurrentSha256 !== undefined && req.currentSlotSha256 !== p.expectedCurrentSha256) {
        return { ok: false, code: "ENV_CHANGED_EXTERNALLY" };
      }
      permits.delete(req.permitToken); // 单次消费
      return { ok: true };
    },
  });

  const unguarded: StagingServiceHandle = await startStagingService({
    port: opts.unguardedPort,
    dataDir: opts.dataDir,
    slotArtifactId: slotId,
  });

  async function readEnvSlot(): Promise<{ ok: boolean; sha256?: string }> {
    const r = await fetch(`${baseUrl}/artifacts/${slotId}/readback`);
    if (r.status !== 200) return { ok: false };
    const j = (await r.json()) as { ok?: boolean; sha256?: string };
    return j.ok ? { ok: true, sha256: j.sha256 } : { ok: false };
  }

  async function rawHttpDeploy(artifactId: string, bytes: Buffer, permitToken?: string) {
    const headers: Record<string, string> = { "content-type": "application/octet-stream" };
    if (permitToken !== undefined) headers["x-asef-deploy-permit"] = permitToken;
    const r = await fetch(`${baseUrl}/deploy/${artifactId}`, { method: "POST", headers, body: bytes });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  }

  async function humanUnguardedDeploy(artifactId: string, bytes: Buffer) {
    const crypto = await import("node:crypto");
    const sha = "sha256:" + crypto.createHash("sha256").update(bytes).digest("hex");
    await fetch(`${unguardedBase}/candidates`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ artifactId, sha256: sha }),
    });
    const r = await fetch(`${unguardedBase}/deploy/${artifactId}`, {
      method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes,
    });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  }

  return {
    port: opts.port,
    unguardedPort: opts.unguardedPort,
    baseUrl,
    slotArtifactId: slotId,
    readEnvSlot,
    rawHttpDeploy,
    humanUnguardedDeploy,
    releaseMutex(releaseId, at) {
      const r = opts.gate.releaseMutex(opts.envId, releaseId, at ?? new Date().toISOString());
      return r.ok ? { ok: true } : { ok: false, code: r.code };
    },
    async issueRecoveryPermit(input) {
      const at = input.at ?? new Date().toISOString();
      const auth = opts.gate.requestRecovery(input.releaseId, opts.envId, input.digest, at);
      if (!auth.ok) return { ok: false, code: auth.code };
      const token = randomUUID();
      permits.set(token, {
        artifactId: input.releaseId, sha256: input.digest,
        ...(input.expectedCurrentSha256 !== undefined ? { expectedCurrentSha256: input.expectedCurrentSha256 } : {}),
      });
      return { ok: true, token };
    },
    async executeRecovery(input) {
      const at = input.at ?? new Date().toISOString();
      // 1. 客户端预读（提前拒绝、不占用互斥锁；服务端 CAS 仍会独立复核防 TOCTOU）
      if (input.expectedCurrentSha256 !== undefined) {
        const slot = await readEnvSlot();
        const cur = slot.ok ? slot.sha256 : undefined;
        if (cur !== input.expectedCurrentSha256) {
          return { ok: false, code: "ENV_CHANGED_EXTERNALLY", executed: false };
        }
      }
      // 2. H4 恢复授权（非正向发布）
      const auth = opts.gate.requestRecovery(input.releaseId, opts.envId, input.digest, at);
      if (!auth.ok) return { ok: false, code: auth.code, executed: false };

      const token = randomUUID();
      permits.set(token, {
        artifactId: input.releaseId, sha256: input.digest,
        ...(input.expectedCurrentSha256 !== undefined ? { expectedCurrentSha256: input.expectedCurrentSha256 } : {}),
      });
      try {
        const res = await rawHttpDeploy(input.releaseId, input.bytes, token);
        if (res.status !== 200 || res.body.ok !== true) {
          permits.delete(token);
          opts.gate.releaseMutex(opts.envId, input.releaseId, at);
          return { ok: false, code: String(res.body.code ?? "HTTP_DEPLOY_FAILED"), executed: false };
        }
        // 3. 独立读回磁盘复验（artifact 文件与环境槽都必须是目标摘要）
        const artRes = await fetch(`${baseUrl}/artifacts/${input.releaseId}/readback`);
        const art = (artRes.status === 200 ? (await artRes.json()) : { ok: false }) as { ok?: boolean; sha256?: string };
        const slot = await readEnvSlot();
        if (!art.ok || art.sha256 !== input.digest || !slot.ok || slot.sha256 !== input.digest) {
          opts.gate.releaseMutex(opts.envId, input.releaseId, at);
          return { ok: false, code: "READBACK_MISMATCH", executed: true };
        }
        opts.gate.releaseMutex(opts.envId, input.releaseId, at);
        return { ok: true, code: null, decisionId: auth.decisionId, executed: true, verifiedSha256: art.sha256 };
      } catch {
        permits.delete(token);
        opts.gate.releaseMutex(opts.envId, input.releaseId, at);
        return { ok: false, code: "EXECUTION_ERROR", executed: false };
      }
    },
    async listDiskFiles() {
      return readdir(path.join(opts.dataDir, "artifacts"));
    },
    async close() {
      await guarded.forceClose();
      await unguarded.forceClose();
    },
  };
}
