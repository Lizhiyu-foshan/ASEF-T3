// M4-03 实际环境演练（DEV-021 方案 A：本机受控 staging——独立端口＋独立数据目录＋非系统服务）。
// AC-41 环境读回精确匹配：正向＝部署后磁盘读回与候选摘要逐字节一致；反向＝篡改字节被
// DEPLOY_DIGEST_MISMATCH 拒绝且环境状态不变。AC-42 业务规则与人工量表分别判定（三模式签署人）。
// releaseReady 仅在 staged＋ACCEPTED。服务壳 scripts/staging-service.mts 包真模块 @asef/staging。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { startStagingService, type StagingServiceHandle } from "../staging-service.mts";

const PORT = 4773;
const BASE = `http://127.0.0.1:${PORT}`;

let svc: StagingServiceHandle;
let dataDir: string;
let firstDeployedAt = "";

const sha = (buf: Buffer) => `sha256:${createHash("sha256").update(buf).digest("hex")}`;
const post = async (p: string, body: unknown): Promise<any> =>
  (
    await fetch(`${BASE}${p}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  ).json();
const postBytes = async (p: string, bytes: Buffer): Promise<any> =>
  (
    await fetch(`${BASE}${p}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: bytes,
    })
  ).json();
const get = async (p: string): Promise<any> => (await fetch(`${BASE}${p}`)).json();

const ART_A = Buffer.from("ASEF-M403 artifact A (build from merge 8d21ad6)\n".repeat(64));
const ART_B = Buffer.from("TAMPERED payload — must never pass exact readback\n".repeat(64));

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "asef-m403-staging-"));
  svc = await startStagingService({ port: PORT, dataDir });
});

