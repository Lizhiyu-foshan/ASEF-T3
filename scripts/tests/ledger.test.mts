// 账实匹配纯函数的受控回归。用例取自真实发生过的账实不符（见 docs/05 §3 2026-12-16 更正记录）。
import { describe, it, expect } from "vitest";
import {
  findDoneRows,
  postCardOffenders,
  dirtyPathsOutsideAudit,
  maxUtcInstant,
  blameLines,
  isTimeBearingLedgerLine,
  isTimeBearingReportLine,
  futureTimestampOffenders,
} from "../lib/ledger.mts";

describe("findDoneRows", () => {
  const doc = [
    "| M2-00 | 盘点 | DONE | OpenCode 2026-12-15T00:20Z | reports/M2/compatibility.md |",
    "| M2-01 | 接入 | DONE | OpenCode 2026-12-15T15:48Z | 曾误植路径，实为 reports/M2/M2-01/execution.md（21/21） |",
    "| M2-02 | 聚合 | DONE（模块级） | KimiCode | reports/M2/M2-02/execution.md |",
    "| M2-07 | 原型 | DONE（模块级，统筹亲做） | OpenCode | reports/M2/M2-07/execution.md |",
    "| M2-08 | 签署 | BLOCKED | OpenCode | reports/M2/M2-08/execution.md |",
    "| M2-09 | 未做 | TODO | — | — |",
    "| M3-01 | 他阶段 | DONE | x | reports/M3/x.md |",
    "| M2-10 | 带引号 | **DONE** | x | reports/M2/x.md |",
  ].join("\n");

  it("matches exact and qualified DONE rows of the stage, nothing else", () => {
    const rows = findDoneRows(doc, "M2");
    expect(rows.map((r) => r.num)).toEqual(["00", "01", "02", "07"]);
  });

  it("takes the first reports/ path of the evidence cell (empty when absent)", () => {
    const rows = findDoneRows(doc, "M2");
    expect(rows[0]?.report).toBe("reports/M2/compatibility.md");
    // 限定说明里若先出现别的 reports/ 路径，取到的就是它——证据列应把真实路径放在最前
    expect(rows[1]?.report).toBe("reports/M2/M2-01/execution.md");
  });

  it("rejects stage strings that are not plain tokens", () => {
    expect(findDoneRows(doc, "M2|")).toEqual([]);
    expect(findDoneRows(doc, "")).toEqual([]);
  });
});

describe("postCardOffenders", () => {
  it("allows only the ledger and audit reports after the card HEAD", () => {
    expect(postCardOffenders(["docs/05-Development-Progress.md", "reports/audit/M2-20261216T000000.md", ""])).toEqual([]);
  });
  it("flags content changes the card does not account for", () => {
    expect(postCardOffenders(["packages/policy/src/policy.ts", "scripts/stage-close.mts", "reports/M2/summary.md"]))
      .toEqual(["packages/policy/src/policy.ts", "scripts/stage-close.mts", "reports/M2/summary.md"]);
  });
});

describe("dirtyPathsOutsideAudit", () => {
  it("does not exempt the ledger itself: an uncommitted ledger is not the committed one", () => {
    expect(dirtyPathsOutsideAudit(" M docs/05-Development-Progress.md")).toEqual(["docs/05-Development-Progress.md"]);
  });
  it("ignores audit reports and empty output", () => {
    expect(dirtyPathsOutsideAudit("")).toEqual([]);
    expect(dirtyPathsOutsideAudit("?? reports/audit/M2-20261216T000000.md\n M reports/audit/M2-20261216T000001.md\n")).toEqual([]);
  });
  it("returns modified, staged, untracked and renamed paths outside reports/audit/", () => {
    const porcelain = [
      " M docs/05-Development-Progress.md",
      "M  packages/policy/src/policy.ts",
      "?? scripts/lib/",
      "?? reports/audit/M2-20261216T000000.md",
      "R  old-name.md -> new-name.md",
      '   "quoted path.md"',
    ].join("\n");
    expect(dirtyPathsOutsideAudit(porcelain)).toEqual([
      "docs/05-Development-Progress.md",
      "packages/policy/src/policy.ts",
      "scripts/lib/",
      "new-name.md",
      "quoted path.md",
    ]);
  });
});

