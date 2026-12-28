// TDD: 验证失败反馈必须提取 TAP `not ok` 诊断块里的 error/expected/actual，而不是日志末尾 1500 字符的通过项与汇总。
import { describe, it, expect } from "vitest";
import { extractTapFailureSummary } from "../r4-pipeline-program.mts";

const sampleTap = [
  "TAP version 13",
  "# Subtest: AC-1 ok case",
  "ok 1 - AC-1 ok case",
  "  ---",
  "  duration_ms: 12.3",
  "  ...",
  "# Subtest: AC-2 append messages twice dedupe",
  "not ok 2 - AC-2 append messages twice dedupe",
  "  ---",
  "  duration_ms: 123.75",
  "  failureType: 'testCodeFailure'",
  "  error: |-",
  "    status mismatch: got 404 body={\"error\":\"archive not found\"}",
  "    404 !== 200",
  "  code: 'ERR_ASSERTION'",
  "  expected: 200",
  "  actual: 404",
  "  stack: |-",
  "    assertExpect (file:///tmp/test.mjs:655:46)",
  "    TestContext.<anonymous> (file:///tmp/test.mjs:694:9)",
  "    processTicksAndRejections (node:internal/process/task_queues:104:5)",
  "  ...",
  "# Subtest: AC-4 detail order",
  "not ok 3 - AC-4 detail order",
  "  ---",
  "  duration_ms: 188.85",
  "  error: |",
  "    status mismatch: got 404 body={\"error\":\"archive not found\"}",
  "  expected: 200",
  "  actual: 404",
  "  ...",
  "1..3",
  "# tests 3",
  "# pass 1",
  "# fail 2",
].join("\n") + "\n" + "ok filler noise ".repeat(400) + "\n# pass 1\n# fail 2\n";

describe("extractTapFailureSummary", () => {
  it("提取所有 not ok 的标题与 error/expected/actual，不受末尾填充噪声影响", () => {
    const r = extractTapFailureSummary(sampleTap, 1800);
    expect(r.totalNotOk).toBe(2);
    expect(r.failures.length).toBe(2);
    expect(r.failures[0]!.title).toContain("AC-2");
    expect(r.failures[0]!.error).toContain("got 404");
    expect(r.failures[0]!.error).toContain("archive not found");
    expect(r.failures[0]!.expected).toContain("200");
    expect(r.failures[0]!.actual).toContain("404");
    expect(r.text).toContain("got 404");
    expect(r.text).toContain("AC-2");
    expect(r.text).toContain("AC-4");
    expect(r.text.length).toBeLessThanOrEqual(1800);
    expect(r.text).not.toContain("ok filler noise");
  });

  it("全部通过或无 TAP 失败块时回退到尾部非空行，并正确报告 totalNotOk=0", () => {
    const passLog = "TAP version 13\nok 1 - all good\n1..1\n# pass 1\n";
    const r = extractTapFailureSummary(passLog, 500);
    expect(r.totalNotOk).toBe(0);
    expect(r.failures).toEqual([]);
    expect(r.text).toContain("# pass 1");
  });
});
