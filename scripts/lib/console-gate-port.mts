// 把网关持久控制台的 GateEnginePort 接到框架真签署引擎 createMultiChannelSigner（strictOptionParity=true，72h 超时，选项 approve/reject）。
// 每个决策独立目录 + createFileStateStore(engine-state.json)：控制台进程重启后原样读回签署状态。
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createMultiChannelSigner, createFileStateStore, type HumanSignChannel } from "../../packages/policy/src/signing/index";
import type { GateEnginePort, GateView } from "../../packages/gateway/src/console/persistent-server.ts";

interface IndexEntry { decisionId: string; kind: string; title: string; suspended?: boolean; revisionNotes?: string }

export function createConsoleSignerGatePort(opts: {
  rootDir: string;
  allowedSignerActors?: string[];
  timeoutMs?: number;
  extraChannels?: HumanSignChannel[];
}): GateEnginePort {
  mkdirSync(opts.rootDir, { recursive: true });
  const indexFile = join(opts.rootDir, "gates-index.json");
  const signers = opts.allowedSignerActors ?? ["user:operator"];

  function readIndex(): Record<string, IndexEntry> {
    return existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) as Record<string, IndexEntry> : {};
  }
  function writeIndex(idx: Record<string, IndexEntry>): void {
    const tmp = `${indexFile}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(idx, null, 2), "utf8");
    renameSync(tmp, indexFile);
  }
  function decisionDir(decisionId: string): string {
    return join(opts.rootDir, decisionId.replace(/[^A-Za-z0-9_-]/g, "_"));
  }
  function channelsFor(decisionId: string): HumanSignChannel[] {
    const ch: HumanSignChannel = {
      channelId: "console-host", adapterKey: "console-host", role: "control-harness",
      present: async (req: Parameters<HumanSignChannel["present"]>[0]) => ({ channelId: "console-host", role: "control-harness", externalRef: "console-" + req.decisionId, presentedAtUtc: new Date().toISOString(), presentedOptions: req.options }),
      pollAnswer: async () => null,
      converge: async () => ({ ok: true }),
    } as unknown as HumanSignChannel;
    return [ch, ...(opts.extraChannels ?? [])];
  }
  function coordFor(decisionId: string) {
    return createMultiChannelSigner({
      store: createFileStateStore(join(decisionDir(decisionId), "engine-state.json")),
      authorizer: { canSign: (a) => signers.includes(a), canArbitrate: (a) => signers.includes(a) },
      strictOptionParity: true,
    });
  }
  function toView(decisionId: string): GateView {
    const idx = readIndex();
    const entry = idx[decisionId] ?? { decisionId, kind: "H1", title: decisionId };
    const s = coordFor(decisionId).get();
    const suspended = Boolean(entry.suspended) && !entry.revisionNotes;
    return {
      decisionId,
      kind: entry.kind,
      title: entry.title,
      status: suspended ? "SUSPENDED_AWAITING_REVISION_NOTES" : (s?.status ?? "PENDING"),
      finalChoice: s?.finalChoice ?? null,
      executionHold: suspended ? true : (s?.executionHold ?? true),
      options: s?.options ?? ["approve", "reject"],
      executionAllowed: !suspended && Boolean(s && s.finalChoice === "approve" && s.executionHold === false),
      ...(entry.revisionNotes ? { revisionNotes: entry.revisionNotes } : {}),
    };
  }

  return {
    async open(input) {
      const dir = decisionDir(input.decisionId);
      mkdirSync(dir, { recursive: true });
      const coord = coordFor(input.decisionId);
      await coord.open({
        decisionId: input.decisionId, kind: input.kind, title: input.title, body: input.body,
        options: ["approve", "reject"], bindingDigest: input.bindingDigest,
        timeoutMs: opts.timeoutMs ?? 72 * 60 * 60 * 1000,
      }, channelsFor(input.decisionId));
      const idx = readIndex();
      idx[input.decisionId] = { decisionId: input.decisionId, kind: input.kind, title: input.title };
      writeIndex(idx);
      return toView(input.decisionId);
    },

    async vote(input) {
      const coord = coordFor(input.decisionId);
      coord.submitVote({
        channelId: "console-host", choice: input.choice, actorRef: input.actorRef,
        answeredAtUtc: new Date().toISOString(), rawReceiptRef: "console-" + randomUUID(), quote: input.quote ?? input.choice,
      });
      if (coord.get()?.status === "DECIDED_CONVERGING") {
        await coord.convergePending(channelsFor(input.decisionId));
      }
      return toView(input.decisionId);
    },

    suspend(decisionId) {
      const idx = readIndex();
      if (idx[decisionId]) { idx[decisionId].suspended = true; writeIndex(idx); }
      writeFileSync(join(decisionDir(decisionId), "suspension-record.json"), JSON.stringify({
        status: "SUSPENDED_AWAITING_REVISION_NOTES", decisionId, executionAllowed: false, suspendedAtUtc: new Date().toISOString(),
        resumeCondition: "用户提供具体修改项后交设计 Agent 修订 Spec-Package 并重新发起 approve/reject 决定",
      }, null, 2), "utf8");
      return toView(decisionId);
    },

    recordRevisionNotes(input) {
      if (!input.notes.trim()) throw new Error("revision notes must be non-blank");
      const idx = readIndex();
      const e = idx[input.decisionId];
      if (e) { e.revisionNotes = input.notes; writeIndex(idx); }
      writeFileSync(join(decisionDir(input.decisionId), "revision-notes.json"), JSON.stringify({
        status: "REVISION_NOTES_RECEIVED", decisionId: input.decisionId, notes: input.notes,
        recordedAtUtc: new Date().toISOString(), nextAction: "DESIGN_AGENT_REVISE_SPEC_AND_REOPEN",
      }, null, 2), "utf8");
      return toView(input.decisionId);
    },

    get(decisionId) {
      return existsSync(decisionDir(decisionId)) ? toView(decisionId) : null;
    },

    list() {
      return Object.keys(readIndex()).map(toView);
    },
  };
}
