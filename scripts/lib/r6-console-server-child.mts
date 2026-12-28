// R6 浏览器 E2E 用：独立控制台 OS 子进程入口（测试完毕后由外层 taskkill 强杀重启验证持久恢复）。
import { existsSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { startPersistentConsoleServer, type RuntimeControlPort } from "../../packages/gateway/src/console/persistent-server.ts";
import { createConsoleSignerGatePort } from "./console-gate-port.mts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = process.argv.slice(2);
  const cfg = JSON.parse(readFileSync(args[args.indexOf("--config") + 1]!, "utf8")) as {
    dbPath: string; gateRoot: string; inboxDbPath?: string; wikiDir?: string; daemonDataDir?: string; execWorkDir: string;
  };
  const gatePort = createConsoleSignerGatePort({ rootDir: cfg.gateRoot });

  const execPidFile = join(cfg.execWorkDir, "executor.pid");
  const isExecAlive = (): boolean => {
    if (!existsSync(execPidFile)) return false;
    const pid = Number(readFileSync(execPidFile, "utf8").trim());
    try { process.kill(pid, 0); return true; } catch { return false; }
  };

  // 真实执行器读回端口：停写判定同时检查停写回执文件存在且心跳文件 450ms 内零增长
  const runtimeControl: RuntimeControlPort = {
    requestPause: async () => {
      writeFileSync(join(cfg.execWorkDir, "stop-write.request"), new Date().toISOString(), "utf8");
      return { requested: true, detail: "stop-write.request file written to executor workDir" };
    },
    readbackPause: async () => {
      const hbFile = join(cfg.execWorkDir, "heartbeat.log");
      const receiptFile = join(cfg.execWorkDir, "stopped-write.receipt.json");
      const before = existsSync(hbFile) ? `${statSync(hbFile).size}:${statSync(hbFile).mtimeMs}` : "none";
      await sleep(450);
      const after = existsSync(hbFile) ? `${statSync(hbFile).size}:${statSync(hbFile).mtimeMs}` : "none";
      const noHeartbeatGrowth = before === after;
      const receiptExists = existsSync(receiptFile);
      const stoppedWriting = receiptExists && noHeartbeatGrowth;
      return {
        stoppedWriting,
        evidence: `receiptExists=${receiptExists}, heartbeatBefore=${before}, heartbeatAfter450ms=${after}, noHeartbeatGrowth=${noHeartbeatGrowth}`,
      };
    },
    requestCancel: async () => {
      writeFileSync(join(cfg.execWorkDir, "cancel.request"), new Date().toISOString(), "utf8");
      if (existsSync(execPidFile)) {
        const pid = Number(readFileSync(execPidFile, "utf8").trim());
        if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
        else { try { process.kill(pid, "SIGKILL"); } catch { /* ignore */ } }
      }
      await sleep(300);
      return { requested: true };
    },
    readbackCancel: async () => {
      const alive = isExecAlive();
      return { cancelled: !alive, status: alive ? "running" : "not_alive", evidence: `executorPidAlive=${alive}` };
    },
  };

  const handleRevise = async (input: { decisionId: string; kind: string; notes: string }) => {
    const newId = input.decisionId + "-REV1";
    if (!gatePort.get(newId)) {
      await gatePort.open({ decisionId: newId, kind: input.kind, title: `${input.kind} 设计修订后重审`, body: `按修改意见修订 Spec-Package：${input.notes}`, bindingDigest: "sha256:" + "d".repeat(64) });
    }
    return { action: "DESIGN_REVISED_AND_REOPENED", newDecisionId: newId };
  };

  const srv = await startPersistentConsoleServer({
    dbPath: cfg.dbPath, gateEngine: gatePort, runtimeControl, onRevisionNotes: handleRevise,
    ...(cfg.inboxDbPath ? { inboxDbPath: cfg.inboxDbPath } : {}),
    ...(cfg.wikiDir ? { wikiDir: cfg.wikiDir } : {}),
    ...(cfg.daemonDataDir ? { daemonDataDir: cfg.daemonDataDir } : {}),
    defaultSources: [{ id: "dir1", kind: "directory", ref: "approved-inbox", enabled: true }, { id: "bot1", kind: "bot", ref: "t3chat", enabled: true }],
  });
  writeFileSync(join(cfg.execWorkDir, `console-ready-${srv.port}.json`), JSON.stringify({ port: srv.port, pid: process.pid }), "utf8");
  console.log(JSON.stringify({ ready: true, port: srv.port, pid: process.pid }));
}

main().catch((e) => { console.error(e); process.exit(1); });
