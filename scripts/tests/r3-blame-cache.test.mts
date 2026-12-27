// DEV-033 / R3 blameLines 修复回归：真实 git blame --line-porcelain 只在提交首次出现时输出头块。
import { describe, it, expect } from "vitest";
import { blameLines, futureTimestampOffenders, maxUtcInstant } from "../lib/ledger.mts";

describe("R3 blameLines 按提交哈希缓存 committer-time（真实 porcelain 省略重复头块）", () => {
  it("同一提交的多行分散出现且后续不重复输出 committer-time 时，后续行仍携带正确 committedIso（不静默跳过 time.future）", () => {
    const H_A = "a".repeat(40);
    const H_B = "b".repeat(40);
    // 2026-12-27T10:00:00Z 与 2026-12-27T11:00:00Z
    const tA = Math.floor(Date.parse("2026-12-27T10:00:00Z") / 1000);
    const tB = Math.floor(Date.parse("2026-12-27T11:00:00Z") / 1000);
    const porcelain = [
      `${H_A} 111 111 3`, // git porcelain 首部行号格式 hash orig final [numlines]
      `author X`, `committer X`, `committer-time ${tA}`, `filename f.md`,
      `\trow one by A`,
      `${H_B} 222 222 1`,
      `committer-time ${tB}`, `filename f.md`,
      `\trow by B`,
      `${H_A} 112 112`, // 同一 hash A 再次出现：真实 porcelain 无 committer-time 头块！
      `\trow two by A no header`,
    ].join("\n");
    const lines = blameLines(porcelain, "f.md");
    expect(lines).toHaveLength(3);
    expect(lines[0]!.committedIso).toBe("2026-12-27T10:00:00.000Z");
    expect(lines[1]!.committedIso).toBe("2026-12-27T11:00:00.000Z");
    expect(lines[2]!.committedIso).toBe("2026-12-27T10:00:00.000Z"); // 旧实现这里是 null 导致漏检！
    // 且第三行若含未来时间，必须能被 futureTimestampOffenders 抓到
    const off = futureTimestampOffenders([
      { file: "f.md", line: 3, text: "| 2026-12-27T13:00Z | 晚于提交 3h |", committedIso: lines[2]!.committedIso },
    ], 5 * 60_000);
    expect(off).toHaveLength(1);
  });

  it("全零哈希（未提交行）committedIso 为 null，正常按 maxUtcInstant 判", () => {
    const ZERO = "0".repeat(40);
    const porcelain = `${ZERO} 1 1 1\ncommitter-time 1799999999\nfilename f.md\n\t| 2026-12-27T13:00Z | 未提交 |`;
    const lines = blameLines(porcelain, "f.md");
    expect(lines[0]!.committedIso).toBeNull();
    expect(maxUtcInstant("| 2026-12-27T13:00Z |")).toBe(Date.parse("2026-12-27T13:00:00Z"));
  });
});
