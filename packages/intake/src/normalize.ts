export type NormalizedSource =
  | "REQUIREMENT_DOC"
  | "MINUTES"
  | "LOG"
  | "BUG"
  | "CHAT"
  | "PROTOTYPE"
  | "IM"
  | "REFERENCE_PROTOTYPE";

export interface NormalizedClaim {
  projectId: string;
  source: NormalizedSource;
  sourceInstance: string;
  sourceObjectId: string;
  sourceRevision: string;
  deliveryId: string;
  linkRefs: string[];
  clause?: { clauseId: string };
  excerpt?: string;
  fingerprint?: string;
  reproRef?: string;
  topicTag?: string;
  directive?: string;
  occurredAt: string;
  contentHash: string;
}

export type NormalizeSignalResult =
  | { ok: true; claim: NormalizedClaim }
  | { ok: false; code: "SCHEMA_INVALID" | "UNSUPPORTED_SOURCE" };

type JsonObject = Record<string, unknown>;

const supportedSources = new Set<NormalizedSource>([
  "REQUIREMENT_DOC",
  "MINUTES",
  "LOG",
  "BUG",
  "CHAT",
  "PROTOTYPE",
  "IM",
  "REFERENCE_PROTOTYPE",
]);

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Prefer the canonical camelCase key, while accepting its snake_case alias. */
function readAlias(input: JsonObject, camelKey: string, snakeKey?: string): unknown {
  if (input[camelKey] !== undefined) return input[camelKey];
  return snakeKey === undefined ? undefined : input[snakeKey];
}

function requiredString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function invalid(): NormalizeSignalResult {
  return { ok: false, code: "SCHEMA_INVALID" };
}

/** Map a transport envelope or an existing NormalizedClaim to one stable shape. */
export function normalizeSignal(envelope: object): NormalizeSignalResult {
  if (!isObject(envelope)) return invalid();

  const sourceValue = readAlias(envelope, "source");
  if (typeof sourceValue !== "string" || sourceValue.length === 0) return invalid();
  if (!supportedSources.has(sourceValue as NormalizedSource)) {
    return { ok: false, code: "UNSUPPORTED_SOURCE" };
  }

  const projectId = requiredString(readAlias(envelope, "projectId", "project_id"));
  const sourceInstance = requiredString(readAlias(envelope, "sourceInstance", "source_instance"));
  const sourceObjectId = requiredString(readAlias(envelope, "sourceObjectId", "source_object_id"));
  const sourceRevision = requiredString(readAlias(envelope, "sourceRevision", "source_revision"));
  const deliveryId = requiredString(readAlias(envelope, "deliveryId", "delivery_id"));
  const occurredAt = requiredString(readAlias(envelope, "occurredAt", "occurred_at"));
  const contentHash = requiredString(readAlias(envelope, "contentHash", "content_hash"));
  if (!projectId || !sourceInstance || !sourceObjectId || !sourceRevision || !deliveryId || !occurredAt || !contentHash) {
    return invalid();
  }

  const linksValue = envelope.linkRefs !== undefined ? envelope.linkRefs : envelope.links;
  if (linksValue !== undefined && (!Array.isArray(linksValue) || linksValue.some(link => typeof link !== "string"))) {
    return invalid();
  }
  const linkRefs = (linksValue as string[] | undefined) ?? [];

  if (envelope.document !== undefined && !isObject(envelope.document)) return invalid();
  if (envelope.clause !== undefined && !isObject(envelope.clause)) return invalid();
  const document = isObject(envelope.document) ? envelope.document : undefined;
  const clause = isObject(envelope.clause) ? envelope.clause : undefined;
  const clauseIdValue = clause
    ? readAlias(clause, "clauseId", "clause_id")
    : document
      ? readAlias(document, "clauseId", "clause_id")
      : undefined;
  if (clauseIdValue !== undefined && (typeof clauseIdValue !== "string" || clauseIdValue.length === 0)) {
    return invalid();
  }

  const excerptValue = envelope.excerpt !== undefined ? envelope.excerpt : document?.excerpt;
  const fingerprintValue = readAlias(envelope, "fingerprint");
  const reproRefValue = readAlias(envelope, "reproRef", "repro_ref");
  const topicTagValue = readAlias(envelope, "topicTag", "topic_tag");
  const directiveValue = readAlias(envelope, "directive");
  const optionalValues = [excerptValue, fingerprintValue, reproRefValue, topicTagValue, directiveValue];
  if (optionalValues.some(value => value !== undefined && typeof value !== "string")) return invalid();

  return {
    ok: true,
    claim: {
      projectId,
      source: sourceValue as NormalizedSource,
      sourceInstance,
      sourceObjectId,
      sourceRevision,
      deliveryId,
      linkRefs: [...linkRefs],
      ...(clauseIdValue !== undefined ? { clause: { clauseId: clauseIdValue as string } } : {}),
      ...(excerptValue !== undefined ? { excerpt: excerptValue as string } : {}),
      ...(fingerprintValue !== undefined ? { fingerprint: fingerprintValue as string } : {}),
      ...(reproRefValue !== undefined ? { reproRef: reproRefValue as string } : {}),
      ...(topicTagValue !== undefined ? { topicTag: topicTagValue as string } : {}),
      ...(directiveValue !== undefined ? { directive: directiveValue as string } : {}),
      occurredAt,
      contentHash,
    },
  };
}

const documentAliases = [
  ["clauseId", "clause_id"],
  ["approvalRef", "approval_ref"],
  ["snapshotRef", "snapshot_ref"],
  ["snapshotSha256", "snapshot_sha256"],
] as const;

function remapDocument(input: JsonObject, target: "camel" | "snake"): JsonObject {
  if (!isObject(input.document)) return { ...input };
  const document = { ...input.document };
  for (const [camelKey, snakeKey] of documentAliases) {
    const value = readAlias(document, camelKey, snakeKey);
    delete document[camelKey];
    delete document[snakeKey];
    if (value !== undefined) document[target === "camel" ? camelKey : snakeKey] = value;
  }
  return { ...input, document };
}

/**
 * Supply a schema-valid snake_case transport form and its camelCase-document
 * storage form. Top-level envelope keys stay unchanged for existing intake/merge.
 */
export function normalizeEnvelopeForIntake(envelope: object): {
  transport: JsonObject;
  stored: JsonObject;
} {
  const input = isObject(envelope) ? envelope : {};
  const transport = remapDocument(input, "snake");
  return { transport, stored: remapDocument(transport, "camel") };
}
