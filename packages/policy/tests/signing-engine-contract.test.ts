// 框架级多通道签署协调器契约测试（统筹执笔 2026-12-25，用户三条指令：框架内置/通道不写死自动匹配/时间差异票异常处置）——测试受保护。
import { describe, it, expect } from "vitest";
import {
  createMultiChannelSigner, createMemoryStateStore, SignChannelRegistry,
  type HumanSignChannel, type RoleAuthorizer, type ChannelPresentRequest, type SignChannelPresentation, type RawChannelAnswer,
} from "../src/signing/index";

function mkAuthorizer(owner = "owner-user"): RoleAuthorizer {
  return {
    canSign: (actor) => actor === owner,
    canArbitrate: (actor) => actor === owner,
  };
}

/** 可替换假通道适配器（模拟任意产品：T3、企微、任意 Harness） */
function fakeChannel(id: string, adapterKey: string, role: "bot-ingress" | "control-harness") {
  const presented: ChannelPresentRequest[] = [];
  const answers: RawChannelAnswer[] = [];
  const converged: Array<{ choice: string }> = [];
  const invalidated: string[] = [];
  const ch: HumanSignChannel & { _push(a: RawChannelAnswer): void; _presented: ChannelPresentRequest[]; _converged: typeof converged; _invalidated: string[] } = {
    channelId: id, adapterKey, role,
    _presented: presented, _converged: converged, _invalidated: invalidated,
    async present(req) {
      presented.push(req);
      return { channelId: id, role, externalRef: `${id}-ref-${presented.length}`, presentedAtUtc: "2026-12-25T00:00:00Z" };
    },
    async pollAnswer() { return answers.shift() ?? null; },
    async converge(p, choice) { converged.push({ choice }); return { ok: true, externalReceiptRef: p.externalRef + "-done" }; },
    async invalidate(p, reason) { invalidated.push(reason); },
    _push(a) { answers.push(a); },
  };
  return ch;
}

const baseOpts = { syncWindowMs: 10_000 };
function mkCoord(nowRef?: { t: number }) {
  let counter = 0;
  return createMultiChannelSigner({
    store: createMemoryStateStore(), authorizer: mkAuthorizer(),
    nowMs: () => nowRef ? nowRef.t : (++counter * 100), // 每次调用间隔 100ms，便于模拟同步窗口时间差
    nowUtc: () => "2026-12-25T00:00:00Z",
    ...baseOpts,
  });
}
const reqBase = { kind: "H1", title: "范围确认", body: "目标", options: ["APPROVE", "REJECT"], bindingDigest: "sha256:" + "a".repeat(64), timeoutMs: 600_000 };

describe("1. 通道不写死与自动匹配", () => {
  it("主控 Harness 自动匹配：provider=claude-code 映射到对应适配器；无注册时明确报错列出已注册项", () => {
    const reg = new SignChannelRegistry();
    reg.register("opencode", (ctx) => fakeChannel(ctx.config.id, "opencode", "control-harness"), ["opencode-cli"]);
    reg.register("claude-code", (ctx) => fakeChannel(ctx.config.id, "claude-code", "control-harness"), ["claude"]);
    reg.register("t3-chat", (ctx) => fakeChannel(ctx.config.id, "t3-chat", "bot-ingress"));
    const resolved = reg.resolve({ channels: [{ id: "bot", role: "bot-ingress", adapter: "t3-chat" }] }, { coordinator: { provider: "claude-code" } });
    // bot 用 t3-chat 需先注册
    expect(resolved.controlHarnessProvider).toBe("claude-code");
  });

  it("完整解析：bot 用 t3-chat、主控 provider=custom-harness 自动别名匹配；将来 bot 换 wecom-bot 不改引擎", () => {
    const reg = new SignChannelRegistry();
    reg.register("t3-chat", (ctx) => fakeChannel(ctx.config.id, "t3-chat", "bot-ingress"));
    reg.register("wecom-bot", (ctx) => fakeChannel(ctx.config.id, "wecom-bot", "bot-ingress"));
    reg.register("custom-control", (ctx) => fakeChannel(ctx.config.id, "custom-control", "control-harness"), ["custom-harness"]);

    const r1 = reg.resolve({ channels: [{ id: "b", role: "bot-ingress", adapter: "t3-chat" }] }, { coordinator: { provider: "custom-harness" } });
    expect(r1.controlHarness.adapterKey).toBe("custom-control");
    expect(r1.botIngress!.adapterKey).toBe("t3-chat");

    // 换企微入口，仅改配置 adapter，同一引擎可跑
    const r2 = reg.resolve({ botChannelId: "b2", channels: [{ id: "b2", role: "bot-ingress", adapter: "wecom-bot" }] }, { coordinator: { provider: "custom-harness" } });
    expect(r2.botIngress!.adapterKey).toBe("wecom-bot");

    expect(() => reg.resolve({ channels: [] }, { coordinator: { provider: "unknown-provider" } })).toThrow(/Registered:/);
  });
});

