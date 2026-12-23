import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildStagePrompt } from "../cross-audit.mts";

const repoRoot = resolve(import.meta.dirname, "../..");

describe("buildStagePrompt 评审门禁适用范围", () => {
  it.each(["M0", "M1", "M2", "M3", "M4", "M5", "M6"])("%s 不补测、不计分", (stage) => {
    const prompt = buildStagePrompt(stage, repoRoot);
    expect(prompt).toContain("Review gate: N/A");
    expect(prompt).toContain("exclude it from both X and Y");
    expect(prompt).not.toMatch(/asef-review\.test\.mjs|PASS-AT-HEAD|stage close-out row/);
  });

  it.each(["M7", "M8", "M9"])("%s 核验收口账本和本阶段机械审计报告", (stage) => {
    const prompt = buildStagePrompt(stage, repoRoot);
    expect(prompt).toContain("Review gate (required from M7 onward)");
    expect(prompt).toContain("docs/05 §3");
    expect(prompt).toContain("scripts/review/asef-review.test.mjs");
    expect(prompt).toContain(`reports/audit/${stage}-`);
    expect(prompt).not.toMatch(/Review gate: N\/A|PASS-AT-HEAD/);
  });
});
