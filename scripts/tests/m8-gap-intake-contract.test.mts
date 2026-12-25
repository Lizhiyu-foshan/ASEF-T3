// M8-GAP-INTAKE 契约测试（统筹执笔 2026-12-25，M8-02 backlog 渠道层补齐）——实现方不得修改。
// 依据 docs/10a M8-02（正/负验收）＋ AC-34/35/38＋实测抓到的 github-issues 二次轮询误隔离 bug。
import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createIntake } from "../../packages/intake/src/intake";
import { createGitHubIssuesAdapter } from "../../packages/intake/src/github-issues";
import {
  createPrdAdapter, createMinutesAdapter, createLogAdapter, createPrototypeAdapter, createBugAdapter,
} from "../../packages/intake/src/adapters";
import {
  adaptImMessages, createImFileAdapter, classifyChannelEnvelope, computeChangeAttemptBudget,
  type ImMessageEntry, type ImAdapterMeta,
} from "../../packages/intake/src/im-channel";

const iso = (sec: number) => new Date(Date.UTC(2026, 11, 25, 16, 0, sec)).toISOString();
let uniqSeq = 0;
const uniq = (p: string) => `${p}-${Date.now()}-${++uniqSeq}`;

describe("M8-GAP-INTAKE：GitHub Issues 幂等与 IM 渠道/分流补齐", () => {
  it("1. GitHub Issues 同 Issue 多次轮询（时钟前进）经真实 intake.ingest：1 ACCEPTED + 其余全 DUPLICATE（绝不误隔离）", () => {
    let tick = 0;
    let ghArgsSeen: string[] = [];
    const ghOut = JSON.stringify([{ number: 301, title: "登录无响应", body: "375px 单击失败", state: "OPEN", updatedAt: "2026-12-25T15:00:00.000Z" }]);
    const adapter = createGitHubIssuesAdapter(`owner/${uniq("repo")}`, (args) => { ghArgsSeen = args; return ghOut; }, () => iso(tick++));
    expect(ghArgsSeen.length).toBe(0);
    const f1 = adapter.fetch(5);
    expect(ghArgsSeen.join(" ")).toContain("updatedAt");

    const intake = createIntake(() => iso(tick++));
    const statuses = [...f1, ...adapter.fetch(5), ...adapter.fetch(5)].map((e) => intake.ingest(e).status);
    expect(statuses).toEqual(["ACCEPTED", "DUPLICATE", "DUPLICATE"]);
  });

  it("2. GitHub Issues 上游编辑（updatedAt 推进＋正文变）→ 新版本 ACCEPTED 更新 current；无 updatedAt 旧夹具重投也幂等", () => {
    let ver = 0;
    const repo = `owner/${uniq("repo-edit")}`;
    const runGh = () => ver === 0
      ? JSON.stringify([{ number: 302, title: "登录无响应", body: "第一次正文", state: "OPEN", updatedAt: "2026-12-25T15:00:00.000Z" }])
      : JSON.stringify([{ number: 302, title: "登录无响应", body: "第二次正文已确认双监听", state: "OPEN", updatedAt: "2026-12-25T15:05:00.000Z" }]);
    let tick = 0;
    const adapter = createGitHubIssuesAdapter(repo, runGh, () => iso(100 + tick++));
    const intake = createIntake(() => iso(200 + tick++));
    const e1 = adapter.fetch(5);
    expect(intake.ingest(e1[0]!).status).toBe("ACCEPTED");
    ver = 1;
    const e2 = adapter.fetch(5);
    expect(intake.ingest(e2[0]!).status).toBe("ACCEPTED");
    const cur = intake.getCurrent(e1[0]!.project_id, e1[0]!.source_instance, e1[0]!.source_object_id);
    expect(cur?.excerpt).toContain("双监听");

    // 无 updatedAt 的旧格式 fake 输出：重复 fetch 也必须幂等（确定性信封）
    let t2 = 0;
    const aOld = createGitHubIssuesAdapter(`owner/${uniq("legacy")}`, () => JSON.stringify([{ number: 2, title: "A", body: "B", state: "OPEN" }]), () => iso(300 + t2++));
    const i2 = createIntake(() => iso(400 + t2++));
    const r = [i2.ingest(aOld.fetch(5)[0]!).status, i2.ingest(aOld.fetch(5)[0]!).status];
    expect(r).toEqual(["ACCEPTED", "DUPLICATE"]);
  });

  it("3. IM 适配器过滤 Bot 回声/自激/默认私聊/非法记录，只放行合规用户消息", () => {
    const meta: ImAdapterMeta = { projectId: uniq("p-im"), selfBotIds: ["bot-self"] };
    const entries: ImMessageEntry[] = [
      { messageId: "m1", at: iso(1), authorId: "u1", authorType: "USER", text: "需要把有效期改为10分钟", scope: "PROJECT_CHANNEL" },
      { messageId: "m2", at: iso(2), authorId: "some-bot", authorType: "BOT", text: "【机器人回复】已收到", scope: "PUBLIC_GROUP" },
      { messageId: "m3", at: iso(3), authorId: "bot-self", authorType: "USER", text: "自回写回声", scope: "PROJECT_CHANNEL" },
      { messageId: "m4", at: iso(4), authorId: "u2", authorType: "USER", text: "私聊秘密需求", scope: "PRIVATE_DM" },
      { messageId: "m5", at: "not-a-date", authorId: "u3", authorType: "USER", text: "坏时间", scope: "PROJECT_CHANNEL" },
    ];
    const { envelopes, report } = adaptImMessages(entries, meta);
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]!.source).toBe("IM");
    expect(envelopes[0]!.project_id).toBe(meta.projectId);
    expect(report.totalInput).toBe(5);
    expect(report.emitted).toBe(1);
    expect(report.skipped.map((s) => s.reason).sort()).toEqual(["BOT_ECHO", "INVALID_RECORD", "PRIVATE_DM_EXCLUDED", "SELF_LOOP"].sort());
  });

  it("4. IM 真实 intake：重投 3 次＝1 ACCEPTED＋2 DUPLICATE；同版本异文 QUARANTINED；高版本更新；跨项目同 ID 不合并", () => {
    const p1 = uniq("proj-A"), p2 = uniq("proj-B");
    const meta: ImAdapterMeta = { projectId: p1 };
    const intake = createIntake(() => iso(50));
    const mk = (text: string, version: number, pid?: string): ImMessageEntry => ({
      messageId: "m-same", at: iso(10), authorId: "u1", authorType: "USER", text, scope: "PROJECT_CHANNEL", version, ...(pid ? { projectId: pid } : {}),
    });

    const batch = adaptImMessages([mk("规则A", 1)], meta).envelopes;
    expect(intake.ingest(batch[0]!).status).toBe("ACCEPTED");
    expect(intake.ingest(adaptImMessages([mk("规则A", 1)], meta).envelopes[0]!).status).toBe("DUPLICATE");
    expect(intake.ingest(adaptImMessages([mk("规则A", 1)], meta).envelopes[0]!).status).toBe("DUPLICATE");

    // 同版本异文 → 隔离
    expect(intake.ingest(adaptImMessages([mk("规则B", 1)], meta).envelopes[0]!).status).toBe("QUARANTINED");
    // 新版本 → 接受并更新 current
    expect(intake.ingest(adaptImMessages([mk("规则B", 2)], meta).envelopes[0]!).status).toBe("ACCEPTED");
    const cur1 = intake.getCurrent(p1, batch[0]!.source_instance, "m-same");
    expect(cur1?.excerpt).toBe("规则B");

    // 跨项目：相同 messageId、相同 sourceInstance，不同 projectId 各自独立
    const otherProj = adaptImMessages([mk("另一个项目的规则", 1, p2)], meta).envelopes;
    expect(otherProj[0]!.project_id).toBe(p2);
    expect(intake.ingest(otherProj[0]!).status).toBe("ACCEPTED");
    expect(intake.getCurrent(p1, batch[0]!.source_instance, "m-same")?.excerpt).toBe("规则B");
    expect(intake.getCurrent(p2, batch[0]!.source_instance, "m-same")?.excerpt).toBe("另一个项目的规则");
  });

  it("5. allowPrivateDm=true 时私聊以 restricted 进入且通过真实 schema ingest；createImFileAdapter 两次 fetch 确定性一致", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "m8gap-im-"));
    try {
      const entries: ImMessageEntry[] = [
        { messageId: "dm-1", at: iso(1), authorId: "u9", authorType: "USER", text: "已授权私聊指令", scope: "PRIVATE_DM" },
      ];
      const meta: ImAdapterMeta = { projectId: uniq("p-dm"), allowPrivateDm: true, sourceInstance: uniq("im-inst") };
      const fp = path.join(dir, "im.json");
      writeFileSync(fp, JSON.stringify(entries), "utf8");
      const fa = createImFileAdapter(fp, meta);
      const a = fa.fetch();
      const b = fa.fetch();
      expect(a).toHaveLength(1);
      expect(a[0]!.classification).toBe("restricted");
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(fa.report.emitted).toBe(1);
      expect(createIntake().ingest(a[0]!).status).toBe("ACCEPTED");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("6. AC-35 只有日志不改代码：LOG-only 变更 Attempt 预算强制 0，混合来源保留请求预算", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "m8gap-log-"));
    try {
      const fp = path.join(dir, "app.log");
      writeFileSync(fp, "2026-12-25T00:00:00Z ERROR click=100 submit=80\n2026-12-25T00:01:00Z ERROR click=100 submit=70\n", "utf8");
      const logs = createLogAdapter(fp, "fp-login");
      expect(logs.length).toBeGreaterThan(0);
      const b1 = computeChangeAttemptBudget(logs, 3);
      expect(b1.logOnly).toBe(true);
      expect(b1.maxAttempts).toBe(0);
      expect(b1.changeAttemptLimit).toBe(0);

      const prdFp = path.join(dir, "prd.md");
      writeFileSync(prdFp, "## 登录规则\n单击登录一次请求\n", "utf8");
      const prd = createPrdAdapter(prdFp, { projectId: "p" });
      // 协调者测试语法笔误修正（2026-12-26，Kimi 线程 mcp:63238b51 发现原写 ...prd[0]! 对非可迭代对象展开导致 TypeError）：原意是把第 1 个 PRD 信封加入数组，非 ...prd[0]
      const b2 = computeChangeAttemptBudget([...logs, prd[0]!], 3);
      expect(b2.logOnly).toBe(false);
      expect(b2.maxAttempts).toBe(3);

      expect(computeChangeAttemptBudget([], 3).maxAttempts).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("7. classifyChannelEnvelope 分流：日志/未采纳原型/DRAFT 纪要不进提案；所有来源均不可绕过 H1/H2 直接改码", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "m8gap-cls-"));
    try {
      const logFp = path.join(dir, "l.log"); writeFileSync(logFp, "2026-12-25T00:00:00Z ERROR x\n", "utf8");
      const protoFp = path.join(dir, "p.json"); writeFileSync(protoFp, JSON.stringify({ url: "http://127.0.0.1:1/p", viewportWidth: 375, notes: "参考界面" }), "utf8");
      const minDraftFp = path.join(dir, "md.json"); writeFileSync(minDraftFp, JSON.stringify([{ at: "2026-12-25T00:00:00Z", excerpt: "草稿决议" }]), "utf8");
      const minOkFp = path.join(dir, "mo.json"); writeFileSync(minOkFp, JSON.stringify([{ at: "2026-12-25T00:00:00Z", excerpt: "正式决议" }]), "utf8");
      const prdFp = path.join(dir, "prd.md"); writeFileSync(prdFp, "## 规则\n内容\n", "utf8");
      const bugFp = path.join(dir, "b.json"); writeFileSync(bugFp, JSON.stringify({ bugId: "b9", reproSteps: "a", expectedResult: "b", actualResult: "c" }), "utf8");

      const logEnv = createLogAdapter(logFp, "fp")[0]!;
      const protoEnv = createPrototypeAdapter(protoFp)[0]!;
      const minDraft = { ...createMinutesAdapter(minDraftFp)[0]!, document: { title: "纪要", status: "DRAFT" as const, snapshot_ref: "x", snapshot_sha256: "sha256:" + "a".repeat(64), locator: "x" } };
      // 用无 document 的 MINUTES（默认非 DRAFT）作对照
      const minPlain = createMinutesAdapter(minOkFp)[0]!;
      const prdEnv = createPrdAdapter(prdFp)[0]!;
      const bugEnv = createBugAdapter(bugFp)[0]!;
      const imEnv = adaptImMessages([{ messageId: "i1", at: iso(1), authorId: "u", authorType: "USER", text: "需求", scope: "PROJECT_CHANNEL" }], { projectId: "p" }).envelopes[0]!;

      expect(classifyChannelEnvelope(logEnv).proposalEligible).toBe(false);
      expect(classifyChannelEnvelope(logEnv).bucket).toBe("INVESTIGATION_ONLY");
      expect(classifyChannelEnvelope(protoEnv).proposalEligible).toBe(false);
      expect(classifyChannelEnvelope(protoEnv).bucket).toBe("REFERENCE_ONLY");
      expect(classifyChannelEnvelope(minDraft).proposalEligible).toBe(false);
      expect(classifyChannelEnvelope(minPlain).proposalEligible).toBe(true);
      expect(classifyChannelEnvelope(prdEnv).proposalEligible).toBe(true);
      expect(classifyChannelEnvelope(prdEnv).bucket).toBe("REQUIREMENT_CANDIDATE");
      expect(classifyChannelEnvelope(bugEnv).proposalEligible).toBe(true);
      expect(classifyChannelEnvelope(imEnv).proposalEligible).toBe(true);

      for (const e of [logEnv, protoEnv, minDraft, minPlain, prdEnv, bugEnv, imEnv]) {
        expect(classifyChannelEnvelope(e).codeChangePermittedWithoutHumanGate).toBe(false);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
