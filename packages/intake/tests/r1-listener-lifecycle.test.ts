// DEV-033 / R1 监听器生命周期、分页、撤权与源周期配置生效回归测试（新写，非受保护旧件）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIntake } from "../src/intake";
import { createPrdAdapter } from "../src/adapters";
import { createDirectoryListener } from "../src/listeners/directory";
import { createGitHubPoller, type GitHubIssueItem } from "../src/listeners/github-poll";
import { createMemoryStore } from "../src/listeners/store";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 25 }); });
function tempDir(p = "r1-lis-") { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; }
const fixedNow = () => "2026-12-28T00:00:00.000Z";

describe("R1-1 PRD 权威状态统一：守护运行入口统一默认 DRAFT（不进提案），库直调兼容受保护 M8 默认", () => {
  it("运行入口策略 resolveRuntimePrdDefaultStatus 默认 DRAFT 同时作用于目录 .md 与文件 PRD；DRAFT 经分流不可进提案；显式 APPROVED 两者一致", async () => {
    const { resolveRuntimePrdDefaultStatus } = await import("../src/adapters");
    const { classifyChannelEnvelope } = await import("../src/im-channel");
    const fp = join(tempDir(), "prd.md");
    writeFileSync(fp, "# PRD\n\n## 登录\n单击登录成功\n", "utf8");

    // 运行入口默认统一 DRAFT
    const policyDefault = resolveRuntimePrdDefaultStatus({});
    expect(policyDefault).toBe("DRAFT");
    const fDefault = createPrdAdapter(fp, { projectId: "p" }, { defaultStatus: policyDefault });
    expect(fDefault[0]!.document?.status).toBe("DRAFT");
    expect(classifyChannelEnvelope(fDefault[0]!).proposalEligible).toBe(false);

    const dir = tempDir();
    writeFileSync(join(dir, "a.md"), "目录需求", "utf8");
    const dl = createDirectoryListener({ projectId: "p", rootDir: dir, stabilityMs: 0, store: createMemoryStore(), defaultDocumentStatus: policyDefault });
    const de = dl.poll().emitted[0]!;
    expect((de.document as { status: string }).status).toBe("DRAFT");
    expect(classifyChannelEnvelope(de as never).proposalEligible).toBe(false);

    // 显式批准时两条路径均为 APPROVED
    const policyApproved = resolveRuntimePrdDefaultStatus({ prd_default_status: "APPROVED" });
    expect(policyApproved).toBe("APPROVED");
    expect(createPrdAdapter(fp, { projectId: "p" }, { defaultStatus: policyApproved })[0]!.document?.status).toBe("APPROVED");
    const dlApp = createDirectoryListener({ projectId: "p", rootDir: dir, stabilityMs: 0, store: createMemoryStore(), defaultDocumentStatus: policyApproved });
    expect((dlApp.poll().emitted[0]!.document as { status: string }).status).toBe("APPROVED");

    // 说明：受保护 M8 契约（m8-gap-intake-contract.test.mts:166,176）锁定库直调 createPrdAdapter(fp) 默认 APPROVED，
    // 此处不擅改受保护测试；运行期统一由 asefd 以 policyDefault=DRAFT 保证。
    expect(createPrdAdapter(fp, { projectId: "p" })[0]!.document?.status).toBe("APPROVED");
  });
});