describe("2. 正常双端同步：首签生效＋收敛到所有通道", () => {
  it("bot 端先签 APPROVE → 提交后 executionHold 解除（DECIDED_CONVERGING）→ converge 后全部通道拿到同值并转 DECIDED_SYNCED", async () => {
    const chBot = fakeChannel("bot-1", "wecom-bot", "bot-ingress");
    const chCtrl = fakeChannel("ctrl-x", "any-harness", "control-harness");
    const coord = mkCoord();
    await coord.open({ decisionId: "g1", ...reqBase }, [chBot, chCtrl]);
    expect(chBot._presented.length).toBe(1);
    expect(chCtrl._presented.length).toBe(1);
    expect(coord.get()!.executionHold).toBe(true);

    coord.submitVote({ channelId: "bot-1", choice: "APPROVE", actorRef: "owner-user", answeredAtUtc: "t", rawReceiptRef: "msg-1" });
    expect(coord.get()!.status).toBe("DECIDED_CONVERGING");
    expect(coord.get()!.executionHold).toBe(false);

    await coord.convergePending([chBot, chCtrl]);
    expect(coord.get()!.status).toBe("DECIDED_SYNCED");
    expect(chCtrl._converged.map((x) => x.choice)).toContain("APPROVE");
    expect(coord.get()!.executionHold).toBe(false);
  });

  it("无权角色投票被拒（REJECTED_ROLE），executionHold 保持 true", async () => {
    const c = fakeChannel("c1", "x", "control-harness");
    const coord = mkCoord();
    await coord.open({ decisionId: "g-role", ...reqBase }, [c]);
    coord.submitVote({ channelId: "c1", choice: "APPROVE", actorRef: "stranger", answeredAtUtc: "t", rawReceiptRef: "m-x" });
    expect(coord.get()!.status).toBe("PENDING");
    expect(coord.get()!.executionHold).toBe(true);
    expect(coord.get()!.votes[0]!.classification).toBe("REJECTED_ROLE");
  });
});

