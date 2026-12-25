// S01 第二批模型提取与规格草稿契约测试（统筹执笔 2026-12-25）——测试受保护，实现方不得修改。
import { describe, it, expect } from "vitest";
import {
  buildExtractionPrompt, validateExtractionPayload, extractClaimsWithModel,
  compileSpecDraftWithModel,
} from "../src/extract";
import type { SpecSource } from "../src/spec-package";

const signals = [
  { id: "sig-chat-1", source: "IM", text: "手机上点登录按钮会跳两次，麻烦修一下" },
  { id: "sig-doc-1", source: "REQUIREMENT_DOC", text: "移动端375px单击应仅发一次请求，3秒内进入成功页" },
];

describe("S01x-A Claim 提取（无预填 AC、来源强校验、有界重试）", () => {
  it("prompt 嵌入原始来源片段与来源 ID，且不预填写死 AC 编号", () => {
    const p = buildExtractionPrompt(signals);
    expect(p).toContain("sig-chat-1");
    expect(p).toContain("手机上点登录按钮会跳两次");
    expect(p).toContain("移动端375px单击");
    expect(p).not.toMatch(/"AC-1"/);
  });

  it("validateExtractionPayload 支持带 ```json 围栏的模型文本，但拒绝空来源/假来源 ID/未知 kind", () => {
    const good = "```json\n" + JSON.stringify({ claims: [{ id: "C1", kind: "REQUIREMENT", text: "单击一次请求", sourceRefs: ["sig-doc-1"] }], conflicts: [] }) + "\n```";
    const v = validateExtractionPayload(good, ["sig-chat-1", "sig-doc-1"]);
    expect(v.ok).toBe(true);
    expect(v.value!.claims).toHaveLength(1);

    expect(validateExtractionPayload({ claims: [{ id: "C1", kind: "FACT", text: "x", sourceRefs: [] }] }, ["sig-chat-1"]).ok).toBe(false);
    expect(validateExtractionPayload({ claims: [{ id: "C1", kind: "FACT", text: "x", sourceRefs: ["ghost-source"] }] }, ["sig-chat-1"]).ok).toBe(false);
    expect(validateExtractionPayload({ claims: [{ id: "C1", kind: "WISH", text: "x", sourceRefs: ["sig-chat-1"] }] }, ["sig-chat-1"]).ok).toBe(false);
    expect(validateExtractionPayload({ claims: [] }, ["sig-chat-1"]).ok).toBe(false);
  });

  it("首次坏 JSON 自动第 2 次重试（附错误提示）后成功返回 OK 且 claims 经核验", async () => {
    const calls: string[] = [];
    const invoke = async (prompt: string, n: number) => {
      calls.push(prompt);
      if (n === 1) return "not json at all";
      return { claims: [{ id: "C1", kind: "FACT", text: "手机双击", sourceRefs: ["sig-chat-1"] }], conflicts: [] };
    };
    const r = await extractClaimsWithModel(signals, invoke, { maxAttempts: 2 });
    expect(r.status).toBe("OK");
    expect(r.attempts).toBe(2);
    expect(r.claims).toHaveLength(1);
    expect(calls[1]).toContain("错误");
  });

  it("持续非法达到上限转 NEEDS_HUMAN，claims 返回空数组（绝不把未验证条款交下游）", async () => {
    let calls = 0;
    const r = await extractClaimsWithModel(signals, async () => { calls++; return { claims: [{ id: "X", kind: "FACT", text: "编", sourceRefs: ["fake"] }] }; }, { maxAttempts: 2 });
    expect(r.status).toBe("NEEDS_HUMAN");
    expect(calls).toBe(2);
    expect(r.attempts).toBe(2);
    expect(r.claims).toEqual([]);
    expect(r.reasons.length).toBeGreaterThan(0);
  });
});

describe("S01x-B 规格草稿编译（模型输出经程序规则门）", () => {
  const sources: SpecSource[] = [
    { id: "sig-doc-1", sourceType: "REQUIREMENT_DOC", objectRef: "doc:1", revision: "1", excerpt: "375px 单击一次请求" },
  ];
  const claims = [
    { id: "C1", kind: "REQUIREMENT" as const, text: "375px 单击只发一次登录请求", sourceRefs: ["sig-doc-1"] },
  ];
  function goodDraft() {
    return {
      nonGoals: [],
      requirements: [{ id: "REQ-1", user: "用户", scenario: "登录", text: "单击一次请求", priority: "MUST", rationale: "防双请求", claimRefs: ["C1"] }],
      acs: [{ id: "AC-1", requirementIds: ["REQ-1"], given: "375px 视口", when: "单击一次", then: "一次请求", stage: "CANDIDATE", judge: "RULE", command: "node --test test/login.test.js", protectedDigest: "sha256:" + "a".repeat(64), mandatory: true }],
      workItems: [{ id: "W1", title: "修复双击", dependsOn: [], readScope: ["web/**"], writeScope: ["web/**"], acIds: ["AC-1"] }],
      constraints: [],
    };
  }

  it("模型给出合规草稿 → OK 产出合法 packageInput，sources/claims 与输入可信集合一致", async () => {
    const r = await compileSpecDraftWithModel(
      { projectId: "p", proposalSlug: "prop", revision: 1, goal: "修登录双击", nonGoals: [], sources, claims },
      async () => ({ ...goodDraft(), sources: [{ id: "FAKE" }], claims: [] }), // 模型试图塞假 sources/claims 也应被忽略
    );
    expect(r.status).toBe("OK");
    expect(r.packageInput!.sources).toEqual(sources);
    expect(r.packageInput!.claims.length).toBe(claims.length);
    expect(r.packageInput!.claims.every((c) => c.id === "C1")).toBe(true);
  });

  it("未解决 COUNTER 反证不被自动放行（模型不填 resolvedCounters → COUNTER_UNRESOLVED → NEEDS_HUMAN）", async () => {
    const withCounter = [...claims, { id: "C-CTR", kind: "COUNTER" as const, text: "用户反馈其实与网络重试有关", sourceRefs: ["sig-doc-1"] }];
    const r = await compileSpecDraftWithModel(
      { projectId: "p", proposalSlug: "prop-c", revision: 1, goal: "修登录", nonGoals: [], sources, claims: withCounter },
      async () => goodDraft(),
      { maxAttempts: 2 },
    );
    expect(r.status).toBe("NEEDS_HUMAN");
    expect(r.issues.some((i) => i.code === "COUNTER_UNRESOLVED")).toBe(true);
    expect(r.packageInput).toBeUndefined();
  });

  it("第一次草稿违规（如任务没覆盖 AC）触发第 2 次带错误反馈重试成功", async () => {
    const calls: number[] = [];
    const r = await compileSpecDraftWithModel(
      { projectId: "p", proposalSlug: "prop-2", revision: 1, goal: "修登录", nonGoals: [], sources, claims },
      async (_prompt, n) => {
        calls.push(n);
        if (n === 1) return { ...goodDraft(), workItems: [{ ...goodDraft().workItems[0]!, acIds: [] }] };
        return goodDraft();
      },
    );
    expect(r.status).toBe("OK");
    expect(calls).toEqual([1, 2]);
  });
});