describe("R1-2 GitHub 轮询：分页、标签/评论/更新时间变化、消失=关闭、重现=重开", () => {
  it("开放列表依次有该项→消失→重现：分别产生创建、关闭、重开 3 个递增修订事件（不再是 1,0,0）", () => {
    const item: GitHubIssueItem = { number: 7, title: "工单标题", body: "正文", state: "OPEN" };
    let current: GitHubIssueItem[] = [item];
    const l = createGitHubPoller({
      projectId: "p-gh", repo: "o/r", sourceInstanceId: "gh-life-1", nowUtc: fixedNow,
      store: createMemoryStore(),
      fetchIssues: () => current,
    });
    const r1 = l.poll();
    expect(r1.emitted).toHaveLength(1);

    current = []; // 从开放列表消失（拉取成功，非 offline）
    const r2 = l.poll();
    expect(r2.emitted.length).toBe(1); // 旧实现为 0！

    current = [item]; // 原样重现
    const r3 = l.poll();
    expect(r3.emitted.length).toBe(1); // 旧实现为 0！

    expect(r2.emitted[0]!.source_object_id).toBe(r1.emitted[0]!.source_object_id);
    expect(r3.emitted[0]!.source_object_id).toBe(r1.emitted[0]!.source_object_id);
    expect(Number(r2.emitted[0]!.source_revision)).toBeGreaterThan(Number(r1.emitted[0]!.source_revision));
    expect(Number(r3.emitted[0]!.source_revision)).toBeGreaterThan(Number(r2.emitted[0]!.source_revision));
    expect(r2.emitted[0]!.delivery_id).not.toBe(r1.emitted[0]!.delivery_id);
    const combined = JSON.stringify(r2.emitted[0]);
    expect(combined.toUpperCase()).toContain("CLOSED");
    expect(JSON.stringify(r3.emitted[0]).toUpperCase()).toContain("OPEN");

    // 三个事件均可通过真实 intake 入库
    const intake = createIntake(fixedNow);
    for (const e of [r1.emitted[0]!, r2.emitted[0]!, r3.emitted[0]!]) expect(intake.ingest(e).status).toBe("ACCEPTED");
    // 重现后仍在列表 -> 0 重复；再次消失 -> 1 次关闭；持续消失 -> 0 重复刷关闭
    expect(l.poll().emitted).toHaveLength(0);
    current = [];
    expect(l.poll().emitted).toHaveLength(1);
    expect(l.poll().emitted).toHaveLength(0);
  });

  it("分页拉取超过单页大小的 Issue（fetchIssuesPage 分页直到短页）", () => {
    const all: GitHubIssueItem[] = Array.from({ length: 5 }, (_, i) => ({ number: i + 1, title: "t" + i, body: "b" + i, state: "OPEN" }));
    const pagesAsked: number[] = [];
    const l = createGitHubPoller({
      projectId: "p-page", repo: "o/r", sourceInstanceId: "gh-page-1", nowUtc: fixedNow, store: createMemoryStore(),
      perPage: 2,
      fetchIssuesPage: (_repo, q) => { pagesAsked.push(q.page); return all.slice((q.page - 1) * q.perPage, q.page * q.perPage); },
    } as never);
    const r = l.poll();
    expect(r.emitted).toHaveLength(5);
    expect(pagesAsked).toEqual([1, 2, 3]);
  });

  it("labels / comments / updatedAt 变化也触发新版本（不只是 number/title/body/state）", () => {
    let issue: GitHubIssueItem = { number: 11, title: "T", body: "B", state: "OPEN", labels: ["bug"], comments: [] };
    const l = createGitHubPoller({
      projectId: "p-rich", repo: "o/r", sourceInstanceId: "gh-rich-1", nowUtc: fixedNow, store: createMemoryStore(),
      fetchIssues: () => [issue],
    });
    expect(l.poll().emitted).toHaveLength(1);
    issue = { ...issue, labels: ["bug", "p0"] };
    expect(l.poll().emitted).toHaveLength(1); // 标签变化
    issue = { ...issue, comments: [{ body: "补充复现步骤", author: "u1", updatedAt: "2026-12-28T01:00:00Z" }] };
    expect(l.poll().emitted).toHaveLength(1); // 新增评论
    issue = { ...issue, updatedAt: "2026-12-28T02:00:00Z" };
    expect(l.poll().emitted).toHaveLength(1); // updatedAt 变化（即便其余相同也不漏外部元数据变更）
  });

  it("intake_label 与 branch 在轮询入口生效：信封带 intake_label 路由标记，branch HEAD 基线变化产生基线事件", () => {
    let headSha = "a".repeat(40);
    const l = createGitHubPoller({
      projectId: "p-cfg", repo: "o/r", sourceInstanceId: "gh-cfg-1", nowUtc: fixedNow, store: createMemoryStore(),
      branch: "release/x", intakeLabel: "asef-intake",
      fetchIssues: () => [{ number: 2, title: "需求", body: "正文", state: "OPEN", labels: ["asef-intake"] }],
      fetchBranchHead: () => headSha,
    } as never);
    const r1 = l.poll();
    expect(r1.emitted.length).toBeGreaterThanOrEqual(1);
    expect(r1.emitted.some((e) => JSON.stringify(e).includes("asef-intake"))).toBe(true);
    const issueEvt = r1.emitted.find((e) => String(e.source_object_id).startsWith("issue-"))!;
    expect(issueEvt).toBeDefined();
    const beforeCount = l.poll().emitted.length;
    expect(beforeCount).toBe(0);
    headSha = "b".repeat(40);
    const r2 = l.poll();
    expect(r2.emitted.some((e) => String(e.source_object_id).includes("branch") && JSON.stringify(e).includes(headSha))).toBe(true);
  });

  it("默认 gh 参数构造器：--state all、富字段（labels/comments/updatedAt）与合理 limit（非 50）", async () => {
    const mod = await import("../src/listeners/github-poll");
    const buildArgs = (mod as any).buildGhIssueListArgs;
    expect(typeof buildArgs).toBe("function");
    const args: string[] = buildArgs("o/r", {});
    expect(args.join(" ")).toContain("--state all");
    const jsonIdx = args.indexOf("--json");
    expect(args[jsonIdx + 1]).toContain("labels");
    expect(args[jsonIdx + 1]).toContain("comments");
    expect(args[jsonIdx + 1]).toContain("updatedAt");
    const limitIdx = args.indexOf("--limit");
    expect(Number(args[limitIdx + 1])).toBeGreaterThan(50);
  });
});

