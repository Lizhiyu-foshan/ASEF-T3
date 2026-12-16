// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M3-02：跨 Harness 交接包（AC-03 不再询问背景、AC-04 双向对称、AC-05 缺项拒收、
// AC-06 能力不越权、AC-07 单写者 epoch、AC-40 写权事务两侧中断与重复消费单写）。
import { describe, it, expect } from "vitest";
import {
  buildPackage,
  verifyDigest,
  createHandoverLedger,
  type HandoverPackage,
} from "../src/handover";

const SHA = (c: string) => `sha256:${c.repeat(64)}`;

function validInput(over: Partial<Omit<HandoverPackage, "digest">> = {}): Omit<HandoverPackage, "digest"> {
  return {
    packageId: "pkg-001",
    planHash: "plan-abc",
    fromHarness: "harness-a",
    toHarness: "harness-b",
    contextSummary: "登录 Bug #217：A 已完成复现与根因定位（缓存失效），B 续做修复与测试",
    remainingWork: ["实现修复", "补测试", "跑全量"],
    artifacts: [{ name: "analysis.md", sha256: SHA("a") }],
    unknowns: [],
    requested: { actions: ["read", "edit"], dataDomains: ["worktree"], network: false },
    ...over,
  };
}
const validPkg = (over: Partial<Omit<HandoverPackage, "digest">> = {}): HandoverPackage =>
  buildPackage(validInput(over));
const grant = { actions: ["read", "edit"], dataDomains: ["worktree"], network: false };

