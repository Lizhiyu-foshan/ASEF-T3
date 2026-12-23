// M8-02 契约测试（统筹执笔 2026-12-23，backlog #M8-02＋评审 R04/§6）——实现方不得修改。
// 语义来源：评审 §6「把 Signal v2 保留为传输格式，在 ingress 和 merge 之间增加一个显式、
// 可测试的 NormalizedClaim 映射」＋R04「标准 v2 信封经 ingest → getCurrent → merge 后保留条款 ID」
// ＋M8-02 验收「来源游标、规范化映射器、只读适配器和引用索引」「重投 100 次，业务效果仍为一次」。
import { describe, it, expect } from "vitest";
import { createIntake } from "../src/intake";
import { mergeSignals } from "../src/merge";
import { normalizeSignal } from "../src/normalize";
import { openCursorStore } from "../src/cursor";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

const at = "2026-12-23T00:00:00Z";
const digest = "sha256:" + "a".repeat(64);

// 标准 v2 信封：条款字段为 snake_case（与 packages/contracts/src/schemas/asef.signal.v2.schema.json 一致）
function v2Envelope(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: "asef.signal/v2",
    signal_id: "sig-1",
    project_id: "local-review",
    source: "REQUIREMENT_DOC",
    source_instance: "docs",
    source_object_id: "req",
    source_revision: "4",
    delivery_id: "r04-doc",
    operation: "UPSERT",
    occurred_at: at,
    received_at: at,
    actor_ref: "test",
    classification: "internal",
    content_hash: digest,
    links: ["github:demo#217"],
    document: {
      title: "登录",
      status: "APPROVED",
      approval_ref: "ref-4",
      snapshot_ref: "snap-4",
      snapshot_sha256: digest,
      locator: "§1",
      clause_id: "REQ-217",
      excerpt: "单击只发一次请求",
    },
    ...over,
  };
}

describe("R04 AC-60/67 条款 ID 跨链保留", () => {
  it("标准 v2 信封经 ingest → getCurrent → merge 后 clauseId === 'REQ-217'", () => {
    const intake = createIntake(() => at);
    expect(intake.ingest(v2Envelope()).status).toBe("ACCEPTED");
    const current = intake.getCurrent("local-review", "docs", "req");
    expect(current).toBeTruthy();
    const merged = mergeSignals([current!]);
    expect(merged[0]?.requirementClauses?.[0]?.clauseId).toBe("REQ-217");
    expect(merged[0]?.requirementClauses?.[0]?.excerpt).toBe("单击只发一次请求");
  });

  it("camelCase 输入（历史演练形态）同样保留——映射兼容两种键形（M8-02 裁决：intake 为进程级共享存储多门面设计（sharedStore，M2-01 契约），统筹原测试误设每实例隔离——各测试须用唯一投递/业务键）", () => {
    const env = v2Envelope({
      signal_id: "sig-1-c", delivery_id: "r04-doc-camel", source_object_id: "req-camel",
    });
    (env.document as Record<string, unknown>).clauseId = "REQ-217C";
    delete (env.document as Record<string, unknown>).clause_id;
    const intake = createIntake(() => at);
    expect(intake.ingest(env).status).toBe("ACCEPTED");
    const merged = mergeSignals([intake.getCurrent("local-review", "docs", "req-camel")!]);
    expect(merged[0]?.requirementClauses?.[0]?.clauseId).toBe("REQ-217C");
  });
});

