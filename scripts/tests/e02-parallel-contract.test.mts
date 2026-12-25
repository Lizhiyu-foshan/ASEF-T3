// E02 isolated 受控并行执行器契约测试（统筹执笔 2026-12-25，依据 DEV-024 已批准 D-A 窄例外与提案 G06）——实现方不得修改。
import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, cpSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runParallelOrSerial, type ParallelRunInput, type TaskRunOutcome } from "../../packages/runtime/src/parallel";

const HASH = "sha256:" + "b".repeat(64);
const dirs: string[] = [];
function tempRoot(tag: string): string {
  const d = mkdtempSync(path.join(tmpdir(), `e02-${tag}-`));
  dirs.push(d);
  return d;
}

function makeTask(dir: string, taskId: string, wp: string, port: number, relFile: string, content: string, delayMs = 120) {
  return {
    taskId,
    writePaths: [wp],
    workDir: dir,
    isolation: { port, tmpDir: path.join(dir, `.tmp-${port}`), dbPath: path.join(dir, `.db-${port}`), cacheDir: path.join(dir, `.cache-${port}`) },
    run: async (ctx: { workDir: string }) => {
      await new Promise((r) => setTimeout(r, delayMs));
      const abs = path.join(ctx.workDir, relFile);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, content, "utf8");
      await new Promise((r) => setTimeout(r, 40));
    },
  };
}

function makeInput(tag: string, overrides: Partial<ParallelRunInput> = {}): { input: ParallelRunInput; integrationDir: string; integrateCalls: TaskRunOutcome[] } {
  const root = tempRoot(tag);
  const integrationDir = path.join(root, "integration");
  mkdirSync(integrationDir, { recursive: true });
  const integrateCalls: TaskRunOutcome[] = [];
  const base: ParallelRunInput = {
    specPackageHash: HASH,
    frozenSpecPackage: true,
    h1BaselineApprovalRef: "DEV-024",
    integrationDir,
    tasks: [],
    integrate: async (ctx) => {
      // 唯一集成者串行复制产物到 integrationDir
      for (const rel of ctx.filesChanged) {
        const src = path.join(ctx.workDir, rel);
        const dst = path.join(ctx.integrationDir, rel);
        mkdirSync(path.dirname(dst), { recursive: true });
        cpSync(src, dst);
      }
      return { ok: true };
    },
  };
  const input = { ...base, ...overrides };
  return { input, integrationDir, integrateCalls };
}

