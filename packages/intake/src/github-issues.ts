import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import type { SignalV2Envelope } from "./adapters";

export interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  state: string;
  updatedAt?: string;
}

export interface GitHubIssuesAdapter {
  fetch(limit?: number): SignalV2Envelope[];
}

function sha256(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

function idPart(value: string): string {
  return sha256(value).slice("sha256:".length, "sha256:".length + 24);
}

function isIssue(value: unknown): value is GitHubIssue {
  if (typeof value !== "object" || value === null) return false;
  const issue = value as Record<string, unknown>;
  return typeof issue.number === "number"
    && Number.isInteger(issue.number)
    && typeof issue.title === "string"
    && (typeof issue.body === "string" || issue.body === null)
    && typeof issue.state === "string"
    && (issue.updatedAt === undefined || typeof issue.updatedAt === "string");
}

/** Read real issues through the authenticated GitHub CLI; no network fallback or fixture data. */
export type GhRunner = (args: string[]) => string;
const defaultGhRunner: GhRunner = (args) => execFileSync("gh", args, { encoding: "utf8" });

export function createGitHubIssuesAdapter(
  repo: string,
  runGh: GhRunner = defaultGhRunner,
  nowUtc: () => string = () => new Date().toISOString(),
): GitHubIssuesAdapter {
  if (repo.trim().length === 0) throw new TypeError("repo must be a non-empty string");

  return {
    fetch(limit = 30): SignalV2Envelope[] {
      if (!Number.isInteger(limit) || limit <= 0) {
        throw new RangeError("limit must be a positive integer");
      }

      const output = runGh([
        "issue",
        "list",
        "-R",
        repo,
        "--json",
        "number,title,body,state,updatedAt",
        "--limit",
        String(limit),
      ]);
      const parsed: unknown = JSON.parse(output);
      if (!Array.isArray(parsed) || !parsed.every(isIssue)) {
        throw new TypeError("gh issue list returned an unexpected payload");
      }

      return parsed.map(issue => {
        const body = issue.body ?? "";
        const contentHash = sha256(body);
        const updatedAtMs = issue.updatedAt === undefined ? Number.NaN : Date.parse(issue.updatedAt);
        const hasValidUpdatedAt = !Number.isNaN(updatedAtMs);
        const atIso = hasValidUpdatedAt
          ? new Date(updatedAtMs).toISOString()
          : "1970-01-01T00:00:00.000Z";
        const sourceRevision = hasValidUpdatedAt
          ? String(updatedAtMs)
          : idPart(JSON.stringify({
            number: issue.number,
            title: issue.title,
            body: issue.body ?? null,
            state: issue.state,
          }));
        const identity = [repo, issue.number, sourceRevision, "UPSERT"].join("\0");
        const excerpt = body.length > 0 ? `${issue.title}\n\n${body}` : issue.title;

        return {
          schema_version: "asef.signal/v2",
          signal_id: `sig-github-${idPart(identity)}`,
          project_id: repo,
          source: "IM",
          source_instance: `github-issues:${repo}`,
          source_object_id: `issue-${issue.number}`,
          source_revision: sourceRevision,
          delivery_id: `github-issue-${idPart(identity)}`,
          operation: "UPSERT",
          occurred_at: atIso,
          received_at: atIso,
          actor_ref: `github:${repo}`,
          classification: "internal",
          content_hash: contentHash,
          locator: `github:${repo}#${issue.number}`,
          excerpt,
          message: JSON.stringify({ channel: "Issues", state: issue.state }),
          links: [`github:${repo}#${issue.number}`],
        };
      });
    },
  };
}