describe("NormalizedClaim 显式映射器（评审 §6）", () => {
  it("snake_case 信封 → 规范化声明：条款、来源定位、链接引用全量映射且幂等", () => {
    const r = normalizeSignal(v2Envelope());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.claim.clause?.clauseId).toBe("REQ-217");
    expect(r.claim.source).toBe("REQUIREMENT_DOC");
    expect(r.claim.sourceRevision).toBe("4");
    expect(r.claim.deliveryId).toBe("r04-doc");
    expect(r.claim.linkRefs).toEqual(["github:demo#217"]);
    // 幂等：对已规范化的声明再映射不变形
    const again = normalizeSignal(r.claim as unknown as Record<string, unknown>);
    expect(again.ok && JSON.stringify(again.claim) === JSON.stringify(r.claim)).toBe(true);
  });

  it("六类来源均可规范化出关键字段（MINUTES 决定/LOG 指纹/BUG 复现等抽检）", () => {
    const minutes = normalizeSignal(v2Envelope({
      signal_id: "sig-m", source: "MINUTES", source_instance: "meeting", source_object_id: "min-1",
      delivery_id: "m-1", excerpt: "决议：登录失败需提示", topic_tag: "login", directive: "must",
      document: { title: "纪要", status: "APPROVED", locator: "§2", clause_id: "MIN-7", excerpt: "决议：登录失败需提示" },
    }));
    expect(minutes.ok && minutes.claim.clause?.clauseId).toBe("MIN-7");
    expect(minutes.ok && minutes.claim.topicTag).toBe("login");

    const log = normalizeSignal(v2Envelope({
      signal_id: "sig-l", source: "LOG", source_instance: "svc", source_object_id: "log-1",
      delivery_id: "l-1", excerpt: "400 clicks, 18 submits", fingerprint: "fp-123",
    }));
    expect(log.ok && log.claim.fingerprint).toBe("fp-123");

    const bug = normalizeSignal(v2Envelope({
      signal_id: "sig-b", source: "BUG", source_instance: "tracker", source_object_id: "bug-9",
      delivery_id: "b-1", excerpt: "双击重复提交", repro_ref: "repro-9",
    }));
    expect(bug.ok && bug.claim.reproRef).toBe("repro-9");
  });
});

describe("来源游标（持久化、只前进）", () => {
  it("文件型游标跨重启持久；get/all 读回一致", () => {
    const dir = mkdtempSync(tmpdir() + "/m802-");
    try {
      const s1 = openCursorStore(dir + "/cursor.db");
      expect(s1.advance("github", "T3-ASEF", "issue-42", at).ok).toBe(true);
      s1.close();
      const s2 = openCursorStore(dir + "/cursor.db");
      expect(s2.get("github", "T3-ASEF")).toBe("issue-42");
      expect(s2.all()).toEqual([{ source: "github", instance: "T3-ASEF", cursor: "issue-42", at }]);
      s2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("游标回退被拒（REGRESSION）；同值幂等允许", () => {
    const dir = mkdtempSync(tmpdir() + "/m802-c-");
    try {
      const s = openCursorStore(dir + "/cursor.db");
      s.advance("im", "chan-1", "msg-100", at);
      expect(s.advance("im", "chan-1", "msg-99", at).ok).toBe(false);
      expect(s.advance("im", "chan-1", "msg-100", at).ok).toBe(true);
      expect(s.advance("im", "chan-1", "msg-101", at).ok).toBe(true);
      expect(s.get("im", "chan-1")).toBe("msg-101");
      s.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("重投 100 次：业务效果恰好一次（AC-34 复投语义在 v2 信封下保持）", () => {
  it("同 delivery 完全同内容重投 100 次 → 1 ACCEPTED＋99 DUPLICATE；归并内容不变（M8-02 裁决：统筹原稿逐次变 signal_id＝同键异文会进 QUARANTINED，未验证真幂等——Kimi 上报后改为恒定 signal_id 断言 DUPLICATE 精确计数）", () => {
    const intake = createIntake(() => at);
    const statuses: string[] = [];
    for (let i = 0; i < 100; i++) {
      statuses.push(intake.ingest(v2Envelope({ signal_id: "sig-replay", delivery_id: "r04-replay", source_object_id: "req-replay" })).status);
    }
    expect(statuses.filter((s) => s === "ACCEPTED")).toHaveLength(1);
    expect(statuses.filter((s) => s === "DUPLICATE")).toHaveLength(99);
    const merged = mergeSignals([intake.getCurrent("local-review", "docs", "req-replay")!]);
    expect(merged[0]?.requirementClauses?.[0]?.clauseId).toBe("REQ-217");
    expect(merged[0]?.sourceRefs).toHaveLength(1);
  });
});
