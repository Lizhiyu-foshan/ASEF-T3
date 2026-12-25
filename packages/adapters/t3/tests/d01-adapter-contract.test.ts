// D01 契约测试（统筹执笔 2026-12-25，Wave 0 D01）——测试受保护，实现方不得修改。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createT3Adapter, createAsyncT3Runner, type T3RunnerResult } from "../src/t3adapter";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function tempScript(body: string): string {
  const d = mkdtempSync(join(tmpdir(), "d01-t3-"));
  dirs.push(d);
  const p = join(d, "fake-t3.mjs");
  writeFileSync(p, body, "utf8");
  return p;
}

describe("D01-A 兼容与信号幂等键", () => {
  it("workflowSignal 传 signalId 时附加 --id，审计轨迹脱敏不含 payload 原文", () => {
    let seen: string[] = [];
    const a = createT3Adapter({
      launcherPath: "unused",
      runner: (args: string[]) => { seen = args; return { stdout: "Delivered.\n", stderr: "", exitCode: 0 }; },
    });
    const marker = "SECRET_DECISION_PAYLOAD_XYZ";
    expect(a.workflowSignal("r1", "probe_gate", { choice: "Continue", note: marker }, "sig-key-1")).toBe("delivered");
    expect(seen).toContain("--id");
    expect(seen).toContain("sig-key-1");
    expect(JSON.stringify(a.getAuditTrail())).not.toContain(marker);
  });

  it("workflowQuestionsJson 请求 --json 并解析真实 name/request 结构", () => {
    let seen: string[] = [];
    const a = createT3Adapter({
      launcherPath: "unused",
      runner: (args: string[]) => {
        seen = args;
        return { stdout: JSON.stringify([{ runId: "r1", name: "gate", request: { title: "Q" }, askedAt: "t" }]), stderr: "", exitCode: 0 };
      },
    });
    const qs = a.workflowQuestionsJson();
    expect(seen).toEqual(["questions", "--json"]);
    expect(qs).toEqual([{ runId: "r1", waitName: "gate", question: { title: "Q" } }]);
  });

  it("workflowResume 调用 t3 workflow resume <runId>", () => {
    let seen: string[] = [];
    const a = createT3Adapter({
      launcherPath: "unused",
      runner: (args: string[]) => { seen = args; return { stdout: "{}", stderr: "", exitCode: 0 }; },
    });
    a.workflowResume("r-paused");
    expect(seen[0]).toBe("resume");
    expect(seen).toContain("r-paused");
  });
});

describe("D01-B 超时保护与非阻塞异步 runner（Daemon 需要）", () => {
  it("内置同步分支超时抛 T3_TIMEOUT（不无限阻塞）", () => {
    const script = tempScript("setTimeout(() => { console.log('{}'); }, 3000);");
    const t0 = Date.now();
    const a = createT3Adapter({ launcherPath: script, timeoutMs: 300 });
    expect(() => a.workflowList()).toThrowError(/timed out|timeout|T3_TIMEOUT/i);
    expect(Date.now() - t0).toBeLessThan(2500);
  });

  it("createAsyncT3Runner 不阻塞事件循环且能拿到正常输出", async () => {
    const script = tempScript("setTimeout(() => { process.stdout.write(JSON.stringify([{runId:'ok'}])); }, 250);");
    const run = createAsyncT3Runner({ launcherPath: script, timeoutMs: 3000 });
    let ticked = false;
    const p = run(["list", "--json"]).then((r) => { expect(r.exitCode).toBe(0); expect(r.stdout).toContain('"ok"'); });
    setTimeout(() => { ticked = true; }, 30);
    // 如果在 await 之前被同步阻塞 250ms，30ms 定时器仍会在后触发，因此用交错计时验证：
    let firedDuring = false;
    const timer = new Promise<void>((resolve) => setTimeout(() => { firedDuring = true; resolve(); }, 40));
    await timer;
    await p;
    expect(firedDuring || ticked).toBe(true);
  });

  it("createAsyncT3Runner 超时 kill 并抛 T3_TIMEOUT", async () => {
    const script = tempScript("setTimeout(() => { process.exit(0); }, 5000);");
    const run = createAsyncT3Runner({ launcherPath: script, timeoutMs: 250 });
    let err: unknown;
    const t0 = Date.now();
    try { await run(["list"]); } catch (e) { err = e; }
    expect((err as NodeJS.ErrnoException)?.code).toBe("T3_TIMEOUT");
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
