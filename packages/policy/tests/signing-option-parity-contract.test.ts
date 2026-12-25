// 多通道「选项一致性（Option Parity）」契约测试（统筹执笔 2026-12-25）——测试受保护。
// 背景事故：A2 H3 首次呈现时 OpenCode 只给了 1 个「接受」按钮（只能选接受），而 T3 工作流写死 ["APPROVE","REJECT"] 给了 2 个选项。
// 根因：① 引擎未禁止单选项橡皮图章卡；② T3 工作流写死 choices；③ 各端 options 手工各填各的，无读回一致性核验。
import { describe, it, expect } from "vitest";
import {
  createMultiChannelSigner, createMemoryStateStore,
  createT3WorkflowChannel, createHostControlChannel,
  buildHostQuestionFromRequest, resolveHostChoice,
  type HumanSignChannel, type ChannelPresentRequest, type T3SignChannelPort, type HostControlSignPort,
} from "../src/signing/index";

const auth = { canSign: () => true, canArbitrate: () => true };
const base = { kind: "H3", title: "验收", body: "绑定说明", bindingDigest: "sha256:" + "c".repeat(64), timeoutMs: 600_000 };

function reportingChannel(id: string, role: "bot-ingress" | "control-harness", presentedOptions?: string[]) {
  const invalidated: string[] = [];
  const presented: ChannelPresentRequest[] = [];
  const ch: HumanSignChannel & { _invalidated: string[]; _presented: ChannelPresentRequest[] } = {
    channelId: id, adapterKey: id, role,
    _invalidated: invalidated, _presented: presented,
    async present(req) {
      presented.push(req);
      return {
        channelId: id, role, externalRef: `${id}-${presented.length}`, presentedAtUtc: "2026-12-25T00:00:00Z",
        ...(presentedOptions !== undefined ? { presentedOptions: [...presentedOptions] } : {}),
      };
    },
    async pollAnswer() { return null; },
    async converge() { return { ok: true }; },
    async invalidate(_p, reason) { invalidated.push(reason); },
  };
  return ch;
}

