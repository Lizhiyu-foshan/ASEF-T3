// 测试不可变哈希守卫自测（2026-12-25 沙箱测试被删事件后机制）——统筹执笔。
import { describe, it, expect, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..");
const SCRIPT = join(ROOT, "scripts/check-test-integrity.cjs");
const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function mkSandbox(): string {
  const root = mkdtempSync(join(tmpdir(), "tig-"));
  dirs.push(root);
  mkdirSync(join(root, "packages/foo/tests"), { recursive: true });
  writeFileSync(join(root, "packages/foo/tests/a.test.ts"), "test('a',()=>{});\n", "utf8");
  writeFileSync(join(root, "packages/foo/tests/b.test.ts"), "test('b',()=>{});\n", "utf8");
  return root;
}
function run(mode: string, manifest: string, root: string, extra: string[] = []) {
  return spawnSync(process.execPath, [SCRIPT, mode, manifest, root, ...extra], { encoding: "utf8" });
}

describe("测试不可变守卫", () => {
  it("快照后未改动 → verify 通过", () => {
    const sb = mkSandbox();
    const m = join(sb, "manifest.json");
    expect(run("snapshot", m, sb).status).toBe(0);
    expect(run("verify", m, sb).status).toBe(0);
  });
  it("删除受保护测试 → verify 拒绝（MISSING）", () => {
    const sb = mkSandbox();
    const m = join(sb, "manifest.json");
    run("snapshot", m, sb);
    unlinkSync(join(sb, "packages/foo/tests/a.test.ts"));
    const r = run("verify", m, sb);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("MISSING/DELETED");
  });
  it("篡改测试内容 → verify 拒绝（MODIFIED）", () => {
    const sb = mkSandbox();
    const m = join(sb, "manifest.json");
    run("snapshot", m, sb);
    writeFileSync(join(sb, "packages/foo/tests/b.test.ts"), "test('b',()=>{}); // changed\n", "utf8");
    const r = run("verify", m, sb);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("MODIFIED");
  });
  it("偷加测试文件未声明 → 拒绝；声明 allow-new 后通过", () => {
    const sb = mkSandbox();
    const m = join(sb, "manifest.json");
    run("snapshot", m, sb);
    const rel = "packages/foo/tests/new.test.ts";
    writeFileSync(join(sb, rel), "test('n',()=>{});\n", "utf8");
    expect(run("verify", m, sb).status).toBe(1);
    expect(run("verify", m, sb, ["--allow-new", rel]).status).toBe(0);
  });
});
