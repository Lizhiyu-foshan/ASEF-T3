export interface DocClause {
  clauseId: string;
  sectionPath: string;
  status: "APPROVED" | "DRAFT";
  excerpt: string;
  kind: "FUNCTIONAL" | "NON_FUNCTIONAL";
  metric?: { value: number; unit: string };
  acceptanceGivenWhenThen?: { given: string; when: string; then: string };
}

export interface ParsedDocument {
  docId: string;
  clauses: DocClause[];
  unparsed: Array<{ locator: string; reason: string }>;
}

export interface DocImportResult {
  accepted: DocClause[];
  draftCandidates: DocClause[];
  rejected: Array<{ clauseId: string; reason: string }>;
}

export interface DocVersionDiff {
  added: DocClause[];
  removed: string[];
  changed: Array<{ clauseId: string; before: string; after: string }>;
}

// 指标单位白名单（长单位优先；不含 px 等布局尺寸，避免视口宽度误判为性能指标）
const METRIC_PATTERN =
  /(\d+(?:\.\d+)?)\s*(毫秒|秒|分钟|小时|天|周|月|年|次|个|条|人|并发|页|行|字|倍|%|ms|sec|s|min|h|hr|KB|MB|GB|TB|rps|qps|tps)(?![a-zA-Z])/i;

const HEADING_PATTERN = /^(#{1,2})\s+(.+)$/;
const CLAUSE_PATTERN = /^-\s+(REQ-[A-Za-z0-9-]+)\s*[:：]\s*(.*)$/;
const STATUS_PATTERN = /^-\s+status\s*[:：]\s*(APPROVED|DRAFT)$/i;
const GWT_PATTERN = /^-\s+(GIVEN|WHEN|THEN)\s*[:：]\s*(.*)$/i;

function extractMetric(excerpt: string): { value: number; unit: string } | undefined {
  const match = METRIC_PATTERN.exec(excerpt);
  if (!match) return undefined;
  const rawValue = match[1];
  const unit = match[2];
  if (rawValue === undefined || unit === undefined) return undefined;
  const value = Number(rawValue);
  if (!Number.isFinite(value)) return undefined;
  return { value, unit };
}

export function parseMarkdownDoc(markdown: string, docId: string): ParsedDocument {
  const clauses: DocClause[] = [];
  const unparsed: Array<{ locator: string; reason: string }> = [];

  if (markdown.trim() === "") {
    return {
      docId,
      clauses,
      unparsed: [{ locator: "1", reason: "empty document" }],
    };
  }

  let h1 = "";
  let h2 = "";
  let currentClause: DocClause | undefined;
  let gwtDraft: Partial<{ given: string; when: string; then: string }> = {};

  const lines = markdown.split(/\r?\n/);
  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.trim();
    if (line === "") continue;
    const locator = String(index + 1);

    const headingMatch = HEADING_PATTERN.exec(line);
    if (headingMatch) {
      const title = headingMatch[2]?.trim() ?? "";
      if (headingMatch[1] === "#") {
        h1 = title;
        h2 = "";
      } else {
        h2 = title;
      }
      continue;
    }

    const clauseMatch = CLAUSE_PATTERN.exec(line);
    if (clauseMatch) {
      const clauseId = clauseMatch[1];
      if (clauseId === undefined) {
        unparsed.push({ locator, reason: "unclassifiable line" });
        continue;
      }
      const excerpt = clauseMatch[2]?.trim() ?? "";
      const metric = extractMetric(excerpt);
      const sectionPath = h1 && h2 ? `${h1} > ${h2}` : h1 || h2;
      const clause: DocClause = {
        clauseId,
        sectionPath,
        status: "DRAFT",
        excerpt,
        kind: metric ? "NON_FUNCTIONAL" : "FUNCTIONAL",
      };
      if (metric) {
        clause.metric = metric;
      }
      clauses.push(clause);
      currentClause = clause;
      gwtDraft = {};
      continue;
    }

    const statusMatch = STATUS_PATTERN.exec(line);
    if (statusMatch) {
      const status = statusMatch[1]?.toUpperCase();
      if (currentClause && (status === "APPROVED" || status === "DRAFT")) {
        currentClause.status = status;
      } else {
        unparsed.push({ locator, reason: "unclassifiable line" });
      }
      continue;
    }

    const gwtMatch = GWT_PATTERN.exec(line);
    if (gwtMatch) {
      const key = gwtMatch[1]?.toLowerCase();
      const text = gwtMatch[2]?.trim() ?? "";
      if (currentClause && (key === "given" || key === "when" || key === "then")) {
        gwtDraft[key] = text;
        if (gwtDraft.given && gwtDraft.when && gwtDraft.then) {
          currentClause.acceptanceGivenWhenThen = {
            given: gwtDraft.given,
            when: gwtDraft.when,
            then: gwtDraft.then,
          };
        }
      } else {
        unparsed.push({ locator, reason: "unclassifiable line" });
      }
      continue;
    }

    unparsed.push({ locator, reason: "unclassifiable line" });
  }

  return { docId, clauses, unparsed };
}