describe("R1-3 授权撤回停用来源与源轮询周期实际生效", () => {
  it("isRevoked 后目录与 GitHub 监听器均停止发出且不改游标，不混入离线删除", () => {
    let revoked = false;
    const dir = tempDir();
    writeFileSync(join(dir, "a.md"), "v1", "utf8");
    const dl = createDirectoryListener({
      projectId: "p-rev", rootDir: dir, sourceInstanceId: "dir-rev", stabilityMs: 0, store: createMemoryStore(),
      isRevoked: () => revoked,
    } as never);
    expect(dl.poll().emitted).toHaveLength(1);
    revoked = true;
    writeFileSync(join(dir, "b.md"), "revoked 后新文件", "utf8");
    for (let i = 0; i < 3; i++) {
      const r = dl.poll();
      expect(r.emitted).toHaveLength(0);
      expect(r.stats.revoked).toBe(true);
    }
    revoked = false; // 恢复授权后，撤回期间落下的文件能被重新采到（未偷跑游标）
    expect(dl.poll().emitted.length).toBeGreaterThanOrEqual(1);

    let ghRevoked = false;
    const gl = createGitHubPoller({
      projectId: "p-revg", repo: "o/r", sourceInstanceId: "gh-rev", nowUtc: fixedNow, store: createMemoryStore(),
      fetchIssues: () => [{ number: 1, title: "x", body: "y", state: "OPEN" }],
      isRevoked: () => ghRevoked,
    } as never);
    expect(gl.poll().emitted).toHaveLength(1);
    ghRevoked = true;
    expect(gl.poll().emitted).toHaveLength(0);
    expect(gl.poll().stats.revoked).toBe(true);
  });

  it("源轮询周期解析与门控：per-source poll_ms 覆盖 poll_defaults，respect directory_rescan_ms / github_poll_ms / bot_poll_ms", async () => {
    const mod = await import("../../../scripts/lib/poll-schedule.mts");
    expect(typeof mod.resolveSourcePollIntervalMs).toBe("function");
    expect(typeof mod.shouldPollSource).toBe("function");
    expect(typeof mod.createIntervalGatedPoller).toBe("function");
    const defaults = { directory_stability_ms: 200, directory_rescan_ms: 10000, github_poll_ms: 60000, bot_poll_ms: 5000 };
    expect(mod.resolveSourcePollIntervalMs({ kind: "directory" }, defaults, 200)).toBe(10000);
    expect(mod.resolveSourcePollIntervalMs({ kind: "github" }, defaults, 200)).toBe(60000);
    expect(mod.resolveSourcePollIntervalMs({ kind: "bot" }, defaults, 200)).toBe(5000);
    expect(mod.resolveSourcePollIntervalMs({ kind: "github", poll_ms: 700 }, defaults, 200)).toBe(700);
    expect(mod.resolveSourcePollIntervalMs({ kind: "github", poll_interval_ms: 900 }, defaults, 200)).toBe(900);
    expect(mod.resolveEffectiveIntervalMs({ kind: "directory" }, { directory_rescan_ms: 300000 }, { explicitLoopPollMs: 150 })).toBe(150);
    expect(mod.resolveEffectiveIntervalMs({ kind: "directory" }, { directory_rescan_ms: 10000 }, {})).toBe(10000);
    expect(mod.resolveEffectiveIntervalMs({ kind: "github" }, defaults, { explicitLoopPollMs: 150 })).toBe(60000);

    let t = 1000;
    let realCalls = 0;
    const gated = mod.createIntervalGatedPoller({ id: "g1", intervalMs: 1000, nowMs: () => t, poll: () => { realCalls++; return { emitted: [{ n: realCalls }], stats: {} }; } });
    expect(gated.poll().emitted).toHaveLength(1); // 首次立即采
    expect(gated.poll().emitted).toHaveLength(0); // 100ms 未到周期不采
    expect(realCalls).toBe(1);
    t += 1001;
    expect(gated.poll().emitted).toHaveLength(1);
    expect(realCalls).toBe(2);
  });
});
