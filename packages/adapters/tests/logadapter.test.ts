// 验收测试（合同）——统筹对话执笔，实现方不得修改。AC-35 核心。
import { describe, it, expect } from "vitest";
import { aggregateLogs, type LogEvent } from "../src/logadapter";

const T = (h: number) => `2026-12-15T00:${String(Math.floor(h)).padStart(2, "0")}:${String((h % 1) * 60).padStart(2, "0")}Z`;
const ev = (service: string, version: string, fingerprint: string, at: string, message = "timeout"): LogEvent =>
  ({ service, version, fingerprint, occurredAt: at, message });

describe("aggregateLogs (AC-35)", () => {
  it("empty input -> []", () => {
    expect(aggregateLogs([], 60000)).toEqual([]);
  });

  it("1000 same-fingerprint events within window -> ONE window count=1000 (不开单)", () => {
    const events: LogEvent[] = [];
    for (let i = 0; i < 1000; i++) {
      const min = Math.floor(i / 60);
      events.push(ev("api", "2.4.1", "fp-timeout", `2026-12-15T00:${String(min).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`));
    }
    const windows = aggregateLogs(events, 60000);
    expect(windows).toHaveLength(1);
    expect(windows[0]?.count).toBe(1000);
    expect(windows[0]?.fingerprint).toBe("fp-timeout");
    expect(windows[0]?.samples.length).toBeLessThanOrEqual(3);
  });

  it("different fingerprint -> separate windows", () => {
    const windows = aggregateLogs(
      [ev("api", "2.4.1", "fp-a", "2026-12-15T00:00:10Z"), ev("api", "2.4.1", "fp-b", "2026-12-15T00:00:20Z")],
      60000,
    );
    expect(windows).toHaveLength(2);
  });

  it("gap beyond windowMs -> new window", () => {
    const windows = aggregateLogs(
      [ev("api", "1.0", "fp", "2026-12-15T00:00:00Z"), ev("api", "1.0", "fp", "2026-12-15T00:20:00Z")],
      60000,
    );
    expect(windows).toHaveLength(2);
    expect(windows[0]?.count).toBe(1);
    expect(windows[1]?.count).toBe(1);
  });

  it("same fingerprint different version -> separate", () => {
    const windows = aggregateLogs(
      [ev("api", "1.0", "fp", "2026-12-15T00:00:00Z"), ev("api", "2.0", "fp", "2026-12-15T00:00:30Z")],
      60000,
    );
    expect(windows).toHaveLength(2);
  });

  it("bad timestamp -> BAD_TIMESTAMP", () => {
    expectCode(() => aggregateLogs([ev("api", "1.0", "fp", "not-a-date")], 60000), "BAD_TIMESTAMP");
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
