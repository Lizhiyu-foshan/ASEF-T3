import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

export { createGitHubIssuesAdapter } from "./github-issues";

export type SignalSource =
  | "IM"
  | "MINUTES"
  | "LOG"
  | "BUG"
  | "REQUIREMENT_DOC"
  | "REFERENCE_PROTOTYPE";

export interface SignalDocument {
  title: string;
  status: "APPROVED" | "DRAFT" | "SUPERSEDED";
  snapshot_ref: string;
  snapshot_sha256: string;
  locator: string;
  clause_id?: string;
  excerpt?: string;
}

export interface SignalPrototype {
  system: string;
  disposition: "REFERENCE_ONLY" | "CANDIDATE";
  capture_mode: "PROVIDED_SCREENSHOT" | "CONTROLLED_CAPTURE" | "MANUAL_DESCRIPTION";
  snapshot_ref: string;
  snapshot_sha256: string;
  url?: string;
  viewport?: string;
  captured_at?: string;
  locator?: string;
  observed?: string;
}

/** The transport form accepted by createIntake().ingest(). */
export interface SignalV2Envelope {
  schema_version: "asef.signal/v2";
  signal_id: string;
  project_id: string;
  source: SignalSource;
  source_instance: string;
  source_object_id: string;
  source_revision: string;
  delivery_id: string;
  operation: "UPSERT" | "DELETE";
  occurred_at: string;
  received_at: string;
  actor_ref: string;
  classification: "public" | "internal" | "restricted";
  content_hash: string;
  locator?: string;
  excerpt?: string;
  message?: string;
  links?: string[];
  document?: SignalDocument;
  prototype?: SignalPrototype;
}

export interface PrdAdapterMeta {
  projectId?: string;
  status?: "APPROVED" | "DRAFT" | "SUPERSEDED";
  revision?: string;
}

interface EnvelopeInput {
  source: SignalSource;
  sourceInstance: string;
  sourceObjectId: string;
  sourceRevision: string;
  occurredAt: string;
  contentHash: string;
  projectId?: string;
  locator?: string;
  excerpt?: string;
  message?: string;
  links?: string[];
  document?: SignalDocument;
  prototype?: SignalPrototype;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hash(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

function hashId(value: string): string {
  return hash(value).slice("sha256:".length, "sha256:".length + 24);
}

function revisionFromHash(contentHash: string): string {
  return contentHash.slice("sha256:".length, "sha256:".length + 16);
}

function fileInstance(source: SignalSource, filePath: string): string {
  return `${source.toLowerCase()}:${resolve(filePath)}`;
}

function fileTime(filePath: string): string {
  return statSync(filePath).mtime.toISOString();
}

function readJson(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, "utf8")) as unknown;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${field} must be a non-empty string`);
  }
  return value;
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new TypeError(`${field} must be a string`);
  return value;
}

function normalizeTimestamp(value: string, field: string): string {
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) throw new TypeError(`${field} must be a valid timestamp`);
  return timestamp.toISOString();
}

function makeEnvelope(input: EnvelopeInput): SignalV2Envelope {
  const identity = [
    input.source,
    input.sourceInstance,
    input.sourceObjectId,
    input.sourceRevision,
    input.occurredAt,
    input.contentHash,
  ].join("\0");

  return {
    schema_version: "asef.signal/v2",
    signal_id: `sig-${hashId(identity)}`,
    project_id: input.projectId ?? "local",
    source: input.source,
    source_instance: input.sourceInstance,
    source_object_id: input.sourceObjectId,
    source_revision: input.sourceRevision,
    delivery_id: `delivery-${hashId(identity)}`,
    operation: "UPSERT",
    occurred_at: input.occurredAt,
    received_at: input.occurredAt,
    actor_ref: `adapter:${input.source.toLowerCase()}`,
    classification: "internal",
    content_hash: input.contentHash,
    ...(input.locator !== undefined ? { locator: input.locator } : {}),
    ...(input.excerpt !== undefined ? { excerpt: input.excerpt } : {}),
    ...(input.message !== undefined ? { message: input.message } : {}),
    ...(input.links !== undefined && input.links.length > 0 ? { links: input.links } : {}),
    ...(input.document !== undefined ? { document: input.document } : {}),
    ...(input.prototype !== undefined ? { prototype: input.prototype } : {}),
  };
}

/** Convert each level-two Markdown section into an independent requirement signal. */
export function resolveRuntimePrdDefaultStatus(pollDefaults?: { prd_default_status?: unknown }): "DRAFT" | "APPROVED" {
  return pollDefaults?.prd_default_status === "APPROVED" ? "APPROVED" : "DRAFT";
}

export function createPrdAdapter(filePath: string, meta: PrdAdapterMeta = {}, options?: { defaultStatus?: PrdAdapterMeta["status"] }): SignalV2Envelope[] {
  const markdown = readFileSync(filePath, "utf8");
  const headings = [...markdown.matchAll(/^##[ \t]+([^\r\n]+)/gm)];
  const occurredAt = fileTime(filePath);
  const sourceInstance = fileInstance("REQUIREMENT_DOC", filePath);
  const absolutePath = resolve(filePath);

  return headings.map((heading, index) => {
    const title = (heading[1] ?? "").trim() || `Section ${index + 1}`;
    const bodyStart = (heading.index ?? 0) + heading[0].length;
    const bodyEnd = headings[index + 1]?.index ?? markdown.length;
    const excerpt = markdown.slice(bodyStart, bodyEnd).trim();
    const section = markdown.slice(heading.index ?? 0, bodyEnd).trim();
    const contentHash = hash(section);
    const locator = `${absolutePath}#section-${index + 1}`;
    const clauseId = `REQ-${String(index + 1).padStart(3, "0")}`;

