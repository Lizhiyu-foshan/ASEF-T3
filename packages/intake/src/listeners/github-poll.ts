import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { buildListenerEnvelope } from "./envelope";
import type { CursorStore } from "./store";
import type { ListenerPollResult } from "./t3chat";

export interface GitHubIssueItem {
  number: number;
  title: string;
  body: string | null;
  state: string;
}

export interface GitHubPollerOptions {
  projectId: string;
  repo: string;
  limit?: number;
  sourceInstanceId?: string;
  fetchIssues?: (repo: string, limit: number) => GitHubIssueItem[];
  nowUtc?: () => string;
  store: CursorStore;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sha256(value: string): string {
  return "sha256:" + createHash("sha256").update(value, "utf8").digest("hex");
}

function fetchWithGh(repo: string, limit: number): GitHubIssueItem[] {
  const result = spawnSync("gh", [
    "issue", "list", "-R", repo,
    "--json", "number,title,body,state",
    "--limit", String(limit),
  ], { encoding: "utf8", timeout: 15000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `gh exited with status ${result.status}`);
  const parsed: unknown = JSON.parse(result.stdout);
  if (!Array.isArray(parsed)) throw new TypeError("gh issue list returned an unexpected payload");
  return parsed.map((value) => {
    if (!isObject(value) || typeof value.number !== "number" || typeof value.title !== "string"
      || (typeof value.body !== "string" && value.body !== null) || typeof value.state !== "string") {
      throw new TypeError("gh issue list returned an invalid issue");
    }
    return { number: value.number, title: value.title, body: value.body, state: value.state };
  });
}

export function createGitHubPoller(options: GitHubPollerOptions): { poll(): ListenerPollResult } {
  const sourceInstance = options.sourceInstanceId ?? "github:" + options.repo;
  const fetchIssues = options.fetchIssues ?? fetchWithGh;
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());

  function poll(): ListenerPollResult {
    let issues: GitHubIssueItem[];
    try {
      issues = fetchIssues(options.repo, options.limit ?? 50);
    } catch {
      return { emitted: [], stats: { offline: true, unchanged: 0, emittedCount: 0 } };
    }

    const emitted: Array<Record<string, any>> = [];
    let unchanged = 0;
    for (const issue of issues) {
      const objectId = "issue-" + issue.number;
      const fingerprint = JSON.stringify({
        number: issue.number,
        title: issue.title,
        body: issue.body ?? null,
        state: issue.state,
      });
      const contentHash = sha256(fingerprint);
      const storeKey = `github:obj:${sourceInstance}:${objectId}`;
      const stored = options.store.get(storeKey);
      const previous = isObject(stored) ? stored : undefined;
      if (previous?.contentHash === contentHash) {
        unchanged += 1;
        continue;
      }

      const oldRevision = typeof previous?.revNum === "number" && Number.isFinite(previous.revNum)
        ? previous.revNum
        : 0;
      const revNum = oldRevision + 1;
      const receivedAt = nowUtc();
      options.store.set(storeKey, {
        source: "IM",
        contentHash,
        revNum,
        receivedAt,
        occurredAt: receivedAt,
      });
      const text = issue.title + "\n\n" + (issue.body ?? "") + "\n[state=" + issue.state + "]";
      emitted.push(buildListenerEnvelope({
        projectId: options.projectId,
        sourceInstance,
        source: "IM",
        sourceObjectId: objectId,
        sourceRevision: String(revNum),
        operation: "UPSERT",
        occurredAt: receivedAt,
        receivedAt,
        actorRef: "github:issue",
        text,
        locator: `github:${options.repo}#${issue.number}`,
        links: [`github:${options.repo}#${issue.number}`],
      }));
    }

    return { emitted, stats: { offline: false, unchanged, emittedCount: emitted.length } };
  }

  return { poll };
}