afterAll(async () => {
  await svc.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe("M4-03 staging 真实环境演练（HTTP ＋磁盘读回）", () => {
  it("专用环境：仅回环绑定、独立端口、独立临时数据目录", async () => {
    const h = await get("/health");
    expect(h).toMatchObject({ ok: true, service: "asef-m403-staging", host: "127.0.0.1", port: PORT });
    expect(h.dataDir).toBe(dataDir);
    expect(path.basename(dataDir)).toMatch(/^asef-m403-staging-/);
  });

  it("正向：候选注册成功（含 builtFromMergeSha 溯源）", async () => {
    const r = await post("/candidates", {
      artifactId: "art-a",
      sha256: sha(ART_A),
      builtFromMergeSha: "8d21ad6",
    });
    expect(r).toEqual({ ok: true });
  });

  it("反向注册：重复候选 DUPLICATE_ARTIFACT；坏摘要 INVALID_SHA", async () => {
    expect(
      (await post("/candidates", { artifactId: "art-a", sha256: sha(ART_A) })).code,
    ).toBe("DUPLICATE_ARTIFACT");
    expect(
      (await post("/candidates", { artifactId: "art-bad", sha256: "sha256:zz" })).code,
    ).toBe("INVALID_SHA");
  });

  it("AC-41 正向：真实字节部署 → 环境读回摘要与候选精确一致", async () => {
    const r = await postBytes("/deploy/art-a", ART_A);
    expect(r.ok).toBe(true);
    expect(r.deployment).toMatchObject({
      env: "STAGING",
      artifactId: "art-a",
      sha256: sha(ART_A),
    });
    expect(r.deployment.deployedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    firstDeployedAt = r.deployment.deployedAt;
  });

  it("AC-41 独立三算：驱动独立哈希＝服务磁盘读回＝落盘文件逐字节一致", async () => {
    const rb = await get("/artifacts/art-a/readback");
    expect(rb).toMatchObject({ ok: true, artifactId: "art-a", sha256: sha(ART_A) });
    const onDisk = await readFile(path.join(dataDir, "artifacts", "art-a"));
    expect(Buffer.compare(onDisk, ART_A)).toBe(0);
    expect(sha(onDisk)).toBe(sha(ART_A));
  });

  it("AC-41 反向：篡改字节 → DEPLOY_DIGEST_MISMATCH，环境保持未部署", async () => {
    await post("/candidates", { artifactId: "art-tamper", sha256: sha(ART_A) });
    const r = await postBytes("/deploy/art-tamper", ART_B);
    expect(r).toMatchObject({ ok: false, code: "DEPLOY_DIGEST_MISMATCH" });
    const st = await get("/artifacts/art-tamper/state");
    expect(st).toMatchObject({ ok: true, staged: false, releaseReady: false });
  });

  it("反向部署：未知候选 UNKNOWN_ARTIFACT", async () => {
    expect((await postBytes("/deploy/art-ghost", ART_A)).code).toBe("UNKNOWN_ARTIFACT");
  });

  it("AC-42 正向：三模式验收分别记录签署人 → accepted/releaseReady", async () => {
    expect(
      (await post("/acceptances", { artifactId: "art-a", mode: "RULE", signatory: "rule:asef-policy-v1", decision: "ACCEPTED" })).ok,
    ).toBe(true);
    expect(
      (await post("/acceptances", { artifactId: "art-a", mode: "HUMAN", signatory: "user:Lizhiyu", decision: "ACCEPTED" })).ok,
    ).toBe(true);
    expect(
      (await post("/acceptances", { artifactId: "art-a", mode: "HYBRID", signatory: "hybrid:rule+user", decision: "ACCEPTED" })).ok,
    ).toBe(true);
    const st = await get("/artifacts/art-a/state");
    expect(st.acceptances.map((a: { mode: string }) => a.mode)).toEqual(["RULE", "HUMAN", "HYBRID"]);
    expect(st.acceptances.map((a: { signatory: string }) => a.signatory)).toEqual([
      "rule:asef-policy-v1",
      "user:Lizhiyu",
      "hybrid:rule+user",
    ]);
    expect(st).toMatchObject({ ok: true, staged: true, sha256: sha(ART_A), accepted: true, releaseReady: true });
    expect(st.stagedAt).toBe(firstDeployedAt);
  });

  it("AC-42 反向验收：同模式重签 DUPLICATE_ACCEPTANCE；非法模式 INVALID_MODE；未知候选 UNKNOWN_ARTIFACT", async () => {
    expect(
      (await post("/acceptances", { artifactId: "art-a", mode: "HUMAN", signatory: "user:again", decision: "ACCEPTED" })).code,
    ).toBe("DUPLICATE_ACCEPTANCE");
    expect(
      (await post("/acceptances", { artifactId: "art-a", mode: "AUTO", signatory: "x", decision: "ACCEPTED" })).code,
    ).toBe("INVALID_MODE");
    expect(
      (await post("/acceptances", { artifactId: "art-ghost", mode: "RULE", signatory: "x", decision: "ACCEPTED" })).code,
    ).toBe("UNKNOWN_ARTIFACT");
  });

  it("releaseReady 门控：已 ACCEPTED 但未 staged → false", async () => {
    await post("/candidates", { artifactId: "art-nostage", sha256: sha(ART_B) });
    await post("/acceptances", { artifactId: "art-nostage", mode: "RULE", signatory: "rule:asef-policy-v1", decision: "ACCEPTED" });
    expect(await get("/artifacts/art-nostage/state")).toMatchObject({
      ok: true,
      staged: false,
      accepted: true,
      releaseReady: false,
    });
  });

  it("AC-42 反向量表：HUMAN REJECTED → 不放行（staged 但 accepted=false）", async () => {
    await post("/candidates", { artifactId: "art-reject", sha256: sha(ART_B) });
    expect((await postBytes("/deploy/art-reject", ART_B)).ok).toBe(true);
    await post("/acceptances", { artifactId: "art-reject", mode: "HUMAN", signatory: "user:Lizhiyu", decision: "REJECTED" });
    expect(await get("/artifacts/art-reject/state")).toMatchObject({
      ok: true,
      staged: true,
      accepted: false,
      releaseReady: false,
    });
  });

  it("幂等读回：同字节重复部署不产生第二次部署（保留首次 deployedAt）", async () => {
    const r = await postBytes("/deploy/art-a", ART_A);
    expect(r.ok).toBe(true);
    expect(r.deployment.deployedAt).toBe(firstDeployedAt);
  });
});
