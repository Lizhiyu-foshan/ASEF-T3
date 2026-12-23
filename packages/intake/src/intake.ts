import { createHash, randomUUID } from "node:crypto";
import { normalizeEnvelopeForIntake } from "./normalize";
import { validateSignalAuto } from "./validate";

export type IngestStatus = "ACCEPTED" | "DUPLICATE" | "QUARANTINED";

export interface IngestReceipt {
  receiptId: string;
  status: IngestStatus;
  signalId?: string;
  deliveryId?: string;
  sourceInstance?: string;
  receivedAt: string;
  errorDetail?: string;
}

export interface EnvelopeRecord {
  [key: string]: unknown;
  schema_version: string;
  signal_id: string;
  project_id: string;
  source: string;
  source_instance: string;
  source_object_id: string;
  source_revision: string;
  delivery_id: string;
  operation: "UPSERT" | "DELETE";
  content_hash: string;
  excerpt?: string;
  message?: string;
  locator?: string;
  document?: {
    title?: string;
    status?: string;
    clause_id?: string;
    clauseId?: string;
    locator?: string;
    excerpt?: string;
    [key: string]: unknown;
  };
  prototype?: {
    system?: string;
    observed?: string;
    locator?: string;
    [key: string]: unknown;
  };
}

export type ClaimKind = "OBSERVATION" | "DECISION" | "REQUIREMENT";

export interface Claim {
  kind: ClaimKind;
  text: string;
  sourceRef: string;
  locator?: string;
  clauseId?: string;
  draft?: boolean;
  referenceOnly?: boolean;
}

export interface Intake {
  ingest(envelope: object): IngestReceipt;
  getCurrent(projectId: string, sourceInstance: string, objectId: string): EnvelopeRecord | null;
  getHistory(projectId: string, sourceInstance: string, objectId: string): EnvelopeRecord[];
  isWithdrawn(projectId: string, sourceInstance: string, objectId: string): boolean;
  extractClaims(envelope: object): Claim[];
  forwardLink(forwardedDeliveryId: string, originalObjectId: string): void;
  getForwardLink(forwardedDeliveryId: string): string | null;
}

interface DeliveryEntry {
  contentHash: string;
  fingerprint: string;
  receipt: IngestReceipt;
}

interface ObjectState {
  current: EnvelopeRecord;
  history: EnvelopeRecord[];
  withdrawn: boolean;
  revisions: Map<string, string>;
}

interface IntakeStore {
  deliveries: Map<string, DeliveryEntry>;
  objects: Map<string, ObjectState>;
  forwards: Map<string, string>;
}

/**
 * Shared in-memory backing store. `createIntake` returns a lightweight facade
 * bound to its own clock while sharing the process-local store, matching the
 * sequential multi-facade ingestion contract in tests/intake.test.ts.
 */
const sharedStore: IntakeStore = {
  deliveries: new Map(),
  objects: new Map(),
  forwards: new Map(),
};

/**
 * Numeric-aware revision comparison:
 * - Pure numeric strings compare numerically ("3" > "2", "10" > "9").
 * - Mixed/non-numeric strings compare segment-by-segment (numeric segments
 *   numerically, non-numeric segments lexicographically).
 */
export function compareRevisions(a: string, b: string): number {
  if (a === b) return 0;
  const numA = Number(a);
  const numB = Number(b);
  if (a.trim() !== "" && b.trim() !== "" && Number.isFinite(numA) && Number.isFinite(numB)) {
    return numA < numB ? -1 : numA > numB ? 1 : 0;
  }

  const partsA = a.split(/([0-9]+)/).filter(Boolean);
  const partsB = b.split(/([0-9]+)/).filter(Boolean);
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const pa = partsA[i];
    const pb = partsB[i];
    if (pa === undefined) return -1;
    if (pb === undefined) return 1;
    if (pa === pb) continue;
    const bothNumeric = /^\d+$/.test(pa) && /^\d+$/.test(pb);
    if (bothNumeric) return Number(pa) < Number(pb) ? -1 : 1;
    return pa < pb ? -1 : 1;
  }
  return a < b ? -1 : 1;
}

function businessKey(projectId: string, sourceInstance: string, objectId: string): string {
  return JSON.stringify([projectId, sourceInstance, objectId]);
}

