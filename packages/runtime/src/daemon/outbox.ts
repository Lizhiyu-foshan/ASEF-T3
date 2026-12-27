import type { InboxDb } from "./inbox-db";

export interface OutboxJournalLike {
  recordIntent(entry: { actionId: string; tsUtc: string; triggerSource: string; initiator: string; actorKind: string; action: string; authorizationRef: string; objectRef: string; idempotencyKey: string; detail?: unknown }): void;
  recordReceipt(actionId: string, receipt: { status: string; receiptRef: string; tsUtc: string; receiptJson?: unknown }): void;
}

export async function dispatchOutbox(opts: {
  db: InboxDb;
  workflowName: string;
  startWorkflow: (name: string, key: string, input: unknown) => Promise<{ runId: string }>;
  actionJournal?: OutboxJournalLike;
  daemonInstanceId?: string;
}): Promise<{ attempted: number; delivered: number; failed: number }> {
  const pending = opts.db.listPendingOutbox();
  let delivered = 0;
  let failed = 0;

  for (const row of pending) {
    const journalActionId = "outbox-dispatch:" + row.outboxId;
    if (opts.actionJournal) {
      try {
        opts.actionJournal.recordIntent({
          actionId: journalActionId,
          tsUtc: new Date().toISOString(),
          triggerSource: "asefd:outbox",
          initiator: "daemon:" + (opts.daemonInstanceId ?? "local"),
          actorKind: "daemon",
          action: "DISPATCH_WORKFLOW",
          authorizationRef: "daemon-config:intake_workflow=" + opts.workflowName,
          objectRef: row.outboxId,
          idempotencyKey: row.intentKey,
          detail: { workflowName: opts.workflowName },
        });
      } catch { /* journal 写失败不伪造送达，继续主投递流程 */ }
    }
    try {
      const result = await opts.startWorkflow(opts.workflowName, row.intentKey, row.payload);
      opts.db.markOutboxDelivered(row.outboxId, result.runId);
      if (opts.actionJournal) {
        try {
          opts.actionJournal.recordReceipt(journalActionId, {
            status: "CONFIRMED", receiptRef: result.runId, tsUtc: new Date().toISOString(),
            receiptJson: { outboxId: row.outboxId, intentKey: row.intentKey, runId: result.runId },
          });
        } catch { /* ignore */ }
      }
      delivered += 1;
    } catch {
      opts.db.markOutboxAttempt(row.outboxId);
      failed += 1;
    }
  }

  return { attempted: pending.length, delivered, failed };
}
