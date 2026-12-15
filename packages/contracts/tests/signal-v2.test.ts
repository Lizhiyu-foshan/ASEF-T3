// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// Schema 双读：v1（四源，既有合同回放）＋ v2（六源扩展＋document/prototype 详情对象）。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { validateSignalAuto } from "../src/validate-signal";

const fixtures = path.join(__dirname, "..", "fixtures");
const load = (n: string) => JSON.parse(readFileSync(path.join(fixtures, n), "utf8"));

const HEX = "a".repeat(64);

function v2Envelope(partial: Record<string, unknown>): Record<string, unknown> {
  return {
    schema_version: "asef.signal/v2",
    signal_id: "sig_v2_test",
    project_id: "mobile_web",
    source: "MINUTES",
    source_instance: "im_primary",
    source_object_id: "obj-1",
    source_revision: "1",
    delivery_id: "dev-1",
    operation: "UPSERT",
    occurred_at: "2026-12-15T00:00:00Z",
    received_at: "2026-12-15T00:00:01Z",
    actor_ref: "principal/u19",
    classification: "internal",
    content_hash: `sha256:${HEX}`,
    ...partial,
  };
}

describe("dual-read: v1 replay (既有合同回放)", () => {
  it("v1 IM fixture still validates via v1 schema", () => {
    const v = validateSignalAuto(load("signal-im-17.json"));
    expect(v.ok).toBe(true);
    expect(v.schema).toBe("v1");
  });

  it("v1 fixture with LOG source validates (旧四源不受 v2 影响)", () => {
    const e = load("signal-im-17.json");
    e.source = "LOG";
    const v = validateSignalAuto(e);
    expect(v.ok).toBe(true);
    expect(v.schema).toBe("v1");
  });
});

describe("dual-read: v2 six-source envelope", () => {
  it("all six source values validate under v2", () => {
    for (const source of ["IM", "MINUTES", "LOG", "BUG", "REQUIREMENT_DOC", "REFERENCE_PROTOTYPE"]) {
      const v = validateSignalAuto(v2Envelope({ source }));
      expect(v.ok, `${source}: ${v.errors.join(";")}`).toBe(true);
      expect(v.schema).toBe("v2");
    }
  });

  it("REQUIREMENT_DOC + document object validates", () => {
    const v = validateSignalAuto(
      v2Envelope({
        source: "REQUIREMENT_DOC",
        source_object_id: "prd-login",
        document: {
          title: "登录体验需求",
          status: "APPROVED",
          approval_ref: "decision/product-login-v3",
          snapshot_ref: "artifact://restricted/prd-login-v3",
          snapshot_sha256: `sha256:${HEX}`,
          locator: "第 4.2 节 / 表 2 / 行 3",
          clause_id: "REQ-217-A",
          excerpt: "375px 下点击登录一次，只发送一次请求",
        },
      }),
    );
    expect(v.ok).toBe(true);
  });

  it("REFERENCE_PROTOTYPE + prototype object validates", () => {
    const v = validateSignalAuto(
      v2Envelope({
        source: "REFERENCE_PROTOTYPE",
        source_object_id: "ref-portal-login",
        source_revision: "snapshot-2",
        prototype: {
          system: "参考系统 A",
          url: "https://example.invalid/mobile/login",
          capture_mode: "PROVIDED_SCREENSHOT",
          snapshot_ref: "artifact://restricted/ref-login-v2",
          snapshot_sha256: `sha256:${HEX}`,
          captured_at: "2026-12-13T08:00:00Z",
          reference_scope: ["提交反馈"],
          exclusions: ["品牌", "配色"],
          disposition: "REFERENCE_ONLY",
        },
      }),
    );
    expect(v.ok).toBe(true);
  });

  it("document + prototype together -> rejected (互斥)", () => {
    const v = validateSignalAuto(
      v2Envelope({
        source: "REQUIREMENT_DOC",
        document: { title: "x", status: "APPROVED", snapshot_ref: "a", snapshot_sha256: `sha256:${HEX}`, locator: "l" },
        prototype: { system: "x", capture_mode: "PROVIDED_SCREENSHOT", snapshot_ref: "a", snapshot_sha256: `sha256:${HEX}`, disposition: "REFERENCE_ONLY" },
      }),
    );
    expect(v.ok).toBe(false);
  });

  it("document on non-REQUIREMENT_DOC source -> rejected (来源交叉检查)", () => {
    const v = validateSignalAuto(
      v2Envelope({
        source: "IM",
        document: { title: "x", status: "APPROVED", snapshot_ref: "a", snapshot_sha256: `sha256:${HEX}`, locator: "l" },
      }),
    );
    expect(v.ok).toBe(false);
  });

  it("prototype on non-REFERENCE_PROTOTYPE source -> rejected", () => {
    const v = validateSignalAuto(
      v2Envelope({
        source: "BUG",
        prototype: { system: "x", capture_mode: "PROVIDED_SCREENSHOT", snapshot_ref: "a", snapshot_sha256: `sha256:${HEX}`, disposition: "REFERENCE_ONLY" },
      }),
    );
    expect(v.ok).toBe(false);
  });

  it("unknown schema_version -> unknown", () => {
    const e = v2Envelope({});
    e.schema_version = "asef.signal/v9";
    const v = validateSignalAuto(e);
    expect(v.ok).toBe(false);
    expect(v.schema).toBe("unknown");
  });

  it("bad content_hash pattern -> rejected", () => {
    const v = validateSignalAuto(v2Envelope({ content_hash: "not-a-hash" }));
    expect(v.ok).toBe(false);
  });
});
