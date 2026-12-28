// TDD: P1-c 独立交接反馈修复——doctor 对 .exe launcher 不套 node 前缀；支持 timeoutMs 覆盖探测超时（默认保持原值）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildT3Command } from "../src/daemon/launcher-command";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ignore */ } } });

describe("doctor T3 启动器命令构造与探测超时配置", () => {
  it("buildT3Command：.exe 直接执行不加 node 前缀；.mjs/.js 用 node 执行（大小写不敏感）", () => {
    expect(buildT3Command("D:/bin/t3.exe", ["--version"], "node")).toEqual({ cmd: "D:/bin/t3.exe", args: ["--version"] });
    expect(buildT3Command("D:/bin/t3.EXE", ["workflow", "list"], "/usr/bin/node")).toEqual({ cmd: "D:/bin/t3.EXE", args: ["workflow", "list"] });
    expect(buildT3Command("C:/t3/bin/t3.mjs", ["--version"], "node")).toEqual({ cmd: "node", args: ["C:/t3/bin/t3.mjs", "--version"] });
  });

  it("doctor() 接受 timeoutMs 覆盖探测超时（默认参数不变），且源码不再对 launcher 裸套 process.execPath", async () => {
    const dir = mkdtempSync(join(tmpdir(), "doc-launch-")); dirs.push(dir);
    // 假 .mjs 启动器：--version 快速返回锁版本；workflow list 先 sleep 250ms 再输出 []
    const lockText = readFileSync(join(ROOT, "config/t3-version.lock"), "utf8");
    const lockVer = /release_version:\s*(\S+)/.exec(lockText)?.[1] ?? "0.1.17";
    const fakeMjs = join(dir, "fake-t3.mjs");
    writeFileSync(fakeMjs, [
      "const a = process.argv.slice(2);",
      "if (a[0] === '--version') { console.log('" + lockVer + "'); process.exit(0); }",
      "setTimeout(() => { console.log('[]'); process.exit(0); }, 250);",
    ].join("\n"), "utf8");

    // 直接 import asefd.mts 的 doctor（main 只在 argv[1] 匹配时执行，import 安全——若 asefd.mts 末尾无条件执行 main 则需用子进程，先验证）
    const mod = await import("../../../scripts/asefd.mts");
    const rFast = mod.doctor({ launcherPath: fakeMjs, timeoutMs: 5000 });
    const reachableFast = rFast.checks.find((c: { name: string }) => c.name === "t3_server_reachable");
    expect(reachableFast.status).toBe("PASS");

    const rTimeout = mod.doctor({ launcherPath: fakeMjs, timeoutMs: 40 });
    const reachableTimeout = rTimeout.checks.find((c: { name: string }) => c.name === "t3_server_reachable");
    expect(reachableTimeout.status).toBe("FAIL");

    const src = readFileSync(join(ROOT, "scripts/asefd.mts"), "utf8");
    expect(src).not.toContain("runCmd(process.execPath, [launcher,");
    expect(src).toContain("buildT3Command(");
  }, 60000);
});
