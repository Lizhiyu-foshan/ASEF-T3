// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// 归并的隔离边界。docs/04 AC-36：「冲突纪要触发 H1，另一项目同文不关联」——docs/06 §6 把 AC-36 列为 M2-03 的检查项。
// 2026-12-16 统筹方对照 AC 原文复核时发现两处缺陷：mergeSignals 只按 linkRef 分组、不带 project_id（另一项目的同链接
// 信号被并入本项目提案）；且把所有无 links 的信号并成一组（违反 SPEC「无 links → 独立提案」）。本文件先红后绿，
// 修复经 KimiCode 沙箱完成。末例是回归锁：单项目、全有链接的批次，输出必须与修复前逐字节一致。
import { createHash } from "node:crypto";
import { describe, it, expect } from "vitest";
import { mergeSignals } from "../src/merge";

const HEX = (c: string) => `sha256:${c.repeat(64)}`;
const LINK = "github:repo42#217";

function sig(p: Record<string, unknown>): Record<string, unknown> {
  return {
    schema_version: "asef.signal/v2",
    signal_id: "sig-x",
    project_id: "alpha",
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
    links: [LINK],
    ...p,
  };
}

/** 同一段文本的 IM 消息 */
const im = (projectId: string, links: string[] = [LINK]) =>
  sig({ signal_id: `${projectId}-im`, project_id: projectId, source: "IM", source_object_id: `${projectId}-msg17`, delivery_id: `${projectId}-dev-im`, excerpt: "单击只发一次请求", links });
/** 已批准纪要（带 topicTag / directive） */
const minutes = (projectId: string, directive: string) =>
  sig({ signal_id: `${projectId}-min`, project_id: projectId, source: "MINUTES", source_object_id: `${projectId}-minutes09`, delivery_id: `${projectId}-dev-min`, excerpt: `单击只发一次请求：${directive}`, document: { status: "APPROVED", title: "纪要 09" }, topicTag: "submit-behavior", directive });
/** 已批准 PRD 条款 */
const clause = (projectId: string, doc: string, clauseId: string, directive?: string, links: string[] = [LINK]) =>
  sig({
    signal_id: `${projectId}-${doc}-${clauseId}`, project_id: projectId, source: "REQUIREMENT_DOC", source_object_id: doc, delivery_id: `${projectId}-dev-${doc}-${clauseId}`,
    document: { clauseId, excerpt: `${clauseId}：登录一次只发一次请求`, status: "APPROVED", locator: "§4.2" },
    ...(directive ? { topicTag: "submit-behavior", directive } : {}),
    links,
  });
const bug = (projectId: string) =>
  sig({ signal_id: `${projectId}-bug`, project_id: projectId, source: "BUG", source_object_id: `${projectId}-issue-217`, delivery_id: `${projectId}-dev-bug`, bugRef: { bugId: "217", currentState: "open" } });

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const out: T[][] = [];
  items.forEach((head, i) => {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const p of permutations(rest)) out.push([head, ...p]);
  });
  return out;
}

describe("归并隔离边界（AC-36：另一项目同文不关联）", () => {
  it("同链接、同文本、不同 project_id → 两个提案，各含本项目自己的引用", () => {
    const result = mergeSignals([im("alpha"), im("beta")]);
    expect(result.map((p) => p.projectId).sort()).toEqual(["alpha", "beta"]);
    expect(result.map((p) => p.sourceRefs.map((r) => r.signalId)).sort()).toEqual([["alpha-im"], ["beta-im"]]);
  });

  it("冲突只在项目内判定：alpha 的冲突不因 beta 持有其中一个 directive 而改变", () => {
    const result = mergeSignals([
      minutes("alpha", "single-submit"),
      clause("alpha", "prd-login", "REQ-A", "double-click-confirm"), // alpha：两个 directive → 冲突
      minutes("beta", "single-submit"), // beta：只有一个 directive
    ]);
    const byProject = Object.fromEntries(result.map((p) => [p.projectId, p]));
    expect(Object.keys(byProject).sort()).toEqual(["alpha", "beta"]);
    expect(byProject.alpha?.h1Required).toBe(true);
    expect(byProject.alpha?.conflicts).toHaveLength(1);
    expect(byProject.beta?.h1Required).toBe(false);
    expect(byProject.beta?.conflicts).toHaveLength(0);
  });
});

