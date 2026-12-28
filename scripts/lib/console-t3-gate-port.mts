// 控制台三视图 ↔ T3 真实 ask 门桥（DEV-033 / R4+R6；严格对齐 DEV-032 三种分支）：
//   - approve：立即向 T3 signal { choice: "approve" }；
//   - reject 无意见：vote 只缓冲，suspend 向 T3 signal { choice: "reject" }（不带 reason）→ T3 挂起；
//   - reject 有意见：vote 缓冲、recordRevisionNotes 记录，由 onRevisionNotes 向 T3 signal { choice: "reject", reason: notes } → T3 回设计修订重审。
// 注意：persistent-server 在无意见 reject 时给 vote 传的 quote 是占位串 "reject without notes yet"，因此绝不在 vote 里把 quote 当 reason 投递！
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export interface T3BridgeGateView {
  decisionId: string;
  kind: string;
  title: string;
  status: string;
  finalChoice: string | null;
  executionHold: boolean;
  options: string[];
  executionAllowed?: boolean;
  revisionNotes?: string;
  bindingDigest?: string;
  runId?: string;
  askName?: string;
  answeredBy?: string;
}

export interface T3ConsoleGatePortOptions {
  t3Exe: string;
  t3BaseDir: string;
  historyPath: string;
  t3NodeScript?: string; // 测试可传 node 脚本路径替代 t3.exe
  syncIntervalMs?: number;
}

interface PersistedCard { view: T3BridgeGateView; updatedAt: string }

function sha(s: string): string { return "sha256:" + createHash("sha256").update(s, "utf8").digest("hex"); }

