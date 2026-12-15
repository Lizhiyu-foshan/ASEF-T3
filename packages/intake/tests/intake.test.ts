// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M2-01 核心：投递去重、版本（乱序/同版本异文）、撤回、转发关联、Claim 提取。
import { describe, it, expect, beforeEach } from "vitest";
import { createIntake, type Intake } from "../src/intake";

let intake: Intake;

beforeEach(() => {
  intake = createIntake(() => "2026-12-15T00:00:00Z");
});

function env(partial: Record<string, unknown>): Record<string, unknown> {
  return {
    schema_version: "asef.signal/v2",
    signal_id: "sig-" + Math.random().toString(36).slice(2, 8),
    project_id: "mobile_web",
    source: "IM",
    source_instance: "im_primary",
    source_object_id: "channel42/thread6/msg17",
    source_revision: "1",
    delivery_id: "dev-" + Math.random().toString(36).slice(2, 8),
    operation: "UPSERT",
    occurred_at: "2026-12-15T00:00:00Z",
    received_at: "2026-12-15T00:00:01Z",
    actor_ref: "principal/u19",
    classification: "internal",
    content_hash: "sha256:" + "a".repeat(64),
    excerpt: "手机 375px 点击登录没反应",
    locator: "msg17#lines=1-2",
    ...partial,
  };
}

describe("投递键去重（同键同文/同键异文）", () => {
  it("首次接收 -> ACCEPTED", () => {
    const r = intake.ingest(env({ delivery_id: "dev-dup" }));
    expect(r.status).toBe("ACCEPTED");
  });

  it("同键同文重投 -> DUPLICATE（返回原收据，不重复处理）", () => {
    const e = env({ delivery_id: "dev-dup2" });
    const r1 = intake.ingest(e);
    const r2 = intake.ingest(e);
    expect(r1.status).toBe("ACCEPTED");
    expect(r2.status).toBe("DUPLICATE");
    expect(r2.receiptId).toBe(r1.receiptId);
  });

  it("同键异文 -> QUARANTINED（隔离，不覆盖原记录）", () => {
    const e = env({ delivery_id: "dev-dup3" });
    intake.ingest(e);
    const r = intake.ingest({ ...e, excerpt: "不同的文字内容" });
    expect(r.status).toBe("QUARANTINED");
    expect(intake.getCurrent("mobile_web", "im_primary", "channel42/thread6/msg17")?.excerpt).toBe("手机 375px 点击登录没反应");
  });
});

describe("业务键版本语义（乱序/同版本异文/撤回）", () => {
  const obj = { source_object_id: "doc-x" };

  it("新 revision 成为 current，旧版进 history", () => {
    intake.ingest(env({ ...obj, source_revision: "1", delivery_id: "v1" }));
    intake.ingest(env({ ...obj, source_revision: "3", delivery_id: "v3" }));
    expect(intake.getCurrent("mobile_web", "im_primary", "doc-x")?.source_revision).toBe("3");
    expect(intake.getHistory("mobile_web", "im_primary", "doc-x").map((h) => h.source_revision)).toContain("1");
  });

  it("旧 revision 迟到 -> 仅入 history，current 不回退", () => {
    intake.ingest(env({ ...obj, source_revision: "2", delivery_id: "v2" }));
    expect(intake.getCurrent("mobile_web", "im_primary", "doc-x")?.source_revision).toBe("3");
    const hist = intake.getHistory("mobile_web", "im_primary", "doc-x").map((h) => h.source_revision);
    expect(hist).toContain("2");
  });

  it("同 revision 异 content_hash -> QUARANTINED 隔离", () => {
    const r = intake.ingest(env({ ...obj, source_revision: "2", delivery_id: "v2-conflict", content_hash: "sha256:" + "b".repeat(64) }));
    expect(r.status).toBe("QUARANTINED");
    expect(intake.getCurrent("mobile_web", "im_primary", "doc-x")?.source_revision).toBe("3");
  });

  it("operation=DELETE -> 撤回，history 保留", () => {
    intake.ingest(env({ ...obj, source_revision: "4", delivery_id: "v4-del", operation: "DELETE" }));
    expect(intake.isWithdrawn("mobile_web", "im_primary", "doc-x")).toBe(true);
    expect(intake.getHistory("mobile_web", "im_primary", "doc-x").length).toBeGreaterThan(0);
  });
});

describe("转发附件关联原始对象（不重复计数）", () => {
  it("forwardLink 登记并可查", () => {
    intake.forwardLink("dev-forwarded-1", "doc-x");
    expect(intake.getForwardLink("dev-forwarded-1")).toBe("doc-x");
  });
});

describe("Claim 提取（IM/MINUTES）", () => {
  it("IM -> OBSERVATION claim with locator", () => {
    const claims = intake.extractClaims(env({ source: "IM" }));
    expect(claims.length).toBeGreaterThan(0);
    expect(claims[0]?.kind).toBe("OBSERVATION");
    expect(claims[0]?.text).toContain("375px");
    expect(claims[0]?.locator).toBe("msg17#lines=1-2");
  });

  it("MINUTES APPROVED -> DECISION claim", () => {
    const claims = intake.extractClaims(
      env({
        source: "MINUTES",
        excerpt: "负责人定稿：单击只发一次请求",
        document: { status: "APPROVED", title: "纪要 09" },
      }),
    );
    expect(claims.length).toBeGreaterThan(0);
    expect(claims[0]?.kind).toBe("DECISION");
    expect(claims[0]?.draft).toBeUndefined();
  });

  it("MINUTES DRAFT -> DECISION claim with draft flag（草稿不能当定稿）", () => {
    const claims = intake.extractClaims(
      env({
        source: "MINUTES",
        excerpt: "讨论稿：也许改成双击",
        document: { status: "DRAFT", title: "纪要 10（草稿）" },
      }),
    );
    expect(claims[0]?.draft).toBe(true);
  });
});