    return makeEnvelope({
      source: "REQUIREMENT_DOC",
      sourceInstance,
      sourceObjectId: `prd-section-${index + 1}`,
      sourceRevision: meta.revision ?? "1",
      occurredAt,
      contentHash,
      projectId: meta.projectId,
      locator,
      excerpt,
      document: {
        title,
        // DEV-033 / R1：守护运行入口通过 options.defaultStatus=resolveRuntimePrdDefaultStatus(...) 统一默认 DRAFT；
        // 省略 options 时保留受保护 M8 契约（m8-gap-intake-contract.test.mts:166,176）锁定的库默认 APPROVED。
        status: meta.status ?? options?.defaultStatus ?? "APPROVED",
        snapshot_ref: locator,
        snapshot_sha256: contentHash,
        locator,
        clause_id: clauseId,
        excerpt,
      },
    });
  });
}

/** Convert meeting-minute JSON entries into MINUTES signals. */
export function createMinutesAdapter(filePath: string): SignalV2Envelope[] {
  const entries = readJson(filePath);
  if (!Array.isArray(entries)) throw new TypeError("Minutes input must be a JSON array");

  const sourceInstance = fileInstance("MINUTES", filePath);
  const absolutePath = resolve(filePath);
  return entries.map((value, index) => {
    if (!isObject(value)) throw new TypeError(`minutes[${index}] must be an object`);
    const at = normalizeTimestamp(requiredString(value.at, `minutes[${index}].at`), `minutes[${index}].at`);
    const excerpt = requiredString(value.excerpt, `minutes[${index}].excerpt`);
    const topicTag = optionalString(value.topicTag, `minutes[${index}].topicTag`);
    const directive = optionalString(value.directive, `minutes[${index}].directive`);
    const contentHash = hash(JSON.stringify(value));
    const metadata = {
      ...(topicTag !== undefined ? { topicTag } : {}),
      ...(directive !== undefined ? { directive } : {}),
    };

    return makeEnvelope({
      source: "MINUTES",
      sourceInstance,
      sourceObjectId: `minute-${index + 1}`,
      sourceRevision: revisionFromHash(contentHash),
      occurredAt: at,
      contentHash,
      locator: `${absolutePath}#entry-${index + 1}`,
      excerpt,
      ...(Object.keys(metadata).length > 0 ? { message: JSON.stringify(metadata) } : {}),
    });
  });
}

function numericField(line: string, names: string[]): number | undefined {
  for (const name of names) {
    const match = new RegExp(`(?:^|\\s)${name}=([0-9]+)(?:\\s|$)`).exec(line);
    if (match?.[1] !== undefined) return Number(match[1]);
  }
  return undefined;
}

