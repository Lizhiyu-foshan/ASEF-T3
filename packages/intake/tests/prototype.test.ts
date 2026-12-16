// 验收测试（合同）——统筹对话执笔。AC-63/64/65。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  sanitizeUrl,
  registerPrototype,
  markCaptured,
  markDead,
  diffSnapshotVersions,
} from "../src/prototype";

const input = {
  system: "参考系统 A",
  url: "https://example.invalid/mobile/login?session=SECRET123&tab=2",
  referenceScope: ["提交反馈"],
  exclusions: ["品牌", "配色"],
  disposition: "REFERENCE_ONLY" as const,
};

describe("sanitizeUrl (AC-63 脱敏)", () => {
  it("strips query and fragment (令牌/会话不残留)", () => {
    expect(sanitizeUrl("https://example.invalid/mobile/login?session=SECRET123&tab=2")).toBe(
      "https://example.invalid/mobile/login",
    );
  });

  it("rejects userinfo credentials", () => {
    try {
      sanitizeUrl("https://user:pass@example.invalid/page");
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as { code?: string }).code).toBe("URL_CREDENTIALS");
    }
  });
});

describe("registerPrototype (默认 REGISTERED，零访问)", () => {
  it("registers with sanitized URL, status REGISTERED, externalRequestCount=0", () => {
    const reg = registerPrototype(input);
    expect(reg.urlStatus).toBe("REGISTERED");
    expect(reg.urlSanitized).toBe("https://example.invalid/mobile/login");
    expect(reg.urlOriginalInternal).toContain("SECRET123"); // 原始 URL 仅内部留存
    expect(reg.externalRequestCount).toBe(0);
    expect(reg.referenceScope).toEqual(["提交反馈"]);
    expect(reg.exclusions).toEqual(["品牌", "配色"]);
  });
});

describe("capture lifecycle (AC-64/65)", () => {
  it("markCaptured -> CAPTURED with snapshot fields", () => {
    const reg = markCaptured(registerPrototype(input), "artifact://restricted/ref-login-v2", "sha256:" + "b".repeat(64), "2026-12-13T08:00:00Z");
    expect(reg.urlStatus).toBe("CAPTURED");
    expect(reg.snapshotRef).toBe("artifact://restricted/ref-login-v2");
    expect(reg.capturedAt).toBe("2026-12-13T08:00:00Z");
  });

  it("markDead -> DEAD with reason; snapshot fields untouched", () => {
    const cap = markCaptured(registerPrototype(input), "artifact://s", "sha256:" + "c".repeat(64), "2026-12-13T08:00:00Z");
    const dead = markDead(cap, "link unavailable; 补证：提供脱敏截图");
    expect(dead.urlStatus).toBe("DEAD");
    expect(dead.deadReason).toMatch(/补证/);
    expect(dead.snapshotSha256).toBe("sha256:" + "c".repeat(64));
  });

  it("diffSnapshotVersions: original preserved, change detected", () => {
    const d = diffSnapshotVersions("sha256:" + "a".repeat(64), "sha256:" + "b".repeat(64));
    expect(d.changed).toBe(true);
    expect(d.previousSha256Preserved).toBe("sha256:" + "a".repeat(64));
  });
});

describe("structural zero-network (AC-63 外部请求为 0)", () => {
  it("prototype.ts source contains no network APIs", () => {
    const src = readFileSync(path.join(__dirname, "..", "src", "prototype.ts"), "utf8");
    const banned = ["fetch(", "XMLHttpRequest", "axios", "http.request", "net.connect", "WebSocket", "https.get"];
    const hits = banned.filter((b) => src.includes(b));
    expect(hits).toEqual([]);
  });
});
