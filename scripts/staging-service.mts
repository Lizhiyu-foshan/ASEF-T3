// M4-03 实际环境演练基础设施（DEV-021 方案 A：本机受控 staging——独立端口＋独立数据目录＋非系统服务）。
// 职责：把真模块 @asef/staging 包成 HTTP 壳；部署走真实字节落盘，读回哈希一律从磁盘文件重算——
// 环境读回是真实观测，不是内存声明。本文件是验收基础设施（统筹对话维护），不是框架模块。
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createStagingRegistry } from "../packages/staging/src/staging";

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function sha256File(buf: Buffer): string {
  return `sha256:${createHash("sha256").update(buf).digest("hex")}`;
}

export interface StagingServiceHandle {
  port: number;
  dataDir: string;
  close(): Promise<void>;
  /** 强制回收：先掐断空闲 keep-alive 连接再 close（undici 客户端套接字会让 close 回调悬置） */
  forceClose(): Promise<void>;
}

export async function startStagingService(opts: {
  port: number;
  dataDir: string;
}): Promise<StagingServiceHandle> {
  const registry = createStagingRegistry();
  const artifactsDir = path.join(opts.dataDir, "artifacts");
  await mkdir(artifactsDir, { recursive: true });

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${opts.port}`);
      const reply = (body: unknown, status = 200) => {
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(body));
      };
      try {
        // GET /health —— 演练核对本机绑定、独立端口与独立数据目录
        if (req.method === "GET" && url.pathname === "/health") {
          return reply({
            ok: true,
            service: "asef-m403-staging",
            host: "127.0.0.1",
            port: opts.port,
            dataDir: opts.dataDir,
          });
        }

        // POST /candidates {artifactId, sha256, builtFromMergeSha?, techChecksPassedAt?}
        if (req.method === "POST" && url.pathname === "/candidates") {
          const body = JSON.parse((await readBody(req)).toString("utf8"));
          if (typeof body?.artifactId !== "string" || !ID_PATTERN.test(body.artifactId)) {
            return reply({ ok: false, code: "INVALID_ID" }, 400);
          }
          return reply(registry.registerCandidate(body));
        }

        // POST /deploy/:id —— 临时文件落盘并读回 → 校验通过才原子切换，拒绝则保留原制品
        const deployMatch = /^\/deploy\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/.exec(url.pathname);
        if (req.method === "POST" && deployMatch) {
          const artifactId = deployMatch[1]!;
          const bytes = await readBody(req);
          const file = path.join(artifactsDir, artifactId);
          const temporaryFile = path.join(artifactsDir, `${artifactId}.tmp-${randomUUID()}`);
          try {
            await writeFile(temporaryFile, bytes);
            const observed = sha256File(await readFile(temporaryFile)); // 读回 = 临时文件磁盘重算
            const result = registry.stage(artifactId, observed, new Date().toISOString());
            if (!result.ok) {
              await unlink(temporaryFile);
              return reply(result, 409);
            }
            await rename(temporaryFile, file);
            return reply(result);
          } catch (err) {
            await unlink(temporaryFile).catch(() => undefined);
            throw err;
          }
        }

        // GET /artifacts/:id/readback —— 独立环境读回（不经模块状态）
        const rbMatch = /^\/artifacts\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/readback$/.exec(url.pathname);
        if (req.method === "GET" && rbMatch) {
          const id = rbMatch[1]!;
          const file = path.join(artifactsDir, id);
          try {
            return reply({ ok: true, artifactId: id, sha256: sha256File(await readFile(file)) });
          } catch {
            return reply({ ok: false, code: "NOT_DEPLOYED" }, 404);
          }
        }

        // POST /acceptances {artifactId, mode, signatory, decision}
        if (req.method === "POST" && url.pathname === "/acceptances") {
          const body = JSON.parse((await readBody(req)).toString("utf8"));
          if (typeof body?.artifactId !== "string" || !ID_PATTERN.test(body.artifactId)) {
            return reply({ ok: false, code: "INVALID_ID" }, 400);
          }
          return reply(
            registry.recordAcceptance(body.artifactId, {
              mode: body.mode,
              signatory: String(body.signatory ?? ""),
              decision: body.decision,
              at: new Date().toISOString(),
            }),
          );
        }

        // GET /artifacts/:id/state
        const stMatch = /^\/artifacts\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/state$/.exec(url.pathname);
        if (req.method === "GET" && stMatch) {
          return reply(registry.acceptanceState(stMatch[1]!));
        }

        return reply({ ok: false, code: "NO_ROUTE" }, 404);
      } catch (err) {
        return reply({ ok: false, code: "BAD_REQUEST", message: String(err) }, 400);
      }
    })();
  });

  // 只绑回环地址：非系统服务，本机受控
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, "127.0.0.1", resolve);
  });

  return {
    port: opts.port,
    dataDir: opts.dataDir,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
    forceClose: () =>
      new Promise<void>((resolve) => {
        server.closeIdleConnections?.();
        server.close(() => {
          server.closeAllConnections?.();
          resolve();
        });
      }),
  };
}

function readBody(req: import("node:http").IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.STAGING_PORT ?? 4773);
  const dataDir = process.env.STAGING_DATA_DIR;
  if (!dataDir) {
    console.error("STAGING_DATA_DIR required");
    process.exit(2);
  }
  const h = await startStagingService({ port, dataDir });
  console.log(`asef-m403-staging listening on 127.0.0.1:${h.port}, dataDir=${h.dataDir}`);
}
