// TDD: 存量项目设计/测试角色必须读到基线真实源码摘要（因 cwd 隔离禁止读 cwd 外文件，须由程序内联），避免窄规格猜错既有响应字段破坏回归。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { readBaselineCodeExcerpt } from "../lib/r4-workflow-ops.mts";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ignore */ } } });

describe("基线源码内联摘要与存量契约保持", () => {
  it("readBaselineCodeExcerpt 收集 src/ 下源码（排除 test/data/node_modules），带相对路径标题，超预算标记截断", () => {
    const dir = mkdtempSync(join(tmpdir(), "base-ex-")); dirs.push(dir);
    mkdirSync(join(dir, "src/data"), { recursive: true });
    mkdirSync(join(dir, "test"), { recursive: true });
    writeFileSync(join(dir, "src/server.js"), "const page='success'; const reason='EXPIRED_ACCOUNT';\n", "utf8");
    writeFileSync(join(dir, "src/data/secret.json"), "{}", "utf8");
    writeFileSync(join(dir, "test/server.test.js"), "old test content", "utf8");
    const r = readBaselineCodeExcerpt({ dir, maxChars: 5000 });
    expect(r.ok).toBe(true);
    expect(r.text).toContain("src/server.js");
    expect(r.text).toContain("EXPIRED_ACCOUNT");
    expect(r.text).not.toContain("old test content");
    expect(r.text).not.toContain("secret.json");
    expect(r.truncated).toBe(false);
    expect(r.filesIncluded).toContain("src/server.js");

    writeFileSync(join(dir, "src/big.js"), "x".repeat(5000), "utf8");
    const r2 = readBaselineCodeExcerpt({ dir, maxChars: 200 });
    expect(r2.truncated).toBe(true);
    expect(r2.text.length).toBeLessThanOrEqual(200);
  });

  it("工作流契约：设计提示词与测试提示词均内联基线源码块，并要求既有未改接口字段/reason 逐字保留、时限变更改真实逻辑", () => {
    const wf = readFileSync(join(path.resolve(import.meta.dirname, "..", ".."), "workflows/asef-task-main-v1.ts"), "utf8");
    expect(wf).toContain('"readBaselineCodeExcerpt"');
    expect(wf).toContain("baselineCodeBlock");
    expect(wf).toContain("逐字保持一致");
    expect(wf).toContain("真实判定逻辑");
    expect(wf).toContain("技术实现细节严禁提问");
  });
});
