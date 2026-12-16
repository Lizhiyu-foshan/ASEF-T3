// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// AC-33 / AC-67 的顺序无关穷举。docs/06 §7 测试口径："AC-67 … 使用纯本地夹具"，"不比较接收顺序、临时 ID、时间戳"。
// 2026-12-16 补写：此前 merge.test.ts 只测 3 种排列，旧四源 24 种顺序从未有测试记录。
// 这里按更严的口径断言——不归一化，原始输出逐字节一致。
import { describe, it, expect } from "vitest";
import { mergeSignals } from "../src/merge";

const HEX = (c: string) => `sha256:${c.repeat(64)}`;

// docs/06 §5 登录 Bug #217 六源信号（与 merge.test.ts 同一批）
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

const im = sig({ signal_id: "sig-im", source: "IM", source_object_id: "channel42/thread6/msg17", source_revision: "2", delivery_id: "dev-im", excerpt: "手机 375px 点击登录没反应", locator: "msg17#lines=1-2" });
const minutes = sig({ signal_id: "sig-min", source: "MINUTES", source_object_id: "minutes09", source_revision: "3", delivery_id: "dev-min", excerpt: "单击只发一次请求，3 秒内成功", document: { status: "APPROVED", title: "纪要 09" }, topicTag: "submit-behavior", directive: "single-submit" });
const log = sig({ signal_id: "sig-log", source: "LOG", source_object_id: "log-window-20", source_revision: "1", delivery_id: "dev-log", logWindow: { fingerprint: "fp-timeout", count: 18, windowStart: "2026-12-13T00:00:00Z", windowEnd: "2026-12-13T01:00:00Z" } });
const bug = sig({ signal_id: "sig-bug", source: "BUG", source_object_id: "issue-217", source_revision: "5", delivery_id: "dev-bug", bugRef: { bugId: "217", currentState: "open" } });
const prd = sig({ signal_id: "sig-prd", source: "REQUIREMENT_DOC", source_object_id: "prd-login", source_revision: "3", delivery_id: "dev-prd", document: { clauseId: "REQ-217-A", excerpt: "375px 下点击登录一次，只发送一次请求，3 秒内进入成功页", status: "APPROVED", locator: "§4.2" }, topicTag: "submit-behavior", directive: "single-submit" });
const prototype = sig({ signal_id: "sig-proto", source: "REFERENCE_PROTOTYPE", source_object_id: "ref-portal", source_revision: "snap-2", delivery_id: "dev-proto", prototype: { system: "参考系统 A", observed: "提交中显示等待状态", urlSanitized: "https://example.invalid/mobile/login", disposition: "REFERENCE_ONLY", snapshotSha256: HEX("b") } });

/** M0/M1 原四源（v1 schema 的四个 source） */
const fourSources = [im, minutes, log, bug];
/** 四源＋PRD＋原型 */
const sixSources = [im, minutes, log, bug, prd, prototype];
/** 多实例批次：两个纪要（同 directive）、两个日志窗口——检验集合内部的顺序也无关于输入顺序 */
const multiInstance = [
  im,
  prd,
  bug,
  sig({ signal_id: "sig-min-a", source: "MINUTES", source_object_id: "minutes10", source_revision: "1", delivery_id: "dev-min-a", excerpt: "单击提交后 3 秒内进入成功页", document: { status: "APPROVED", title: "纪要 10" }, topicTag: "submit-behavior", directive: "single-submit" }),
  sig({ signal_id: "sig-min-b", source: "MINUTES", source_object_id: "minutes11", source_revision: "2", delivery_id: "dev-min-b", excerpt: "重复点击不重复发送请求", document: { status: "APPROVED", title: "纪要 11" }, topicTag: "submit-behavior", directive: "single-submit" }),
  sig({ signal_id: "sig-log-a", source: "LOG", source_object_id: "log-window-21", source_revision: "1", delivery_id: "dev-log-a", logWindow: { fingerprint: "fp-timeout", count: 7, windowStart: "2026-12-13T01:00:00Z", windowEnd: "2026-12-13T02:00:00Z" } }),
  sig({ signal_id: "sig-log-b", source: "LOG", source_object_id: "log-window-19", source_revision: "1", delivery_id: "dev-log-b", logWindow: { fingerprint: "fp-retry", count: 3, windowStart: "2026-12-12T23:00:00Z", windowEnd: "2026-12-13T00:00:00Z" } }),
];

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const out: T[][] = [];
  items.forEach((head, i) => {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const p of permutations(rest)) out.push([head, ...p]);
  });
  return out;
}

/** 穷举全部输入顺序，返回原始输出的去重集合（不归一化） */
function distinctOutputs(batch: Record<string, unknown>[]): Set<string> {
  return new Set(permutations(batch).map((order) => JSON.stringify(mergeSignals(order))));
}

describe("归并顺序无关——穷举验收（AC-33 / AC-67）", () => {
  it("AC-67：六源 720 种输入顺序，原始输出只有一种；一提案、六引用、两条业务 AC 素材", () => {
    const outputs = distinctOutputs(sixSources);
    expect(permutations(sixSources)).toHaveLength(720);
    expect(outputs.size).toBe(1);
    const proposal = mergeSignals(sixSources)[0];
    expect(proposal?.linkRef).toBe("github:repo42#217");
    expect(proposal?.sourceRefs).toHaveLength(6);
    expect(proposal?.requirementClauses).toHaveLength(1);
    expect(proposal?.decisionClauses).toHaveLength(1);
    expect(proposal?.prototypeObservations.map((o) => o.referenceOnly)).toEqual([true]);
    expect(proposal?.h1Required).toBe(false);
  });

  it("AC-33：旧四源 24 种输入顺序回归，原始输出只有一种；一提案、四引用、无文档条款", () => {
    const outputs = distinctOutputs(fourSources);
    expect(permutations(fourSources)).toHaveLength(24);
    expect(outputs.size).toBe(1);
    const proposal = mergeSignals(fourSources)[0];
    expect(proposal?.sourceRefs).toHaveLength(4);
    expect(proposal?.requirementClauses).toHaveLength(0);
    expect(proposal?.prototypeObservations).toHaveLength(0);
    expect(proposal?.decisionClauses).toHaveLength(1);
    expect(proposal?.h1Required).toBe(false);
  });

  it("多实例：两个纪要＋两个日志窗口，5040 种输入顺序原始输出只有一种", () => {
    expect(permutations(multiInstance)).toHaveLength(5040);
    expect(distinctOutputs(multiInstance).size).toBe(1);
    const proposal = mergeSignals(multiInstance)[0];
    expect(proposal?.sourceRefs).toHaveLength(7);
    expect(proposal?.decisionClauses).toHaveLength(2);
    expect(proposal?.logWindows).toHaveLength(2);
    expect(proposal?.conflicts).toHaveLength(0);
  });
});