export function importDoc(clauses: DocClause[]): DocImportResult {
  const accepted: DocClause[] = [];
  const draftCandidates: DocClause[] = [];
  const rejected: Array<{ clauseId: string; reason: string }> = [];
  const seenIds = new Set<string>();

  for (const clause of clauses) {
    const { clauseId } = clause;
    if (seenIds.has(clauseId)) {
      rejected.push({ clauseId, reason: "duplicate clause id" });
      continue;
    }
    seenIds.add(clauseId);

    if (clause.status === "DRAFT") {
      draftCandidates.push(clause);
      continue;
    }

    if (clause.excerpt.trim() === "") {
      rejected.push({ clauseId, reason: "missing excerpt" });
      continue;
    }

    const gwt = clause.acceptanceGivenWhenThen;
    const hasAcceptance =
      gwt !== undefined &&
      gwt.given.trim() !== "" &&
      gwt.when.trim() !== "" &&
      gwt.then.trim() !== "";

    if (hasAcceptance || clause.kind === "FUNCTIONAL") {
      accepted.push(clause);
    } else {
      rejected.push({ clauseId, reason: "missing acceptance" });
    }
  }

  return { accepted, draftCandidates, rejected };
}

export function compareDocVersions(
  oldClauses: DocClause[],
  newClauses: DocClause[],
): DocVersionDiff {
  const oldById = new Map(oldClauses.map((c) => [c.clauseId, c]));
  const newById = new Map(newClauses.map((c) => [c.clauseId, c]));

  const added: DocClause[] = [];
  const removed: string[] = [];
  const changed: Array<{ clauseId: string; before: string; after: string }> = [];

  for (const next of newClauses) {
    const prev = oldById.get(next.clauseId);
    if (!prev) {
      added.push(next);
    } else {
      const differences: Array<{ field: string; before: string; after: string }> = [];
      const compareField = (field: string, before: unknown, after: unknown): void => {
        if (before !== after) {
          differences.push({ field, before: String(before), after: String(after) });
        }
      };

      compareField("excerpt", prev.excerpt, next.excerpt);
      compareField("status", prev.status, next.status);
      compareField("kind", prev.kind, next.kind);
      compareField(
        "acceptanceGivenWhenThen.given",
        prev.acceptanceGivenWhenThen?.given,
        next.acceptanceGivenWhenThen?.given,
      );
      compareField(
        "acceptanceGivenWhenThen.when",
        prev.acceptanceGivenWhenThen?.when,
        next.acceptanceGivenWhenThen?.when,
      );
      compareField(
        "acceptanceGivenWhenThen.then",
        prev.acceptanceGivenWhenThen?.then,
        next.acceptanceGivenWhenThen?.then,
      );

      if (differences.length > 0) {
        changed.push({
          clauseId: next.clauseId,
          before: differences.map((diff) => `${diff.field}: ${diff.before}`).join("; "),
          after: differences.map((diff) => `${diff.field}: ${diff.after}`).join("; "),
        });
      }
    }
  }

  for (const prev of oldClauses) {
    if (!newById.has(prev.clauseId)) {
      removed.push(prev.clauseId);
    }
  }

  return { added, removed, changed };
}
