// 验收测试（合同）——统筹对话执笔，实现方不得修改。AC-33/34/35/36/38/66/67 核心。
import { describe, it, expect } from "vitest";
import { mergeSignals, type MergedProposal } from "../src/merge";

const HEX = (c: string) => `sha256:${c.repeat(64)}`;

// docs/06 §5 登录 Bug #217 六源信号（M0/M1 原四源＋PRD＋原型）
function sig(p: Record<string, unknown>): Record<string, unknown> {
  return {
    schema_version: "asef.signal/v2",
    signal_id: "sig-x",
    project_id: "mobile_web",
    source: "IM",
    source_instance: "inst",
    source_object_id: "obj",
    source_revision: "1",
    delivery_id: "dev-x",
    operation: "UPSERT",
    occurred_at: "2026-12-13T08:01:00Z",
    received_at: "2026-12-13T08:01:02Z",
    actor_ref: "u19",
    classification: "internal",
    content_hash: HEX("0"),
    links: ["github:repo42#217"],
    ...p,
  };
}

const sixSignals = [
  sig({ signal_id: "sig-im", source: "IM", source_object_id: "channel42/thread6/msg17", source_revision: "2", delivery_id: "dev-im", excerpt: "手机 375px 点击登录没反应", locator: "msg17#lines=1-2" }),
  sig({ signal_id: "sig-min", source: "MINUTES", source_object_id: "minutes09", source_revision: "3", delivery_id: "dev-min", excerpt: "单击只发一次请求，3 秒内成功", document: { status: "APPROVED", title: "纪要 09" }, topicTag: "submit-behavior", directive: "single-submit" }),
  sig({ signal_id: "sig-log", source: "LOG", source_object_id: "log-window-20", source_revision: "1", delivery_id: "dev-log", logWindow: { fingerprint: "fp-timeout", count: 18, windowStart: "2026-12-13T00:00:00Z", windowEnd: "2026-12-13T01:00:00Z" } }),
  sig({ signal_id: "sig-bug", source: "BUG", source_object_id: "issue-217", source_revision: "5", delivery_id: "dev-bug", bugRef: { bugId: "217", currentState: "open" } }),
  sig({ signal_id: "sig-prd", source: "REQUIREMENT_DOC", source_object_id: "prd-login", source_revision: "3", delivery_id: "dev-prd", document: { clauseId: "REQ-217-A", excerpt: "375px 下点击登录一次，只发送一次请求，3 秒内进入成功页", status: "APPROVED", locator: "§4.2" }, topicTag: "submit-behavior", directive: "single-submit" }),
  sig({ signal_id: "sig-proto", source: "REFERENCE_PROTOTYPE", source_object_id: "ref-portal", source_revision: "snap-2", delivery_id: "dev-proto", prototype: { system: "参考系统 A", observed: "提交中显示等待状态", urlSanitized: "https://example.invalid/mobile/login", disposition: "REFERENCE_ONLY", snapshotSha256: HEX("b") } }),
];

function normalize(proposals: MergedProposal[]): string {
  return JSON.stringify(proposals.map((p) => ({ ...p, sourceRefs: [...p.sourceRefs].sort((a, b) => a.signalId.localeCompare(b.signalId)) })));
}

describe("六源归并（AC-67）", () => {
  it("六源全部到齐 → 一个提案、六个有效引用、原型仅参考", () => {
    const result = mergeSignals(sixSignals);
    expect(result).toHaveLength(1);
    expect(result[0]?.linkRef).toBe("github:repo42#217");
    expect(result[0]?.sourceRefs).toHaveLength(6);
    expect(result[0]?.requirementClauses).toHaveLength(1); // PRD APPROVED
    expect(result[0]?.decisionClauses).toHaveLength(1);   // MINUTES APPROVED
    expect(result[0]?.prototypeObservations).toHaveLength(1);
    expect(result[0]?.prototypeObservations[0]?.referenceOnly).toBe(true);
    expect(result[0]?.logWindows).toHaveLength(1);
    expect(result[0]?.bugRefs).toHaveLength(1);
    expect(result[0]?.h1Required).toBe(false);
  });

  it("顺序无关：三组不同排列归一化结果逐字节一致", () => {
    const shuffled1 = [...sixSignals].reverse();
    const shuffled2 = [sixSignals[3], sixSignals[0], sixSignals[5], sixSignals[2], sixSignals[4], sixSignals[1]];
    const shuffled3 = [sixSignals[5], sixSignals[4], sixSignals[3], sixSignals[2], sixSignals[1], sixSignals[0]];
    const r1 = normalize(mergeSignals(shuffled1));
    const r2 = normalize(mergeSignals(shuffled2));
    const r3 = normalize(mergeSignals(shuffled3));
    expect(r1).toBe(r2);
    expect(r2).toBe(r3);
  });

  it("重复投递同一信封 → sourceRefs 不重复", () => {
    const result = mergeSignals([...sixSignals, sixSignals[0]]);
    expect(result[0]?.sourceRefs).toHaveLength(6);
  });

  it("默认两条业务 AC 的素材（PRD 条款＋纪要决定）均被收集", () => {
    const result = mergeSignals(sixSignals);
    expect(result[0]?.requirementClauses[0]?.clauseId).toBe("REQ-217-A");
    expect(result[0]?.requirementClauses[0]?.excerpt).toContain("375px");
    expect(result[0]?.decisionClauses[0]?.excerpt).toContain("单击只发一次请求");
    expect(result[0]?.decisionClauses[0]?.draft).toBe(false);
  });
});