function deliveryKey(sourceInstance: string, deliveryId: string): string {
  return JSON.stringify([sourceInstance, deliveryId]);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Deterministic JSON serialization (sorted object keys) for payload comparison. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`);
  return `{${entries.join(",")}}`;
}

function computeContentHash(envelope: Record<string, unknown>): string {
  if (typeof envelope.content_hash === "string" && envelope.content_hash.length > 0) {
    return envelope.content_hash;
  }
  return `sha256:${createHash("sha256").update(canonicalJson(envelope)).digest("hex")}`;
}

export function createIntake(nowUtc: () => string = () => new Date().toISOString()): Intake {
  const { deliveries, objects, forwards } = sharedStore;

  function quarantine(
    record: Partial<EnvelopeRecord>,
    receivedAt: string,
    errorDetail: string,
  ): IngestReceipt {
    return {
      receiptId: randomUUID(),
      status: "QUARANTINED",
      signalId: record.signal_id,
      deliveryId: record.delivery_id,
      sourceInstance: record.source_instance,
      receivedAt,
      errorDetail,
    };
  }

  function ingest(envelope: object): IngestReceipt {
    const { transport, stored } = normalizeEnvelopeForIntake(envelope);
    const validation = validateSignalAuto(transport);
    const receivedAt = nowUtc();

    if (!validation.ok) {
      return quarantine(
        {},
        receivedAt,
        `schema validation failed (${validation.schema}): ${validation.errors.join("; ")}`,
      );
    }

    const record = stored as EnvelopeRecord;
    const dKey = deliveryKey(record.source_instance, record.delivery_id);
    const contentHash = computeContentHash(transport);
    const fingerprint = canonicalJson(transport);
    const existingDelivery = deliveries.get(dKey);

    if (existingDelivery) {
      if (existingDelivery.contentHash === contentHash && existingDelivery.fingerprint === fingerprint) {
        return { ...existingDelivery.receipt, status: "DUPLICATE" };
      }
      return quarantine(
        record,
        receivedAt,
        `delivery key (${record.source_instance}, ${record.delivery_id}) already exists with different content`,
      );
    }

    const bKey = businessKey(record.project_id, record.source_instance, record.source_object_id);
    let state = objects.get(bKey);

    if (!state) {
      state = {
        current: record,
        history: [],
        withdrawn: record.operation === "DELETE",
        revisions: new Map([[record.source_revision, contentHash]]),
      };
      objects.set(bKey, state);
    } else {
      const seenHash = state.revisions.get(record.source_revision);
      if (seenHash !== undefined) {
        if (seenHash !== contentHash) {
          return quarantine(
            record,
            receivedAt,
            `revision ${record.source_revision} already exists with different content_hash`,
          );
        }
        // Same revision + same content_hash via a new delivery: idempotent accept.
        if (record.operation === "DELETE" && state.current.source_revision === record.source_revision) {
          state.withdrawn = true;
        }
      } else {
        const cmp = compareRevisions(record.source_revision, state.current.source_revision);
        if (cmp > 0) {
          state.history.push(state.current);
          state.current = record;
          state.withdrawn = record.operation === "DELETE";
        } else {
          state.history.push(record);
        }
        state.revisions.set(record.source_revision, contentHash);
      }
    }

    const receipt: IngestReceipt = {
      receiptId: randomUUID(),
      status: "ACCEPTED",
      signalId: record.signal_id,
      deliveryId: record.delivery_id,
      sourceInstance: record.source_instance,
      receivedAt,
    };
    deliveries.set(dKey, { contentHash, fingerprint, receipt });
    return receipt;
  }

  function getCurrent(
    projectId: string,
    sourceInstance: string,
    objectId: string,
  ): EnvelopeRecord | null {
    return objects.get(businessKey(projectId, sourceInstance, objectId))?.current ?? null;
  }

  function getHistory(
    projectId: string,
    sourceInstance: string,
    objectId: string,
  ): EnvelopeRecord[] {
    const state = objects.get(businessKey(projectId, sourceInstance, objectId));
    return state ? [...state.history] : [];
  }

  function isWithdrawn(projectId: string, sourceInstance: string, objectId: string): boolean {
    return objects.get(businessKey(projectId, sourceInstance, objectId))?.withdrawn ?? false;
  }

  function extractClaims(envelope: object): Claim[] {
    const env = envelope as EnvelopeRecord;
    const sourceRef = asString(env.signal_id) ?? "";
    const doc = env.document;
    const proto = env.prototype;

    switch (env.source) {
      case "IM": {
        const text = asString(env.excerpt) ?? asString(env.message);
        if (text === undefined) return [];
        return [
          {
            kind: "OBSERVATION",
            text,
            locator: asString(env.locator),
            sourceRef,
          },
        ];
      }
      case "MINUTES": {
        const text = asString(env.excerpt) ?? asString(doc?.excerpt);
        if (text === undefined) return [];
        const claim: Claim = {
          kind: "DECISION",
          text,
          locator: asString(env.locator) ?? asString(doc?.locator),
          sourceRef,
        };
        if (doc?.status === "DRAFT") {
          claim.draft = true;
        }
        return [claim];
      }
      case "REQUIREMENT_DOC": {
        const text = asString(env.excerpt) ?? asString(doc?.excerpt);
        if (text === undefined) return [];
        return [
          {
            kind: "REQUIREMENT",
            text,
            clauseId: asString(doc?.clauseId) ?? asString(doc?.clause_id),
            locator: asString(env.locator) ?? asString(doc?.locator),
            sourceRef,
          },
        ];
      }
      case "REFERENCE_PROTOTYPE": {
        const text = asString(proto?.observed);
        if (text === undefined) return [];
        return [
          {
            kind: "OBSERVATION",
            text,
            locator: asString(env.locator) ?? asString(proto?.locator),
            sourceRef,
            referenceOnly: true,
          },
        ];
      }
      default:
        return [];
    }
  }

  function forwardLink(forwardedDeliveryId: string, originalObjectId: string): void {
    forwards.set(forwardedDeliveryId, originalObjectId);
  }

  function getForwardLink(forwardedDeliveryId: string): string | null {
    return forwards.get(forwardedDeliveryId) ?? null;
  }

  return {
    ingest,
    getCurrent,
    getHistory,
    isWithdrawn,
    extractClaims,
    forwardLink,
    getForwardLink,
  };
}
