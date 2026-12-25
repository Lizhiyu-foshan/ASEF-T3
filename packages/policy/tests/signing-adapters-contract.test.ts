// 签署引擎通道适配器集成契约测试（统筹执笔 2026-12-25）——测试受保护。
import { describe, it, expect } from "vitest";
import {
  createMultiChannelSigner, createMemoryStateStore, SignChannelRegistry,
  createT3WorkflowChannel, createHostControlChannel,
  type T3SignChannelPort, type HostControlSignPort,
} from "../src/signing/index";

function fakeT3Port() {
  const runs = new Map<string, { status: string; step: string; result: any }>();
  let n = 0;
  const port: T3SignChannelPort = {
    startGate: () => { const id = "t3run-" + (++n); runs.set(id, { status: "waiting", step: "running", result: null }); return { runId: id }; },
    show: (id) => { const r = runs.get(id)!; return { run: { status: r.status }, steps: [{ name: "gate", status: r.step, result: r.result }] }; },
    signal: (id, _w, choice) => { const r = runs.get(id)!; if (r.status !== "completed") { r.step = "completed"; r.result = { choice, answeredBy: "bridge-signal" }; r.status = "completed"; } return { ok: true }; },
    cancel: (id) => { const r = runs.get(id)!; r.status = "cancelled"; },
  };
  return { port, runs, clickByUser: (id: string, choice: string) => { const r = runs.get(id)!; r.step = "completed"; r.result = { choice, answeredBy: "user-on-t3" }; r.status = "completed"; } };
}

describe("通道适配器与自动匹配集成", () => {
  it("用 T3 适配器做 bot 入口 + 宿主主控适配器做 control：跑通呈现→poll T3→converge 关闭两端卡片", async () => {
    const t3 = fakeT3Port();
    const hostAnswers: RawAnswerStore = {};
    const hostPort: HostControlSignPort = {
      presentToHost: async (req) => { const ref = "host-" + req.decisionId; hostAnswers[ref] = null; return { externalRef: ref }; },
      pollHostAnswer: async (ref) => hostAnswers[ref],
      convergeOnHost: async (ref, choice) => { hostAnswers[ref] = { choice, actorRef: "host-sync", answeredAtUtc: "t", rawReceiptRef: "sync-" + ref + "-" + choice }; return { ok: true }; },
    };

    const reg = new SignChannelRegistry();
    reg.register("t3-chat", (ctx) => createT3WorkflowChannel(ctx.config.id, ctx.config.role, t3.port));
    reg.register("opencode", (ctx) => createHostControlChannel(ctx.config.id, ctx.config.adapter, hostPort), ["opencode-cli"]);

    const resolved = reg.resolve(
      { botChannelId: "bot", channels: [{ id: "bot", role: "bot-ingress", adapter: "t3-chat" }] },
      { coordinator: { provider: "opencode" } }, // 主控自动匹配 opencode
    );
    expect(resolved.all.map((c) => c.channelId)).toEqual(["bot", resolved.controlHarness.channelId]);

    const coord = createMultiChannelSigner({
      store: createMemoryStateStore(),
      authorizer: { canSign: () => true, canArbitrate: (a) => a === "user-on-t3" },
    });
    await coord.open({ decisionId: "it-1", kind: "H1", title: "T", body: "B", options: ["APPROVE", "REJECT"], bindingDigest: "sha256:" + "a".repeat(64) }, resolved.all);
    expect(coord.get()!.channelRefs).toHaveLength(2);

    // 用户在 T3 点击 APPROVE → pollOnce 抓到 → convergePending 同步关闭主控端
    t3.clickByUser("t3run-1", "APPROVE");
    await coord.pollOnce(resolved.all);
    expect(coord.get()!.status).toBe("DECIDED_CONVERGING");
    expect(coord.get()!.finalChoice).toBe("APPROVE");

    await coord.convergePending(resolved.all);
    expect(coord.get()!.status).toBe("DECIDED_SYNCED");
    // 主控端同步回执里也是 APPROVE
    const ctrlRef = resolved.controlHarness.channelId;
    expect(coord.get()!.channelConverged[ctrlRef]).toBe(true);
  });

  it("T3 适配器 invalidate 在冲突时取消旧 T3 卡片（防止继续在废卡上投票）", async () => {
    const t3 = fakeT3Port();
    const t3Ch = createT3WorkflowChannel("bot", "bot-ingress", t3.port);
    const hostAnswers: Record<string, null> = {};
    const hPort: HostControlSignPort = {
      presentToHost: async (r) => ({ externalRef: r.decisionId }),
      pollHostAnswer: async () => null,
      convergeOnHost: async () => ({ ok: false }), // 主控端不自动收敛，观察冲突与作废
      invalidateOnHost: async () => { /* noop */ },
    };
    const ctrlCh = createHostControlChannel("ctrl", "any", hPort);
    const coord = createMultiChannelSigner({
      store: createMemoryStateStore(),
      authorizer: { canSign: () => true, canArbitrate: () => true },
      syncWindowMs: 600_000,
    });
    await coord.open({ decisionId: "cf-it", kind: "H2", title: "T", body: "B", options: ["APPROVE", "REJECT"], bindingDigest: "d" }, [t3Ch, ctrlCh]);
    t3.clickByUser("t3run-1", "APPROVE");
    await coord.pollOnce([t3Ch, ctrlCh]); // T3 APPROVE 先落
    expect(coord.get()!.status).toBe("DECIDED_CONVERGING");

    // 主控端几乎同时在窗口内投了 REJECT（模拟直接 submitVote，不同 rawReceiptRef）
    coord.submitVote({ channelId: "ctrl", choice: "REJECT", actorRef: "u", answeredAtUtc: "t", rawReceiptRef: "host-vote-reject" });
    expect(coord.get()!.status).toBe("CONFLICT_REVIEW");
    expect(coord.get()!.executionHold).toBe(true);

    // 升级仲裁：会 invalidate 作废 T3 卡（若未答则取消），本例 T3 已答 APPROVE cancel 停掉 run 也不覆盖历史
    await coord.escalateConflictArbitration({ title: "仲裁" }, [t3Ch, ctrlCh]);
    expect(t3.runs.get("t3run-1")!.status).toBe("cancelled");
    expect(coord.get()!.status).toBe("CONFLICT_REVIEW");
    expect(coord.arbitrate({ choice: "APPROVE", actorRef: "owner", reason: "核实以首票为准" }).ok).toBe(true);
  });
});

type RawAnswerStore = Record<string, import("../src/signing/types").RawChannelAnswer | null>;
