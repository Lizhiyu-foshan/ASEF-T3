// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M4-04：无新事实不发送＋等待可见（AC-14）、回声抑制（AC-38）、工单恰好一次（AC-55）、复发关联（AC-56）。
import { describe, it, expect } from "vitest";
import {
  createObservationLedger,
  createTicketBridge,
  createIncidentLedger,
  type TicketTransport,
  type TicketStore,
  type TicketCommentState,
} from "../src/observe";

const AT = "2026-12-17T18:00:00Z";

function makeTransport(receipts: Array<{ receipt: string } | { receiptLost: true }>, readback: string[]) {
  let calls = 0;
  return {
    calls: () => calls,
    transport: {
      publish: (_ticketId: string, _commentDigest: string) => {
        const r = receipts[calls]!;
        calls++;
        return r;
      },
      readback: (_ticketId: string) => [...readback],
    } as TicketTransport,
  };
}

function makeStore(): TicketStore & { rows: () => TicketCommentState[] } {
  const m = new Map<string, TicketCommentState>();
  return {
    load: () => [...m.values()].map((r) => ({ ...r })),
    save: (rows) => {
      m.clear();
      for (const r of rows) m.set(r.key, { ...r });
    },
    rows: () => [...m.values()],
  };
}

describe("A. 观察账本（AC-14：无新事实不发送；等待可见）", () => {
  it("A1 首次通知成功：noticeId 顺序格式、first=true、报告可定位", () => {
    const g = createObservationLedger();
    const r = g.notice("subj-1", "facts-1", "RUNNING", { at: AT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.first).toBe(true);
    expect(r.notice.noticeId).toBe("n-0001");
    expect(r.notice.publishedAt).toBe(AT);
    const rep = g.report("subj-1");
    expect(rep.ok).toBe(true);
    if (!rep.ok) return;
    expect(rep.report).toEqual({
      subject: "subj-1",
      phase: "RUNNING",
      lastFactsDigest: "facts-1",
      noticeCount: 1,
    });
  });

  it("A2 无新事实不发送：同 (subject, digest, phase) 再发 → NO_NEW_FACTS，计数不变", () => {
    const g = createObservationLedger();
    g.notice("subj-1", "facts-1", "RUNNING", { at: AT });
    expect(g.notice("subj-1", "facts-1", "RUNNING", { at: AT })).toEqual({ ok: false, code: "NO_NEW_FACTS" });
    expect(g.report("subj-1")).toMatchObject({ ok: true, report: { noticeCount: 1 } });
  });

  it("A3 新事实 → 允许发送（first=false，计数递增）", () => {
    const g = createObservationLedger();
    g.notice("subj-1", "facts-1", "RUNNING", { at: AT });
    const r = g.notice("subj-1", "facts-2", "RUNNING", { at: AT });
    expect(r).toMatchObject({ ok: true, first: false });
    expect(g.report("subj-1")).toMatchObject({ ok: true, report: { noticeCount: 2, lastFactsDigest: "facts-2" } });
  });

  it("A4 等待必须可见：WAITING 缺 waitingOn → INVALID_PHASE；带 waitingOn → 报告显示 WAITING＋waitingOn", () => {
    const g = createObservationLedger();
    expect(g.notice("subj-1", "facts-w", "WAITING", { at: AT })).toEqual({ ok: false, code: "INVALID_PHASE" });
    expect(g.notice("subj-1", "facts-w", "WAITING", { waitingOn: "user:Lizhiyu", at: AT })).toMatchObject({ ok: true });
    expect(g.report("subj-1")).toMatchObject({
      ok: true,
      report: { phase: "WAITING", waitingOn: "user:Lizhiyu" },
    });
  });

  it("A5 阶段变化是新事实：同 facts RUNNING→WAITING → 允许", () => {
    const g = createObservationLedger();
    g.notice("subj-1", "facts-1", "RUNNING", { at: AT });
    expect(g.notice("subj-1", "facts-1", "WAITING", { waitingOn: "user:Lizhiyu", at: AT })).toMatchObject({ ok: true });
    expect(g.report("subj-1")).toMatchObject({ ok: true, report: { noticeCount: 2, phase: "WAITING" } });
  });

  it("A6 非法输入与未知主体：空字段 → INVALID_INPUT；未知 subject → UNKNOWN_SUBJECT", () => {
    const g = createObservationLedger();
    expect(g.notice("", "facts-1", "RUNNING")).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(g.notice("subj-1", "", "RUNNING")).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(g.report("ghost")).toEqual({ ok: false, code: "UNKNOWN_SUBJECT" });
  });
});

describe("B. 回声抑制（AC-38：私聊不扩散、无自激循环、补采幂等）", () => {
  it("B7 私聊引用不扩散：IGNORED_PRIVATE 且不产生通知、不计入已知事实", () => {
    const g = createObservationLedger();
    const out = g.ingest({ eventId: "e1", channel: "PRIVATE", subject: "subj-1", factsDigest: "facts-1", at: AT });
    expect(out).toEqual({ ok: true, action: "IGNORED_PRIVATE" });
    expect(g.report("subj-1")).toEqual({ ok: false, code: "UNKNOWN_SUBJECT" });
    expect(g.notice("subj-1", "facts-1", "RUNNING", { at: AT })).toMatchObject({ ok: true });
  });

  it("B8 无自激循环：发布后 BOT 回写引用自身同 digest → IGNORED_ECHO/SELF_WRITEBACK，无新通知", () => {
    const g = createObservationLedger();
    const n = g.notice("subj-1", "facts-1", "RUNNING", { at: AT });
    if (!n.ok) throw new Error("setup failed");
    const out = g.ingest({
      eventId: "e1", channel: "BOT", subject: "subj-1", factsDigest: "facts-1",
      originNoticeId: n.notice.noticeId, at: AT,
    });
    expect(out).toEqual({ ok: true, action: "IGNORED_ECHO", reason: "SELF_WRITEBACK" });
    expect(g.report("subj-1")).toMatchObject({ ok: true, report: { noticeCount: 1 } });
  });

  it("B9 历史补采幂等：同键回放与 Issue 重开无新事实 → IGNORED_ECHO/KNOWN_FACTS", () => {
    const g = createObservationLedger();
    g.notice("subj-1", "facts-1", "RUNNING", { at: AT });
    expect(g.ingest({ eventId: "e1", channel: "HISTORY", subject: "subj-1", factsDigest: "facts-1", at: AT })).toEqual({
      ok: true, action: "IGNORED_ECHO", reason: "KNOWN_FACTS",
    });
    expect(g.ingest({ eventId: "e2", channel: "ISSUE", subject: "subj-1", factsDigest: "facts-1", at: AT })).toEqual({
      ok: true, action: "IGNORED_ECHO", reason: "KNOWN_FACTS",
    });
    expect(g.report("subj-1")).toMatchObject({ ok: true, report: { noticeCount: 1 } });
  });

  it("B10 新事实 → CORRELATED 关联通知可定位；对其自激回写闭环", () => {
    const g = createObservationLedger();
    g.notice("subj-1", "facts-1", "RUNNING", { at: AT });
    const out = g.ingest({ eventId: "e1", channel: "BOT", subject: "subj-1", factsDigest: "facts-2", at: AT });
    expect(out).toEqual({ ok: true, action: "CORRELATED", noticeId: "n-0002" });
    const out2 = g.ingest({
      eventId: "e2", channel: "BOT", subject: "subj-1", factsDigest: "facts-2",
      originNoticeId: "n-0002", at: AT,
    });
    expect(out2).toEqual({ ok: true, action: "IGNORED_ECHO", reason: "SELF_WRITEBACK" });
    expect(g.report("subj-1")).toMatchObject({ ok: true, report: { noticeCount: 2 } });
  });

  it("B11 非法事件：空字段、引用不存在的通知 → INVALID_EVENT", () => {
    const g = createObservationLedger();
    expect(g.ingest({ eventId: "", channel: "BOT", subject: "s", factsDigest: "d", at: AT })).toEqual({ ok: false, code: "INVALID_EVENT" });
    expect(g.ingest({ eventId: "e1", channel: "BOT", subject: "", factsDigest: "d", at: AT })).toEqual({ ok: false, code: "INVALID_EVENT" });
    expect(g.ingest({ eventId: "e1", channel: "BOT", subject: "s", factsDigest: "", at: AT })).toEqual({ ok: false, code: "INVALID_EVENT" });
    expect(
      g.ingest({ eventId: "e1", channel: "BOT", subject: "s", factsDigest: "d", originNoticeId: "n-9999", at: AT }),
    ).toEqual({ ok: false, code: "INVALID_EVENT" });
  });
});

describe("C. 工单桥（AC-55：先落键、恰好一次、复核收尾、重启等价）", () => {
  it("C12 正常评论 → SETTLED（发布 1 次）；重复 → ALREADY_SETTLED 不重发；reconcile 幂等", () => {
    const t = makeTransport([{ receipt: "rcpt-1" }], []);
    const b = createTicketBridge(t.transport);
    const r = b.comment("T-1", "c-digest");
    expect(r).toMatchObject({ ok: true, result: "SETTLED" });
    if (!r.ok) return;
    expect(r.comment).toMatchObject({ ticketId: "T-1", commentDigest: "c-digest", key: "T-1:c-digest", state: "SETTLED", publishAttempts: 1 });
    expect(t.calls()).toBe(1);
    expect(b.comment("T-1", "c-digest")).toEqual({ ok: false, code: "ALREADY_SETTLED" });
    expect(t.calls()).toBe(1);
    expect(b.reconcile("T-1", "c-digest")).toMatchObject({ ok: true, comment: { state: "SETTLED" } });
    expect(t.calls()).toBe(1);
    expect(b.close("T-1")).toEqual({ ok: true });
  });

  it("C13 回执丢失 → UNKNOWN；不明期禁止盲发 → RECONCILE_REQUIRED（发布仍 1 次）", () => {
    const t = makeTransport([{ receiptLost: true }], []);
    const b = createTicketBridge(t.transport);
    const r = b.comment("T-1", "c-digest");
    expect(r).toMatchObject({ ok: true, result: "UNKNOWN" });
    if (!r.ok) return;
    expect(r.comment.state).toBe("UNKNOWN");
    expect(t.calls()).toBe(1);
    expect(b.comment("T-1", "c-digest")).toEqual({ ok: false, code: "RECONCILE_REQUIRED" });
    expect(t.calls()).toBe(1);
    expect(b.close("T-1")).toEqual({ ok: false, code: "UNSETTLED_COMMENTS" });
  });

  it("C14 复核后收尾：读回已存在 → SETTLED 且不重发（原评论仅一条）", () => {
    const t = makeTransport([{ receiptLost: true }], ["c-digest"]);
    const b = createTicketBridge(t.transport);
    b.comment("T-1", "c-digest");
    expect(t.calls()).toBe(1);
    const r = b.reconcile("T-1", "c-digest");
    expect(r).toMatchObject({ ok: true, comment: { state: "SETTLED", publishAttempts: 1 } });
    expect(t.calls()).toBe(1);
    expect(b.close("T-1")).toEqual({ ok: true });
  });

  it("C15 重启等价：新实例继承在案状态；读回缺失才补发一次（总计 2 次发布，无重复）", () => {
    const t = makeTransport([{ receiptLost: true }, { receipt: "rcpt-2" }], []);
    const store = makeStore();
    const b1 = createTicketBridge(t.transport, { store });
    expect(b1.comment("T-9", "c-digest")).toMatchObject({ ok: true, result: "UNKNOWN" });
    const b2 = createTicketBridge(t.transport, { store }); // “重启”
    expect(b2.comment("T-9", "c-digest")).toEqual({ ok: false, code: "RECONCILE_REQUIRED" });
    const r = b2.reconcile("T-9", "c-digest");
    expect(r).toMatchObject({ ok: true, comment: { state: "SETTLED", publishAttempts: 2 } });
    expect(b2.comment("T-9", "c-digest")).toEqual({ ok: false, code: "ALREADY_SETTLED" });
    expect(t.calls()).toBe(2);
    expect(b2.close("T-9")).toEqual({ ok: true });
  });

  it("C16 非法与未知：reconcile 无在案 → UNKNOWN_COMMENT；空参 → INVALID_INPUT", () => {
    const t = makeTransport([{ receipt: "r" }], []);
    const b = createTicketBridge(t.transport);
    expect(b.reconcile("T-1", "nope")).toEqual({ ok: false, code: "UNKNOWN_COMMENT" });
    expect(b.comment("", "d")).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(b.comment("T-1", "")).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(b.reconcile("", "d")).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(b.comments("T-1")).toEqual([]);
  });
});

describe("D. 事件账（AC-56：复发产生关联提案，旧记录完整）", () => {
  it("D17 登记成功；重复 → DUPLICATE_INCIDENT；空参 → INVALID_INPUT", () => {
    const g = createIncidentLedger();
    expect(g.fileIncident({ incidentId: "inc-1", patternDigest: "pat-1", artifactId: "art-a", at: AT })).toEqual({ ok: true });
    expect(g.fileIncident({ incidentId: "inc-1", patternDigest: "pat-1", artifactId: "art-a", at: AT })).toEqual({ ok: false, code: "DUPLICATE_INCIDENT" });
    expect(g.fileIncident({ incidentId: "", patternDigest: "p", artifactId: "a", at: AT })).toEqual({ ok: false, code: "INVALID_INPUT" });
  });

  it("D18 完整链顺序：发布先于验收被拒（NOT_FIXED）；验收→发布；重复被拒", () => {
    const g = createIncidentLedger();
    g.fileIncident({ incidentId: "inc-1", patternDigest: "pat-1", artifactId: "art-a", at: AT });
    expect(g.markReleased("inc-1", { sha256: "s", releasedAt: AT })).toEqual({ ok: false, code: "NOT_FIXED" });
    expect(g.linkFix("ghost", { fixArtifactId: "f", acceptedAt: AT })).toEqual({ ok: false, code: "UNKNOWN_INCIDENT" });
    expect(g.linkFix("inc-1", { fixArtifactId: "fix-1", acceptedAt: AT })).toEqual({ ok: true });
    expect(g.linkFix("inc-1", { fixArtifactId: "fix-1", acceptedAt: AT })).toEqual({ ok: false, code: "ALREADY_FIXED" });
    expect(g.markReleased("inc-1", { sha256: "sha256:" + "a".repeat(64), releasedAt: AT })).toEqual({ ok: true });
    expect(g.markReleased("inc-1", { sha256: "sha256:" + "a".repeat(64), releasedAt: AT })).toEqual({ ok: false, code: "ALREADY_RELEASED" });
  });

  it("D19 复发关联：OPEN 旧事件 → PRIOR_NOT_RESOLVED；RELEASED → recurrenceOf＋顺序新 id；引用不存在 → NO_PRIOR_INCIDENT", () => {
    const g = createIncidentLedger();
    g.fileIncident({ incidentId: "inc-2", patternDigest: "pat-2", artifactId: "art-c", at: AT });
    expect(g.recurrence({ incidentId: "inc-2", artifactId: "art-d", at: AT })).toEqual({ ok: false, code: "PRIOR_NOT_RESOLVED" });
    g.fileIncident({ incidentId: "inc-1", patternDigest: "pat-1", artifactId: "art-a", at: AT });
    g.linkFix("inc-1", { fixArtifactId: "fix-1", acceptedAt: AT });
    g.markReleased("inc-1", { sha256: "sha256:" + "a".repeat(64), releasedAt: AT });
    expect(g.recurrence({ incidentId: "inc-1", artifactId: "art-b", at: AT })).toEqual({
      ok: true, recurrenceOf: "inc-1", newIncidentId: "inc-1-r1",
    });
    expect(g.recurrence({ incidentId: "inc-1", artifactId: "art-e", at: AT })).toEqual({
      ok: true, recurrenceOf: "inc-1", newIncidentId: "inc-1-r2",
    });
    expect(g.recurrence({ incidentId: "ghost", artifactId: "art-x", at: AT })).toEqual({ ok: false, code: "NO_PRIOR_INCIDENT" });
    expect(g.recurrence({ incidentId: "", artifactId: "art-x", at: AT })).toEqual({ ok: false, code: "INVALID_INPUT" });
  });

  it("D20 旧记录完整且不可变：history 含验收/发布/恢复＋复发链；恢复重复被拒；返回副本不受后续变更影响", () => {
    const g = createIncidentLedger();
    g.fileIncident({ incidentId: "inc-1", patternDigest: "pat-1", artifactId: "art-a", at: AT });
    g.linkFix("inc-1", { fixArtifactId: "fix-1", acceptedAt: AT });
    g.markReleased("inc-1", { sha256: "sha256:" + "a".repeat(64), releasedAt: AT });
    g.recurrence({ incidentId: "inc-1", artifactId: "art-b", at: AT });
    g.recurrence({ incidentId: "inc-1", artifactId: "art-e", at: AT });
    const h1 = g.history("inc-1");
    expect(h1.ok).toBe(true);
    if (!h1.ok) return;
    expect(h1.original.status).toBe("RELEASED");
    expect(h1.original.fix).toEqual({ fixArtifactId: "fix-1", acceptedAt: AT });
    expect(h1.original.release).toMatchObject({ sha256: "sha256:" + "a".repeat(64) });
    expect(h1.recurrences.map((r) => r.incidentId)).toEqual(["inc-1-r1", "inc-1-r2"]);
    expect(g.recordRecovery("inc-1", { recoveredAt: AT, evidenceDigest: "ev-1" })).toEqual({ ok: true });
    expect(g.recordRecovery("inc-1", { recoveredAt: AT, evidenceDigest: "ev-1" })).toEqual({ ok: false, code: "ALREADY_RECOVERED" });
    // 副本不可变：h1 取于恢复之前，后续变更不回写
    expect(h1.original.recovery).toBeUndefined();
    expect(g.history("inc-1")).toMatchObject({ ok: true, original: { recovery: { evidenceDigest: "ev-1" } } });
    expect(g.history("ghost")).toEqual({ ok: false, code: "UNKNOWN_INCIDENT" });
  });
});
