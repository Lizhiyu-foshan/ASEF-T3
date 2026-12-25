// 双通道同步签署契约测试（统筹执笔 2026-12-25，用户指令：两端同时呈现、任一端签署双向同步）——测试受保护。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDualSigner, type T3SignTransport, type SignChoice, type DualSignSpec } from "../src/dual-sign";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });
function mkStateDir() { const d = mkdtempSync(join(tmpdir(), "dsign-")); dirs.push(d); return d; }

/** 模拟 T3 原生语义：ask 步骤 + signal 写入 result + --id 去重 */
function fakeT3() {
  const runs = new Map<string, { status: string; stepStatus: string; result: any }>();
  const deliveredSignalIds = new Set<string>();
  let seq = 0;
  const t: T3SignTransport = {
    startGate: (_spec) => { seq++; const id = "run-" + seq; runs.set(id, { status: "waiting", stepStatus: "running", result: null }); return { runId: id }; },
    show: (id) => {
      const r = runs.get(id)!;
      return {
        run: { status: r.status },
        steps: [{ name: "gate", status: r.stepStatus, result: r.result }],
      };
    },
    signal: (id, _wait, choice, signalId) => {
      if (deliveredSignalIds.has(signalId)) return { ok: true, stdout: "Already delivered." };
      const r = runs.get(id)!;
      if (r.status === "completed") return { ok: true, stdout: "Kept until..." }; // 终态不变
      deliveredSignalIds.add(signalId);
      r.result = { choice, answeredBy: "t3 workflow signal", answeredAt: "t" };
      r.stepStatus = "completed";
      r.status = "completed";
      return { ok: true, stdout: "Delivered." };
    },
  };
  // 模拟用户在 T3 UI 点击
  function userClickT3(runId: string, choice: SignChoice) {
    const r = runs.get(runId)!;
    r.result = { choice, answeredBy: "t3-web-ui:user", answeredAt: "t-ui" };
    r.stepStatus = "completed";
    r.status = "completed";
  }
  return { t, userClickT3 };
}

const spec = (id: string, extra: Partial<DualSignSpec> = {}): DualSignSpec => ({
  decisionId: id, kind: "H1", summary: "测试范围确认", bindingDigest: "sha256:" + "a".repeat(64), ...extra,
});

describe("双通道签署双向同步", () => {
  it("OpenCode 先签 → 自动镜像到 T3 并读回确认两端同值（SYNCED_BOTH）", () => {
    const { t } = fakeT3();
    const b = createDualSigner({ transport: t, stateDir: mkStateDir() });
    b.openGate(spec("d-oc-1"));
    const r = b.signFromOpenCode("d-oc-1", "APPROVE", "我同意范围");
    expect(r.ok).toBe(true);
    const st = b.status("d-oc-1")!;
    expect(st.syncedBoth).toBe(true);
    expect(st.t3Choice).toBe("APPROVE");
    expect(st.t3RunStatus).toBe("completed"); // T3 Needs you 待办已消失
    expect(st.record!.originChannel).toBe("opencode-cli");
  });

  it("T3 Needs you 先签 → 同步进 OpenCode 侧状态（origin=t3-needs-you）", () => {
    const { t, userClickT3 } = fakeT3();
    const b = createDualSigner({ transport: t, stateDir: mkStateDir() });
    const { runId } = b.openGate(spec("d-t3-1"));
    expect(b.status("d-t3-1")!.localStatus).toBe("PENDING");
    userClickT3(runId, "REJECT");
    const r = b.syncFromT3("d-t3-1");
    expect(r.ok).toBe(true);
    expect(b.status("d-t3-1")!.syncedBoth).toBe(true);
    expect(b.status("d-t3-1")!.record!.choice).toBe("REJECT");
    expect(b.status("d-t3-1")!.record!.originChannel).toBe("t3-needs-you");
  });

  it("首签后另一端异值绝不覆盖（OpenCode 先批，T3 后续不覆盖；反之亦然）", () => {
    const { t, userClickT3 } = fakeT3();
    const b = createDualSigner({ transport: t, stateDir: mkStateDir() });
    const { runId } = b.openGate(spec("d-dup"));
    expect(b.signFromOpenCode("d-dup", "APPROVE", "批准").ok).toBe(true);
    // 尝试在 OpenCode 改投 REJECT
    const conflict = b.signFromOpenCode("d-dup", "REJECT", "改主意");
    expect(conflict.ok).toBe(false);
    expect(conflict.record!.choice).toBe("APPROVE");
    userClickT3(runId, "REJECT"); // 外部试图改票
    expect(b.syncFromT3("d-dup").ok).toBe(false);
    expect(b.status("d-dup")!.record!.choice).toBe("APPROVE");
  });

  it("过期或 T3 超时关闭拒签（失败关闭）", () => {
    let now = 1000;
    const { t } = fakeT3();
    const b = createDualSigner({ transport: t, stateDir: mkStateDir(), nowMs: () => now });
    b.openGate(spec("d-exp", { timeoutMs: 5000 }));
    now = 7000; // 超过 5000ms
    expect(b.signFromOpenCode("d-exp", "APPROVE", "迟到").code).toBe("DECISION_EXPIRED");
    expect(b.status("d-exp")!.localStatus).toBe("PENDING");
  });

  it("重启后状态恢复，未同步项自动补镜像（幂等 signalId）", () => {
    let failOnce = true;
    const base = fakeT3();
    const t: T3SignTransport = {
      ...base.t,
      signal: (id, w, c, sid) => { if (failOnce) { failOnce = false; return { ok: false, error: "net down" }; } return base.t.signal(id, w, c, sid); },
    };
    const stateDir = mkStateDir();
    const b1 = createDualSigner({ transport: t, stateDir });
    b1.openGate(spec("d-rec"));
    const r1 = b1.signFromOpenCode("d-rec", "APPROVE", "签");
    expect(r1.ok).toBe(false); // 镜像瞬时失败
    expect(r1.record!.syncStatus).toBe("SYNC_PENDING_T3");

    // 重启新实例（同 stateDir）
    const b2 = createDualSigner({ transport: t, stateDir });
    const recovered = b2.retryPendingSyncs();
    expect(recovered).toEqual(["d-rec"]);
    expect(b2.status("d-rec")!.syncedBoth).toBe(true);
  });

  it("重复 openGate 同一 decisionId 幂等复用同一 T3 Run（不会挂两个待办）", () => {
    const { t } = fakeT3();
    const b = createDualSigner({ transport: t, stateDir: mkStateDir() });
    const a = b.openGate(spec("d-idem"));
    const c = b.openGate(spec("d-idem"));
    expect(a.runId).toBe(c.runId);
    expect(c.reused).toBe(true);
  });
});