describe("3. 同步时间差异票异常处理机制（用户第 3 条）", () => {
  it("窗口内首签 APPROVE、另一端异票 REJECT → 触发 CONFLICT_REVIEW 且立即 executionHold=true（即使 APPROVE 先落也冻结）", async () => {
    const b = fakeChannel("bot", "bot", "bot-ingress");
    const c = fakeChannel("ctrl", "ctrl", "control-harness");
    const coord = mkCoord();
    await coord.open({ decisionId: "cf1", ...reqBase }, [b, c]);
    coord.submitVote({ channelId: "bot", choice: "APPROVE", actorRef: "owner-user", answeredAtUtc: "t1", rawReceiptRef: "m1" });
    expect(coord.get()!.executionHold).toBe(false);
    // 时间差窗口内另一端异票
    coord.submitVote({ channelId: "ctrl", choice: "REJECT", actorRef: "owner-user", answeredAtUtc: "t2", rawReceiptRef: "m2" });
    const s = coord.get()!;
    expect(s.status).toBe("CONFLICT_REVIEW");
    expect(s.executionHold).toBe(true);
    expect(s.conflicts.length).toBe(1);
    expect(s.votes.length).toBe(2); // 两票都保留

    // 冲突期间普通投票不能解封
    coord.submitVote({ channelId: "bot", choice: "APPROVE", actorRef: "owner-user", answeredAtUtc: "t3", rawReceiptRef: "m3" });
    expect(coord.get()!.status).toBe("CONFLICT_REVIEW");
    expect(coord.get()!.executionHold).toBe(true);
  });

  it("冲突后作废旧卡片→弹出仲裁待办→授权仲裁者选定后解封并收敛，原始两票仍完整留痕", async () => {
    const b = fakeChannel("bot", "bot", "bot-ingress");
    const c = fakeChannel("ctrl", "ctrl", "control-harness");
    const coord = mkCoord();
    await coord.open({ decisionId: "cf2", ...reqBase }, [b, c]);
    coord.submitVote({ channelId: "bot", choice: "APPROVE", actorRef: "owner-user", answeredAtUtc: "t1", rawReceiptRef: "m1" });
    coord.submitVote({ channelId: "ctrl", choice: "REJECT", actorRef: "owner-user", answeredAtUtc: "t2", rawReceiptRef: "m2" });

    await coord.escalateConflictArbitration({ title: "冲突仲裁" }, [b, c]);
    expect(b._invalidated.length).toBe(1);
    expect(c._invalidated.length).toBe(1);
    expect(b._presented.length).toBe(2); // 第二次呈现为仲裁卡

    // 无仲裁权限者不能解封
    expect(coord.arbitrate({ choice: "REJECT", actorRef: "intruder", reason: "x" }).ok).toBe(false);
    // 授权者仲裁为 REJECT
    const ar = coord.arbitrate({ choice: "REJECT", actorRef: "owner-user", reason: "人工核实后改判退回" });
    expect(ar.ok).toBe(true);
    expect(coord.get()!.status).toBe("DECIDED_CONVERGING");
    expect(coord.get()!.finalChoice).toBe("REJECT");
    expect(coord.get()!.votes.some((v) => v.choice === "APPROVE")).toBe(true); // 原票保留
    expect(coord.get()!.conflicts[0]!.status).toBe("ARBITRATED");

    await coord.convergePending([b, c]);
    expect(coord.get()!.status).toBe("DECIDED_SYNCED");
    expect(c._converged.some((x) => x.choice === "REJECT")).toBe(true);
  });

  it("收敛完成后才到的异值迟到票判 STALE_POST_CONVERGENCE：不翻案不冻结，但留审计", async () => {
    const b = fakeChannel("bot", "bot", "bot-ingress");
    const c = fakeChannel("ctrl", "ctrl", "control-harness");
    const coord = mkCoord();
    await coord.open({ decisionId: "st1", ...reqBase }, [b, c]);
    coord.submitVote({ channelId: "bot", choice: "APPROVE", actorRef: "owner-user", answeredAtUtc: "t1", rawReceiptRef: "m1" });
    await coord.convergePending([b, c]);
    expect(coord.get()!.status).toBe("DECIDED_SYNCED");

    coord.submitVote({ channelId: "ctrl", choice: "REJECT", actorRef: "owner-user", answeredAtUtc: "t-late", rawReceiptRef: "m-late" });
    const s = coord.get()!;
    expect(s.status).toBe("DECIDED_SYNCED");
    expect(s.finalChoice).toBe("APPROVE");
    expect(s.executionHold).toBe(false);
    expect(s.votes[s.votes.length - 1]!.classification).toBe("STALE_POST_CONVERGENCE");
  });

  it("超时过期后投票拒绝（EXPIRED），executionHold 永远 true", async () => {
    const nowRef = { t: 10_000 };
    const coord = createMultiChannelSigner({
      store: createMemoryStateStore(), authorizer: mkAuthorizer(),
      nowMs: () => nowRef.t, nowUtc: () => "2026-12-25T00:00:00Z", syncWindowMs: 10_000,
    });
    const c = fakeChannel("c", "c", "control-harness");
    await coord.open({ decisionId: "exp1", ...reqBase, timeoutMs: 5000 }, [c]);
    nowRef.t = 16_000;
    coord.submitVote({ channelId: "c", choice: "APPROVE", actorRef: "owner-user", answeredAtUtc: "t", rawReceiptRef: "m-late" });
    expect(coord.get()!.status).toBe("EXPIRED");
    expect(coord.get()!.executionHold).toBe(true);
  });
});