describe("构建与完整性（B.0）", () => {
  it("digest 确定性：同输入同 digest，异内容异 digest", () => {
    const p1 = validPkg();
    const p2 = validPkg();
    const p3 = validPkg({ remainingWork: ["不同的工作"] });
    expect(p1.digest).toBe(p2.digest);
    expect(p1.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(p1.digest).not.toBe(p3.digest);
  });

  it("工件哈希格式非法 → ARTIFACT_HASH_FORMAT", () => {
    expect(() => validPkg({ artifacts: [{ name: "x", sha256: "deadbeef" }] }))
      .toThrowError(expect.objectContaining({ code: "ARTIFACT_HASH_FORMAT" }));
  });

  it("verifyDigest 篡改内容后 → DIGEST_MISMATCH", () => {
    const pkg = validPkg();
    const tampered: HandoverPackage = { ...pkg, contextSummary: "被篡改的摘要" };
    expect(() => verifyDigest(tampered)).toThrowError(expect.objectContaining({ code: "DIGEST_MISMATCH" }));
    expect(() => verifyDigest(pkg)).not.toThrow();
  });

  it("规范化与键序无关：字段插入顺序不同 → 同 digest", () => {
    const a: Omit<HandoverPackage, "digest"> = {
      packageId: "p", planHash: "h", fromHarness: "a", toHarness: "b",
      contextSummary: "s", remainingWork: ["r"], artifacts: [{ name: "n", sha256: SHA("b") }],
      unknowns: [], requested: { actions: ["read"], dataDomains: ["worktree"], network: false },
    };
    const b: Omit<HandoverPackage, "digest"> = {
      requested: { network: false, dataDomains: ["worktree"], actions: ["read"] },
      unknowns: [], artifacts: [{ sha256: SHA("b"), name: "n" }], remainingWork: ["r"],
      contextSummary: "s", toHarness: "b", fromHarness: "a", planHash: "h", packageId: "p",
    };
    expect(buildPackage(a).digest).toBe(buildPackage(b).digest);
  });
});

describe("B.2 receive：检查顺序与拒收（AC-03/05/06/07）", () => {
  it("AC-03：合法包 → ok RECEIVED，B 无需追问背景", () => {
    const ledger = createHandoverLedger();
    const r = ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(r).toEqual({ ok: true, receiptId: "pkg-001/harness-b", duplicate: false });
    expect(ledger.stateOf("pkg-001")).toBe("RECEIVED");
  });

  it("WRONG_RECIPIENT：收件 harness 不符", () => {
    const ledger = createHandoverLedger();
    const r = ledger.receive(validPkg(), { receiverHarness: "harness-c", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(r).toEqual({ ok: false, code: "WRONG_RECIPIENT" });
  });

  it("CONTEXT_MISSING：摘要缺失或纯空白（AC-03）", () => {
    const ledger = createHandoverLedger();
    expect(ledger.receive(validPkg({ contextSummary: "" }), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant }).code).toBe("CONTEXT_MISSING");
    expect(ledger.receive(validPkg({ contextSummary: "   " }), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant }).code).toBe("CONTEXT_MISSING");
  });

  it("REMAINING_WORK_MISSING：剩余工作为空数组", () => {
    const ledger = createHandoverLedger();
    expect(ledger.receive(validPkg({ remainingWork: [] }), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant }).code).toBe("REMAINING_WORK_MISSING");
  });

  it("ARTIFACT_MISSING：工件为空数组", () => {
    const ledger = createHandoverLedger();
    expect(ledger.receive(validPkg({ artifacts: [] }), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant }).code).toBe("ARTIFACT_MISSING");
  });

  it("UNKNOWN_FIELD_MISSING：字段被移除（undefined）拒收；空数组放行（AC-05）", () => {
    const ledger = createHandoverLedger();
    const noField = { ...validInput() } as Record<string, unknown>;
    delete noField.unknowns;
    const r = ledger.receive(buildPackage(noField as unknown as Omit<HandoverPackage, "digest">), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(r.code).toBe("UNKNOWN_FIELD_MISSING");
    const emptyOk = ledger.receive(validPkg({ unknowns: [] }), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(emptyOk.ok).toBe(true);
  });

  it("DIGEST_MISMATCH：receive 路径校验摘要", () => {
    const ledger = createHandoverLedger();
    const pkg = validPkg();
    const tampered: HandoverPackage = { ...pkg, remainingWork: ["偷偷改掉的工作"] };
    expect(ledger.receive(tampered, { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant }).code).toBe("DIGEST_MISMATCH");
  });

  it("CAPABILITY_REQUEST_DENIED：请求超出授权（network／actions）不越权（AC-06）", () => {
    const ledger = createHandoverLedger();
    expect(ledger.receive(validPkg({ requested: { actions: ["read", "edit"], dataDomains: ["worktree"], network: true } }), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant }).code).toBe("CAPABILITY_REQUEST_DENIED");
    expect(ledger.receive(validPkg({ requested: { actions: ["read", "edit", "push"], dataDomains: ["worktree"], network: false } }), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant }).code).toBe("CAPABILITY_REQUEST_DENIED");
    expect(ledger.receive(validPkg({ requested: { actions: ["read"], dataDomains: ["worktree"], network: false } }), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant }).ok).toBe(true);
  });

  it("DUPLICATE_CONSUMED：已消费的包再接收被拒（AC-40）", () => {
    const ledger = createHandoverLedger();
    ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    ledger.commit("pkg-001", "harness-b", 2);
    expect(ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant }).code).toBe("DUPLICATE_CONSUMED");
  });

  it("EPOCH_MISMATCH：旧进程（更低 epoch）不得接管（AC-07）", () => {
    const ledger = createHandoverLedger();
    expect(ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 1, currentEpoch: 2, granted: grant }).code).toBe("EPOCH_MISMATCH");
  });

  it("拒收不产生任何账目记录；RECEIVED 后仍无写权（AC-40 消费前）", () => {
    const ledger = createHandoverLedger();
    ledger.receive(validPkg({ remainingWork: [] }), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(ledger.stateOf("pkg-001")).toBe("ABSENT");
    const ok = ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(ok.ok).toBe(true);
    expect(ledger.hasWriteAuthority("pkg-001")).toBe(false);
  });
});