describe("原型不自动升格（docs/06 §5）", () => {
  it("prototype observation 不出现在 requirementClauses", () => {
    const result = mergeSignals(sixSignals);
    expect(result[0]?.requirementClauses.some((c) => c.excerpt.includes("等待状态"))).toBe(false);
  });

  it("仅有原型的独立信号 → 独立提案，referenceOnly=true", () => {
    const protoOnly = sig({ signal_id: "sig-proto-only", source: "REFERENCE_PROTOTYPE", links: [], prototype: { system: "参考系统 B", observed: "下拉刷新", urlSanitized: "https://example.invalid/list", disposition: "REFERENCE_ONLY", snapshotSha256: HEX("c") } });
    const result = mergeSignals([protoOnly]);
    expect(result).toHaveLength(1);
    expect(result[0]?.linkRef).toBe("");
    expect(result[0]?.prototypeObservations[0]?.referenceOnly).toBe(true);
    expect(result[0]?.requirementClauses).toHaveLength(0);
  });
});

describe("无 Bug 文档单源（AC-60 前置）", () => {
  it("仅 PRD（无 Bug/无 links）→ 独立提案可进入 H1", () => {
    const prd = sig({ signal_id: "sig-prd-only", source: "REQUIREMENT_DOC", links: [], source_object_id: "prd-solo", document: { clauseId: "REQ-300-A", excerpt: "列表页支持下拉刷新", status: "APPROVED", locator: "§2" } });
    const result = mergeSignals([prd]);
    expect(result).toHaveLength(1);
    expect(result[0]?.requirementClauses).toHaveLength(1);
    expect(result[0]?.requirementClauses[0]?.clauseId).toBe("REQ-300-A");
  });
});

describe("冲突检测（AC-66）", () => {
  const conflictBatch = [
    ...sixSignals,
    sig({ signal_id: "sig-min-draft2", source: "MINUTES", source_object_id: "minutes10", source_revision: "1", delivery_id: "dev-min10", excerpt: "纪要 10（APPROVED）：双击确认后提交", document: { status: "APPROVED", title: "纪要 10" }, topicTag: "submit-behavior", directive: "double-click-confirm" }),
  ];

  it("同 topicTag 异 directive 的两个 APPROVED 来源 → conflict + h1Required", () => {
    const result = mergeSignals(conflictBatch);
    expect(result[0]?.conflicts).toHaveLength(1);
    expect(result[0]?.conflicts[0]?.topicTag).toBe("submit-behavior");
    expect(result[0]?.h1Required).toBe(true);
  });

  it("同 topicTag 同 directive → 不冲突", () => {
    const agree = sig({ signal_id: "sig-min-agree", source: "MINUTES", source_object_id: "minutes11", source_revision: "1", delivery_id: "dev-min11", excerpt: "确认单击提交", document: { status: "APPROVED", title: "纪要 11" }, topicTag: "submit-behavior", directive: "single-submit" });
    const result = mergeSignals([agree]);
    expect(result[0]?.conflicts).toHaveLength(0);
    expect(result[0]?.h1Required).toBe(false);
  });
});

describe("撤回信号（history 保留）", () => {
  it("withdrawn=true → withdrawn 列表收入，sourceRefs 保留但不参与冲突", () => {
    const withdrawn = sig({ signal_id: "sig-wd", source: "REQUIREMENT_DOC", source_object_id: "prd-old", document: { clauseId: "REQ-OLD", excerpt: "old text", status: "APPROVED", locator: "§1" }, topicTag: "submit-behavior", directive: "triple-submit", withdrawn: true });
    const result = mergeSignals([withdrawn, ...sixSignals]);
    expect(result[0]?.withdrawn).toContain("prd-old");
    // 撤回信封的 directive 不参与冲突检测
    expect(result[0]?.conflicts).toHaveLength(0);
  });
});