/** Convert each non-empty log line into a LOG signal with line-level counters. */
export function createLogAdapter(filePath: string, fingerprint: string): SignalV2Envelope[] {
  requiredString(fingerprint, "fingerprint");
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  const fallbackAt = fileTime(filePath);
  const sourceInstance = fileInstance("LOG", filePath);
  const absolutePath = resolve(filePath);
  const signals: SignalV2Envelope[] = [];

  lines.forEach((line, index) => {
    if (line.trim().length === 0) return;
    const firstToken = line.trim().split(/\s+/, 1)[0] ?? "";
    const parsedAt = new Date(firstToken);
    const at = Number.isNaN(parsedAt.getTime()) ? fallbackAt : parsedAt.toISOString();
    const errorCount = numericField(line, ["errorCount", "errors"]) ?? (/\bERROR\b/.test(line) ? 1 : 0);
    const totalCount = numericField(line, ["totalCount", "total", "submit", "clicks", "click"]) ?? 1;
    const contentHash = hash(`${fingerprint}\0${line}`);
    const message = JSON.stringify({ at, errorCount, totalCount, fingerprint });

    signals.push(makeEnvelope({
      source: "LOG",
      sourceInstance,
      sourceObjectId: `log-line-${index + 1}`,
      sourceRevision: revisionFromHash(contentHash),
      occurredAt: at,
      contentHash,
      locator: `${absolutePath}#L${index + 1}`,
      excerpt: line,
      message,
    }));
  });

  return signals;
}

/** Convert a bug-tracker JSON export into a BUG signal. */
export function createBugAdapter(filePath: string): SignalV2Envelope[] {
  const value = readJson(filePath);
  if (!isObject(value)) throw new TypeError("Bug input must be a JSON object");
  const bugId = requiredString(value.bugId, "bugId");
  const reproSteps = requiredString(value.reproSteps, "reproSteps");
  const expectedResult = requiredString(value.expectedResult, "expectedResult");
  const actualResult = requiredString(value.actualResult, "actualResult");
  const contentHash = hash(JSON.stringify(value));
  const occurredAt = fileTime(filePath);
  const locator = `${resolve(filePath)}#${encodeURIComponent(bugId)}`;
  const excerpt = [
    `Repro: ${reproSteps}`,
    `Expected: ${expectedResult}`,
    `Actual: ${actualResult}`,
  ].join("\n");

  return [makeEnvelope({
    source: "BUG",
    sourceInstance: fileInstance("BUG", filePath),
    sourceObjectId: bugId,
    sourceRevision: revisionFromHash(contentHash),
    occurredAt,
    contentHash,
    locator,
    excerpt,
    message: JSON.stringify({ bugId, reproRef: locator }),
  })];
}

/** Convert a local prototype description into a reference-only prototype signal. */
export function createPrototypeAdapter(filePath: string): SignalV2Envelope[] {
  const value = readJson(filePath);
  if (!isObject(value)) throw new TypeError("Prototype input must be a JSON object");
  const url = requiredString(value.url, "url");
  if (typeof value.viewportWidth !== "number" || !Number.isFinite(value.viewportWidth) || value.viewportWidth <= 0) {
    throw new TypeError("viewportWidth must be a positive finite number");
  }
  const viewportWidth = value.viewportWidth;
  const notes = optionalString(value.notes, "notes") ?? "";
  const contentHash = hash(JSON.stringify(value));
  const occurredAt = fileTime(filePath);
  const snapshotRef = resolve(filePath);

  return [makeEnvelope({
    source: "REFERENCE_PROTOTYPE",
    sourceInstance: fileInstance("REFERENCE_PROTOTYPE", filePath),
    sourceObjectId: `prototype-${hashId(url)}`,
    sourceRevision: revisionFromHash(contentHash),
    occurredAt,
    contentHash,
    locator: url,
    excerpt: notes,
    prototype: {
      system: "reference-prototype",
      disposition: "REFERENCE_ONLY",
      capture_mode: "MANUAL_DESCRIPTION",
      snapshot_ref: snapshotRef,
      snapshot_sha256: contentHash,
      url,
      viewport: String(viewportWidth),
      captured_at: occurredAt,
      locator: url,
      observed: notes,
    },
  })];
}
