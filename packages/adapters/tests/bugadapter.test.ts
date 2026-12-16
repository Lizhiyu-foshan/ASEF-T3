// 验收测试（合同）——统筹对话执笔，实现方不得修改。AC-38 核心。
import { describe, it, expect } from "vitest";
import { bugLifecycle, groupByBug, type BugEvent } from "../src/bugadapter";

const T = (n: number) => `2026-12-15T00:${String(n).padStart(2, "0")}:00Z`;
const e = (p: Partial<BugEvent>): BugEvent =>
  ({ bugId: "217", deliveryId: "d" + Math.random().toString(36).slice(2, 8), source: "user", action: "commented", occurredAt: T(1), ...p });

describe("bugLifecycle (AC-38)", () => {
  it("opened -> open state", () => {
    const lc = bugLifecycle([e({ action: "opened", occurredAt: T(1) })]);
    expect(lc.currentState).toBe("open");
    expect(lc.echoCount).toBe(0);
  });

  it("bot echo recorded but does NOT change state (回声不改变状态)", () => {
    const lc = bugLifecycle([
      e({ action: "opened", occurredAt: T(1) }),
      e({ action: "closed", source: "bot", occurredAt: T(2) }),
    ]);
    expect(lc.currentState).toBe("open"); // bot 的 closed 是回声，不是真实关闭
    expect(lc.echoCount).toBe(1);
    expect(lc.timeline).toHaveLength(2);
  });

  it("real close after echo -> closed", () => {
    const lc = bugLifecycle([
      e({ action: "opened", occurredAt: T(1) }),
      e({ action: "closed", source: "bot", occurredAt: T(2) }),
      e({ action: "closed", source: "user", occurredAt: T(3) }),
    ]);
    expect(lc.currentState).toBe("closed");
  });

  it("reopen -> reopened state", () => {
    const lc = bugLifecycle([
      e({ action: "opened", occurredAt: T(1) }),
      e({ action: "closed", source: "user", occurredAt: T(2) }),
      e({ action: "reopened", occurredAt: T(3) }),
    ]);
    expect(lc.currentState).toBe("reopened");
  });

  it("duplicate deliveryId counted once (AC-18)", () => {
    const d = e({ deliveryId: "dup-1", action: "commented", occurredAt: T(1) });
    const lc = bugLifecycle([d, { ...d }]);
    expect(lc.timeline).toHaveLength(1);
    expect(lc.duplicateDeliveries).toBe(1);
  });

  it("backfill event with earlier timestamp inserted in position (补采归位)", () => {
    const lc = bugLifecycle([
      e({ action: "opened", occurredAt: T(5), source: "backfill" }),
      e({ action: "commented", occurredAt: T(2) }),
    ]);
    expect(lc.timeline[0]?.occurredAt).toBe("2026-12-15T00:02:00Z");
    expect(lc.timeline[1]?.occurredAt).toBe("2026-12-15T00:05:00Z");
    // 补采事件按时间归位到 timeline[1]（00:05 opened），其 source 标记为 backfill
    expect(lc.timeline[1]?.source).toBe("backfill");
    expect(lc.timeline[0]?.source).toBe("user");
  });

  it("bad timestamp -> BAD_TIMESTAMP", () => {
    expectCode(() => bugLifecycle([e({ occurredAt: "yesterday" })]), "BAD_TIMESTAMP");
  });
});

describe("groupByBug", () => {
  it("splits by bugId", () => {
    const map = groupByBug([
      e({ bugId: "217", action: "opened", occurredAt: T(1) }),
      e({ bugId: "318", action: "opened", occurredAt: T(1) }),
    ]);
    expect(map.size).toBe(2);
    expect(map.get("217")).toHaveLength(1);
    expect(map.get("318")).toHaveLength(1);
  });
});

function expectCode(fn: () => void, code: string): void {
  try {
    fn();
  } catch (e) {
    const err = e as { code?: string };
    expect(`actual=${String(err?.code)}`).toBe(`actual=${code}`);
    return;
  }
  throw new Error(`expected throw with code=${code}, but no error was thrown`);
}