describe("B.3 commit：唯一写权转移时刻（AC-40）", () => {
  it("未接收就 commit → NOT_RECEIVED", () => {
    const ledger = createHandoverLedger();
    expect(ledger.commit("pkg-001", "harness-b", 2)).toEqual({ ok: false, code: "NOT_RECEIVED" });
  });

  it("commit → COMMITTED＋记录 writerEpoch，写权仅在提交后属于接收方", () => {
    const ledger = createHandoverLedger();
    ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 3, currentEpoch: 3, granted: grant });
    expect(ledger.hasWriteAuthority("pkg-001")).toBe(false);
    expect(ledger.commit("pkg-001", "harness-b", 3)).toEqual({ ok: true, writerEpoch: 3 });
    expect(ledger.stateOf("pkg-001")).toBe("COMMITTED");
    expect(ledger.hasWriteAuthority("pkg-001")).toBe(true);
  });

  it("重复消费保持单写：二次 commit → DUPLICATE_CONSUMED", () => {
    const ledger = createHandoverLedger();
    ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(ledger.commit("pkg-001", "harness-b", 2).ok).toBe(true);
    expect(ledger.commit("pkg-001", "harness-b", 2)).toEqual({ ok: false, code: "DUPLICATE_CONSUMED" });
    expect(ledger.commit("pkg-001", "harness-b", 3)).toEqual({ ok: false, code: "DUPLICATE_CONSUMED" });
  });

  it("崩溃重放：中断后（未 commit）重启重放同包幂等同收据；随后单次 commit 成功", () => {
    const ledger = createHandoverLedger();
    const r1 = ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(ledger.hasWriteAuthority("pkg-001")).toBe(false); // 中断点：无写权
    const r2 = ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(r2).toEqual({ ok: true, receiptId: r1.receiptId, duplicate: true });
    expect(ledger.commit("pkg-001", "harness-b", 2).ok).toBe(true);
    expect(ledger.commit("pkg-001", "harness-b", 2).code).toBe("DUPLICATE_CONSUMED");
  });

  it("跨账本重放（崩溃重启模拟）：收据确定性（同 receiptId）", () => {
    const l1 = createHandoverLedger();
    const l2 = createHandoverLedger();
    const r1 = l1.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    const r2 = l2.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    expect(r1.receiptId).toBe(r2.receiptId);
    expect(r2.duplicate).toBe(false);
  });
});

describe("B.5 双向对称（AC-04）与争抢（AC-07）", () => {
  it("A→B 与 B→A（仅交换 harness 名）行为逐字段一致", () => {
    const ab = createHandoverLedger().receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    const ba = createHandoverLedger().receive(
      validPkg({ fromHarness: "harness-b", toHarness: "harness-a" }),
      { receiverHarness: "harness-a", receiverEpoch: 2, currentEpoch: 2, granted: grant },
    );
    expect(ab.ok).toBe(ba.ok);
    expect(ab.ok).toBe(ba.ok);
    expect(ba.ok ? ba.receiptId : "").toBe("pkg-001/harness-a");
  });

  it("两个执行者争抢：B 接管提交后，旧进程 A 以旧 epoch 重收同包 → EPOCH_MISMATCH", () => {
    const ledger = createHandoverLedger();
    ledger.receive(validPkg(), { receiverHarness: "harness-b", receiverEpoch: 2, currentEpoch: 2, granted: grant });
    ledger.commit("pkg-001", "harness-b", 2);
    const stale = ledger.receive(validPkg({ toHarness: "harness-b" }), { receiverHarness: "harness-b", receiverEpoch: 1, currentEpoch: 2, granted: grant });
    expect(stale.code).toBe("EPOCH_MISMATCH");
    expect(ledger.stateOf("pkg-001")).toBe("COMMITTED"); // 状态不被旧进程改写
  });
});
