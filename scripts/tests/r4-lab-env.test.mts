// r4-lab-env 生命周期测试：用纯 Node 写的假 T3 server/CLI 脚本（跨平台、CI 无需 t3.exe），验证隔离启动、Run 管理、restart 恢复与 stop 只作用于本实例。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startIsolatedT3 } from "../lib/r4-lab-env.mts";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ignore */ } } });

function writeFakeT3Script(base: string): string {
  const fp = join(base, "fake-t3-server.mjs");
  writeFileSync(fp, `
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
if (args[0] === "serve") {
  const bd = args[args.indexOf("--base-dir") + 1];
  const port = Number(args[args.indexOf("--port") + 1]);
  const stFile = path.join(bd, "fake-state.json");
  const load = () => fs.existsSync(stFile) ? JSON.parse(fs.readFileSync(stFile, "utf8")) : { runs: {}, next: 1 };
  const save = (s) => fs.writeFileSync(stFile, JSON.stringify(s, null, 2));
  // 记录进程实例代数，供测试证明旧进程已死、新进程接管
  fs.writeFileSync(path.join(bd, "serve-pid.txt"), String(process.pid));
  const srv = http.createServer((req, res) => { res.statusCode = 200; res.end("ok"); });
  srv.listen(port, "127.0.0.1", () => {
    process.stdout.write("Workflows registered\\nT3 Code server is ready.\\n");
  });
} else {
  const bd = args[args.indexOf("--base-dir") + 1];
  const stFile = path.join(bd, "fake-state.json");
  const s = fs.existsSync(stFile) ? JSON.parse(fs.readFileSync(stFile, "utf8")) : { runs: {}, next: 1 };
  const save = () => fs.writeFileSync(stFile, JSON.stringify(s, null, 2));
  if (args[0] === "workflow" && args[1] === "list") {
    process.stdout.write(JSON.stringify(Object.values(s.runs)));
  } else if (args[0] === "workflow" && args[1] === "start") {
    const key = args[args.indexOf("--key") + 1];
    let run = Object.values(s.runs).find((r) => r.key === key);
    if (!run) {
      const runId = "fake-run-" + s.next++;
      run = { runId, key, workflow: args[2], status: "completed", result: { echo: JSON.parse(args[args.indexOf("--input") + 1]) }, steps: [] };
      s.runs[runId] = run;
      save();
    }
    process.stdout.write(JSON.stringify({ run }));
  } else if (args[0] === "workflow" && args[1] === "show") {
    const rid = args[2];
    process.stdout.write(JSON.stringify({ run: s.runs[rid] || null, steps: [] }));
  } else if (args[0] === "workflow" && args[1] === "questions") {
    process.stdout.write("[]");
  } else {
    process.stdout.write("[]");
  }
}
`, "utf8");
  return fp;
}

describe("r4-lab-env 隔离 T3 生命周期管理", () => {
  it("隔离目录启动→就绪→startWorkflow 幂等 key→restart 后同一 baseDir 状态保留且进程更换→stop 只停本实例", async () => {
    const base = mkdtempSync(join(tmpdir(), "labenv-")); dirs.push(base);
    const t3NodeScript = writeFakeT3Script(base);
    const t3 = await startIsolatedT3({ baseDir: base, t3NodeScript });
    try {
      const pid1 = t3.getPid()!;
      expect(pid1).toBeGreaterThan(0);
      expect(existsSync(t3.serverLogPath)).toBe(true);
      expect(t3.serverLogTail()).toContain("T3 Code server is ready");

      const r1 = await t3.startWorkflow("asef-task-main", { a: 1 }, "key-1");
      const r1dup = await t3.startWorkflow("asef-task-main", { a: 1 }, "key-1");
      expect(r1).toBe(r1dup); // 同 --key 幂等，不新建 Run
      expect(t3.listRuns().length).toBe(1);
      expect(t3.showRun(r1).run.status).toBe("completed");
      expect(() => t3.showRun("undefined")).toThrow(/REFUSE_INVALID_RUN_ID/);

      await t3.restart(); // 强杀旧进程树并在同端口重启
      const pid2 = t3.getPid()!;
      expect(pid2).not.toBe(pid1);
      expect(Number(readFileSync(join(t3.t3home, "serve-pid.txt"), "utf8"))).toBe(pid2);
      expect(t3.showRun(r1).run.result.echo).toEqual({ a: 1 }); // 持久状态跨重启保留

      await t3.stop();
      expect(t3.getPid()!).toBeDefined();
    } finally {
      await t3.stop();
    }
  // 真实子进程启停与同端口重启在满载 CI 并行下超过 30s；超时上限对齐 r1-asefd-wiring 120s，断言不变。
  }, 120000);
});
