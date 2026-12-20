// T3 线程 JSON → 审计全文与判定：仅测试纯函数，不启动线程或网络调用。
import { describe, expect, it } from "vitest";
import { parseThreadAudit } from "../cross-audit.mts";

describe("parseThreadAudit", () => {
  it("有效 reply 含 7/7 PASS 与一致结论 → CONSISTENT", () => {
    const reply = "# Audit\n\n**AUDIT RESULT: 7/7 PASS**\n\n**Ledger-reality consistency: CONSISTENT**";
    const result = parseThreadAudit(JSON.stringify({ threadId: "mcp:test", reply }));

    expect(result.resultContent).toBe(reply);
    expect(result.verdict).toBe("CONSISTENT");
    expect(result.ratio).toEqual([7, 7]);
  });

  it("reply 无 AUDIT RESULT 行 → UNDETERMINED", () => {
    const result = parseThreadAudit(JSON.stringify({ reply: "审计完成，但没有给出逐项汇总。" }));

    expect(result.verdict).toBe("UNDETERMINED");
    expect(result.ratio).toBeNull();
  });

  it("JSON 损坏 → UNDETERMINED", () => {
    const result = parseThreadAudit("{not valid json");

    expect(result.resultContent).toBe("");
    expect(result.verdict).toBe("UNDETERMINED");
    expect(result.ratio).toBeNull();
  });
});
