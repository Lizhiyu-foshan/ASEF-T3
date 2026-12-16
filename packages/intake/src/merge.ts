export interface SourceRef {
  signalId: string;
  source: string;
  revision: string;
  contentHash: string;
  locator?: string;
}

export interface RequirementClause {
  clauseId: string;
  excerpt: string;
  status: "APPROVED" | "DRAFT";
  docRevision: string;
}

export interface DecisionClause {
  excerpt: string;
  draft: boolean;
  directive?: string;
  topicTag?: string;
}

export interface PrototypeObservation {
  system: string;
  observed?: string;
  urlSanitized?: string;
  referenceOnly: true;
  snapshotSha256?: string;
}

export interface ConflictEntry {
  topicTag: string;
  a: { source: string; directive: string };
  b: { source: string; directive: string };
}

export interface LogWindowSummary {
  fingerprint: string;
  count: number;
  windowStart: string;
  windowEnd: string;
}

export interface MergedProposal {
  linkRef: string;
  projectId: string;
  sourceRefs: SourceRef[];
  requirementClauses: RequirementClause[];
  draftClauses: RequirementClause[];
  decisionClauses: DecisionClause[];
  prototypeObservations: PrototypeObservation[];
  logWindows: LogWindowSummary[];
  bugRefs: Array<{ bugId: string; currentState: string }>;
  conflicts: ConflictEntry[];
  withdrawn: string[];
  h1Required: boolean;
}