describe("maxUtcInstant", () => {
  it("parses minute- and second-precision ISO Z and returns the maximum", () => {
    expect(maxUtcInstant("- 时间: 2026-12-16T02:16Z（实现）～ 2026-12-16T04:08Z（补记）")).toBe(Date.parse("2026-12-16T04:08:00Z"));
    expect(maxUtcInstant("2026-12-16T06:41:34.000Z")).toBe(Date.parse("2026-12-16T06:41:34Z"));
  });
  it("returns null for date-only or local-offset times", () => {
    expect(maxUtcInstant("2026-12-16 用户决定")).toBeNull();
    expect(maxUtcInstant("2026-12-16T14:42:42+08:00")).toBeNull();
  });
});

describe("blameLines", () => {
  it("attaches the committer time of the commit that last wrote each line; uncommitted lines are null", () => {
    const porcelain = [
      "hash 1111111111111111111111111111111111111111111",
      "committer-time 1735689600", // 2025-01-01T00:00:00Z
      "author A",
      "\tline one",
      "\tline two",
      "hash 0000000000000000000000000000000000000000",
      "committer-time 1735776000",
      "\tline three",
      "hash 1111111111111111111111111111111111111111111",
      "committer-time 1735689600",
      "\tline four",
    ].join("\n");
    const lines = blameLines(porcelain, "f.md");
    expect(lines.map((l) => l.line)).toEqual([1, 2, 3, 4]);
    // porcelain 只在首次见到某提交时输出完整头块，之后该提交的行不再带头块
    expect(lines.map((l) => l.committedIso)).toEqual([
      "2025-01-01T00:00:00.000Z", "2025-01-01T00:00:00.000Z", null, "2025-01-01T00:00:00.000Z",
    ]);
  });
  it("strips a trailing CR from content", () => {
    expect(blameLines("\tabc\r", "f.md")[0]?.text).toBe("abc");
  });
});

describe("time-bearing line selectors", () => {
  it("ledger: table rows only", () => {
    expect(isTimeBearingLedgerLine("| 2026-12-16T00:00Z | x |")).toBe(true);
    expect(isTimeBearingLedgerLine("正文里的 2026-12-16T00:00Z 不核对")).toBe(false);
  });
  it("reports: 时间 / 运行时刻 headers", () => {
    expect(isTimeBearingReportLine("- 时间: 2026-12-16T02:16Z")).toBe(true);
    expect(isTimeBearingReportLine("- 运行时刻: 2026-12-16T06:41:34Z")).toBe(true);
    expect(isTimeBearingReportLine("- 任务: M2-04")).toBe(false);
  });
});

describe("futureTimestampOffenders", () => {
  const SLACK = 5 * 60_000;
  const at = (line: number, text: string, committedIso: string) => ({ file: "f.md", line, text, committedIso });

  it("flags a declared UTC time later than the commit that wrote it (local time mislabeled as UTC)", () => {
    // 真实案例：reports/M2/M2-07/execution.md 头部写 08:37Z，文件 00:50Z 入库
    const out = futureTimestampOffenders([at(4, "- 时间: 2026-12-16T08:37Z ～ 08:39:44Z（本地）", "2026-12-16T00:50:04.000Z")], SLACK);
    expect(out).toHaveLength(1);
    expect(out[0]?.lateMinutes).toBe(467);
  });

  it("accepts a correct UTC time written just before its commit", () => {
    expect(futureTimestampOffenders([at(5, "- 时间: 2026-12-16T02:16Z（实现）～ 2026-12-16T04:08Z", "2026-12-16T04:08:34.000Z")], SLACK)).toEqual([]);
  });

  it("tolerates clock slack but not beyond it", () => {
    expect(futureTimestampOffenders([at(1, "| 2026-12-16T12:04Z | x |", "2026-12-16T12:00:00.000Z")], SLACK)).toEqual([]);
    expect(futureTimestampOffenders([at(1, "| 2026-12-16T12:06Z | x |", "2026-12-16T12:00:00.000Z")], SLACK)).toHaveLength(1);
  });

  it("skips uncommitted lines and lines without ISO Z times", () => {
    expect(futureTimestampOffenders([
      at(1, "| 2026-12-16T23:00Z | 未提交 |", null as unknown as string),
      at(2, "| M3-01 | 无时间 | TODO | — | — |", "2026-12-16T00:00:00.000Z"),
    ], SLACK)).toEqual([]);
  });

  it("uses the latest time on the line", () => {
    const out = futureTimestampOffenders([at(1, "| 2026-12-16T00:00Z | … | 2026-12-16T09:00Z |", "2026-12-16T01:00:00.000Z")], SLACK);
    expect(out).toHaveLength(1);
    expect(out[0]?.lateMinutes).toBe(480);
  });
});
