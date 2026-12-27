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
  labels?: Array<string | { name?: string }>;
  comments?: Array<unknown>;
  updatedAt?: string;
  url?: string;
}

export interface GitHubPullItem {
  number: number;
  title: string;
  body: string | null;
  state: string;
  headRefName?: string;
  headRefOid?: string;
  baseRefName?: string;
  statusCheckRollup?: unknown;
  labels?: Array<string | { name?: string }>;
  updatedAt?: string;
}

export interface GitHubPageQuery {
  state: "all";
  page: number;
  perPage: number;
  label?: string;
}

export interface GitHubPollerOptions {
  projectId: string;
  repo: string;
  limit?: number;
  sourceInstanceId?: string;
  fetchIssues?: (repo: string, limit: number) => GitHubIssueItem[];
  /** 真分页拉取接口：从 page=1 起循环直到返回短页或空页；任一页失败整轮按 offline 处理不动游标。 */
  fetchIssuesPage?: (repo: string, query: GitHubPageQuery) => GitHubIssueItem[];
  perPage?: number;
  maxPages?: number;
  nowUtc?: () => string;
  store: CursorStore;
  branch?: string;
  intakeLabel?: string;
  /** 仅当显式开启时才把 intakeLabel 作为过滤条件；默认只打路由标签，避免静默漏采未打标需求。 */
  filterByIntakeLabel?: boolean;
  fetchBranchHead?: (repo: string, branch: string) => string;
  includePulls?: boolean;
  fetchPulls?: (repo: string) => GitHubPullItem[];
  isRevoked?: () => boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sha256(value: string): string {
  return "sha256:" + createHash("sha256").update(value, "utf8").digest("hex");
}

export function buildGhIssueListArgs(
  repo: string,
  opts: { limit?: number; label?: string } = {},
): string[] {
  const args = [
    "issue", "list", "-R", repo,
    "--state", "all",
    "--json", "number,title,body,state,labels,comments,updatedAt,url",
    "--limit", String(opts.limit ?? 1000),
  ];
  if (opts.label) args.push("--label", opts.label);
  return args;
}

function normalizeLabels(labels: unknown): string[] {
  if (!Array.isArray(labels)) return [];
  return labels.map((l) => (typeof l === "string" ? l : isObject(l) && typeof l.name === "string" ? l.name : "")).filter(Boolean).sort();
}

function parseIssueValues(parsed: unknown): GitHubIssueItem[] {
  if (!Array.isArray(parsed)) throw new TypeError("gh issue list returned an unexpected payload");
  return parsed.map((value) => {
    if (!isObject(value) || typeof value.number !== "number" || typeof value.title !== "string"
      || (typeof value.body !== "string" && value.body !== null) || typeof value.state !== "string") {
      throw new TypeError("gh issue list returned an invalid issue");
    }
    const out: GitHubIssueItem = { number: value.number, title: value.title, body: value.body, state: value.state };
    if (Array.isArray(value.labels)) out.labels = normalizeLabels(value.labels);
    if (Array.isArray(value.comments)) {
      out.comments = value.comments.map((c) => isObject(c)
        ? { body: typeof c.body === "string" ? c.body : "", author: isObject(c.author) ? c.author.login : undefined, updatedAt: c.updatedAt, createdAt: c.createdAt }
        : c);
    }
    if (typeof value.updatedAt === "string") out.updatedAt = value.updatedAt;
    if (typeof value.url === "string") out.url = value.url;
    return out;
  });
}

function fetchWithGh(repo: string, limit: number, intakeLabel?: string, filterByLabel?: boolean): GitHubIssueItem[] {
  const label = filterByLabel ? intakeLabel : undefined;
  const result = spawnSync("gh", buildGhIssueListArgs(repo, { limit, ...(label ? { label } : {}) }), { encoding: "utf8", timeout: 30000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `gh exited with status ${result.status}`);
  return parseIssueValues(JSON.parse(result.stdout));
}

function defaultFetchPulls(repo: string, limit: number): GitHubPullItem[] {
  const r = spawnSync("gh", ["pr", "list", "-R", repo, "--state", "all", "--limit", String(limit),
    "--json", "number,title,body,state,headRefName,headRefOid,baseRefName,statusCheckRollup,labels,updatedAt"], { encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(r.stderr.trim() || `gh pr list exited ${r.status}`);
  const parsed: unknown = JSON.parse(r.stdout || "[]");
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(isObject).map((v) => ({
    number: Number(v.number), title: String(v.title ?? ""), body: typeof v.body === "string" ? v.body : null,
    state: String(v.state ?? ""), headRefName: String(v.headRefName ?? ""), headRefOid: String(v.headRefOid ?? ""),
    baseRefName: String(v.baseRefName ?? ""), statusCheckRollup: v.statusCheckRollup ?? null,
    labels: normalizeLabels(v.labels), updatedAt: String(v.updatedAt ?? ""),
  }));
}

export function createGitHubPoller(options: GitHubPollerOptions): { poll(): ListenerPollResult } {
  const sourceInstance = options.sourceInstanceId ?? "github:" + options.repo;
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());
  const indexKey = `github:index:${sourceInstance}`;
  const pullIndexKey = `github:pr-index:${sourceInstance}`;

  function readIndex(key: string): string[] {
    const v = options.store.get(key);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  }

  function fetchAllPages(): GitHubIssueItem[] {
    if (options.fetchIssuesPage) {
      const perPage = options.perPage ?? 100;
      const maxPages = options.maxPages ?? 100;
      const all: GitHubIssueItem[] = [];
      for (let page = 1; page <= maxPages; page++) {
        const q: GitHubPageQuery = {
          state: "all", page, perPage,
          ...(options.intakeLabel ? { label: options.intakeLabel } : {}),
        };
        const part = options.fetchIssuesPage(options.repo, q);
        all.push(...part);
        if (part.length < perPage) return all;
      }
      return all;
    }
    const fetchIssues = options.fetchIssues
      ?? ((repo: string, limit: number) => fetchWithGh(repo, limit, options.intakeLabel, options.filterByIntakeLabel));
    return fetchIssues(options.repo, options.limit ?? 1000);
  }

  function envelopeForIssue(issue: GitHubIssueItem, revNum: number, receivedAt: string, stateLabel: string, eventKind: string, objectId: string) {
    const labels = normalizeLabels(issue.labels);
    const text = `${issue.title}\n\n${issue.body ?? ""}\n[state=${stateLabel}]\n[event=${eventKind}]`;
    const links = [
      issue.url ?? `github:${options.repo}#${issue.number}`,
      ...(options.intakeLabel ? [`intake-label:${options.intakeLabel}`] : []),
    ];
    const message = JSON.stringify({
      github_state: stateLabel,
      event_kind: eventKind,
      labels,
      ...(options.intakeLabel ? { intake_label: options.intakeLabel } : {}),
      ...(options.branch ? { branch: options.branch } : {}),
    });
    const env = buildListenerEnvelope({
      projectId: options.projectId, sourceInstance, source: "IM", sourceObjectId: objectId,
      sourceRevision: String(revNum), operation: "UPSERT", occurredAt: receivedAt, receivedAt,
      actorRef: "github:issue", text, locator: issue.url ?? `github:${options.repo}#${issue.number}`, links,
    });
    // message 为 v2 schema 允许字段，附路由与生命周期元数据（不引入 schema 外字段）
    env.message = message;
    return env;
  }

  function poll(): ListenerPollResult {
    if (options.isRevoked?.()) {
      return { emitted: [], stats: { offline: false, revoked: true, unchanged: 0, emittedCount: 0 } };
    }

    let issues: GitHubIssueItem[];
    let pulls: GitHubPullItem[] = [];
    let branchHead: string | null = null;
    try {
      issues = fetchAllPages();
      if (options.includePulls) pulls = (options.fetchPulls ?? ((r: string) => defaultFetchPulls(r, options.limit ?? 1000)))(options.repo);
      if (options.branch) {
        branchHead = options.fetchBranchHead
          ? options.fetchBranchHead(options.repo, options.branch)
          : (() => {
              const r = spawnSync("gh", ["api", `repos/${options.repo}/branches/${options.branch}`, "--jq", ".commit.sha"], { encoding: "utf8", timeout: 15000 });
              if (r.status !== 0) throw new Error(r.stderr || "gh branch head fetch failed");
              return r.stdout.trim();
            })();
      }
    } catch {
      return { emitted: [], stats: { offline: true, unchanged: 0, emittedCount: 0 } };
    }

    const emitted: Array<Record<string, any>> = [];
    let unchanged = 0;
    const seenObjectIds = new Set<string>();
    const index = new Set(readIndex(indexKey));

    for (const issue of issues) {
      const objectId = "issue-" + issue.number;
      seenObjectIds.add(objectId);
      index.add(objectId);
      const storeKey = `github:obj:${sourceInstance}:${objectId}`;
      const stored = options.store.get(storeKey);
      const previous = isObject(stored) ? stored : undefined;
      const wasMissing = previous?.missing === true;

      const fingerprint = JSON.stringify({
        number: issue.number,
        title: issue.title,
        body: issue.body ?? null,
        state: issue.state.toUpperCase(),
        labels: normalizeLabels(issue.labels),
        comments: issue.comments ?? [],
        updatedAt: issue.updatedAt ?? "",
        missing: false,
      });
      const contentHash = sha256(fingerprint);
      if (!wasMissing && previous?.contentHash === contentHash) {
        unchanged += 1;
        continue;
      }

      const oldRevision = typeof previous?.revNum === "number" && Number.isFinite(previous.revNum) ? previous.revNum : 0;
      const revNum = oldRevision + 1;
      const receivedAt = nowUtc();
      const stateUpper = issue.state.toUpperCase();
      const eventKind = wasMissing ? (stateUpper === "OPEN" ? "REOPENED" : "STATE_CHANGE") : "UPSERT";
      options.store.set(storeKey, {
        source: "IM", contentHash, revNum, receivedAt, occurredAt: receivedAt, missing: false, state: stateUpper, title: issue.title,
      });
      emitted.push(envelopeForIssue(issue, revNum, receivedAt, stateUpper, eventKind, objectId));
    }

    // 开放快照中消失的既有 OPEN 对象：判定为关闭事件（仅发一次，直到重现或状态再变）
    let closedByAbsence = 0;
    for (const objectId of [...index].sort()) {
      if (seenObjectIds.has(objectId)) continue;
      const storeKey = `github:obj:${sourceInstance}:${objectId}`;
      const stored = options.store.get(storeKey);
      if (!isObject(stored) || stored.missing === true) continue;
      const numStr = objectId.replace(/^issue-/, "");
      const oldRevision = typeof stored.revNum === "number" && Number.isFinite(stored.revNum) ? stored.revNum : 0;
      const revNum = oldRevision + 1;
      const receivedAt = nowUtc();
      const prevTitle = String((stored as { title?: string }).title ?? `Issue ${numStr}`);
      const pseudoIssue: GitHubIssueItem = { number: Number(numStr), title: prevTitle, body: null, state: "CLOSED" };
      const fingerprint = JSON.stringify({ absent: true, state: "CLOSED", labels: [], comments: [], updatedAt: "" });
      options.store.set(storeKey, { ...stored, contentHash: sha256(fingerprint), revNum, receivedAt, occurredAt: receivedAt, missing: true, state: "CLOSED" });
      emitted.push(envelopeForIssue(pseudoIssue, revNum, receivedAt, "CLOSED", "CLOSED_BY_ABSENCE", objectId));
      closedByAbsence += 1;
    }

    options.store.set(indexKey, [...index].sort());

    // branch HEAD 基线变化
    if (options.branch && branchHead) {
      const branchObjId = `branch:${options.branch}`;
      const bKey = `github:branch:${sourceInstance}:${options.branch}`;
      const bPrev = options.store.get(bKey);
      const oldSha = isObject(bPrev) && typeof bPrev.headSha === "string" ? bPrev.headSha : null;
      if (oldSha !== branchHead) {
        const oldRev = isObject(bPrev) && typeof bPrev.revNum === "number" ? bPrev.revNum : 0;
        const revNum = oldRev + 1;
        const receivedAt = nowUtc();
        options.store.set(bKey, { headSha: branchHead, revNum, updatedAt: receivedAt });
        emitted.push(buildListenerEnvelope({
          projectId: options.projectId, sourceInstance, source: "IM", sourceObjectId: branchObjId,
          sourceRevision: String(revNum), operation: "UPSERT", occurredAt: receivedAt, receivedAt,
          actorRef: "github:branch", text: `Branch ${options.branch} HEAD changed ${oldSha ?? "none"} -> ${branchHead}`,
          locator: `github:${options.repo}#branch=${options.branch}`,
          links: [`github-branch:${options.repo}:${options.branch}`, ...(options.intakeLabel ? [`intake-label:${options.intakeLabel}`] : [])],
        }));
      }
    }

    // PR 生命周期（新提交 headRefOid、目标分支基线 baseRefName、检查状态 statusCheckRollup、state）
    if (options.includePulls) {
      const prIndex = new Set(readIndex(pullIndexKey));
      for (const pr of pulls) {
        const objectId = `pr-${pr.number}`;
        prIndex.add(objectId);
        const fp = JSON.stringify({ t: pr.title, b: pr.body ?? "", s: pr.state, h: pr.headRefOid ?? "", bref: pr.baseRefName ?? "", checks: pr.statusCheckRollup ?? null, labels: normalizeLabels(pr.labels), u: pr.updatedAt ?? "" });
        const hash = sha256(fp);
        const key = `github:pr:${sourceInstance}:${objectId}`;
        const prev = options.store.get(key);
        if (isObject(prev) && prev.contentHash === hash) continue;
        const revNum = (isObject(prev) && typeof prev.revNum === "number" ? prev.revNum : 0) + 1;
        const receivedAt = nowUtc();
        options.store.set(key, { contentHash: hash, revNum, updatedAt: receivedAt });
        const msg = JSON.stringify({ kind: "pull_request", head_ref: pr.headRefName, head_sha: pr.headRefOid, base_branch: pr.baseRefName, ...(options.intakeLabel ? { intake_label: options.intakeLabel } : {}) });
        const env = buildListenerEnvelope({
          projectId: options.projectId, sourceInstance, source: "IM", sourceObjectId: objectId,
          sourceRevision: String(revNum), operation: "UPSERT", occurredAt: receivedAt, receivedAt,
          actorRef: "github:pull", text: `${pr.title}\n\n${pr.body ?? ""}\n[state=${pr.state}][head=${pr.headRefOid}][base=${pr.baseRefName}]`,
          locator: `github:${options.repo}#pr=${pr.number}`, links: [`github:${options.repo}#pr=${pr.number}`],
        });
        env.message = msg;
        emitted.push(env);
      }
      options.store.set(pullIndexKey, [...prIndex].sort());
    }

    return { emitted, stats: { offline: false, unchanged, closedByAbsence, emittedCount: emitted.length } };
  }

  return { poll };
}
