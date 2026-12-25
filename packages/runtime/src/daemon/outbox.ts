import type { InboxDb } from "./inbox-db";

export async function dispatchOutbox(opts: {
  db: InboxDb;
  workflowName: string;
  startWorkflow: (name: string, key: string, input: unknown) => Promise<{ runId: string }>;
}): Promise<{ attempted: number; delivered: number; failed: number }> {
  const pending = opts.db.listPendingOutbox();
  let delivered = 0;
  let failed = 0;

  for (const row of pending) {
    try {
      const result = await opts.startWorkflow(opts.workflowName, row.intentKey, row.payload);
      opts.db.markOutboxDelivered(row.outboxId, result.runId);
      delivered += 1;
    } catch {
      opts.db.markOutboxAttempt(row.outboxId);
      failed += 1;
    }
  }

  return { attempted: pending.length, delivered, failed };
}
