// G07/R2 逐链对账纯函数：事件 → outbox 意图 → T3 Run → 业务消费回执，缺记录或任一读取错误即阻断。

export interface ReconcileEventItem {
  deliveryId: string;
  objectId?: string;
  revision?: string;
}

export interface ReconcileOutboxItem {
  outboxId: string;
  status: string;
  runId?: string | null;
  payload?: Record<string, unknown> | unknown;
}

export interface ReconcileT3RunItem {
  runId: string;
  status: string;
  input?: unknown;
  result?: unknown;
  steps?: Array<{ name?: string; result?: unknown }>;
}

export interface ReconcileReceiptItem {
  outboxId: string;
  runId?: string | null;
  stage: string;
}

export interface ReconcileInput {
  expectedEventCount?: number;
  events: ReconcileEventItem[];
  outboxRows?: ReconcileOutboxItem[];
  readOutbox?: () => ReconcileOutboxItem[];
  t3Runs: ReconcileT3RunItem[];
  businessReceipts?: ReconcileReceiptItem[];
  sqliteReadErrors?: string[];
  requireBusinessReceipt?: boolean;
  acceptableRunStatuses?: string[];
}

const CONSUMED_OR_BEYOND = ["BUSINESS_CONSUMED", "AWAITING_DECISION", "DELIVERED", "ACCEPTED"];

function asObj(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function extractRunRef(run: ReconcileT3RunItem): Record<string, unknown> | null {
  const candidates: unknown[] = [run.input, run.result, ...(run.steps ?? []).map((s) => s.result)];
  for (const c of candidates) {
    const o = asObj(c);
    if (!o) continue;
    if (typeof o.outboxId === "string" || typeof o.deliveryId === "string") return o;
    const nested = asObj(o.eventRef);
    if (nested && (typeof nested.outboxId === "string" || typeof nested.deliveryId === "string")) return nested;
  }
  return null;
}

export function reconcileDeliveryChain(input: ReconcileInput): { ok: boolean; errors: string[]; matched: number; summary: Record<string, unknown> } {
  const errors: string[] = [];
  let outbox: ReconcileOutboxItem[] = [];

  if (input.sqliteReadErrors && input.sqliteReadErrors.length > 0) {
    for (const e of input.sqliteReadErrors) errors.push("SQLITE_READ_ERROR: " + e);
  }
  try {
    outbox = input.readOutbox ? input.readOutbox() : (input.outboxRows ?? []);
  } catch (e) {
    errors.push("SQLITE_READ_ERROR: " + (e instanceof Error ? e.message : String(e)));
    outbox = [];
  }
  if (!Array.isArray(outbox)) {
    errors.push("SQLITE_READ_ERROR: outbox query returned non-array");
    outbox = [];
  }
  if (!Array.isArray(input.events) || !Array.isArray(input.t3Runs)) {
    errors.push("INVALID_INPUT: events and t3Runs must be arrays");
    return { ok: false, errors, matched: 0, summary: {} };
  }

  if (typeof input.expectedEventCount === "number" && input.events.length !== input.expectedEventCount) {
    errors.push(`EVENT_COUNT_MISMATCH: events=${input.events.length} expected=${input.expectedEventCount}`);
  }
  if (outbox.length !== input.events.length) {
    errors.push(`OUTBOX_COUNT_MISMATCH: outbox=${outbox.length} events=${input.events.length}`);
  }

  const usedOutbox = new Set<string>();
  const usedRunIds = new Set<string>();
  const runById = new Map(input.t3Runs.map((r) => [r.runId, r]));
  const acceptable = input.acceptableRunStatuses ?? ["completed"];
  let matched = 0;

  for (const ev of input.events) {
    const candidates = outbox.filter((o) => {
      const p = asObj(o.payload) ?? {};
      return p.deliveryId === ev.deliveryId || o.outboxId === ev.deliveryId || (ev.objectId && p.objectId === ev.objectId && (ev.revision === undefined || p.revision === ev.revision));
    });
    if (candidates.length !== 1) {
      errors.push(`EVENT_TO_OUTBOX_NOT_UNIQUE: deliveryId=${ev.deliveryId} matched=${candidates.length}`);
      continue;
    }
    const ob = candidates[0]!;
    if (usedOutbox.has(ob.outboxId)) {
      errors.push(`OUTBOX_REUSED_FOR_MULTIPLE_EVENTS: ${ob.outboxId}`);
      continue;
    }
    usedOutbox.add(ob.outboxId);

    if (ob.status !== "SENT" || !ob.runId) {
      errors.push(`OUTBOX_NOT_SENT_OR_NO_RUN: ${ob.outboxId} status=${ob.status} runId=${ob.runId ?? "null"}`);
      continue;
    }
    if (usedRunIds.has(ob.runId)) {
      errors.push(`DUPLICATE_RUN_FOR_MULTIPLE_OUTBOX: ${ob.runId}`);
      continue;
    }
    usedRunIds.add(ob.runId);

    const run = runById.get(ob.runId);
    if (!run) {
      errors.push(`T3_RUN_NOT_FOUND: runId=${ob.runId} for outbox=${ob.outboxId}`);
      continue;
    }
    if (!acceptable.includes(run.status)) {
      errors.push(`T3_RUN_NOT_COMPLETED: runId=${ob.runId} status=${run.status}`);
      continue;
    }

    const ref = extractRunRef(run);
    if (!ref) {
      errors.push(`MISSING_RUN_INPUT_OR_ECHO: cannot verify run input reference for runId=${ob.runId}`);
      continue;
    }
    const obP = asObj(ob.payload) ?? {};
    if (ref.outboxId !== undefined && ref.outboxId !== ob.outboxId) {
      errors.push(`RUN_OUTBOX_REF_MISMATCH: run ${ob.runId} echoes outboxId=${String(ref.outboxId)} expected ${ob.outboxId}`);
      continue;
    }
    if (obP.deliveryId !== undefined && ref.deliveryId !== undefined && ref.deliveryId !== obP.deliveryId) {
      errors.push(`RUN_DELIVERY_MISMATCH: run ${ob.runId} deliveryId=${String(ref.deliveryId)} expected ${String(obP.deliveryId)}`);
      continue;
    }

    if (input.requireBusinessReceipt) {
      const rec = (input.businessReceipts ?? []).find((r) => r.outboxId === ob.outboxId);
      if (!rec) {
        errors.push(`BUSINESS_RECEIPT_MISSING: outbox=${ob.outboxId}`);
        continue;
      }
      if (rec.runId && rec.runId !== ob.runId) {
        errors.push(`BUSINESS_RECEIPT_RUN_MISMATCH: outbox=${ob.outboxId} receiptRun=${rec.runId} outboxRun=${ob.runId}`);
        continue;
      }
      if (!CONSUMED_OR_BEYOND.includes(rec.stage)) {
        errors.push(`BUSINESS_NOT_CONSUMED: outbox=${ob.outboxId} stage=${rec.stage}`);
        continue;
      }
    }
    matched += 1;
  }

  return {
    ok: errors.length === 0 && matched === input.events.length,
    errors,
    matched,
    summary: {
      events: input.events.length, outboxRows: outbox.length, t3RunsProvided: input.t3Runs.length,
      distinctOutboxRunIds: usedRunIds.size, matched,
    },
  };
}
