import { describe, expect, it } from "vitest";
import { scanMojibake } from "../check-ledger-encoding.mts";

describe("scanMojibake", () => {
  it("returns no hits for clean UTF-8 text", () => {
    const text = "第一行：开发进度正常。\n第二行：UTF-8 编码检查通过。";

    expect(scanMojibake(text)).toEqual([]);
  });

  it("reports a suspicious character with its one-based line number", () => {
    const text = "干净首行\n第二行出现锛乱码\n干净尾行";

    expect(scanMojibake(text)).toEqual([{ line: 2, chars: "锛" }]);
  });

  it("exempts intentional samples on incident and ledger-mojibake lines", () => {
    const text = [
      "事故：以下样本为锛、鈥。",
      "账本乱码留档：銆、涓。",
      "普通说明仍应检出：鍕",
    ].join("\n");

    expect(scanMojibake(text)).toEqual([{ line: 3, chars: "鍕" }]);
  });
});
