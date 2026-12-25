// 监控目录默认规则测试（DEV-024 D-B 用户原话：安装/配置时指定，或默认项目目录下的 swarm-inbox）——统筹执笔。
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveInboxDir, ensureInboxDir } from "../lib/resolve-inbox.mts";

describe("监控目录解析规则（DEV-024）", () => {
  it("省略 inbox 时默认 <workspace>/swarm-inbox", () => {
    const ws = "D:/some/proj";
    expect(resolveInboxDir({ workspace: ws })).toBe(resolve(ws, "swarm-inbox"));
  });
  it("显式指定 inbox 时优先用指定路径（支持迁移到新机器/新目录）", () => {
    expect(resolveInboxDir({ workspace: "D:/proj", inbox: "E:/shared/inbox" })).toBe(resolve("E:/shared/inbox"));
    expect(resolveInboxDir({ workspace: "D:/proj", inbox: "  " })).toBe(resolve("D:/proj", "swarm-inbox"));
  });
  it("ensureInboxDir 幂等创建目录", () => {
    const base = mkdtempSync(join(tmpdir(), "inbox-resolve-"));
    try {
      const ws = join(base, "proj");
      const d = ensureInboxDir({ workspace: ws });
      expect(d).toBe(resolve(ws, "swarm-inbox"));
      expect(existsSync(d)).toBe(true);
      expect(existsSync(dirnameNonEmpty(d))).toBe(true);
      expect(ensureInboxDir({ workspace: ws })).toBe(d);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
  it("project.config.schema 允许 paths.inbox 可选配置", () => {
    const s = JSON.parse(readFileSync("config/project.config.schema.json", "utf8"));
    expect(s.properties.project.properties.paths.properties.inbox).toBeDefined();
  });
});

function dirnameNonEmpty(p: string) { return p; }
