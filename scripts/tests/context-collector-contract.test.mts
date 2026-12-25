// 多句对话上下文收集与检索边界判定契约测试（统筹执笔 2026-12-25，依据 DEV-030）——实现方不得修改。
import { describe, it, expect } from "vitest";
import { collectRequirementContext, type DialogueMessage } from "../../packages/intake/src/context-collector";

const msgs: DialogueMessage[] = [
  { id: "m1", at: "2026-12-25T10:00:01Z", speaker: "张三", role: "user", text: "今天中午吃啥？" },
  { id: "m2", at: "2026-12-25T10:00:02Z", speaker: "李四", role: "user", text: "食堂面条不错" },
  { id: "m3", at: "2026-12-25T10:01:00Z", speaker: "李四", role: "user", text: "我们那个报障工具，重置链接现在 15 分钟老不够" },
  { id: "m4", at: "2026-12-25T10:01:20Z", speaker: "王五", role: "user", text: "改成 10 分钟就行，到期即失效" },
  { id: "m5", at: "2026-12-25T10:02:00Z", speaker: "李四", role: "user", text: "@机器人 那就按刚才说的时限改一下，能先做个小工具验证吗" },
  { id: "m6", at: "2026-12-25T10:03:00Z", speaker: "张三", role: "user", text: "下午羽毛球谁去？" },
];

const allowInvoke = async (_p: string) => JSON.stringify({
  selectedMessageIds: ["m3", "m4", "m5"],
  excludedMessageReasons: [{ id: "m1", reason: "午饭闲聊无关" }, { id: "m2", reason: "午饭闲聊无关" }, { id: "m6", reason: "羽毛球活动无关" }],
  isSufficientToFormRequirement: true,
  rationale: "m3-m5 共同构成时限调整诉求，m1/m2/m6 为无关闲聊",
});

describe("collectRequirementContext（兼容一句话与多句对话，模型判边界＋程序防断章取义）", () => {
  it("1. 多句对话夹杂无关闲聊：保留模型选中的 3 条原文并按原时间顺序拼接、过滤无关消息、锚点在内", async () => {
    const r = await collectRequirementContext({ messages: msgs, anchorMessageId: "m5", invokeModel: allowInvoke });
    expect(r.status).toBe("OK");
    if (r.status !== "OK") return;
    expect(r.includedMessageIds).toEqual(["m3", "m4", "m5"]); // 保持原对话顺序
    expect(r.contextMessages.map((m) => m.text)).toEqual([msgs[2]!.text, msgs[3]!.text, msgs[4]!.text]); // 逐字原文未被模型改写
    expect(r.contextMessages.every((m) => typeof m.id === "string" && typeof m.speaker === "string")).toBe(true);
    expect(r.composedContextText).toContain("重置链接现在 15 分钟老不够");
    expect(r.composedContextText).toContain("改成 10 分钟就行");
    expect(r.composedContextText).not.toContain("吃啥");
    expect(r.composedContextText).not.toContain("羽毛球");
    expect(r.excludedMessageIds).toEqual(expect.arrayContaining(["m1", "m2", "m6"]));
    expect(r.contextSourceRefs).toEqual(["m3", "m4", "m5"]);
  });

  it("2. 单句消息兼容：仅 1 条消息且就是锚点时同样返回 OK 与完整原文", async () => {
    const single = [msgs[4]!];
    const r = await collectRequirementContext({
      messages: single, anchorMessageId: "m5",
      invokeModel: async () => JSON.stringify({ selectedMessageIds: ["m5"], excludedMessageReasons: [], isSufficientToFormRequirement: true, rationale: "单句完整诉求" }),
    });
    expect(r.status).toBe("OK");
    if (r.status !== "OK") return;
    expect(r.includedMessageIds).toEqual(["m5"]);
    expect(r.composedContextText).toContain(msgs[4]!.text);
  });

  it("3. 防幻觉与防断章取义：模型幻觉不存在的消息 ID → 有界重试仍错返回 NEEDS_HUMAN（不返回伪造片段）", async () => {
    let calls = 0;
    const r = await collectRequirementContext({
      messages: msgs, anchorMessageId: "m5",
      invokeModel: async () => { calls++; return JSON.stringify({ selectedMessageIds: ["m3", "ghost-id", "m5"], excludedMessageReasons: [], isSufficientToFormRequirement: true, rationale: "含幻觉" }); },
      maxAttempts: 2,
    });
    expect(r.status).toBe("NEEDS_HUMAN");
    expect(calls).toBe(2); // 有界重试，不无限调
    expect("includedMessageIds" in r ? (r as { includedMessageIds?: unknown }).includedMessageIds : undefined).toBeUndefined(); // 不返回半成品
  });

  it("4. 模型漏掉锚点消息（断章取义）→ 拒绝并要求重试；第 2 次补回锚点后成功", async () => {
    let calls = 0;
    const r = await collectRequirementContext({
      messages: msgs, anchorMessageId: "m5",
      invokeModel: async () => {
        calls++;
        if (calls === 1) return JSON.stringify({ selectedMessageIds: ["m3", "m4"], excludedMessageReasons: [], isSufficientToFormRequirement: true, rationale: "漏了锚点 m5" });
        return JSON.stringify({ selectedMessageIds: ["m5", "m4", "m3"], excludedMessageReasons: [], isSufficientToFormRequirement: true, rationale: "乱序给回 m3/m4/m5" }); // 模型乱序给，程序也应按原时间序排回 m3,m4,m5
      },
      maxAttempts: 2,
    });
    expect(calls).toBe(2);
    expect(r.status).toBe("OK");
    if (r.status !== "OK") return;
    expect(r.includedMessageIds).toEqual(["m3", "m4", "m5"]); // 程序强制恢复原对话顺序
  });

  it("5. 模型判定上下文不足（isSufficientToFormRequirement=false）→ 返回 NEEDS_CONTEXT 与追问提示交调度澄清，不强行编规格", async () => {
    const r = await collectRequirementContext({
      messages: msgs.slice(0, 2), anchorMessageId: "m2",
      invokeModel: async () => JSON.stringify({ selectedMessageIds: ["m2"], excludedMessageReasons: [], isSufficientToFormRequirement: false, needMoreContextPrompt: "这句话指代不明，请补充具体要改哪个系统哪个规则", rationale: "上下文不足" }),
    });
    expect(r.status).toBe("NEEDS_CONTEXT");
    if (r.status !== "NEEDS_CONTEXT") return;
    expect(r.needMoreContextPrompt).toContain("补充");
    expect(r.clarificationSuggested).toBe(true);
  });

  it("6. 模型调用抛错或非 JSON：按 maxAttempts 有界重试，最终失败返回 NEEDS_HUMAN 不抛裸异常崩溃流水线", async () => {
    let calls = 0;
    const r = await collectRequirementContext({
      messages: msgs, anchorMessageId: "m5",
      invokeModel: async () => { calls++; throw new Error("model timeout"); },
      maxAttempts: 3,
    });
    expect(r.status).toBe("NEEDS_HUMAN");
    expect(calls).toBe(3);
  });
});