describe("E02 受控并行执行器（默认串行＋严格 isolated 门）", () => {
  it("1. 默认不传 mode → 串行执行（maxConcurrentActive=1、overlapMs=0），唯一集成者串行合入两任务产物", async () => {
    const root = tempRoot("default-serial");
    const w1 = path.join(root, "w1"), w2 = path.join(root, "w2");
    mkdirSync(w1, { recursive: true }); mkdirSync(w2, { recursive: true });
    const { input, integrationDir } = makeInput("default-serial-out");
    input.tasks = [
      makeTask(w1, "t-back", "src", 51101, "src/a.txt", "BACK"),
      makeTask(w2, "t-front", "web", 51102, "web/b.txt", "FRONT"),
    ];
    const r = await runParallelOrSerial(input);
    expect(r.modeUsed).toBe("serial");
    expect(r.maxConcurrentActive).toBe(1);
    expect(r.overlapMs).toBe(0);
    expect(r.overlapProven).toBe(false);
    expect(r.integratorCount).toBe(1);
    expect(r.ok).toBe(true);
    expect(readFileSync(path.join(integrationDir, "src/a.txt"), "utf8")).toBe("BACK");
    expect(readFileSync(path.join(integrationDir, "web/b.txt"), "utf8")).toBe("FRONT");
  });

  it("2. isolated 规格未冻结 / 规格哈希非法 / 缺 H1 批准引用 → 自动回退 serial 并给明确原因码", async () => {
    for (const [patch, reason] of [
      [{ frozenSpecPackage: false }, "SPEC_NOT_FROZEN"],
      [{ specPackageHash: "not-a-hash" }, "INVALID_SPEC_HASH"],
      [{ h1BaselineApprovalRef: undefined }, "MISSING_H1_APPROVAL_REF"],
      [{ h1BaselineApprovalRef: "  " }, "MISSING_H1_APPROVAL_REF"],
    ] as Array<[Partial<ParallelRunInput>, string]>) {
      const root = tempRoot("gate");
      const w1 = path.join(root, "w1"); mkdirSync(w1, { recursive: true });
      const { input } = makeInput("gate-in", { mode: "isolated", ...patch });
      input.tasks = [makeTask(w1, "t1", "src", 51201, "src/a.txt", "A", 20)];
      const r = await runParallelOrSerial(input);
      expect(r.modeUsed).toBe("serial");
      expect(r.fallbackReason).toBe(reason);
      expect(r.maxConcurrentActive).toBe(1);
      expect(r.overlapMs).toBe(0);
    }
  });

  it("3. isolated 写域重叠（src vs src/sub、共享 package-lock.json）→ WRITE_SCOPE_OVERLAP 回退串行", async () => {
    for (const [wp1, wp2] of [["src", "src/sub"], ["package-lock.json", "package-lock.json"]] as const) {
      const root = tempRoot("ov");
      const w1 = path.join(root, "w1"), w2 = path.join(root, "w2");
      mkdirSync(w1, { recursive: true }); mkdirSync(w2, { recursive: true });
      const { input } = makeInput("ov-in", { mode: "isolated" });
      input.tasks = [
        makeTask(w1, "t1", wp1, 51301, wp1 === "package-lock.json" ? "package-lock.json" : "src/x/a.txt", "A"),
        makeTask(w2, "t2", wp2, 51302, wp2 === "package-lock.json" ? "package-lock.json" : "src/sub/b.txt", "B"),
      ];
      const r = await runParallelOrSerial(input);
      expect(r.modeUsed).toBe("serial");
      expect(r.fallbackReason).toBe("WRITE_SCOPE_OVERLAP");
      expect(r.maxConcurrentActive).toBe(1);
      expect(r.overlapMs).toBe(0);
    }
  });

  it("4. isolated 隔离端口/临时目录冲突或任务数超 2 → 回退 serial（ISOLATION_CONFLICT / PARALLEL_LIMIT_EXCEEDED）", async () => {
    const root = tempRoot("iso-conf");
    const dirs3 = [0, 1, 2].map((i) => { const d = path.join(root, `w${i}`); mkdirSync(d, { recursive: true }); return d; });
    const { input } = makeInput("iso-conf-in", { mode: "isolated" });
    const tA = makeTask(dirs3[0]!, "a", "src", 51401, "src/a.txt", "A", 20);
    const tB = makeTask(dirs3[1]!, "b", "web", 51401, "web/b.txt", "B", 20); // 同端口 51401！
    input.tasks = [tA, tB];
    const r1 = await runParallelOrSerial(input);
    expect(r1.modeUsed).toBe("serial");
    expect(r1.fallbackReason).toBe("ISOLATION_CONFLICT");

    const { input: in3 } = makeInput("lim-in", { mode: "isolated" });
    in3.tasks = [
      makeTask(dirs3[0]!, "a", "src", 51411, "src/a.txt", "A", 20),
      makeTask(dirs3[1]!, "b", "web", 51412, "web/b.txt", "B", 20),
      makeTask(dirs3[2]!, "c", "docs", 51413, "docs/c.txt", "C", 20),
    ];
    const r2 = await runParallelOrSerial(in3);
    expect(r2.modeUsed).toBe("serial");
    expect(r2.fallbackReason).toBe("PARALLEL_LIMIT_EXCEEDED");
  });

  it("5. 合法 isolated 双任务：真实并发（maxConcurrentActive=2、overlapMs>0、overlapProven=true），集成严格 1 个且串行", async () => {
    const root = tempRoot("iso-real");
    const w1 = path.join(root, "w1"), w2 = path.join(root, "w2");
    mkdirSync(w1, { recursive: true }); mkdirSync(w2, { recursive: true });
    let integrateActive = 0, integrateMax = 0;
    const { input, integrationDir } = makeInput("iso-real-in", {
      mode: "isolated",
      integrate: async (ctx) => {
        integrateActive++;
        integrateMax = Math.max(integrateMax, integrateActive);
        await new Promise((r) => setTimeout(r, 30)); // 放大任何非串行调用窗口
        for (const rel of ctx.filesChanged) {
          const dst = path.join(ctx.integrationDir, rel);
          mkdirSync(path.dirname(dst), { recursive: true });
          writeFileSync(dst, readFileSync(path.join(ctx.workDir, rel), "utf8"), "utf8");
        }
        integrateActive--;
        return { ok: true };
      },
    });
    input.tasks = [
      makeTask(w1, "task-be", "src", 51501, "src/server.js", "module.exports=1", 140),
      makeTask(w2, "task-fe", "web", 51502, "web/app.js", "window.x=1", 140),
    ];
    const r = await runParallelOrSerial(input);
    expect(r.modeUsed).toBe("isolated");
    expect(r.fallbackReason).toBeNull();
    expect(r.h1BaselineApprovalRef).toBe("DEV-024");
    expect(r.maxConcurrentActive).toBe(2);
    expect(r.overlapMs).toBeGreaterThan(0);
    expect(r.overlapProven).toBe(true);
    expect(r.integratorCount).toBe(1);
    expect(integrateMax).toBe(1); // 实测 integrate 绝无并发调用
    expect(r.integrationLog).toHaveLength(2);
    expect(r.ok).toBe(true);
    expect(readFileSync(path.join(integrationDir, "src/server.js"), "utf8")).toBe("module.exports=1");
    expect(readFileSync(path.join(integrationDir, "web/app.js"), "utf8")).toBe("window.x=1");
  });

  it("6. 越界写域拦截：任务偷写 writePaths 之外的 package.json → scopeOk=false、outOfScopeFiles 记录、绝不集成该补丁", async () => {
    const root = tempRoot("oob");
    const w1 = path.join(root, "w1"); mkdirSync(w1, { recursive: true });
    const { input, integrationDir } = makeInput("oob-in");
    input.tasks = [{
      taskId: "bad-scope", writePaths: ["src/server.js"], workDir: w1,
      isolation: { port: 51601, tmpDir: path.join(w1, "t"), dbPath: path.join(w1, "d"), cacheDir: path.join(w1, "c") },
      run: async ({ workDir }) => {
        writeFileSync(path.join(workDir, "package.json"), JSON.stringify({ evil: true }), "utf8");
      },
    }];
    const r = await runParallelOrSerial(input);
    expect(r.tasks[0]!.scopeOk).toBe(false);
    expect(r.tasks[0]!.outOfScopeFiles).toContain("package.json");
    expect(r.tasks[0]!.integrated).toBe(false);
    expect(existsSync(path.join(integrationDir, "package.json"))).toBe(false);
    expect(r.ok).toBe(false);
  });

  it("7. 空任务数组安全返回 ok:true、integratorCount=0", async () => {
    const { input } = makeInput("empty", { mode: "isolated" });
    input.tasks = [];
    const r = await runParallelOrSerial(input);
    expect(r.ok).toBe(true);
    expect(r.tasks).toEqual([]);
    expect(r.integratorCount).toBe(0);
  });
});
