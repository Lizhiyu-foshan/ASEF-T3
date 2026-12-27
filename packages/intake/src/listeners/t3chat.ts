import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { buildListenerEnvelope } from "./envelope";
import type { CursorStore } from "./store";

export interface T3ChatListenerOptions {
  projectId: string;
  projectRef?: string;
  threadIds?: string[];
  sourceInstanceId?: string;
  triggerKeyword?: string;
  launcherPath?: string;
  listThreads?: (projectRef: string) => Array<{ threadId: string }>;
  showThread?: (threadId: string) => {
    messages?: Array<{ role?: string; text?: string; runId?: string }>;
    error?: unknown;
  };
  nowUtc?: () => string;
  store: CursorStore;
  isRevoked?: () => boolean;
}

export interface ListenerPollResult {
  emitted: Array<Record<string, any>>;
  stats: Record<string, number | string[] | boolean>;
}

const defaultLauncher = "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function runT3(launcher: string, args: string[]): unknown {
  const result = spawnSync(process.execPath, [launcher, ...args], {
    encoding: "utf8",
    timeout: 15000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `t3 exited with status ${result.status}`);
  return JSON.parse(result.stdout) as unknown;
}

function defaultListThreads(launcher: string, projectRef: string): Array<{ threadId: string }> {
  const parsed = runT3(launcher, ["thread", "list", "--project", projectRef, "--json"]);
  if (!Array.isArray(parsed)) throw new TypeError("t3 thread list returned an unexpected payload");
  return parsed.map((item) => {
    if (!isObject(item) || typeof item.threadId !== "string") {
      throw new TypeError("t3 thread list returned an invalid thread");
    }
    return { threadId: item.threadId };
  });
}

export function createT3ChatListener(options: T3ChatListenerOptions): { poll(): ListenerPollResult } {
  const sourceInstance = options.sourceInstanceId ?? "t3chat";
  const launcher = options.launcherPath ?? defaultLauncher;
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());
  const listThreads = options.listThreads ?? ((projectRef: string) => defaultListThreads(launcher, projectRef));
  const showThread = options.showThread ?? ((threadId: string) => runT3(
    launcher,
    ["thread", "show", threadId, "--messages", "500", "--json"],
  ) as { messages?: Array<{ role?: string; text?: string; runId?: string }>; error?: unknown });
  const trigger = options.triggerKeyword?.toLowerCase() || undefined;

  function poll(): ListenerPollResult {
    if (options.isRevoked?.()) {
      return { emitted: [], stats: { offline: false, revoked: true, errors: [], skippedEcho: 0, skippedTrigger: 0, unchanged: 0, emittedCount: 0 } };
    }
    const emitted: Array<Record<string, any>> = [];
    const errors: string[] = [];
    let skippedEcho = 0;
    let skippedTrigger = 0;
    let unchanged = 0;

    const result = (): ListenerPollResult => ({
      emitted,
      stats: {
        offline: errors.length > 0,
        errors,
        skippedEcho,
        skippedTrigger,
        unchanged,
        emittedCount: emitted.length,
      },
    });

    let threadIds: string[];
    try {
      if (options.threadIds && options.threadIds.length > 0) {
        threadIds = [...options.threadIds];
      } else {
        threadIds = listThreads(options.projectRef ?? "").map((thread) => thread.threadId);
      }
    } catch (error) {
      errors.push(errorText(error));
      return result();
    }

    for (const threadId of threadIds) {
      let payload: unknown;
      try {
        payload = showThread(threadId);
      } catch (error) {
        errors.push(`${threadId}: ${errorText(error)}`);
        continue;
      }
      if (!isObject(payload)) {
        errors.push(`${threadId}: t3 thread show returned a non-object payload`);
        continue;
      }
      if (payload.error && !Array.isArray(payload.messages)) {
        errors.push(`${threadId}: ${errorText(payload.error)}`);
        continue;
      }

      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      let userOrdinal = 0;
      for (const value of messages) {
        const message = isObject(value) ? value : {};
        if (message.role !== "user") {
          skippedEcho += 1;
          continue;
        }

        const ordinal = userOrdinal;
        userOrdinal += 1;
        const text = typeof message.text === "string" ? message.text : "";
        if (text === "") continue;

        const runId = message.runId === undefined || message.runId === null ? "" : String(message.runId);
        const objectId = runId.length > 0
          ? `t3chat:${threadId}:run-${sha256Hex(runId).slice(0, 16)}`
          : `t3chat:${threadId}:ord-${ordinal}`;
        const contentHash = "sha256:" + sha256Hex(text);
        const storeKey = `t3chat:obj:${sourceInstance}:${objectId}`;
        const stored = options.store.get(storeKey);
        const previous = isObject(stored) ? stored : undefined;

        if (previous?.contentHash === contentHash) {
          unchanged += 1;
          continue;
        }

        if (trigger !== undefined && !text.toLowerCase().includes(trigger)) {
          skippedTrigger += 1;
          options.store.set(storeKey, { ...previous, contentHash, handled: false });
          continue;
        }

        const oldRevision = typeof previous?.revNum === "number" && Number.isFinite(previous.revNum)
          ? previous.revNum
          : 0;
        const revNum = oldRevision + 1;
        const receivedAt = nowUtc();
        options.store.set(storeKey, {
          ...previous,
          contentHash,
          revNum,
          receivedAt,
          occurredAt: receivedAt,
          handled: true,
        });
        emitted.push(buildListenerEnvelope({
          projectId: options.projectId,
          sourceInstance,
          source: "IM",
          sourceObjectId: objectId,
          sourceRevision: String(revNum),
          operation: "UPSERT",
          occurredAt: receivedAt,
          receivedAt,
          actorRef: "t3chat:user",
          text,
          links: [`t3thread:${threadId}`],
        }));
      }
    }

    return result();
  }

  return { poll };
}
