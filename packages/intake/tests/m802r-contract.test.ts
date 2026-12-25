// M8-02r 契约测试（统筹执笔 2026-12-24，backlog #M8-02 真实渠道适配器）——实现方不得修改。
// F01 边界整理（2026-12-25）：离线测试全部使用临时目录夹具（不依赖仓库根 test.log 或任何未跟踪文件）；
// GitHub Issues 映射逻辑离线注入 runner 验证；真实 gh 网络调用单列 LIVE 测试（ASEF_LIVE_GH=1 开启）。
import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIntake } from "../src/intake";
import {
  createPrdAdapter, createMinutesAdapter, createLogAdapter,
  createBugAdapter, createPrototypeAdapter,
} from "../src/adapters";
import { createGitHubIssuesAdapter } from "../src/github-issues";
import { replaySixSources } from "../src/replay";

const AT = "2026-12-23T00:00:00Z";
const REPO = "Lizhiyu-foshan/T3-Test";

const dirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "asef-m802r-"));
  dirs.push(d);
  return d;
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("六文件适配器（真实文件→v2 信封）", () => {
  it("PRD Markdown → REQUIREMENT_DOC 信封（APPROVED，含 clause_id）", () => {
    const dir = tempDir();
    const fp = join(dir, "prd.md");
    writeFileSync(fp, "# 登录\n\n## §1 单击登录\n单击登录 3 秒内成功页且仅一次请求\n\n## §2 过期账号\n过期账号显示失效提示\n", "utf8");
    const signals = createPrdAdapter(fp, { projectId: "p", status: "APPROVED", revision: "1" });
    expect(signals.length).toBeGreaterThanOrEqual(2);
    expect(signals[0]!.source).toBe("REQUIREMENT_DOC");
    expect(signals[0]!.document?.status).toBe("APPROVED");
  });

  it("MINUTES JSON → MINUTES 信封", () => {
    const fp = join(tempDir(), "minutes.json");
    writeFileSync(fp, JSON.stringify([{ at: "2026-12-20T00:00:00Z", excerpt: "决议：防连点", topicTag: "login", directive: "must" }]), "utf8");
    const signals = createMinutesAdapter(fp);
    expect(signals).toHaveLength(1);
    expect(signals[0]!.source).toBe("MINUTES");
  });

  it("LOG 文本 → LOG 信封（含 fingerprint）", () => {
    const fp = join(tempDir(), "app.log");
    writeFileSync(fp, "2026-12-20T00:00:00Z INFO click=100 submit=100\n2026-12-20T00:01:00Z ERROR click=100 submit=98\n", "utf8");
    const signals = createLogAdapter(fp, "fp-86");
    expect(signals.length).toBeGreaterThanOrEqual(1);
    expect(signals[0]!.source).toBe("LOG");
  });

  it("BUG JSON → BUG 信封（含 reproRef）", () => {
    const fp = join(tempDir(), "bugs.json");
    writeFileSync(fp, JSON.stringify({ bugId: "bug-86", reproSteps: "双击登录", expectedResult: "单次请求", actualResult: "两次请求" }), "utf8");
    const signals = createBugAdapter(fp);
    expect(signals).toHaveLength(1);
    expect(signals[0]!.source).toBe("BUG");
  });

  it("PROTOTYPE JSON → REFERENCE_PROTOTYPE 信封", () => {
    const fp = join(tempDir(), "proto.json");
    writeFileSync(fp, JSON.stringify({ url: "http://127.0.0.1:4901/prototype.html", viewportWidth: 375, notes: "单击按钮" }), "utf8");
    const signals = createPrototypeAdapter(fp);
    expect(signals).toHaveLength(1);
    expect(signals[0]!.source).toBe("REFERENCE_PROTOTYPE");
  });
});

describe("GitHub Issues 适配器（离线映射＋参数校验）", () => {
  it("离线注入 gh 输出 → IM 信封数组，sha256 content_hash 与定位正确", () => {
    const fakeRunner = () => JSON.stringify([
      { number: 2, title: "登录无响应", body: "375px 单击无反应", state: "OPEN" },
    ]);
    const signals = createGitHubIssuesAdapter(REPO, fakeRunner).fetch(5);
    expect(Array.isArray(signals)).toBe(true);
    expect(signals).toHaveLength(1);
    expect(signals[0]!.source).toBe("IM");
    expect(signals[0]!.content_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(signals[0]!.source_object_id).toBe("issue-2");
  });

  it("非法参数拒绝（空 repo、非正 limit）", () => {
    expect(() => createGitHubIssuesAdapter("  ")).toThrow();
    const a = createGitHubIssuesAdapter(REPO, fakeNoop);
    expect(() => a.fetch(0)).toThrow(RangeError);
  });
});
const fakeNoop = () => "[]";

describe("六源回放（六适配器→intake→replaySixSources）", () => {
  it("六源各产信封 → ingest 全 ACCEPTED（离线确定性）", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "prd.md"), "# 登录\n\n## §1 单击登录\n单击登录 3 秒内成功页且仅一次请求\n\n## §2 过期账号\n过期账号显示失效提示\n", "utf8");
    writeFileSync(join(dir, "minutes.json"), JSON.stringify([{ at: "2026-12-20", excerpt: "决议：防连点" }]), "utf8");
    writeFileSync(join(dir, "app.log"), "2026-12-20T00:00:00Z INFO click=100 submit=100\n", "utf8");
    writeFileSync(join(dir, "bugs.json"), JSON.stringify({ bugId: "b1", reproSteps: "双击", expectedResult: "一次", actualResult: "两次" }), "utf8");
    writeFileSync(join(dir, "proto.json"), JSON.stringify({ url: "http://127.0.0.1:4901/prototype.html", viewportWidth: 375, notes: "单击按钮" }), "utf8");

    const intake = createIntake(() => AT);
    const adapters = {
      prd: createPrdAdapter(join(dir, "prd.md"), { projectId: "p", status: "APPROVED", revision: "1" }),
      minutes: createMinutesAdapter(join(dir, "minutes.json")),
      log: createLogAdapter(join(dir, "app.log"), "fp"),
      bug: createBugAdapter(join(dir, "bugs.json")),
      prototype: createPrototypeAdapter(join(dir, "proto.json")),
      issues: createGitHubIssuesAdapter(REPO, () => JSON.stringify([{ number: 99, title: "离线夹具 Issue", body: "body", state: "OPEN" }])).fetch(1),
    };
    const result = replaySixSources(adapters, intake);
    expect(result.accepted).toBeGreaterThanOrEqual(6);
    expect(result.duplicate).toBeGreaterThanOrEqual(0);
    expect(result.quarantined).toBeGreaterThanOrEqual(0);
  });
});

// LIVE 组（单列证据，不混入离线 CI 门禁）：ASEF_LIVE_GH=1 npx vitest run packages/intake/tests/m802r-contract.test.ts
describe("LIVE GitHub Issues 真实接入（需 gh 认证＋网络，ASEF_LIVE_GH=1）", () => {
  it.runIf(process.env.ASEF_LIVE_GH === "1")("gh issue list → 信封数组（真实 API）", () => {
    const signals = createGitHubIssuesAdapter(REPO).fetch(5);
    expect(Array.isArray(signals)).toBe(true);
    if (signals.length > 0) {
      expect(signals[0]!.source).toBe("IM");
      expect(signals[0]!.content_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });
});
