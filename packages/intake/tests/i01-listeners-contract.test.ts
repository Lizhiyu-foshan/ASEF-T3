// I01 监听器契约测试（统筹执笔 2026-12-25，DEV-024 D-B：T3 Chat 模拟机器人＋目录＋GitHub 增量）——实现方不得修改。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIntake } from "../src/intake";
import { createGitHubIssuesAdapter } from "../src/github-issues";
import { createMemoryStore, createFileStore } from "../src/listeners/store";
import { createT3ChatListener } from "../src/listeners/t3chat";
import { createDirectoryListener } from "../src/listeners/directory";
import { createGitHubPoller, type GitHubIssueItem } from "../src/listeners/github-poll";

const AT = "2026-12-25T08:00:00.000Z";
const fixedNow = () => AT;
const dirs: string[] = [];
function tempDir(prefix = "i01-") {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function ingestAll(intake: ReturnType<typeof createIntake>, envelopes: Array<Record<string, unknown>>) {
  return envelopes.map((e) => intake.ingest(e));
}

describe("I01-A T3 Chat Room Bot 监听器", () => {
  it("只把 user 消息转提案，assistant 回声全部过滤且能通过 intake 入库", () => {
    const inst = "t3chat-a1-" + Math.random().toString(36).slice(2, 8);
    const l = createT3ChatListener({
      projectId: "proj-chat-1",
      threadIds: ["thread-1"],
      sourceInstanceId: inst,
      nowUtc: fixedNow,
      store: createMemoryStore(),
      showThread: () => ({
        messages: [
          { role: "user", runId: "r1", text: "登录按钮在手机上点不动" },
          { role: "assistant", runId: "r1", text: "AI 回复：我来帮你看看" },
          { role: "assistant", runId: "r1b", text: "AI 自我总结不应开单" },
        ],
      }),
    });
    const r = l.poll();
    expect(r.emitted).toHaveLength(1);
    expect(r.emitted[0]!.source).toBe("IM");
    expect(r.emitted[0]!.source_instance).toBe(inst);
    expect(r.stats.skippedEcho).toBeGreaterThanOrEqual(2);

    const intake = createIntake(fixedNow);
    const receipts = ingestAll(intake, r.emitted);
    expect(receipts[0]!.status).toBe("ACCEPTED");
  });

  it("同一修订重复轮询 0 重复发出，且内容未变时跨实例重启也不重复发（游标持久化）", () => {
    const dir = tempDir();
    const storePath = join(dir, "cursor.json");
    const inst = "t3chat-persist-" + Math.random().toString(36).slice(2, 8);
    const show = () => ({ messages: [{ role: "user", runId: "r-p1", text: "故障：导出按钮点了没反应" }] });
    const l1 = createT3ChatListener({ projectId: "proj-p", threadIds: ["t-p"], sourceInstanceId: inst, nowUtc: fixedNow, store: createFileStore(storePath), showThread: show });
    expect(l1.poll().emitted).toHaveLength(1);
    expect(l1.poll().emitted).toHaveLength(0);

    // 重启：新 store 实例 + 新监听器实例读取同一持久化文件
    const l2 = createT3ChatListener({ projectId: "proj-p", threadIds: ["t-p"], sourceInstanceId: inst, nowUtc: fixedNow, store: createFileStore(storePath), showThread: show });
    const r2 = l2.poll();
    expect(r2.emitted).toHaveLength(0);
    expect(Number(r2.stats.unchanged)).toBeGreaterThanOrEqual(1);
  });

  it("用户消息被修改（同 runId 新文本）生成单调递增 revision 的 UPSERT，intake getCurrent 反映新内容", () => {
    const inst = "t3chat-edit-" + Math.random().toString(36).slice(2, 8);
    let text = "原需求：导出 Excel";
    const l = createT3ChatListener({
      projectId: "proj-edit", threadIds: ["t-e"], sourceInstanceId: inst, nowUtc: fixedNow, store: createMemoryStore(),
      showThread: () => ({ messages: [{ role: "user", runId: "run-edit-1", text }] }),
    });
    const r1 = l.poll();
    expect(r1.emitted).toHaveLength(1);
    text = "修订需求：导出 CSV 且 3 秒内完成";
    const r2 = l.poll();
    expect(r2.emitted).toHaveLength(1);
    const e1 = r1.emitted[0]!, e2 = r2.emitted[0]!;
    expect(e1.source_object_id).toBe(e2.source_object_id);
    expect(Number(e2.source_revision)).toBeGreaterThan(Number(e1.source_revision));
    expect(e2.delivery_id).not.toBe(e1.delivery_id);

    const intake = createIntake(fixedNow);
    expect(intake.ingest(e1).status).toBe("ACCEPTED");
    expect(intake.ingest(e2).status).toBe("ACCEPTED");
    const cur = intake.getCurrent("proj-edit", inst, String(e1.source_object_id)) as { excerpt?: string } | null;
    expect(String(cur?.excerpt ?? "")).toContain("CSV");
  });

  it("triggerKeyword 只放行匹配关键词的需求消息，非触发消息不产出信封", () => {
    const l = createT3ChatListener({
      projectId: "proj-kw", threadIds: ["t-k"], triggerKeyword: "故障", nowUtc: fixedNow, store: createMemoryStore(),
      sourceInstanceId: "t3chat-kw-" + Math.random().toString(36).slice(2, 8),
      showThread: () => ({ messages: [
        { role: "user", runId: "k1", text: "今天天气不错闲聊" },
        { role: "user", runId: "k2", text: "报了故障以后想看处理人" },
      ] }),
    });
    const r = l.poll();
    expect(r.emitted).toHaveLength(1);
    expect(String(r.emitted[0]!.excerpt)).toContain("故障");
  });

  it("线程拉取报错记 offline/errors，不误删已跟踪事项", () => {
    let fail = false;
    const l = createT3ChatListener({
      projectId: "proj-off", threadIds: ["t-off"], nowUtc: fixedNow, store: createMemoryStore(),
      sourceInstanceId: "t3chat-off-" + Math.random().toString(36).slice(2, 8),
      showThread: () => { if (fail) throw new Error("t3 offline"); return { messages: [{ role: "user", runId: "o1", text: "故障一" }] }; },
    });
    expect(l.poll().emitted).toHaveLength(1);
    fail = true;
    const r2 = l.poll();
    expect(r2.emitted).toHaveLength(0);
    expect(r2.emitted.some((e) => e.operation === "DELETE")).toBe(false);
  });

  it("跨项目隔离：两个项目同样文本不会合并到对方名下", () => {
    const store = createMemoryStore();
    const mk = (pid: string) => createT3ChatListener({
      projectId: pid, threadIds: ["shared-t"], nowUtc: fixedNow, store,
      sourceInstanceId: "t3chat-cross-" + pid,
      showThread: () => ({ messages: [{ role: "user", runId: "cross-r", text: "同名消息内容" }] }),
    });
    const eA = mk("proj-A-" + Math.random().toString(36).slice(2, 6)).poll().emitted[0]!;
    const eB = mk("proj-B-" + Math.random().toString(36).slice(2, 6)).poll().emitted[0]!;
    expect(eA.delivery_id).not.toBe(eB.delivery_id);
    const intake = createIntake(fixedNow);
    expect(intake.ingest(eA).status).toBe("ACCEPTED");
    expect(intake.ingest(eB).status).toBe("ACCEPTED");
  });
});

describe("I01-B 目录监听器（稳定窗口＋失联不误删＋修订与删除）", () => {
  it("稳定窗口未过不读取，满 stabilityMs 后产出合法 DRAFT 需求文档且 intake ACCEPTED", () => {
    const root = tempDir("i01-inbox-");
    const fp = join(root, "需求.md");
    writeFileSync(fp, "# 需求\n需要登录后显示处理人", "utf8");
    let t = 1_000_000;
    const l = createDirectoryListener({ projectId: "dir-p1", rootDir: root, stabilityMs: 2000, nowMs: () => t, nowUtc: fixedNow, sourceInstanceId: "dir-t1-" + Math.random().toString(36).slice(2, 6), store: createMemoryStore() });

    expect(l.poll().emitted).toHaveLength(0); // 首见未稳定
    t += 2500;
    const r2 = l.poll();
    expect(r2.emitted).toHaveLength(1);
    const doc = r2.emitted[0]!.document as { status?: string };
    expect(r2.emitted[0]!.source).toBe("REQUIREMENT_DOC");
    expect(doc.status).toBe("DRAFT");
    const intake = createIntake(fixedNow);
    expect(intake.ingest(r2.emitted[0]!).status).toBe("ACCEPTED");
  });

  it("临时文件忽略；同内容重复扫描不重复发；内容改写后产生新版本", () => {
    const root = tempDir("i01-dir2-");
    writeFileSync(join(root, "a.md"), "版本一内容", "utf8");
    writeFileSync(join(root, "b.md.tmp"), "半写临时文件", "utf8");
    writeFileSync(join(root, ".hidden"), "隐藏文件", "utf8");
    const l = createDirectoryListener({ projectId: "dir-p2", rootDir: root, stabilityMs: 0, nowUtc: fixedNow, store: createMemoryStore(), sourceInstanceId: "dir-t2-" + Math.random().toString(36).slice(2, 6) });
    const r1 = l.poll();
    expect(r1.emitted).toHaveLength(1);
    expect(l.poll().emitted).toHaveLength(0);

    writeFileSync(join(root, "a.md"), "版本二修改后内容", "utf8");
    const future = new Date(Date.now() + 5000);
    utimesSync(join(root, "a.md"), future, future);
    const r3 = l.poll();
    expect(r3.emitted).toHaveLength(1);
    expect(r3.emitted[0]!.operation).toBe("UPSERT");
  });

  it("目录离线/不存在时绝不产生删除信封（offline=true, deleted=0）；恢复后真删除才发 DELETE", () => {
    const base = tempDir("i01-dir3-base-");
    const root = join(base, "inbox");
    mkdirSync(root);
    writeFileSync(join(root, "note.md"), "临时需求材料", "utf8");
    const l = createDirectoryListener({ projectId: "dir-p3", rootDir: root, stabilityMs: 0, nowUtc: fixedNow, store: createMemoryStore(), sourceInstanceId: "dir-t3-" + Math.random().toString(36).slice(2, 6) });
    expect(l.poll().emitted).toHaveLength(1);

    rmSync(root, { recursive: true, force: true });
    const rOff = l.poll();
    expect(rOff.stats.offline).toBe(true);
    expect(rOff.emitted).toHaveLength(0);
    expect(Number(rOff.stats.deleted)).toBe(0);

    mkdirSync(root);
    const rMissingFile = l.poll();
    expect(rMissingFile.stats.offline).toBe(false);
    expect(rMissingFile.emitted.some((e) => e.operation === "DELETE")).toBe(true);
  });

  it("目录 DELETE 信封可被 intake 接受", () => {
    const base = tempDir("i01-dir4-base-");
    const root = join(base, "inbox");
    mkdirSync(root);
    writeFileSync(join(root, "note.md"), "撤回我", "utf8");
    const l = createDirectoryListener({ projectId: "dir-p4", rootDir: root, stabilityMs: 0, nowUtc: fixedNow, store: createMemoryStore(), sourceInstanceId: "dir-t4-" + Math.random().toString(36).slice(2, 6) });
    const e1 = l.poll().emitted[0]!;
    rmSync(join(root, "note.md"));
    const del = l.poll().emitted.find((e) => e.operation === "DELETE")!;
    expect(del).toBeDefined();
    const intake = createIntake(fixedNow);
    expect(intake.ingest(e1).status).toBe("ACCEPTED");
    expect(intake.ingest(del).status).toBe("ACCEPTED");
  });
});

describe("I01-C GitHub 幂等与增量轮询", () => {
  it("github-issues.ts 同内容两次拉取产生相同 delivery_id（不再混入 fetchedAt）", () => {
    let tick = 0;
    const ghRunner = () => JSON.stringify([{ number: 5, title: "登录问题", body: "375px 无响应", state: "OPEN" }]);
    const adapter = createGitHubIssuesAdapter("Lizhiyu-foshan/T3-Test", ghRunner, () => "2026-12-25T08:00:0" + (tick++) + ".000Z");
    const a = adapter.fetch(5);
    const b = adapter.fetch(5);
    expect(a[0]!.delivery_id).toBe(b[0]!.delivery_id);
    expect(a[0]!.signal_id).toBe(b[0]!.signal_id);
    expect(a[0]!.source_revision).toBe(b[0]!.source_revision);
  });

  it("相同投递重发 100 次到 intake：恰好 1 次 ACCEPTED、99 次 DUPLICATE、0 QUARANTINED", () => {
    const adapter = createGitHubIssuesAdapter("Lizhiyu-foshan/T3-Test", () => JSON.stringify([{ number: 88, title: "幂等投递", body: "body", state: "OPEN" }]), fixedNow);
    const batch = adapter.fetch(5)[0]!;
    const intake = createIntake(fixedNow);
    let accepted = 0, duplicate = 0, quarantined = 0;
    for (let i = 0; i < 100; i++) {
      const r = intake.ingest(batch);
      if (r.status === "ACCEPTED") accepted++;
      else if (r.status === "DUPLICATE") duplicate++;
      else quarantined++;
    }
    expect({ accepted, duplicate, quarantined }).toEqual({ accepted: 1, duplicate: 99, quarantined: 0 });
  });

  it("GitHub 增量轮询：新建/编辑/关闭分别产生变更，未变化不重发，拉取失败不丢游标", () => {
    const inst = "gh-poll-" + Math.random().toString(36).slice(2, 8);
    let issues: GitHubIssueItem[] = [{ number: 1, title: "标题A", body: "内容", state: "OPEN" }];
    let offline = false;
    const l = createGitHubPoller({
      projectId: "gh-proj-1", repo: "org/repo", sourceInstanceId: inst, nowUtc: fixedNow, store: createMemoryStore(),
      fetchIssues: () => { if (offline) throw new Error("rate limited"); return issues; },
    });
    const r1 = l.poll();
    expect(r1.emitted).toHaveLength(1);
    expect(l.poll().emitted).toHaveLength(0);

    issues = [{ ...issues[0]!, title: "标题A-已编辑" }];
    expect(l.poll().emitted).toHaveLength(1);
    issues = [{ ...issues[0]!, state: "CLOSED" }];
    expect(l.poll().emitted).toHaveLength(1); // 状态变化也触发新版本

    offline = true;
    const rOff = l.poll();
    expect(rOff.emitted).toHaveLength(0);
    offline = false;
    expect(l.poll().emitted).toHaveLength(0); // 游标未因离线丢失
  });
});
