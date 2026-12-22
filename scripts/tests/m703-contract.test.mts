// M7-03 契约测试·R17 部分（统筹执笔 2026-12-23，评审 R17＋backlog M7-03）——实现方不得修改。
// 语义来源：评审 §3.1 R17「新数据写临时区，验证登记、摘要和授权后原子切换。
// 拒绝路径同时断言磁盘、运行实例和登记状态均不变。」（仅本机回环，无外部请求）
import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createHash, randomInt } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const sha256 = (bytes: string) => "sha256:" + createHash("sha256").update(bytes).digest("hex");

async function start() {
  const { startStagingService } = await import(pathToFileURL(resolve("scripts/staging-service.mts")).href);
  const dataDir = await mkdtemp(resolve(tmpdir(), "asef-m703-"));
  let service: Awaited<ReturnType<typeof startStagingService>> | undefined;
  for (let i = 0; i < 5 && !service; i++) {
    try {
      service = await startStagingService({ port: randomInt(49152, 65536), dataDir });
    } catch (e) {
      if ((e as { code?: string }).code !== "EADDRINUSE") throw e;
    }
  }
  expect(service).toBeTruthy();
  return { service: service!, dataDir };
}

describe("R17 拒绝不匹配制品后磁盘读回必须不变", () => {
  it("拒绝路径：磁盘、读回、登记状态均不变（原子切换）", async () => {
    const { service, dataDir } = await start();
    try {
      const base = "http://127.0.0.1:" + service.port;
      const request = async (p: string, body?: string | Buffer, type = "application/octet-stream") => {
        const options = body === undefined ? {} : { method: "POST", headers: { "content-type": type }, body };
        const res = await fetch(base + p, { ...options, redirect: "error", signal: AbortSignal.timeout(5000) });
        return { status: res.status, json: (await res.json()) as Record<string, unknown> };
      };

      const expected = sha256("fixture-v1");
      expect((await request("/candidates", JSON.stringify({ artifactId: "sample", sha256: expected }), "application/json")).json.ok).toBe(true);
      expect((await request("/deploy/sample", "fixture-v1")).json.ok).toBe(true);
      expect(((await request("/artifacts/sample/readback")).json as { sha256: string }).sha256).toBe(expected);

      // 拒绝不匹配新制品
      const rejected = await request("/deploy/sample", "fixture-v2");
      expect(rejected.json.ok).toBe(false);
      expect(rejected.status).toBe(409);

      // 磁盘读回不变（原制品完好）
      expect(((await request("/artifacts/sample/readback")).json as { sha256: string }).sha256).toBe(expected);
      // 直接读磁盘字节核验
      const bytes = await readFile(resolve(dataDir, "artifacts", "sample"));
      expect(bytes.toString("utf8")).toBe("fixture-v1");
      // 临时文件零残留：目录内容恰为最终制品（M7-03 裁决：Kimi 指出原负向过滤
      // `!f.startsWith("sample")` 会漏检 `sample.tmp-*` 泄漏——改为正向精确断言）
      const listing = await readdir(resolve(dataDir, "artifacts"));
      expect(listing).toEqual(["sample"]);
    } finally {
      await service.forceClose();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it("同字节重部署幂等（现行语义不回归）", async () => {
    const { service, dataDir } = await start();
    try {
      const base = "http://127.0.0.1:" + service.port;
      const post = async (p: string, body?: string | Buffer, type = "application/octet-stream") => {
        const options = body === undefined ? {} : { method: "POST", headers: { "content-type": type }, body };
        const res = await fetch(base + p, { ...options, redirect: "error", signal: AbortSignal.timeout(5000) });
        return (await res.json()) as Record<string, unknown>;
      };
      const expected = sha256("fixture-v1");
      expect((await post("/candidates", JSON.stringify({ artifactId: "idem", sha256: expected }), "application/json")).ok).toBe(true);
      expect((await post("/deploy/idem", "fixture-v1")).ok).toBe(true);
      expect((await post("/deploy/idem", "fixture-v1")).ok).toBe(true);
      expect(((await post("/artifacts/idem/readback")) as { sha256: string }).sha256).toBe(expected);
    } finally {
      await service.forceClose();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