export function createT3ConsoleGatePort(opts: T3ConsoleGatePortOptions) {
  const cards = new Map<string, PersistedCard>();
  const pendingReject = new Set<string>();
  if (existsSync(opts.historyPath)) {
    try {
      const arr = JSON.parse(readFileSync(opts.historyPath, "utf8")) as PersistedCard[];
      for (const c of arr) cards.set(c.view.decisionId, c);
    } catch { /* 损坏则从 T3 questions 重建 */ }
  }

  const save = () => {
    mkdirSync(path.dirname(opts.historyPath), { recursive: true });
    const tmp = `${opts.historyPath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify([...cards.values()], null, 2), "utf8");
    renameSync(tmp, opts.historyPath);
  };

  const runCli = (args: string[], timeoutMs = 15000): { status: number | null; stdout: string; stderr: string } => {
    const full = [...args, "--base-dir", opts.t3BaseDir];
    const env = { ...process.env, T3CODE_HOME: opts.t3BaseDir, T3CODE_WORKFLOWS: path.join(opts.t3BaseDir, "workflows") };
    const r = opts.t3NodeScript
      ? spawnSync(process.execPath, [opts.t3NodeScript, ...full], { env, encoding: "utf8", timeout: timeoutMs, windowsHide: true })
      : spawnSync(opts.t3Exe, full, { env, encoding: "utf8", timeout: timeoutMs, windowsHide: true });
    return { status: r.status, stdout: r.stdout || "", stderr: (r.stderr || "") + (r.error ? String(r.error) : "") };
  };

  const deliver = (runId: string, askName: string, decisionId: string, signal: Record<string, string>): { ok: boolean; stdout: string } => {
    const idem = `console-${sha(decisionId + JSON.stringify(signal)).slice(7, 35)}`;
    const r = runCli(["workflow", "signal", JSON.stringify(signal), "--run", runId, "--wait", askName, "--id", idem]);
    const ok = r.status === 0 && /Delivered\.|Already delivered\./.test(r.stdout);
    return { ok, stdout: r.stdout.trim() || r.stderr.trim().slice(0, 200) };
  };

  const findOpenT3Questions = (): Array<{ runId: string; name: string; request: Record<string, unknown> }> => {
    const r = runCli(["workflow", "questions", "--json"]);
    if (r.status !== 0) return [];
    try { return JSON.parse(r.stdout || "[]"); } catch { return []; }
  };

  const syncFromT3 = (): { syncedOpen: number } => {
    const qs = findOpenT3Questions();
    const now = new Date().toISOString();
    let count = 0;
    for (const q of qs) {
      const req = (q.request ?? {}) as Record<string, unknown>;
      const askName = String(q.name ?? "");
      const runId = String(q.runId ?? "");
      const gate = (req.data as Record<string, unknown> | undefined)?.gate
        ? String((req.data as Record<string, unknown>).gate)
        : askName.startsWith("h1_") ? "H1" : askName.startsWith("h2_") ? "H2" : askName.startsWith("h3_") ? "H3" : askName.startsWith("clarify_") ? "CLARIFY" : "OTHER";
      if (gate === "CLARIFY" || !["H1", "H2", "H3"].includes(gate)) continue; // 澄清单带自定义选项，由 T3 原生问题面板/桥接作答
      const choiceList = Array.isArray(req.choices) ? (req.choices as unknown[]).map(String) : [];
      if (!choiceList.includes("approve") || !choiceList.includes("reject")) continue;

      const decisionId = `T3Q-${runId.slice(0, 10)}-${askName}`;
      const prev = cards.get(decisionId)?.view;
      const binding = (req.data as Record<string, unknown> | undefined) ?? {};
      const bdCandidate = String(binding.packageHash ?? binding.contractHash ?? binding.candidateSha ?? "");
      const bindingDigest = /^sha256:[0-9a-f]{64}$/.test(bdCandidate) ? bdCandidate : sha(`${decisionId}|${String(req.title ?? "")}`);
      const view: T3BridgeGateView = {
        decisionId, kind: gate,
        title: String(req.title ?? askName),
        status: prev && prev.status !== "PENDING" ? prev.status : "PENDING",
        finalChoice: prev?.finalChoice ?? null,
        executionHold: false,
        options: ["approve", "reject"],
        ...(prev?.executionAllowed !== undefined ? { executionAllowed: prev.executionAllowed } : {}),
        ...(prev?.revisionNotes ? { revisionNotes: prev.revisionNotes } : {}),
        bindingDigest, runId, askName,
      };
      cards.set(decisionId, { view, updatedAt: now });
      count++;
    }
    if (count > 0 || qs.length === 0) save();
    return { syncedOpen: count };
  };

  const getOrThrow = (id: string): T3BridgeGateView => {
    const c = cards.get(id);
    if (!c) throw Object.assign(new Error("GATE_NOT_FOUND"), { code: "GATE_NOT_FOUND" });
    return c.view;
  };

  const updateView = (id: string, patch: Partial<T3BridgeGateView>): T3BridgeGateView => {
    const prev = getOrThrow(id);
    const next = { ...prev, ...patch };
    cards.set(id, { view: next, updatedAt: new Date().toISOString() });
    save();
    return next;
  };

  const port = {
    async open(input: { decisionId: string; kind: string; title: string; body: string; bindingDigest: string }): Promise<T3BridgeGateView> {
      // T3 桥模式下，新门必须由 T3 工作流 ask 创建（控制台不凭空造 H1/H2/H3 决定替工作流批）
      throw Object.assign(new Error("T3_BRIDGE_GATES_OPEN_IN_WORKFLOW: 请在 T3 工作流内发起 ask 门，控制台仅镜像真实 T3 待决问题"), { code: "T3_BRIDGE_GATES_OPEN_IN_WORKFLOW" });
    },
    async vote(input: { decisionId: string; choice: string; actorRef: string; quote?: string }): Promise<T3BridgeGateView> {
      const cur = getOrThrow(input.decisionId);
      if (!input.actorRef || !input.actorRef.trim()) throw new Error("ACTOR_REF_REQUIRED");
      if (input.choice === "approve") {
        if (cur.runId && cur.askName) {
          const d = deliver(cur.runId, cur.askName, input.decisionId, { choice: "approve" });
          if (!d.ok) return updateView(input.decisionId, { status: "SIGNAL_FAILED_NOT_DECIDED", finalChoice: null });
        }
        return updateView(input.decisionId, { status: "DECIDED_SYNCED", finalChoice: "approve", executionAllowed: true, answeredBy: input.actorRef });
      }
      if (input.choice === "reject") {
        // 只缓冲，不在这里向 T3 发 reject（避免无意见时误带 reason）
        pendingReject.add(input.decisionId);
        return updateView(input.decisionId, { finalChoice: "reject" });
      }
      throw new Error("CHOICE_MUST_BE_APPROVE_OR_REJECT");
    },
    suspend(decisionId: string): T3BridgeGateView {
      const cur = getOrThrow(decisionId);
      pendingReject.delete(decisionId);
      if (cur.runId && cur.askName) {
        const d = deliver(cur.runId, cur.askName, decisionId, { choice: "reject" });
        if (!d.ok) return updateView(decisionId, { status: "SIGNAL_FAILED_NOT_SUSPENDED" });
      }
      return updateView(decisionId, { status: "SUSPENDED_AWAITING_REVISION_NOTES", finalChoice: "reject", executionAllowed: false, executionHold: true });
    },
    recordRevisionNotes(input: { decisionId: string; notes: string }): T3BridgeGateView {
      return updateView(input.decisionId, { revisionNotes: input.notes, status: "REVISION_NOTES_RECORDED" });
    },
    get(decisionId: string): T3BridgeGateView | null {
      return cards.get(decisionId)?.view ?? null;
    },
    list(): T3BridgeGateView[] {
      return [...cards.values()].map((c) => c.view).sort((a, b) => (a.decisionId < b.decisionId ? 1 : -1));
    },
  };

  const onRevisionNotes = async (input: { decisionId: string; kind: string; notes: string }) => {
    const cur = getOrThrow(input.decisionId);
    const notes = String(input.notes ?? "").trim();
    if (!notes) return { action: "NO_NOTES_LEFT_SUSPENDED" };
    pendingReject.delete(input.decisionId);
    if (cur.runId && cur.askName) {
      const d = deliver(cur.runId, cur.askName, input.decisionId, { choice: "reject", reason: notes });
      if (!d.ok) {
        updateView(input.decisionId, { status: "SIGNAL_FAILED_NOT_DELIVERED" });
        throw new Error("T3 signal failed: " + d.stdout);
      }
    }
    updateView(input.decisionId, { status: "REVISION_NOTES_RECEIVED", revisionNotes: notes, finalChoice: "reject" });
    return { action: "T3_SIGNAL_DELIVERED_WITH_NOTES_DESIGN_REVISING" };
  };

  let timer: NodeJS.Timeout | null = null;
  return {
    port,
    onRevisionNotes,
    syncFromT3,
    startPoller() {
      if (timer) return;
      syncFromT3();
      timer = setInterval(() => {
        try { syncFromT3(); } catch { /* 忽略瞬时同步异常，下一轮重试 */ }
      }, opts.syncIntervalMs ?? 1500);
      if (typeof timer.unref === "function") timer.unref();
    },
    stopPoller() { if (timer) { clearInterval(timer); timer = null; } },
  };
}