describe("无 links 信号的独立性（SPEC：都无 → linkRef=\"\"（独立提案））", () => {
  it("同项目、两个互不相关的文档 → 各自独立提案，不互相吸收条款", () => {
    const result = mergeSignals([clause("alpha", "prd-login", "REQ-217-A", undefined, []), clause("alpha", "prd-search", "REQ-300-A", undefined, [])]);
    expect(result).toHaveLength(2);
    expect(result.every((p) => p.linkRef === "")).toBe(true);
    expect(result.map((p) => p.requirementClauses.map((c) => c.clauseId))).toEqual([["REQ-217-A"], ["REQ-300-A"]]);
  });

  it("同一文档的多条条款 → 仍归入同一提案", () => {
    const result = mergeSignals([clause("alpha", "prd-login", "REQ-217-A", undefined, []), clause("alpha", "prd-login", "REQ-217-B", undefined, [])]);
    expect(result).toHaveLength(1);
    expect(result[0]?.requirementClauses.map((c) => c.clauseId)).toEqual(["REQ-217-A", "REQ-217-B"]);
  });

  it("不同项目的无 links 文档 → 各自独立提案", () => {
    const result = mergeSignals([clause("alpha", "prd-login", "REQ-217-A", undefined, []), clause("beta", "prd-login", "REQ-217-A", undefined, [])]);
    expect(result.map((p) => p.projectId).sort()).toEqual(["alpha", "beta"]);
    expect(result.every((p) => p.sourceRefs.length === 1)).toBe(true);
  });
});

describe("跨项目批次的顺序无关", () => {
  it("两个项目各三源：720 种输入顺序下始终恰好两个提案，且每个提案与该项目单独归并的结果逐字节一致", () => {
    const alpha = [im("alpha"), minutes("alpha", "single-submit"), bug("alpha")];
    const beta = [im("beta"), minutes("beta", "single-submit"), bug("beta")];
    const solo = {
      alpha: JSON.stringify(mergeSignals(alpha)),
      beta: JSON.stringify(mergeSignals(beta)),
    };
    const orders = permutations([...alpha, ...beta]);
    expect(orders).toHaveLength(720);
    for (const order of orders) {
      const result = mergeSignals(order);
      expect(result).toHaveLength(2);
      expect(JSON.stringify(result.filter((p) => p.projectId === "alpha"))).toBe(solo.alpha);
      expect(JSON.stringify(result.filter((p) => p.projectId === "beta"))).toBe(solo.beta);
    }
  });
});

describe("回归锁：单项目、全有链接的六源批次输出不变", () => {
  it("JSON 的 SHA-256 与修复前（2026-12-16，提交 4856712 时的实现）一致", () => {
    // 取哈希时的批次项目为 mobile_web
    const s = (p: Record<string, unknown>) => sig({ project_id: "mobile_web", ...p });
    const six = [
      s({ signal_id: "sig-im", source: "IM", source_object_id: "channel42/thread6/msg17", source_revision: "2", delivery_id: "dev-im", excerpt: "手机 375px 点击登录没反应", locator: "msg17#lines=1-2" }),
      s({ signal_id: "sig-min", source: "MINUTES", source_object_id: "minutes09", source_revision: "3", delivery_id: "dev-min", excerpt: "单击只发一次请求，3 秒内成功", document: { status: "APPROVED", title: "纪要 09" }, topicTag: "submit-behavior", directive: "single-submit" }),
      s({ signal_id: "sig-log", source: "LOG", source_object_id: "log-window-20", source_revision: "1", delivery_id: "dev-log", logWindow: { fingerprint: "fp-timeout", count: 18, windowStart: "2026-12-13T00:00:00Z", windowEnd: "2026-12-13T01:00:00Z" } }),
      s({ signal_id: "sig-bug", source: "BUG", source_object_id: "issue-217", source_revision: "5", delivery_id: "dev-bug", bugRef: { bugId: "217", currentState: "open" } }),
      s({ signal_id: "sig-prd", source: "REQUIREMENT_DOC", source_object_id: "prd-login", source_revision: "3", delivery_id: "dev-prd", document: { clauseId: "REQ-217-A", excerpt: "375px 下点击登录一次，只发送一次请求，3 秒内进入成功页", status: "APPROVED", locator: "§4.2" }, topicTag: "submit-behavior", directive: "single-submit" }),
      s({ signal_id: "sig-proto", source: "REFERENCE_PROTOTYPE", source_object_id: "ref-portal", source_revision: "snap-2", delivery_id: "dev-proto", prototype: { system: "参考系统 A", observed: "提交中显示等待状态", urlSanitized: "https://example.invalid/mobile/login", disposition: "REFERENCE_ONLY", snapshotSha256: HEX("b") } }),
    ];
    const json = JSON.stringify(mergeSignals(six));
    expect(json.length).toBe(1714);
    expect(createHash("sha256").update(json, "utf8").digest("hex")).toBe("480b75e52e9b686e6102af39168286cc62997c0025ec96268111f7b7b56202f7");
  });
});
