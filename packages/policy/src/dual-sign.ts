// 双通道人工签署桥（T3 Needs you ↔ 本机 OpenCode CLI）——用户指令：两端同时呈现、任一端签署、双向同步。
// 规则：绑定 decisionId 与 bindingDigest；只首签生效；同决定二次同值幂等返回、异值冲突绝不覆盖；过期/撤回拒签；
// OpenCode 签署镜像回 T3（signal --id 幂等）并 workflowShow 读回确认两端 choice 一致后才记 SYNCED_BOTH；支持重启恢复未完成镜像。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";

export type SignChoice = "APPROVE" | "REJECT";
export type OriginChannel = "opencode-cli" | "t3-needs-you";

export interface DualSignSpec {
  decisionId: string;
  kind: string;                 // H1 | H2 | H3
  summary: string;
  bindingDigest: string;        // 被签对象摘要（如 H1/H2 binding_digest 或候选包摘要）
  timeoutMs?: number;           // 默认 30 分钟
}

export interface DualSignRecord {
  decisionId: string;
  kind: string;
  bindingDigest: string;
  choice: SignChoice;
  signer: "USER";
  originChannel: OriginChannel;
  answeredByRaw: string;
  answerQuote: string;
  signedAtUtc: string;
  t3RunId: string;
  syncStatus: "SYNCED_BOTH" | "SYNC_PENDING_T3";
  recordDigest: string;
}

export interface T3SignTransport {
  startGate(spec: Required<DualSignSpec>): { runId: string };
  show(runId: string): { run: { status: string }; steps: Array<{ name: string; status: string; result?: unknown }> };
  signal(runId: string, waitName: string, choice: SignChoice, signalId: string): { ok: boolean; stdout?: string; error?: string };
}

interface GateEntry {
  spec: Required<DualSignSpec>;
  t3RunId: string;
  openedAtMs: number;
  status: "PENDING" | "SIGNED";
  signalOrigin?: OriginChannel;
  signalSent?: boolean;
  record?: DualSignRecord;
}

interface PersistShape { gates: Record<string, GateEntry> }

export interface DualSignerOptions {
  transport: T3SignTransport;
  stateDir: string;
  nowMs?: () => number;
  nowUtc?: () => string;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}
function sha(s: string): string { return "sha256:" + createHash("sha256").update(s, "utf8").digest("hex"); }

