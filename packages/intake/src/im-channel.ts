import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SignalV2Envelope } from "./adapters";

export interface ImMessageEntry {
  messageId: string;
  at: string;
  authorId: string;
  authorType: "USER" | "BOT" | "SYSTEM";
  text: string;
  scope: "PUBLIC_GROUP" | "PROJECT_CHANNEL" | "PRIVATE_DM";
  projectId?: string;
  version?: number;
  replyToId?: string;
}

export interface ImAdapterMeta {
  projectId: string;
  sourceInstance?: string;
  selfBotIds?: readonly string[];
  allowPrivateDm?: boolean;
}

export interface ImAdaptReport {
  totalInput: number;
  emitted: number;
  skipped: Array<{
    messageId: string;
    reason: "BOT_ECHO" | "SELF_LOOP" | "PRIVATE_DM_EXCLUDED" | "INVALID_RECORD";
  }>;
}

export type ChannelSignalBucket =
  | "REQUIREMENT_CANDIDATE"
  | "INVESTIGATION_ONLY"
  | "REFERENCE_ONLY"
  | "DECISION_INPUT"
  | "OBSERVATION";

export interface ChannelRoutingDecision {
  signalId: string;
  projectId: string;
  source: string;
  bucket: ChannelSignalBucket;
  proposalEligible: boolean;
  codeChangePermittedWithoutHumanGate: boolean;
  reason: string;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasValidRequiredFields(value: unknown): value is ImMessageEntry {
  if (!isObject(value)) return false;
  return typeof value.messageId === "string"
    && value.messageId.trim().length > 0
    && typeof value.text === "string"
    && value.text.trim().length > 0
    && typeof value.at === "string"
    && !Number.isNaN(Date.parse(value.at))
    && (value.version === undefined
      || (typeof value.version === "number" && Number.isInteger(value.version) && value.version >= 1));
}

export function adaptImMessages(
  entries: readonly ImMessageEntry[],
  meta: ImAdapterMeta,
): { envelopes: SignalV2Envelope[]; report: ImAdaptReport } {
  if (typeof meta.projectId !== "string" || meta.projectId.trim().length === 0) {
    throw new TypeError("meta.projectId must be a non-empty string");
  }

  const sourceInstance = meta.sourceInstance ?? `im:${meta.projectId}`;
  const envelopes: SignalV2Envelope[] = [];
  const skipped: ImAdaptReport["skipped"] = [];

  for (const value of entries as readonly unknown[]) {
    const messageId = isObject(value) && typeof value.messageId === "string" ? value.messageId : "";
    if (!hasValidRequiredFields(value)) {
      skipped.push({ messageId, reason: "INVALID_RECORD" });
      continue;
    }
    if (value.authorType === "BOT") {
      skipped.push({ messageId, reason: "BOT_ECHO" });
      continue;
    }
    if (meta.selfBotIds?.includes(value.authorId) === true) {
      skipped.push({ messageId, reason: "SELF_LOOP" });
      continue;
    }
    if (value.scope === "PRIVATE_DM" && !meta.allowPrivateDm) {
      skipped.push({ messageId, reason: "PRIVATE_DM_EXCLUDED" });
      continue;
    }

    const version = value.version ?? 1;
    const projectId = value.projectId ?? meta.projectId;
    const occurredAt = new Date(value.at).toISOString();
    const identity = [projectId, sourceInstance, value.messageId, String(version)].join("\0");
    const id = sha256Hex(identity).slice(0, 24);
    envelopes.push({
      schema_version: "asef.signal/v2",
      signal_id: `sig-im-${id}`,
      project_id: projectId,
      source: "IM",
      source_instance: sourceInstance,
      source_object_id: value.messageId,
      source_revision: String(version),
      delivery_id: `delivery-im-${id}`,
      operation: "UPSERT",
      occurred_at: occurredAt,
      received_at: occurredAt,
      actor_ref: `im:${value.authorId}`,
      classification: value.scope === "PRIVATE_DM" ? "restricted" : "internal",
      content_hash: `sha256:${sha256Hex(value.text)}`,
      locator: `${sourceInstance}#${value.messageId}`,
      excerpt: value.text,
      message: JSON.stringify({
        authorId: value.authorId,
        scope: value.scope,
        ...(value.replyToId !== undefined ? { replyToId: value.replyToId } : {}),
      }),
    });
  }

  return {
    envelopes,
    report: { totalInput: entries.length, emitted: envelopes.length, skipped },
  };
}

export function createImFileAdapter(
  filePath: string,
  meta: ImAdapterMeta,
): { fetch(): SignalV2Envelope[]; readonly report: ImAdaptReport } {
  let lastReport: ImAdaptReport = { totalInput: 0, emitted: 0, skipped: [] };

  return {
    fetch(): SignalV2Envelope[] {
      const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
      if (!Array.isArray(parsed)) throw new TypeError("IM input must be a JSON array");
      const result = adaptImMessages(parsed as ImMessageEntry[], meta);
      lastReport = result.report;
      return result.envelopes;
    },
    get report(): ImAdaptReport {
      return lastReport;
    },
  };
}

export function classifyChannelEnvelope(env: SignalV2Envelope): ChannelRoutingDecision {
  const base = {
    signalId: env.signal_id,
    projectId: env.project_id,
    source: env.source,
    codeChangePermittedWithoutHumanGate: false,
  };

  switch (env.source) {
    case "LOG":
      return {
        ...base,
        bucket: "INVESTIGATION_ONLY",
        proposalEligible: false,
        reason: "Log signals support investigation only and cannot directly drive code changes.",
      };
    case "REFERENCE_PROTOTYPE":
      return {
        ...base,
        bucket: "REFERENCE_ONLY",
        proposalEligible: false,
        reason: "An unadopted reference prototype is reference material only.",
      };
    case "MINUTES":
      if (env.document?.status === "DRAFT") {
        return {
          ...base,
          bucket: "OBSERVATION",
          proposalEligible: false,
          reason: "Draft meeting minutes are observations, not proposal inputs.",
        };
      }
      return {
        ...base,
        bucket: "DECISION_INPUT",
        proposalEligible: true,
        reason: "Non-draft meeting minutes can provide decision input.",
      };
    case "REQUIREMENT_DOC": {
      const proposalEligible = env.document?.status !== "DRAFT" && env.document?.status !== "SUPERSEDED";
      return {
        ...base,
        bucket: "REQUIREMENT_CANDIDATE",
        proposalEligible,
        reason: proposalEligible
          ? "The requirement document is eligible to inform a proposal."
          : "Draft or superseded requirement documents cannot directly inform a proposal.",
      };
    }
    case "BUG":
    case "IM":
      return {
        ...base,
        bucket: "REQUIREMENT_CANDIDATE",
        proposalEligible: true,
        reason: "Bug and IM signals are requirement candidates and still require human gates for code changes.",
      };
    default:
      return {
        ...base,
        bucket: "OBSERVATION",
        proposalEligible: false,
        reason: "Unknown sources remain observations and cannot directly drive proposals.",
      };
  }
}

export function computeChangeAttemptBudget(
  envelopes: readonly SignalV2Envelope[],
  requestedMaxAttempts: number,
): { logOnly: boolean; maxAttempts: number; changeAttemptLimit: number; reason: string } {
  const logOnly = envelopes.length > 0 && envelopes.every(envelope => envelope.source === "LOG");
  if (envelopes.length === 0 || logOnly) {
    return {
      logOnly,
      maxAttempts: 0,
      changeAttemptLimit: 0,
      reason: logOnly
        ? "Log-only input cannot trigger code-change attempts."
        : "Empty input has no code-change attempt budget.",
    };
  }

  const maxAttempts = Number.isFinite(requestedMaxAttempts)
    ? Math.max(0, Math.floor(requestedMaxAttempts))
    : 0;
  return {
    logOnly: false,
    maxAttempts,
    changeAttemptLimit: maxAttempts,
    reason: "Non-log input retains the normalized requested change-attempt budget.",
  };
}