interface Envelope {
  signal_id: string;
  project_id?: unknown;
  source: string;
  source_instance?: unknown;
  source_object_id?: unknown;
  source_revision: string;
  content_hash: string;
  links?: string[];
  locator?: string;
  excerpt?: string;
  topicTag?: string;
  directive?: string;
  document?: {
    clauseId?: string;
    excerpt?: string;
    status?: "APPROVED" | "DRAFT";
    locator?: string;
  };
  prototype?: {
    system: string;
    observed?: string;
    urlSanitized?: string;
    disposition?: "REFERENCE_ONLY" | "CANDIDATE";
    snapshotSha256?: string;
  };
  logWindow?: {
    fingerprint: string;
    count: number;
    windowStart: string;
    windowEnd: string;
  };
  bugRef?: {
    bugId: string;
    currentState: string;
  };
  withdrawn?: boolean;
  operation?: string;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveLinkRef(links: string[] | undefined): string {
  if (!links || links.length === 0) return "";
  const githubLink = links.find((link) => link.startsWith("github:"));
  return githubLink ?? links[0] ?? "";
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

interface GroupKey {
  linkRef: string;
  projectId: string;
  sourceInstance: string;
  sourceObjectId: string;
}

function compareGroupKeys(a: GroupKey, b: GroupKey): number {
  return (
    compareStrings(a.linkRef, b.linkRef) ||
    compareStrings(a.projectId, b.projectId) ||
    compareStrings(a.sourceInstance, b.sourceInstance) ||
    compareStrings(a.sourceObjectId, b.sourceObjectId)
  );
}

function uniqueSorted<T>(items: T[], compare: (a: T, b: T) => number): T[] {
  return [...items].sort(compare).filter((item, index, sorted) => index === 0 || compare(sorted[index - 1] as T, item) !== 0);
}

export function mergeSignals(signals: readonly (object | undefined)[]): MergedProposal[] {
  const groups = new Map<string, { key: GroupKey; signals: Envelope[] }>();
  const revokedKeys = new Set<string>();
  const objectKey = (s: Envelope): string => JSON.stringify([s.project_id, s.source_instance, s.source_object_id]);

  for (const raw of signals) {
    if (!raw) continue;
    const signal = raw as Envelope;
    if (signal.withdrawn || signal.operation === "DELETE") revokedKeys.add(objectKey(signal));
    const linkRef = resolveLinkRef(signal.links);
    const projectId = asString(signal.project_id);
    const sourceInstance = asString(signal.source_instance);
    const sourceObjectId = asString(signal.source_object_id);
    const key: GroupKey = linkRef !== ""
      ? { linkRef, projectId, sourceInstance: "", sourceObjectId: "" }
      : { linkRef, projectId, sourceInstance, sourceObjectId };
    const mapKey = JSON.stringify([key.linkRef, key.projectId, key.sourceInstance, key.sourceObjectId]);
    const group = groups.get(mapKey);
    if (group) {
      group.signals.push(signal);
    } else {
      groups.set(mapKey, { key, signals: [signal] });
    }
  }

  const proposals: MergedProposal[] = [];

  for (const { key, signals: history } of [...groups.values()].sort((a, b) => compareGroupKeys(a.key, b.key))) {
    const { linkRef, projectId } = key;
    // A revoked object keeps its references but contributes no active content.
    const revoked = history.filter(s => revokedKeys.has(objectKey(s)));
    const group = history.filter(s => !revokedKeys.has(objectKey(s)));

    const sourceRefs = uniqueSorted(
      history.map((s): SourceRef => ({
        signalId: s.signal_id,
        source: s.source,
        revision: s.source_revision,
        contentHash: s.content_hash,
        ...(s.locator !== undefined ? { locator: s.locator } : {}),
      })),
      (a, b) =>
        compareStrings(a.signalId, b.signalId) ||
        compareStrings(a.contentHash, b.contentHash) ||
        compareStrings(a.source, b.source) ||
        compareStrings(a.revision, b.revision) ||
        compareStrings(a.locator ?? "", b.locator ?? ""),
    );

    const requirementClauses = uniqueSorted(
      group
        .filter((s) => s.source === "REQUIREMENT_DOC" && s.document?.status === "APPROVED")
        .map((s): RequirementClause => ({
          clauseId: s.document?.clauseId ?? "",
          excerpt: s.document?.excerpt ?? "",
          status: "APPROVED",
          docRevision: s.source_revision,
        })),
      (a, b) => compareStrings(a.clauseId, b.clauseId) || compareStrings(a.excerpt, b.excerpt) || compareStrings(a.docRevision, b.docRevision),
    );

    const draftClauses = uniqueSorted(
      group
        .filter((s) => s.source === "REQUIREMENT_DOC" && s.document?.status === "DRAFT")
        .map((s): RequirementClause => ({
          clauseId: s.document?.clauseId ?? "",
          excerpt: s.document?.excerpt ?? "",
          status: "DRAFT",
          docRevision: s.source_revision,
        })),
      (a, b) => compareStrings(a.clauseId, b.clauseId) || compareStrings(a.excerpt, b.excerpt) || compareStrings(a.docRevision, b.docRevision),
    );

    const decisionClauses = uniqueSorted(
      group
        .filter((s) => s.source === "MINUTES")
        .map((s): DecisionClause => ({
          excerpt: s.excerpt ?? s.document?.excerpt ?? "",
          draft: s.document?.status !== "APPROVED",
          ...(s.directive !== undefined ? { directive: s.directive } : {}),
          ...(s.topicTag !== undefined ? { topicTag: s.topicTag } : {}),
        })),
      (a, b) =>
        compareStrings(a.excerpt, b.excerpt) ||
        Number(a.draft) - Number(b.draft) ||
        compareStrings(a.topicTag ?? "", b.topicTag ?? "") ||
        compareStrings(a.directive ?? "", b.directive ?? ""),
    );

    const prototypeObservations = uniqueSorted(
      group
        .filter((s) => s.source === "REFERENCE_PROTOTYPE" && s.prototype)
        .map((s): PrototypeObservation => ({
          system: s.prototype?.system ?? "",
          ...(s.prototype?.observed !== undefined ? { observed: s.prototype.observed } : {}),
          ...(s.prototype?.urlSanitized !== undefined ? { urlSanitized: s.prototype.urlSanitized } : {}),
          referenceOnly: true,
          ...(s.prototype?.snapshotSha256 !== undefined ? { snapshotSha256: s.prototype.snapshotSha256 } : {}),
        })),
      (a, b) =>
        compareStrings(a.system, b.system) ||
        compareStrings(a.observed ?? "", b.observed ?? "") ||
        compareStrings(a.urlSanitized ?? "", b.urlSanitized ?? "") ||
        compareStrings(a.snapshotSha256 ?? "", b.snapshotSha256 ?? ""),
    );

    const logWindows = uniqueSorted(
      group
        .filter((s) => s.source === "LOG" && s.logWindow)
        .map((s): LogWindowSummary => ({
          fingerprint: s.logWindow?.fingerprint ?? "",
          count: s.logWindow?.count ?? 0,
          windowStart: s.logWindow?.windowStart ?? "",
          windowEnd: s.logWindow?.windowEnd ?? "",
        })),
      (a, b) =>
        compareStrings(a.fingerprint, b.fingerprint) ||
        a.count - b.count ||
        compareStrings(a.windowStart, b.windowStart) ||
        compareStrings(a.windowEnd, b.windowEnd),
    );

    const bugRefs = uniqueSorted(
      group
        .filter((s) => s.source === "BUG" && s.bugRef)
        .map((s) => ({
          bugId: s.bugRef?.bugId ?? "",
          currentState: s.bugRef?.currentState ?? "",
        })),
      (a, b) => compareStrings(a.bugId, b.bugId) || compareStrings(a.currentState, b.currentState),
    );

    const withdrawn = uniqueSorted(
      revoked.map((s) => asString(s.source_object_id)),
      compareStrings,
    );

    const directivesByTopic = new Map<string, Map<string, string>>();
    for (const s of group) {
      const isApprovedRequirement = s.source === "REQUIREMENT_DOC" && s.document?.status === "APPROVED";
      const isApprovedDecision = s.source === "MINUTES" && s.document?.status === "APPROVED";
      if (!isApprovedRequirement && !isApprovedDecision) continue;
      if (typeof s.topicTag !== "string" || typeof s.directive !== "string") continue;

      let byDirective = directivesByTopic.get(s.topicTag);
      if (!byDirective) {
        byDirective = new Map<string, string>();
        directivesByTopic.set(s.topicTag, byDirective);
      }
      const existingSource = byDirective.get(s.directive);
      if (existingSource === undefined || compareStrings(s.source, existingSource) < 0) {
        byDirective.set(s.directive, s.source);
      }
    }

    const conflicts: ConflictEntry[] = [];
    for (const [topicTag, byDirective] of [...directivesByTopic.entries()].sort(([a], [b]) => compareStrings(a, b))) {
      if (byDirective.size < 2) continue;
      const [first, second] = [...byDirective.entries()].sort(([a], [b]) => compareStrings(a, b));
      if (!first || !second) continue;
      conflicts.push({
        topicTag,
        a: { source: first[1], directive: first[0] },
        b: { source: second[1], directive: second[0] },
      });
    }

    proposals.push({
      linkRef,
      projectId,
      sourceRefs,
      requirementClauses,
      draftClauses,
      decisionClauses,
      prototypeObservations,
      logWindows,
      bugRefs,
      conflicts,
      withdrawn,
      h1Required: conflicts.length > 0,
    });
  }

  return proposals;
}
