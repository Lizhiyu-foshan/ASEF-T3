// D01 配置契约测试（统筹执笔 2026-12-25）——测试受保护。
import { describe, it, expect, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..");
const SCRIPT = join(ROOT, "scripts/validate-daemon-config.mjs");
const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function runCfg(obj: unknown, type?: string): { status: number | null; out: string } {
  const d = mkdtempSync(join(tmpdir(), "d01-cfg-"));
  dirs.push(d);
  const fp = join(d, "cfg.json");
  writeFileSync(fp, JSON.stringify(obj), "utf8");
  const args = [SCRIPT, "--config", fp];
  if (type) args.push("--type", type);
  const r = spawnSync(process.execPath, args, { encoding: "utf8" });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
function example(name: string) {
  return JSON.parse(readFileSync(join(ROOT, "config", name), "utf8"));
}

describe("D01 配置 Schema 与策略校验", () => {
  it("示例 automation.config 与 daemon.config 均通过", () => {
    expect(runCfg(example("automation.config.example.json")).status).toBe(0);
    expect(runCfg(example("daemon.config.example.json")).status).toBe(0);
  });
  it("未知字段/非法 delivery_cap 拒绝", () => {
    const bad = { ...example("automation.config.example.json"), delivery_cap: "PUBLIC", extra: 1 };
    expect(runCfg(bad).status).toBe(1);
  });
  it("isolated 并行无 H1 批准引用拒绝；有引用且 max>=2 才通过", () => {
    const base = example("automation.config.example.json");
    const noRef = { ...base, parallel: { mode: "isolated", max_isolated_writers: 2 } };
    expect(runCfg(noRef).status).toBe(1);
    const withRef = { ...base, parallel: { mode: "isolated", max_isolated_writers: 2, h1_baseline_approval_ref: "H1-BASELINE-REV-1" } };
    expect(runCfg(withRef).status).toBe(0);
    const badMax = { ...base, parallel: { mode: "isolated", max_isolated_writers: 1, h1_baseline_approval_ref: "H1-X" } };
    expect(runCfg(badMax).status).toBe(1);
  });
  it("daemon host 必须回环（0.0.0.0 拒绝）", () => {
    const bad = { ...example("daemon.config.example.json"), host: "0.0.0.0" };
    expect(runCfg(bad).status).toBe(1);
  });
  it("未声明角色路由与重复 source id 拒绝", () => {
    const base = example("automation.config.example.json");
    expect(runCfg({ ...base, route_by_step: { ...base.route_by_step, api: "nonexistent-role" } }).status).toBe(1);
    const dup = { ...base, sources: [base.sources[1], { ...base.sources[2], id: base.sources[1].id }] };
    expect(runCfg(dup).status).toBe(1);
  });
});
