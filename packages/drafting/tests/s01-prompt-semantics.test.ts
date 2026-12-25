// S01 提取 prompt 语义分类边界测试（统筹执笔 2026-12-25，修复模型把现状 Bug 误标 COUNTER）——统筹执笔。
import { describe, it, expect } from "vitest";
import { buildExtractionPrompt } from "../src/extract";

describe("buildExtractionPrompt 分类定义边界", () => {
  it("明确区分现状 Bug/测试失败属 FACT 与反对需求的 COUNTER，且不写死 AC 编号", () => {
    const p = buildExtractionPrompt([{ id: "S-1", source: "LOG", text: "旧代码断言失败" }]);
    expect(p).toContain("FACT");
    expect(p).toContain("COUNTER");
    expect(p).toContain("现状");
    expect(p).toContain("绝不标 COUNTER");
    expect(p).toContain("只允许引用以下 sourceIds");
    expect(p).toContain("sourceRefs");
    expect(p).not.toContain('"AC-1"');
  });
});
