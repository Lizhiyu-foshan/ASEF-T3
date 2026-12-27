// 多通道签署协调器核心：CAS 乐观锁、首签生效、同步窗口期异票冲突检测与冻结、仲裁解封、收敛读回、过期拒绝。
// 与具体通道完全解耦（只面向 HumanSignChannel 与 StateStore 接口）。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type {
  ChannelPresentRequest, ConflictRecord, HumanSignChannel, RoleAuthorizer,
  SignChannelPresentation, SignStateSnapshot, StateStore, VoteRecord,
} from "./types";

/** 基于 JSON 文件的 CAS StateStore（单进程内顺序调用；并发 CAS 失败自动重读重判） */
export function createFileStateStore(filePath: string): StateStore {
  return {
    load() {
      if (!existsSync(filePath)) return null;
      try { return JSON.parse(readFileSync(filePath, "utf8")) as SignStateSnapshot; } catch { return null; }
    },
    compareAndSwap(expectedVersion: number, next: SignStateSnapshot): boolean {
      const cur = this.load();
      const curV = cur ? cur.version : 0;
      if (curV !== expectedVersion) return false;
      mkdirSync(dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${randomUUID().slice(0, 8)}.tmp`;
      writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
      renameSync(tmp, filePath);
      return true;
    },
  };
}

export function createMemoryStateStore(): StateStore {
  let cur: SignStateSnapshot | null = null;
  return {
    load: () => (cur ? structuredClone(cur) : null),
    compareAndSwap(expectedVersion, next) {
      const curV = cur ? cur.version : 0;
      if (curV !== expectedVersion) return false;
      cur = structuredClone(next);
      return true;
    },
  };
}

export interface MultiChannelSignOptions {
  store: StateStore;
  authorizer: RoleAuthorizer;
  nowMs?: () => number;
  nowUtc?: () => string;
  /** 收敛窗口阈值：两票间隔在此内且异值判并发冲突；已收敛完成后的异票判迟到废票 */
  syncWindowMs?: number;
  /**
   * 严格选项一致性开关（默认 false 兼容未回报 presentedOptions 的旧适配器）：
   * - 无论开关如何，规范 options 必须 >=2 个不重复非空字符串（杜绝「只能选接受」的单选橡皮图章卡）；
   * - 无论开关如何，凡读回 presentedOptions 且与规范不一致的通道一律作废卡片并排除；
   * - strictOptionParity=true 时，连未回报 presentedOptions 的通道也一并拒收作废。
   */
  strictOptionParity?: boolean;
}

/** 规范选项校验：>=2 个不重复、非空、无首尾空白的字符串。不合法在呈现任何通道之前抛错。 */
export function validateCanonicalOptions(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length < 2) {
    throw new Error(`INVALID_OPTIONS: decision requires >=2 distinct options (single-option rubber-stamp cards are forbidden), got ${JSON.stringify(raw)}`);
  }
  const seen = new Set<string>();
  for (const x of raw) {
    if (typeof x !== "string" || x.length === 0 || x.trim() !== x) {
      throw new Error(`INVALID_OPTIONS: option must be non-blank trimmed string, got ${JSON.stringify(x)}`);
    }
    if (seen.has(x)) throw new Error(`INVALID_OPTIONS: duplicate option ${JSON.stringify(x)}`);
    seen.add(x);
  }
  return [...raw] as string[];
}

export function sameOrderedOptions(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => b[i] === v);
}

function clone(s: SignStateSnapshot): SignStateSnapshot {
  return structuredClone(s);
}

export function createMultiChannelSigner(opts: MultiChannelSignOptions) {
  const { store, authorizer } = opts;
  const nowMs = opts.nowMs ?? (() => Date.now());
  const nowUtc = opts.nowUtc ?? (() => new Date().toISOString());
  const defaultSyncWindowMs = opts.syncWindowMs ?? 15_000;
  const strictOptionParity = opts.strictOptionParity ?? false;

  /** 逐通道呈现并做选项一致性核验：不一致（或严格模式下未回报）的卡片立即作废、不计入有效 channelRefs */
  async function presentWithParity(req: ChannelPresentRequest, channels: HumanSignChannel[]) {
    const refs: SignChannelPresentation[] = [];
    const failed: string[] = [];
    const parityViolations: Array<Record<string, unknown>> = [];
    const acceptedDetails: Array<{ channelId: string; parity: "VERIFIED_MATCH" | "UNREPORTED" }> = [];
    for (const ch of channels) {
      let p: SignChannelPresentation;
      try {
        p = await ch.present({ ...req, options: [...req.options] });
      } catch (e) {
        failed.push(`${ch.channelId}: ${(e as Error).message}`);
        continue;
      }
      if (p.presentedOptions !== undefined) {
        if (!sameOrderedOptions(req.options, p.presentedOptions)) {
          try { await ch.invalidate?.(p, `OPTION_PARITY_VIOLATION: channel presented ${JSON.stringify(p.presentedOptions)} != canonical ${JSON.stringify(req.options)}`); } catch { /* best effort */ }
          failed.push(`${ch.channelId}: OPTION_PARITY_VIOLATION`);
          parityViolations.push({ channelId: ch.channelId, expected: [...req.options], presented: [...p.presentedOptions], reason: "MISMATCH", action: "INVALIDATED_AND_EXCLUDED" });
          continue;
        }
        refs.push(p);
        acceptedDetails.push({ channelId: ch.channelId, parity: "VERIFIED_MATCH" });
      } else if (strictOptionParity) {
        try { await ch.invalidate?.(p, "OPTION_PARITY_UNVERIFIED: strictOptionParity requires presentedOptions readback"); } catch { /* best effort */ }
        failed.push(`${ch.channelId}: OPTION_PARITY_UNVERIFIED`);
        parityViolations.push({ channelId: ch.channelId, expected: [...req.options], presented: null, reason: "UNREPORTED_IN_STRICT_MODE", action: "INVALIDATED_AND_EXCLUDED" });
      } else {
        refs.push(p);
        acceptedDetails.push({ channelId: ch.channelId, parity: "UNREPORTED" });
      }
    }
    return { refs, failed, parityViolations, acceptedDetails };
  }

  function logParityAudit(s: SignStateSnapshot, result: Awaited<ReturnType<typeof presentWithParity>>, arbitration: boolean) {
    for (const v of result.parityViolations) log(s, "OPTION_PARITY_VIOLATION", v);
    for (const a of result.acceptedDetails) {
      if (arbitration) log(s, "ARBITRATION_CARD_PRESENTED", { channelId: a.channelId, options: [...s.options], parity: a.parity });
      if (a.parity === "UNREPORTED") log(s, "OPTION_PARITY_UNVERIFIED", { channelId: a.channelId, note: "adapter did not report presentedOptions; enable strictOptionParity:true to require readback" });
    }
  }

  function log(s: SignStateSnapshot, type: string, detail: Record<string, unknown>) {
    const seq = (s.events[s.events.length - 1]?.seq ?? 0) + 1;
    s.events.push({ seq, atUtc: nowUtc(), type, detail });
  }

  function pushVote(s: SignStateSnapshot, v: Omit<VoteRecord, "voteId" | "sequence" | "receivedAtUtc" | "receivedAtMs">): VoteRecord {
    const seq = s.votes.length + 1;
    const rec: VoteRecord = {
      ...v, sequence: seq, voteId: `vote-${seq}-${randomUUID().slice(0, 6)}`,
      receivedAtUtc: nowUtc(), receivedAtMs: nowMs(),
    };
    s.votes.push(rec);
    log(s, "VOTE_RECORDED", { voteId: rec.voteId, channelId: v.channelId, choice: v.choice, classification: rec.classification });
    return rec;
  }

  /** CAS 提交状态变更（最多重试 8 次应对并发写者） */
  function mutate(fn: (draft: SignStateSnapshot) => void): SignStateSnapshot | null {
    for (let attempt = 0; attempt < 8; attempt++) {
      const cur = store.load();
      if (!cur) return null;
      const draft = clone(cur);
      fn(draft);
      draft.version = cur.version + 1;
      if (store.compareAndSwap(cur.version, draft)) return draft;
    }
    throw new Error("CAS contention exhausted");
  }

  function findChannel(s: SignStateSnapshot, channelId: string, channels: HumanSignChannel[]): HumanSignChannel | undefined {
    return channels.find((c) => c.channelId === channelId) ?? channels.find((c) => s.channelRefs.some((r) => r.channelId === channelId && r.channelId === c.channelId));
  }

  async function convergeAllChannels(s: SignStateSnapshot, channels: HumanSignChannel[], choice: string, note: string): Promise<void> {
    for (const ref of s.channelRefs) {
      const ch = channels.find((c) => c.channelId === ref.channelId);
      if (!ch) continue;
      try {
        const r = await ch.converge(ref, choice, note);
        s.channelConverged[ref.channelId] = r.ok;
        log(s, "CHANNEL_CONVERGE", { channelId: ref.channelId, ok: r.ok, error: r.error ?? null });
      } catch (e) {
        s.channelConverged[ref.channelId] = false;
        log(s, "CHANNEL_CONVERGE_ERROR", { channelId: ref.channelId, error: (e as Error).message });
      }
    }
  }

  /** 投票核心判定（必须幂等可重入；带通道与主体核验） */
  function acceptVoteCore(s: SignStateSnapshot, v: {
    channelId: string; choice: string; actorRef: string; answeredAtUtc: string; rawReceiptRef: string; quote?: string;
  }): void {
    const vReceivedAtMs = nowMs();
    // 1. 投票通道必须属于本次呈现通道
    const chRef = s.channelRefs.find((r) => r.channelId === v.channelId);
    if (!chRef) {
      pushVote(s, { ...v, channelRole: "bot-ingress", classification: "REJECTED_ROLE" });
      log(s, "VOTE_REJECTED_UNKNOWN_CHANNEL", { channelId: v.channelId });
      return;
    }
    // 2. 选项合法性
    if (!s.options.includes(v.choice)) {
      pushVote(s, { ...v, channelRole: chRef.role, classification: "REJECTED_ROLE" });
      log(s, "VOTE_REJECTED_INVALID_CHOICE", v);
      return;
    }
    // 3. 角色权限核验（谁有权签）
    if (!authorizer.canSign(v.actorRef, s.kind)) {
      pushVote(s, { ...v, channelRole: chRef.role, classification: "REJECTED_ROLE" });
      return;
    }
    // 4. 过期拒绝（已过 expiresAtMs 且尚未进入已收敛终态前收到的新票）
    const expiredNow = nowMs() > s.expiresAtMs;
    if (s.status === "EXPIRED" || (expiredNow && (s.status === "PENDING" || s.status === "PARTIAL_PRESENTATION"))) {
      s.status = "EXPIRED";
      s.executionHold = true;
      pushVote(s, { ...v, channelRole: chRef.role, classification: "REJECTED_EXPIRED" });
      log(s, "DECISION_EXPIRED", { voteChannel: v.channelId });
      return;
    }

    // ── 尚未落首签：CAS 争首签（版本在 mutate 内保证串行）──
    if (s.status === "PENDING" || s.status === "PARTIAL_PRESENTATION") {
      s.status = "DECIDED_CONVERGING";
      s.executionHold = false;
      s.finalChoice = v.choice;
      s.channelConverged[v.channelId] = true; // 来源通道本身已有该回答
      pushVote(s, { ...v, channelRole: chRef.role, classification: "COMMITTED_FIRST" });
      log(s, "FIRST_VOTE_COMMITTED", { choice: v.choice, by: v.actorRef, channelId: v.channelId });
      return;
    }

    // ── 冲突仲裁状态：普通投票不再直接生效（等待仲裁签署）──
    if (s.status === "CONFLICT_REVIEW") {
      pushVote(s, { ...v, channelRole: chRef.role, classification: "REJECTED_ROLE" });
      log(s, "VOTE_IGNORED_DURING_CONFLICT_HOLD", { choice: v.choice, channelId: v.channelId });
      return;
    }

    // ── 已落首签（DECIDED_CONVERGING 或 DECIDED_SYNCED）──
    if (v.choice === s.finalChoice) {
      // 同值：判为同步回声；若该通道尚未确认收敛则确认并标记
      s.channelConverged[v.channelId] = true;
      pushVote(s, { ...v, channelRole: chRef.role, classification: "AGREEMENT_ECHO" });
      if (s.status === "DECIDED_CONVERGING" && s.channelRefs.every((r) => s.channelConverged[r.channelId] === true)) {
        s.status = "DECIDED_SYNCED";
        log(s, "ALL_CHANNELS_CONVERGED", { finalChoice: s.finalChoice });
      }
      return;
    }

    // ── 异值票到达！区分「窗口期并发冲突」与「收敛后迟到废票」──
    const firstVote = s.votes.find((x) => x.classification === "COMMITTED_FIRST")!;
    const timeDiffMs = Math.abs(vReceivedAtMs - firstVote.receivedAtMs);
    const allSyncedAlready = s.status === "DECIDED_SYNCED";

    if (!allSyncedAlready && timeDiffMs <= s.syncWindowMs) {
      // 触发冲突异常：冻结执行（即使先落的是 APPROVE 也立即 hold！）
      const rec = pushVote(s, { ...v, channelRole: chRef.role, classification: "CONFLICT_TRIGGER" });
      const conflict: ConflictRecord = {
        conflictId: `conflict-${rec.voteId}`,
        firstVote: { ...firstVote },
        conflictingVotes: [rec],
        detectedAtUtc: nowUtc(),
        reason: `双向/多通道同步窗口内出现不一致签署：首签 ${firstVote.choice}（${firstVote.channelId}/${firstVote.actorRef}），随后 ${rec.choice}（${rec.channelId}/${rec.actorRef}），间隔 ${timeDiffMs}ms`,
        status: "OPEN",
      };
      s.conflicts.push(conflict);
      s.status = "CONFLICT_REVIEW";
      s.executionHold = true; // FAIL-SAFE：绝不放行
      log(s, "SIGN_CONFLICT_HOLD", { conflictId: conflict.conflictId, first: firstVote.choice, conflict: rec.choice, timeDiffMs });
      return;
    }

    // 已收敛完成后（或超时间窗口后）收到的异值迟到票：不翻案、留审计
    pushVote(s, { ...v, channelRole: chRef.role, classification: "STALE_POST_CONVERGENCE" });
    log(s, "STALE_CONFLICTING_VOTE_IGNORED", { choice: v.choice, channelId: v.channelId, allSyncedAlready, timeDiffMs });
  }

  function submitVoteImpl(input: { channelId: string; choice: string; actorRef: string; answeredAtUtc: string; rawReceiptRef: string; quote?: string }): SignStateSnapshot | null {
    return mutate((s) => acceptVoteCore(s, input));
  }

  return {
    /** 在所有给定通道同时呈现同一决定（失败的通道如实记入 PARTIAL_PRESENTATION） */
    async open(input: {
      decisionId: string; kind: string; title: string; body: string;
      options: string[]; bindingDigest: string;
      timeoutMs?: number; syncWindowMs?: number;
    }, channels: HumanSignChannel[]): Promise<SignStateSnapshot> {
      const canonicalOptions = validateCanonicalOptions(input.options); // 先校验再产生任何外部副作用
      const timeoutMs = input.timeoutMs ?? 30 * 60 * 1000;
      const expiresAtMs = nowMs() + timeoutMs;
      const req: ChannelPresentRequest = {
        decisionId: input.decisionId, kind: input.kind, title: input.title, body: input.body,
        options: canonicalOptions, bindingDigest: input.bindingDigest, expiresAtUtc: new Date(expiresAtMs).toISOString(),
      };
      const r = await presentWithParity(req, channels);
      const snap: SignStateSnapshot = {
        decisionId: input.decisionId, kind: input.kind, bindingDigest: input.bindingDigest,
        options: [...canonicalOptions], expiresAtMs, timeoutMs,
        version: 1, status: r.failed.length > 0 ? "PARTIAL_PRESENTATION" : "PENDING",
        executionHold: true, finalChoice: null, channelRefs: r.refs,
        channelConverged: {}, votes: [], conflicts: [], arbitrationHistory: [],
        syncWindowMs: input.syncWindowMs ?? defaultSyncWindowMs, events: [],
      };
      log(snap, "GATE_OPENED", { channels: r.refs.map((x) => x.channelId), failedChannels: r.failed, bindingDigest: input.bindingDigest, strictOptionParity });
      logParityAudit(snap, r, false);
      store.compareAndSwap(store.load()?.version ?? 0, snap);
      return clone(store.load()!);
    },

    /** 主动提交一个通道的回答（供宿主回调或测试直接调用） */
    submitVote: submitVoteImpl,

    /** 轮询所有已呈现通道是否有新回答并提交（poll 不会重复处理同一 rawReceiptRef） */
    async pollOnce(channels: HumanSignChannel[]): Promise<SignStateSnapshot | null> {
      const cur = store.load();
      if (!cur) return null;
      const seenReceipts = new Set(cur.votes.map((v) => v.rawReceiptRef));
      for (const ch of channels) {
        const ref = cur.channelRefs.find((r) => r.channelId === ch.channelId);
        if (!ref) continue;
        // 已确认收敛的通道不再重复拉取：避免把我们 converge 投递的桥镜像回执（actorRef 非真人）误读成一张无效新票
        if ((cur.status === "DECIDED_CONVERGING" || cur.status === "DECIDED_SYNCED") && cur.channelConverged[ch.channelId] === true) continue;
        try {
          const ans = await ch.pollAnswer(ref);
          if (ans && !seenReceipts.has(ans.rawReceiptRef)) {
            seenReceipts.add(ans.rawReceiptRef);
            submitVoteImpl({ channelId: ch.channelId, ...ans });
          }
        } catch {
          log(store.load()!, "POLL_ERROR", { channelId: ch.channelId });
        }
      }
      return store.load();
    },

    /** 执行异步收敛：把已落首签的 choice 同步到所有尚未收敛的通道，完成后标记 DECIDED_SYNCED */
    async convergePending(channels: HumanSignChannel[]): Promise<SignStateSnapshot | null> {
      const cur = store.load();
      if (!cur || cur.status !== "DECIDED_CONVERGING" || !cur.finalChoice) return cur;
      const snap = clone(cur);
      await convergeAllChannels(snap, channels, cur.finalChoice, `ASEF 双通道同步：最终有效签署为 ${cur.finalChoice}（其余端请以此为准）`);
      return mutate((d) => {
        // 收敛期间若发生过冲突（状态变 CONFLICT_REVIEW），不得覆盖冲突态！
        if (d.status !== "DECIDED_CONVERGING") return;
        for (const [cid, ok] of Object.entries(snap.channelConverged)) {
          if (ok) d.channelConverged[cid] = true;
          else log(d, "CONVERGE_NOT_CONFIRMED_DURING_SYNC", { channelId: cid });
        }
        d.channelConverged[d.votes.find((v) => v.classification === "COMMITTED_FIRST")!.channelId] = true;
        const allOk = d.channelRefs.every((r) => d.channelConverged[r.channelId] === true);
        if (allOk) {
          d.status = "DECIDED_SYNCED";
          log(d, "CONVERGENCE_COMPLETE", { choice: d.finalChoice });
        } else {
          log(d, "CONVERGENCE_PENDING_RETRY", { pending: d.channelRefs.filter((r) => !d.channelConverged[r.channelId]).map((r) => r.channelId) });
        }
      });
    },

    /** 冲突检测后的善后：作废各端过期待办（防第三票误点），并向所有活动通道弹出「冲突仲裁待办」 */
    async escalateConflictArbitration(input: {
      kind?: string; title: string;
      options?: string[];
      canArbitrateNote?: string;
    }, channels: HumanSignChannel[]): Promise<SignStateSnapshot | null> {
      const cur = store.load();
      if (!cur || cur.status !== "CONFLICT_REVIEW") return cur;
      const canonicalOptions = validateCanonicalOptions(input.options ?? cur.options);
      const openConflicts = cur.conflicts.filter((c) => c.status === "OPEN");
      const body = [
        "【异常处置】检测到双端/多通道在同步时间差内签署了不同选项，系统已自动冻结执行（Fail-Safe，不采用任何一方旧票自动放行）。",
        ...openConflicts.map((c) => `冲突 ${c.conflictId}：${c.reason}`),
        "请在下方作出【冲突仲裁签署】（两票原始凭证均已永久留痕）。",
      ].join("\n");
      // 先尝试作废旧卡片
      for (const ch of channels) {
        const ref = cur.channelRefs.find((r) => r.channelId === ch.channelId);
        if (ref && ch.invalidate) {
          try { await ch.invalidate(ref, "双端签署发生冲突，旧卡片作废，请以新弹出的冲突仲裁待办为准"); } catch { /* best effort */ }
        }
      }
      const req: ChannelPresentRequest = {
        decisionId: `${cur.decisionId}-ARBITRATE`,
        kind: input.kind ?? "CONFLICT_ARBITRATION",
        title: input.title || `【冲突仲裁】${cur.decisionId}`,
        body,
        options: canonicalOptions,
        bindingDigest: cur.bindingDigest,
        expiresAtUtc: new Date(nowMs() + cur.timeoutMs).toISOString(),
      };
      const r = await presentWithParity(req, channels);
      return mutate((d) => {
        d.channelRefs = r.refs;
        d.channelConverged = {};
        log(d, "CONFLICT_ESCALATED_TO_ARBITRATION", { openConflicts: openConflicts.map((c) => c.conflictId), failedChannels: r.failed });
        logParityAudit(d, r, true);
      });
    },

    /** 读回当前所有有效呈现通道的选项一致性核验结果 */
    assertOptionParity(): { ok: boolean; mismatches: Array<{ channelId: string; expected: string[]; presented?: string[] }>; unverified: string[] } {
      const s = store.load();
      if (!s) return { ok: false, mismatches: [{ channelId: "(none)", expected: [] }], unverified: [] };
      const mismatches: Array<{ channelId: string; expected: string[]; presented?: string[] }> = [];
      const unverified: string[] = [];
      for (const ref of s.channelRefs) {
        if (ref.presentedOptions === undefined) unverified.push(ref.channelId);
        else if (!sameOrderedOptions(s.options, ref.presentedOptions)) mismatches.push({ channelId: ref.channelId, expected: [...s.options], presented: [...ref.presentedOptions] });
      }
      return { ok: mismatches.length === 0 && (!strictOptionParity || unverified.length === 0), mismatches, unverified };
    },

    /** 冲突仲裁签署（仅 canArbitrate 角色可调用；解除冻结并收敛到全部通道） */
    arbitrate(input: { choice: string; actorRef: string; reason: string }): { ok: boolean; code?: string; state?: SignStateSnapshot } {
      const cur = store.load();
      if (!cur || cur.status !== "CONFLICT_REVIEW") return { ok: false, code: "NOT_IN_CONFLICT_REVIEW" };
      if (!authorizer.canArbitrate(input.actorRef, cur.kind)) return { ok: false, code: "NOT_AUTHORIZED_TO_ARBITRATE" };
      if (!cur.options.includes(input.choice)) return { ok: false, code: "INVALID_CHOICE" };

      const updated = mutate((s) => {
        const vote = pushVote(s, {
          channelId: "conflict-arbitration", channelRole: "control-harness", choice: input.choice,
          actorRef: input.actorRef, answeredAtUtc: nowUtc(), rawReceiptRef: `arb-${randomUUID().slice(0, 8)}`, quote: input.reason,
          classification: "COMMITTED_FIRST",
        });
        for (const c of s.conflicts) if (c.status === "OPEN") { c.status = "ARBITRATED"; c.arbitrationVoteId = vote.voteId; }
        s.arbitrationHistory.push({ arbitrationVoteId: vote.voteId, choice: input.choice, arbitratorRef: input.actorRef, atUtc: nowUtc(), supersedesConflictId: input.reason });
        s.finalChoice = input.choice;
        s.status = "DECIDED_CONVERGING";
        s.executionHold = false; // 经合法仲裁后解除 hold，进入收敛
        log(s, "CONFLICT_ARBITRATED", { choice: input.choice, by: input.actorRef });
      });
      return { ok: true, state: updated ?? undefined };
    },

    get(): SignStateSnapshot | null {
      const s = store.load();
      if (!s) return null;
      if ((s.status === "PENDING" || s.status === "PARTIAL_PRESENTATION") && nowMs() > s.expiresAtMs) {
        return mutate((d) => { d.status = "EXPIRED"; d.executionHold = true; log(d, "DECISION_EXPIRED_TICK", {}); });
      }
      return s;
    },
  };
}
