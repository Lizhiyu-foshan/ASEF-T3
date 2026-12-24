// M8-02r 契约测试（统筹执笔 2026-12-24，backlog #M8-02 真实渠道适配器）——实现方不得修改。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createIntake, mergeSignals } from "../src/intake";
import { normalizeSignal } from "../src/normalize";
import {
  createPrdAdapter, createMinutesAdapter, createLogAdapter,
  createBugAdapter, createPrototypeAdapter, createGitHubIssuesAdapter,
} from "../src/adapters";
import { createGitHubIssuesAdapter as createGhAdapter } from "../src/github-issues";
import { replaySixSources } from "../src/replay";

const FIX = resolve(__dirname, "..", "..", "..", "..", "test-fixtures");

// ── 六文件适配器（新建 src/adapters.ts）──
import {
  createPrdAdapter, createMinutesAdapter, createLogAdapter,
  createBugAdapter, createPrototypeAdapter,
} from "../src/adapters";
import { replaySixSources } from "../src/replay";

describe("六文件适配器（真实文件→v2 信封）", () => {
  const fixtureDir = resolve(__dirname, "..", "..", "..", "..", "test-fixtures");

  it("PRD Markdown → REQUIREMENT_DOC 信封（APPROVED，含 clause_id）", () => {
    const md = "# 登录\n\n## §1 单击登录\n单击登录 3 秒内成功页且仅一次请求\n\n## §2 过期账号\n过期账号显示失效提示\n";
    const dir = resolve(fixtureDir, "prd-test");
    const fs = require("node:fs");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(resolve(dir, "prd.md"), md, "utf8");
    const signals = createPrdAdapter(resolve(dir, "prd.md"), { projectId: "p", status: "APPROVED", revision: "1" });
    expect(signals.length).toBeGreaterThanOrEqual(2);
    expect(signals[0].source).toBe("REQUIREMENT_DOC");
    expect(signals[0].document?.status).toBe("APPROVED");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("MINUTES JSON → MINUTES 信封", () => {
    const dir = resolve(fixtureDir, "minutes-test");
    const fs = require("node:fs");
    fs.mkdirSync(dir, { recursive: true });
    const fp = resolve(dir, "minutes.json");
    fs.writeFileSync(fp, JSON.stringify([{ at: "2026-12-20T00:00:00Z", excerpt: "决议：防连点", topicTag: "login", directive: "must" }]), "utf8");
    const signals = createMinutesAdapter(fp);
    expect(signals).toHaveLength(1);
    expect(signals[0].source).toBe("MINUTES");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("LOG 文本 → LOG 信封（含 fingerprint）", () => {
    const dir = resolve(fixtureDir, "log-test");
    const fs = require("node:fs");
    fs.mkdirSync(dir, { recursive: true });
    const fp = resolve(dir, "app.log");
    fs.writeFileSync(fp, "2026-12-20T00:00:00Z INFO click=100 submit=100\n2026-12-20T00:01:00Z ERROR click=100 submit=98\n", "utf8");
    const signals = createLogAdapter(fp, "fp-86");
    expect(signals.length).toBeGreaterThanOrEqual(1);
    expect(signals[0].source).toBe("LOG");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("BUG JSON → BUG 信封（含 reproRef）", () => {
    const dir = resolve(fixtureDir, "bug-test");
    const fs = require("node:fs");
    fs.mkdirSync(dir, { recursive: true });
    const fp = resolve(dir, "bugs.json");
    fs.writeFileSync(fp, JSON.stringify({ bugId: "bug-86", reproSteps: "双击登录", expectedResult: "单次请求", actualResult: "两次请求" }), "utf8");
    const signals = createBugAdapter(fp);
    expect(signals).toHaveLength(1);
    expect(signals[0].source).toBe("BUG");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("PROTOTYPE JSON → REFERENCE_PROTOTYPE 信封", () => {
    const dir = resolve(fixtureDir, "proto-test");
    const fs = require("node:fs");
    fs.mkdirSync(dir, { recursive: true });
    const fp = resolve(dir, "proto.json");
    fs.writeFileSync(fp, JSON.stringify({ url: "http://127.0.0.1:4901/prototype.html", viewportWidth: 375, notes: "单击按钮" }), "utf8");
    const signals = createPrototypeAdapter(fp);
    expect(signals).toHaveLength(1);
    expect(signals[0].source).toBe("REFERENCE_PROTOTYPE");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("GitHub Issues 真实适配器（gh CLI）", () => {
  it("gh issue list → 信封数组（真实 API——需 gh 认证＋网络）", () => {
    const adapter = createGitHubIssuesAdapter("Lizhiyu-foshan/T3-ASEF");
    const signals = adapter.fetch(5);
    expect(Array.isArray(signals)).toBe(true);
    if (signals.length > 0) {
      expect(signals[0].source).toBe("IM"); // Issues→IM 渠道类
      expect(signals[0].content_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });
});

// ── 六源回放（新建 src/replay.ts）──
import { replaySixSources } from "../src/replay";
const AT = "2026-12-23T00:00:00Z";

describe("六源回放（六适配器→intake→mergeSignals）", () => {
  it("六源各产信封 → ingest 全 ACCEPTED → mergeSignals 归并", () => {
    const intake = createIntake(() => AT);
    const adapters = {
      prd: createPrdAdapter("test-prd.md", { projectId: "p", status: "APPROVED", revision: "1" }),
      minutes: createMinutesAdapter("test-min.json"),
      log: createLogAdapter("test.log", "fp"),
      bug: createBugAdapter("test-bugs.json"),
      prototype: createPrototypeAdapter("test-proto.json"),
      issues: createGitHubIssuesAdapter("Lizhiyu-foshan/T3-ASEF"),
    };
    const result = replaySixSources(adapters, intake);
    expect(result.accepted).toBeGreaterThanOrEqual(6);
    expect(result.duplicate).toBeGreaterThanOrEqual(0);
    expect(result.quarantined).toBeGreaterThanOrEqual(0);
  });
});