export function createDualSigner(options: DualSignerOptions) {
  const { transport, stateDir } = options;
  const nowMs = options.nowMs ?? (() => Date.now());
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());
  const statePath = join(stateDir, "dual-sign-state.json");

  function load(): PersistShape {
    if (!existsSync(statePath)) return { gates: {} };
    try { return JSON.parse(readFileSync(statePath, "utf8")) as PersistShape; } catch { return { gates: {} }; }
  }
  function save(s: PersistShape): void {
    mkdirSync(dirname(statePath), { recursive: true });
    const tmp = `${statePath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 2), "utf8");
    renameSync(tmp, statePath);
  }

  function isExpired(e: GateEntry): boolean {
    return nowMs() - e.openedAtMs > e.spec.timeoutMs;
  }

  /** 从 T3 读回 gate 步骤结果（若已答则提取 choice 与 answeredBy） */
  function readT3Gate(runId: string): { choice: SignChoice | null; answeredByRaw: string; runStatus: string; stepStatus: string } {
    const s = transport.show(runId);
    const gate = s.steps.find((x) => x.name === "gate");
    if (gate && gate.status === "completed" && gate.result && typeof (gate.result as { choice?: unknown }).choice === "string") {
      const r = gate.result as { choice: string; answeredBy?: unknown };
      const choice = (r.choice === "APPROVE" || r.choice === "REJECT") ? r.choice : null;
      return { choice, answeredByRaw: String(r.answeredBy ?? "unknown"), runStatus: s.run.status, stepStatus: gate.status };
    }
    return { choice: null, answeredByRaw: "", runStatus: s.run.status, stepStatus: gate?.status ?? "ABSENT" };
  }

  /** 内部落签＋向 T3 镜像同步＋读回核对（同 choice 幂等；异 choice 永不覆盖） */
  function finalizeSigned(
    e: GateEntry,
    choice: SignChoice,
    originChannel: OriginChannel,
    answerQuote: string,
    answeredByRaw: string,
  ): { ok: true; record: DualSignRecord } | { ok: false; code: string; record?: DualSignRecord } {
    if (choice !== "APPROVE" && choice !== "REJECT") return { ok: false, code: "INVALID_CHOICE" };

    if (e.status === "SIGNED" && e.record) {
      if (e.record.choice !== choice) {
        return { ok: false, code: "ALREADY_SIGNED_DIFFERENT", record: e.record };
      }
      // 同值幂等：若尚未同步 T3 继续尝试补同步
      if (e.record.syncStatus !== "SYNCED_BOTH") return trySyncToT3(e);
      return { ok: true, record: e.record };
    }

    const base = {
      decisionId: e.spec.decisionId,
      kind: e.spec.kind,
      bindingDigest: e.spec.bindingDigest,
      choice,
      signer: "USER" as const,
      originChannel,
      answeredByRaw,
      answerQuote,
      signedAtUtc: nowUtc(),
      t3RunId: e.t3RunId,
    };
    e.record = {
      ...base,
      syncStatus: "SYNC_PENDING_T3",
      recordDigest: sha(canonical(base)),
    };
    e.status = "SIGNED";
    e.signalOrigin = originChannel;
    const s = load();
    s.gates[e.spec.decisionId] = e;
    save(s);

    if (originChannel === "t3-needs-you") {
      // T3 端已原生有该结果（已读回确认），两端天然一致
      e.record.syncStatus = "SYNCED_BOTH";
      save(s);
      return { ok: true, record: e.record };
    }
    return trySyncToT3(e);
  }

  function trySyncToT3(e: GateEntry): { ok: true; record: DualSignRecord } | { ok: false; code: string; record?: DualSignRecord } {
    const rec = e.record!;
    const signalId = `dsign-${rec.decisionId}`;
    const sig = transport.signal(e.t3RunId, "gate", rec.choice, signalId);
    if (!sig.ok) {
      rec.syncStatus = "SYNC_PENDING_T3";
      const s = load(); s.gates[e.spec.decisionId] = e; save(s);
      return { ok: false, code: "T3_MIRROR_FAILED", record: rec };
    }
    // 读回 T3 确认确实落到同一 choice
    const back = readT3Gate(e.t3RunId);
    if (back.choice === rec.choice) {
      rec.syncStatus = "SYNCED_BOTH";
      const s = load(); s.gates[e.spec.decisionId] = e; save(s);
      return { ok: true, record: rec };
    }
    rec.syncStatus = "SYNC_PENDING_T3";
    const s = load(); s.gates[e.spec.decisionId] = e; save(s);
    return { ok: false, code: "T3_MIRROR_READBACK_MISMATCH", record: rec };
  }

  return {
    /** 打开双端待签：T3 Needs you 建立待办（幂等键 gate-<decisionId>），返回 runId 供双端同步呈现 */
    openGate(spec: DualSignSpec): { runId: string; reused: boolean } {
      if (!spec.decisionId || !spec.bindingDigest) throw new Error("decisionId and bindingDigest required");
      const s = load();
      const existing = s.gates[spec.decisionId];
      if (existing) {
        if (existing.spec.bindingDigest !== spec.bindingDigest) throw new Error("decisionId reused with different bindingDigest");
        return { runId: existing.t3RunId, reused: true };
      }
      const full: Required<DualSignSpec> = { ...spec, timeoutMs: spec.timeoutMs ?? 30 * 60 * 1000 };
      const { runId } = transport.startGate(full);
      s.gates[spec.decisionId] = { spec: full, t3RunId: runId, openedAtMs: nowMs(), status: "PENDING" };
      save(s);
      return { runId, reused: false };
    },

    /** OpenCode CLI 端用户签署：记录并镜像 T3、读回确认两端一致 */
    signFromOpenCode(decisionId: string, choice: SignChoice, answerQuote: string) {
      const s = load();
      const e = s.gates[decisionId];
      if (!e) return { ok: false as const, code: "UNKNOWN_DECISION" };
      if (e.status !== "SIGNED" && isExpired(e)) return { ok: false as const, code: "DECISION_EXPIRED" };
      return finalizeSigned(e, choice, "opencode-cli", answerQuote, "opencode-cli:user (mirrored by bridge)");
    },

    /** 从 T3 端拉取同步（用户在 T3 Needs you 点了之后调用）：把 T3 原生结果同步进 OpenCode 侧状态 */
    syncFromT3(decisionId: string) {
      const s = load();
      const e = s.gates[decisionId];
      if (!e) return { ok: false as const, code: "UNKNOWN_DECISION" };
      if (e.status === "SIGNED" && e.record) {
        // 已签：核对 T3 是否一致；若本地待同步则补镜像
        if (e.record.syncStatus !== "SYNCED_BOTH") return trySyncToT3(e);
        const back = readT3Gate(e.t3RunId);
        return back.choice === e.record.choice
          ? { ok: true as const, record: e.record }
          : { ok: false as const, code: "T3_STATE_MISMATCH", record: e.record };
      }
      const back = readT3Gate(e.t3RunId);
      if (back.choice !== "APPROVE" && back.choice !== "REJECT") {
        // 未答：若已过期或运行已终止如实报告
        if (isExpired(e)) return { ok: false as const, code: "DECISION_EXPIRED" };
        if (["cancelled", "stopped", "failed"].includes(back.runStatus)) return { ok: false as const, code: "GATE_CLOSED_UNANSWERED" };
        return { ok: false as const, code: "STILL_PENDING" };
      }
      return finalizeSigned(e, back.choice, "t3-needs-you", `T3 Needs you 点击：${back.choice}`, back.answeredByRaw);
    },

    /** 重试所有未完成 T3 镜像的项（重启恢复用） */
    retryPendingSyncs(): string[] {
      const s = load();
      const recovered: string[] = [];
      for (const e of Object.values(s.gates)) {
        if (e.status === "SIGNED" && e.record && e.record.syncStatus !== "SYNCED_BOTH") {
          const r = trySyncToT3(e);
          if (r.ok) recovered.push(e.spec.decisionId);
        }
      }
      return recovered;
    },

    /** 核对双端真实一致状态 */
    status(decisionId: string) {
      const e = load().gates[decisionId];
      if (!e) return null;
      const t3 = readT3Gate(e.t3RunId);
      return {
        localStatus: e.status,
        record: e.record ?? null,
        t3Choice: t3.choice,
        t3RunStatus: t3.runStatus,
        syncedBoth: Boolean(e.record && e.record.syncStatus === "SYNCED_BOTH" && t3.choice === e.record.choice && t3.runStatus === "completed"),
      };
    },
  };
}
