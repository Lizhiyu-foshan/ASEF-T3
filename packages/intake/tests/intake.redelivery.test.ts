// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// docs/04 AC-34：「重投 100 次并补旧版和同键异文，一次生效、异文隔离」；docs/06 §6 把 AC-34 列为 M2-01 的检查项。
// intake.test.ts 已覆盖"同键同文重投 → DUPLICATE""同键异文 → QUARANTINED""旧 revision 迟到只入 history"，
// 但重投只做了 2 次。2026-12-16 统筹方对照 AC 原文复核时补上 100 次与"异文隔离后原记录不被污染"的断言。
import { describe, it, expect } from "vitest";
import { createIntake } from "../src/intake";

const HEX = (c: string) => `sha256:${c.repeat(64)}`;

function envelope(p: Record<string, unknown>): Record<string, unknown> {
  return {
    schema_version: "asef.signal/v2",
    signal_id: "sig-ac34",
    project_id: "ac34_project",
    source: "IM",
    source_instance: "ac34_inst",
    source_object_id: "ac34_obj",
    source_revision: "1",
    delivery_id: "ac34_dev",
    operation: "UPSERT",
    occurred_at: "2026-12-13T08:01:00Z",
    received_at: "2026-12-13T08:01:02Z",
    actor_ref: "u19",
    classification: "internal",
    content_hash: HEX("0"),
    excerpt: "单击只发一次请求",
    ...p,
  };
}

describe("AC-34：同一投递重投 100 次", () => {
  it("100 次同文重投只生效一次（ACCEPTED 1 / DUPLICATE 99），且不产生重复历史", () => {
    const intake = createIntake(() => "2026-12-16T00:00:00Z");
    const same = envelope({});
    const first = intake.ingest(same);
    expect(first.status).toBe("ACCEPTED");
    const receipts = [first];
    for (let i = 0; i < 99; i++) receipts.push(intake.ingest(same));
    expect(receipts.filter((r) => r.status === "ACCEPTED")).toHaveLength(1);
    expect(receipts.filter((r) => r.status === "DUPLICATE")).toHaveLength(99);
    expect(new Set(receipts.map((r) => r.receiptId)).size).toBe(1);
    expect(intake.getHistory("ac34_project", "ac34_inst", "ac34_obj")).toHaveLength(0);
    expect(intake.getCurrent("ac34_project", "ac34_inst", "ac34_obj")?.excerpt).toBe("单击只发一次请求");
  });

  it("同键异文被隔离 100 次后，当前记录仍是首次生效的内容", () => {
    const intake = createIntake(() => "2026-12-16T00:00:00Z");
    const base = { source_object_id: "ac34_obj_b", delivery_id: "ac34_dev_b" };
    expect(intake.ingest(envelope(base)).status).toBe("ACCEPTED");
    for (let i = 0; i < 100; i++) {
      const r = intake.ingest(envelope({ ...base, excerpt: `被篡改的第 ${i} 次` }));
      expect(r.status).toBe("QUARANTINED");
    }
    expect(intake.getCurrent("ac34_project", "ac34_inst", "ac34_obj_b")?.excerpt).toBe("单击只发一次请求");
  });
});