describe("选项一致性硬约束（防『只能选接受』与两端选项分叉）", () => {
  it("1. 单选项卡 ['APPROVE']、空卡、重复项、空白项在呈现任何通道之前直接抛 INVALID_OPTIONS（两端 _presented 均为 0）", async () => {
    const b = reportingChannel("bot", "bot-ingress", ["APPROVE"]);
    const c = reportingChannel("ctrl", "control-harness", ["APPROVE"]);
    for (const bad of [["APPROVE"], ["APPROVE", "APPROVE"], ["APPROVE", "  "], []]) {
      const coord = createMultiChannelSigner({ store: createMemoryStateStore(), authorizer: auth });
      await expect(coord.open({ decisionId: "bad", ...base, options: bad }, [b, c])).rejects.toThrow(/INVALID_OPTIONS/);
    }
    expect(b._presented.length).toBe(0);
    expect(c._presented.length).toBe(0);
  });

  it("2. 通道读回实际选项不一致（如某端只呈现 ['APPROVE']）→ 该端卡片立即被 invalidate 作废并踢出 channelRefs，executionHold 保持 true，绝不静默放行", async () => {
    const good = reportingChannel("bot", "bot-ingress", ["APPROVE", "REJECT"]);
    const badHost = reportingChannel("ctrl", "control-harness", ["APPROVE"]); // 复现事故：主控端只显示 1 个接受
    const coord = createMultiChannelSigner({ store: createMemoryStateStore(), authorizer: auth });
    const s = await coord.open({ decisionId: "parity-1", ...base, options: ["APPROVE", "REJECT"] }, [good, badHost]);

    expect(good._presented.length).toBe(1);
    expect(badHost._invalidated.length).toBe(1); // 坏卡被作废，用户不能再在上面点
    expect(s.channelRefs.map((r) => r.channelId)).toEqual(["bot"]); // 坏端不计入有效呈现
    expect(s.status).toBe("PARTIAL_PRESENTATION");
    expect(s.executionHold).toBe(true);
    expect(s.events.some((e) => e.type === "OPTION_PARITY_VIOLATION")).toBe(true);

    // 坏端即使后来投了票，也因其已不在 channelRefs 而被拒绝生效
    coord.submitVote({ channelId: "ctrl", choice: "APPROVE", actorRef: "u", answeredAtUtc: "t", rawReceiptRef: "r-bad" });
    expect(coord.get()!.finalChoice).toBeNull();
  });

  it("3. 超集分叉也拦截：T3 实际只渲染写死的 2 项，而规范要求 3 项（APPROVE/REJECT/HOLD）→ 判不一致并作废", async () => {
    const runs = new Map<string, { status: string }>();
    let gotOptions: string[] | undefined;
    const port: T3SignChannelPort = {
      startGate: (spec) => {
        gotOptions = (spec as { options?: string[] }).options;
        // 模拟旧版写死 choices 的工作流：只回传 2 项
        const id = "run-legacy";
        runs.set(id, { status: "waiting" });
        return { runId: id, choices: ["APPROVE", "REJECT"] };
      },
      show: (id) => ({ run: { status: runs.get(id)!.status }, steps: [{ name: "gate", status: "running" }] }),
      signal: () => ({ ok: true }),
      cancel: (id) => { runs.get(id)!.status = "cancelled"; },
    };
    const t3Ch = createT3WorkflowChannel("bot", "bot-ingress", port);
    const ctrlCh = reportingChannel("ctrl", "control-harness", ["APPROVE", "REJECT", "HOLD"]);
    const coord = createMultiChannelSigner({ store: createMemoryStateStore(), authorizer: auth, strictOptionParity: true });
    const s = await coord.open({ decisionId: "parity-3", ...base, options: ["APPROVE", "REJECT", "HOLD"] }, [t3Ch, ctrlCh]);

    expect(gotOptions).toEqual(["APPROVE", "REJECT", "HOLD"]); // 引擎/适配器确实把规范 options 传给了 T3 port
    expect(runs.get("run-legacy")!.status).toBe("cancelled"); // 旧版 T3 卡被取消作废
    expect(s.channelRefs.map((r) => r.channelId)).toEqual(["ctrl"]);
    expect(s.status).toBe("PARTIAL_PRESENTATION");
    expect(s.executionHold).toBe(true);
  });

  it("4. strictOptionParity=true 时：未回报 presentedOptions 的通道也判未核验拒收；全部如实回报且一致时正常 PENDING 且 assertOptionParity 通过", async () => {
    const c1 = reportingChannel("c1", "bot-ingress", undefined); // 不回报
    const c2 = reportingChannel("c2", "control-harness", ["APPROVE", "REJECT"]);
    const strictCoord = createMultiChannelSigner({ store: createMemoryStateStore(), authorizer: auth, strictOptionParity: true });
    const s1 = await strictCoord.open({ decisionId: "strict-1", ...base, options: ["APPROVE", "REJECT"] }, [c1, c2]);
    expect(s1.status).toBe("PARTIAL_PRESENTATION");
    expect(s1.channelRefs.map((r) => r.channelId)).toEqual(["c2"]);
    expect(c1._invalidated.length).toBe(1);

    const ok1 = reportingChannel("ok1", "bot-ingress", ["APPROVE", "REJECT"]);
    const ok2 = reportingChannel("ok2", "control-harness", ["APPROVE", "REJECT"]);
    const okCoord = createMultiChannelSigner({ store: createMemoryStateStore(), authorizer: auth, strictOptionParity: true });
    const s2 = await okCoord.open({ decisionId: "strict-2", ...base, options: ["APPROVE", "REJECT"] }, [ok1, ok2]);
    expect(s2.status).toBe("PENDING");
    expect(s2.channelRefs).toHaveLength(2);
    expect(okCoord.assertOptionParity()).toEqual({ ok: true, mismatches: [], unverified: [] });
  });

  it("5. 冲突仲裁卡同样执行选项一致性核验，且未传 options 时默认沿用原规范选项", async () => {
    const bot = reportingChannel("b", "bot-ingress", ["APPROVE", "REJECT"]);
    const ctrl = reportingChannel("c", "control-harness", ["APPROVE", "REJECT"]);
    const coord = createMultiChannelSigner({ store: createMemoryStateStore(), authorizer: auth, strictOptionParity: true });
    await coord.open({ decisionId: "arb-p", ...base, options: ["APPROVE", "REJECT"] }, [bot, ctrl]);
    coord.submitVote({ channelId: "b", choice: "APPROVE", actorRef: "u", answeredAtUtc: "t1", rawReceiptRef: "v1" });
    coord.submitVote({ channelId: "c", choice: "REJECT", actorRef: "u", answeredAtUtc: "t2", rawReceiptRef: "v2" });
    expect(coord.get()!.status).toBe("CONFLICT_REVIEW");

    await coord.escalateConflictArbitration({ title: "冲突仲裁" }, [bot, ctrl]);
    const s = coord.get()!;
    expect(s.channelRefs).toHaveLength(2);
    expect(s.events.filter((e) => e.type === "ARBITRATION_CARD_PRESENTED").length).toBeGreaterThan(0);
    expect(okOptionsOfPresentations(ctrl)).toEqual(["APPROVE", "REJECT"]);
  });

  it("6. buildHostQuestionFromRequest + resolveHostChoice：从同一 req.options 生成主控提问，标签可本地化但 canonical 值一一对应，杜绝手打数组", async () => {
    const req: ChannelPresentRequest = {
      decisionId: "q1", kind: "H3", title: "A2 H3", body: "摘要", options: ["APPROVE", "REJECT"],
      bindingDigest: base.bindingDigest, expiresAtUtc: "2026-12-25T16:00:00Z",
    };
    const q = buildHostQuestionFromRequest(req, {
      header: "A2 H3 验收",
      labels: { APPROVE: "接受 A2（APPROVE）", REJECT: "退回 A2（REJECT）" },
    });
    expect(q.options).toHaveLength(2); // 绝不塞进「我已在 T3 点过」「暂挂」等第三个非投票按钮
    expect(q.canonicalValues).toEqual(["APPROVE", "REJECT"]);
    expect(resolveHostChoice(q, q.options[0]!.label)).toBe("APPROVE");
    expect(resolveHostChoice(q, 1)).toBe("REJECT");
    expect(() => resolveHostChoice(q, "暂挂 H3")).toThrow(/UNKNOWN_HOST_OPTION/);

    // 端到端：HostControlSignPort 用 q.canonicalValues 回报 presentedOptions → 通过 strictOptionParity
    const hostPort: HostControlSignPort = {
      presentToHost: async (r) => {
        const qq = buildHostQuestionFromRequest(r);
        return { externalRef: "host-q1", presentedOptions: qq.canonicalValues };
      },
      pollHostAnswer: async () => null,
      convergeOnHost: async () => ({ ok: true }),
    };
    const ctrlCh = createHostControlChannel("ctrl", "opencode", hostPort);
    const botCh = reportingChannel("bot", "bot-ingress", ["APPROVE", "REJECT"]);
    const coord = createMultiChannelSigner({ store: createMemoryStateStore(), authorizer: auth, strictOptionParity: true });
    const s = await coord.open({ decisionId: "q1", ...base, options: ["APPROVE", "REJECT"] }, [botCh, ctrlCh]);
    expect(s.status).toBe("PENDING");
    expect(s.channelRefs.find((r) => r.channelId === "ctrl")!.presentedOptions).toEqual(["APPROVE", "REJECT"]);
  });
});

function okOptionsOfPresentations(ch: HumanSignChannel & { _presented: ChannelPresentRequest[] }) {
  return ch._presented[ch._presented.length - 1]!.options;
}
