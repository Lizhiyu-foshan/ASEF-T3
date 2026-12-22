// M7-06 契约测试（统筹执笔 2026-12-23，评审 R16＋backlog M7-06）——实现方不得修改。
// 语义来源：评审 §3.2 R16「普通轨迹只保留受控引用、摘要、版本和结果。落库前脱敏」＋§5.3
// 「审计导出记录可观察的输入、输出、工具调用与决定理由，无需模型内部思维内容」。
import { describe, it, expect } from "vitest";
import { createT3Adapter } from "../src/t3adapter";

const marker = "SYNTHETIC_RESTRICTED_BODY";

function adapter() {
  return createT3Adapter({
    launcherPath: "unused",
    runner: () => ({ exitCode: 0, stdout: "Delivered.", stderr: "" }),
  });
}

describe("R16 AC-22/69 受限原文不进普通轨迹", () => {
  it("restricted 信号载荷不得以原文出现在审计轨迹", () => {
    const a = adapter();
    expect(a.workflowSignal("test", "review", { classification: "restricted", message: marker })).toBe("delivered");
    expect(JSON.stringify(a.getAuditTrail()).includes(marker)).toBe(false);
  });

  it("信号载荷在轨迹中仅存受控引用（摘要摘要化），命令与结构保留", () => {
    const a = adapter();
    a.workflowSignal("test", "review", { classification: "restricted", message: marker });
    const trail = a.getAuditTrail();
    const signalEntry = trail.find((c) => c.args.includes("signal"));
    expect(signalEntry).toBeDefined();
    // M7-06 裁决（统筹，2026-12-23）：Kimi 抓到统筹测试缺陷第 6 例——原 find 排除表漏了
    // 轨迹首参 "workflow"，误取首参。修正为按受控引用形态直接选择（对参数顺序稳健）。
    const payloadArg = signalEntry!.args.find((x) => x.startsWith("redacted-payload:"));
    expect(payloadArg).toBeDefined();
    // 受控引用形态：redacted-payload:sha256:<16 hex>（可复核摘要，不可还原原文）
    expect(payloadArg).toMatch(/^redacted-payload:sha256:[0-9a-f]{16}$/);
    expect(signalEntry!.ok).toBe(true);
  });

  it("非受限信号同样只存引用（评审 §5.3：普通轨迹只保留受控引用）", () => {
    const a = adapter();
    a.workflowSignal("test", "review", { classification: "internal", message: "normal-body-xyz" });
    const serialized = JSON.stringify(a.getAuditTrail());
    expect(serialized.includes("normal-body-xyz")).toBe(false);
    expect(serialized).toMatch(/redacted-payload:sha256:[0-9a-f]{16}/);
  });

  it("同载荷引用稳定（同输入→同摘要引用）；不同载荷引用不同", () => {
    const a = adapter();
    const value = { classification: "restricted", message: "same" };
    a.workflowSignal("t1", "w", value);
    a.workflowSignal("t2", "w", value);
    a.workflowSignal("t3", "w", { classification: "restricted", message: "other" });
    const trail = a.getAuditTrail();
    const payloads = trail
      .filter((c) => c.args.includes("signal"))
      .map((c) => c.args.find((x) => x.startsWith("redacted-payload:")));
    expect(payloads[0]).toBe(payloads[1]);
    expect(payloads[2]).not.toBe(payloads[0]);
  });

  it("非信号命令的轨迹不被脱敏（list --json 等结构化参数原样保留）", () => {
    const a = createT3Adapter({
      launcherPath: "unused",
      runner: () => ({ exitCode: 0, stdout: "[]", stderr: "" }),
    });
    a.workflowList();
    const trail = a.getAuditTrail();
    expect(trail[0]?.args).toEqual(["workflow", "list", "--json"]);
  });
});
