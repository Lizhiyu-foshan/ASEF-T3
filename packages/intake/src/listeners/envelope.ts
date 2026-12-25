import { createHash } from "node:crypto";

export type ListenerSource = "IM" | "REQUIREMENT_DOC" | "MINUTES" | "LOG";

export interface ListenerDocument {
  title: string;
  status: "DRAFT" | "APPROVED" | "SUPERSEDED";
  snapshot_ref: string;
  snapshot_sha256: string;
  locator: string;
}

export interface ListenerEnvelopeInput {
  projectId: string;
  sourceInstance: string;
  source: ListenerSource;
  sourceObjectId: string;
  sourceRevision: string;
  operation: "UPSERT" | "DELETE";
  occurredAt: string;
  receivedAt: string;
  actorRef: string;
  text: string;
  locator?: string;
  links?: string[];
  document?: ListenerDocument;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function buildListenerEnvelope(input: ListenerEnvelopeInput): Record<string, unknown> {
  const idKey = JSON.stringify([
    input.projectId,
    input.sourceInstance,
    input.sourceObjectId,
    input.sourceRevision,
    input.operation,
  ]);
  const id = sha256Hex(idKey).slice(0, 24);

  return {
    schema_version: "asef.signal/v2",
    signal_id: "sig-" + id,
    project_id: input.projectId,
    source: input.source,
    source_instance: input.sourceInstance,
    source_object_id: input.sourceObjectId,
    source_revision: input.sourceRevision,
    delivery_id: "del-" + id,
    operation: input.operation,
    occurred_at: input.occurredAt,
    received_at: input.receivedAt,
    actor_ref: input.actorRef,
    classification: "internal",
    content_hash: "sha256:" + sha256Hex(input.text),
    excerpt: input.text.slice(0, 800),
    ...(input.locator !== undefined ? { locator: input.locator } : {}),
    ...(input.links !== undefined ? { links: input.links } : {}),
    ...(input.document !== undefined ? { document: input.document } : {}),
  };
}
