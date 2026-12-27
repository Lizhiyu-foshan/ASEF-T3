// 收敛后跳过轮询契约测试（统筹执笔 2026-12-27）——防止 bridge 镜像信号被二次轮询为 REJECTED_ROLE 噪音票。
import { describe, it, expect } from "vitest";
import { createMultiChannelSigner, createMemoryStateStore, type HumanSignChannel } from "../src/signing/index";

describe("pollOnce 跳过已收敛通道", () => {
  it("converge 到 T3 端（其 answeredBy 为 bridge-signal 非真人）后，pollOnce 不再产生 REJECTED_ROLE 冗余票", async () => {
    const store = createMemoryStateStore();
    const coord = createMultiChannelSigner({
      store,
      authorizer: { canSign: (actor) => actor === "user:operator", canArbitrate: (actor) => actor === "user:operator" },
      strictOptionParity: true,
    });
    let t3Answered: { choice: string; actorRef: string; answeredAtUtc: string; rawReceiptRef: string } | null = null;

    const t3Ch: HumanSignChannel = {
      channelId: "t3", adapterKey: "t3", role: "bot-ingress",
      present: async () => ({ channelId: "t3", role: "bot-ingress", externalRef: "r1", presentedAtUtc: "t", presentedOptions: ["approve", "reject"] }),
      pollAnswer: async () => t3Answered,
      converge: async (_p, choice) => {
        t3Answered = { choice, actorRef: "bridge-signal", answeredAtUtc: "t", rawReceiptRef: `t3:gate:${choice}:bridge-signal` };
        return { ok: true };
      },
    };
    const hostCh: HumanSignChannel = {
      channelId: "host", adapterKey: "host", role: "control-harness",
      present: async () => ({ channelId: "host", role: "control-harness", externalRef: "h1", presentedAtUtc: "t", presentedOptions: ["approve", "reject"] }),
      pollAnswer: async () => null,
      converge: async () => ({ ok: true }),
    };

    await coord.open({ decisionId: "poll-skip", kind: "H1", title: "T", body: "B", options: ["approve", "reject"], bindingDigest: "sha256:x" }, [t3Ch, hostCh]);
    coord.submitVote({ channelId: "host", choice: "approve", actorRef: "user:operator", answeredAtUtc: "t", rawReceiptRef: "host-1" });
    await coord.convergePending([t3Ch, hostCh]);
    const before = coord.get()!;
    expect(before.status).toBe("DECIDED_SYNCED");
    const votesBefore = before.votes.length;

    const after = await coord.pollOnce([t3Ch, hostCh]);
    expect(after!.votes.length).toBe(votesBefore); // 无新增 REJECTED_ROLE 噪音票
    expect(after!.votes.some((v) => v.classification === "REJECTED_ROLE")).toBe(false);
    expect(after!.status).toBe("DECIDED_SYNCED");
  });
});
