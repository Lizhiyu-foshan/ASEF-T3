import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { openEffectStore, type RecordIntentInput } from "../src/effects";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");
const digest = `sha256:${"b".repeat(64)}`;
const opKey = `export.write/contract-unit/${digest}`;

function intent(overrides: Partial<RecordIntentInput> = {}): RecordIntentInput {
  return {
    opKey,
    action: "export.write",
    target: "EXPORT_ONLY",
    paramsDigest: digest,
    authorizationRef: "contract-unit/EXPORT_ONLY",
    ...overrides,
  };
}

function fixture() {
  const dir = mkdtempSync(`${tmpdir()}/m801-unit-`);
  const path = `${dir}/effects.db`;
  return { dir, path, store: openEffectStore(path) };
}

describe("EffectStore unit boundaries", () => {
  it("passes the recorded tuple and makes repeated dispatch idempotent", () => {
    const { dir, store } = fixture();
    try {
      const created = store.recordIntent(intent());
      if (!created.ok) throw new Error(created.code);
      store.confirmOutbox(created.effectId);
      const args: string[][] = [];
      const first = store.dispatch(created.effectId, (...values) => {
        args.push(values);
        return { receiptRef: "receipt-unit" };
      });
      const second = store.dispatch(created.effectId, (...values) => {
        args.push(values);
        return { receiptRef: "must-not-replace" };
      });
      expect(first).toMatchObject({ ok: true, receiptRef: "receipt-unit" });
      expect(second).toMatchObject({ ok: true, receiptRef: "receipt-unit" });
      expect(args).toEqual([["export.write", "EXPORT_ONLY", digest]]);
      expect(store.effectState(opKey)).toMatchObject({
        state: "EXECUTED",
        receiptRef: "receipt-unit",
        attempts: 0,
      });
      expect(store.recordIntent(intent({ opKey: `${opKey}/retry-1` })))
        .toMatchObject({ ok: false, code: "RETRY_NOT_ALLOWED" });
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("marks executor exceptions unknown and requires a probe before completion", () => {
    const { dir, path, store } = fixture();
    try {
      const created = store.recordIntent(intent());
      if (!created.ok) throw new Error(created.code);
      store.confirmOutbox(created.effectId);
      const failed = store.dispatch(created.effectId, () => {
        throw new Error("platform timeout");
      });
      expect(failed).toMatchObject({ ok: false, code: "RECEIPT_UNKNOWN" });
      expect(store.effectState(opKey)?.state).toBe("RECEIPT_UNKNOWN");
      store.close();

      const resumed = openEffectStore(path);
      try {
        let calls = 0;
        const replay = resumed.dispatch(created.effectId, () => {
          calls += 1;
          return { receiptRef: "unsafe-replay" };
        });
        expect(replay).toMatchObject({ ok: false, code: "RECEIPT_UNKNOWN" });
        expect(calls).toBe(0);
        expect(resumed.reconcile(opKey, {
          kind: "RESULT_EXISTS",
          receiptRef: "platform-result",
        })).toMatchObject({ ok: true, state: "EXECUTED" });
        expect(resumed.effectState(opKey)?.receiptRef).toBe("platform-result");
      } finally {
        resumed.close();
      }
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects an outbox/effect snapshot mismatch without executing", () => {
    const { dir, path, store } = fixture();
    try {
      const created = store.recordIntent(intent());
      if (!created.ok) throw new Error(created.code);
      store.confirmOutbox(created.effectId);
      store.close();

      const db = new DatabaseSync(path);
      db.prepare("UPDATE outbox SET target = ? WHERE effect_id = ?")
        .run("tampered-target", created.effectId);
      db.close();

      const reopened = openEffectStore(path);
      try {
        let calls = 0;
        const result = reopened.dispatch(created.effectId, () => {
          calls += 1;
          return { receiptRef: "not-allowed" };
        });
        expect(result).toMatchObject({ ok: false, code: "DISPATCH_MISMATCH" });
        expect(calls).toBe(0);
        expect(reopened.effectState(opKey)?.state).toBe("OUTBOX_CONFIRMED");
        expect(reopened.reconcile(opKey, { kind: "RESULT_ABSENT" }))
          .toMatchObject({ ok: false, code: "INVALID_STATE" });
      } finally {
        reopened.close();
      }
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("freezes unknowable outcomes against dispatch and further reconciliation", () => {
    const { dir, store } = fixture();
    try {
      const created = store.recordIntent(intent());
      if (!created.ok) throw new Error(created.code);
      store.confirmOutbox(created.effectId);
      expect(store.dispatchUnrecorded(created.effectId, () => "external-object"))
        .toMatchObject({ ok: true, state: "RECEIPT_UNKNOWN" });
      expect(store.reconcile(opKey, {
        kind: "UNKNOWABLE",
        reason: "platform audit unavailable",
      })).toMatchObject({ ok: true, state: "FROZEN_H4" });

      let calls = 0;
      expect(store.dispatch(created.effectId, () => {
        calls += 1;
        return { receiptRef: "forbidden" };
      })).toMatchObject({ ok: false, code: "EFFECT_FROZEN" });
      expect(store.reconcile(opKey, {
        kind: "RESULT_ABSENT",
      })).toMatchObject({ ok: false, code: "EFFECT_FROZEN" });
      expect(calls).toBe(0);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not report success if reconciliation wins the receipt commit race", () => {
    const { dir, store } = fixture();
    try {
      const created = store.recordIntent(intent());
      if (!created.ok) throw new Error(created.code);
      store.confirmOutbox(created.effectId);
      const result = store.dispatch(created.effectId, () => {
        expect(store.reconcile(opKey, {
          kind: "UNKNOWABLE",
          reason: "concurrent human review",
        })).toMatchObject({ ok: true, state: "FROZEN_H4" });
        return { receiptRef: "late-receipt" };
      });
      expect(result).toMatchObject({ ok: false, code: "RECEIPT_NOT_COMMITTED" });
      expect(store.effectState(opKey)?.state).toBe("FROZEN_H4");
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses retry suffixes as traceable retry ordinals", () => {
    const { dir, store } = fixture();
    try {
      const base = store.recordIntent(intent());
      if (!base.ok) throw new Error(base.code);
      store.confirmOutbox(base.effectId);
      store.dispatchUnrecorded(base.effectId, () => "absent-object");
      expect(store.reconcile(opKey, { kind: "RESULT_ABSENT" }))
        .toMatchObject({ ok: true, state: "FAILED", attempts: 0 });

      const retry = store.recordIntent(intent({ opKey: `${opKey}/retry-1` }));
      expect(retry).toMatchObject({ ok: true, attempts: 1 });
      expect(store.recordIntent(intent({ opKey: `${opKey}/retry-1` })))
        .toMatchObject({ ok: false, code: "DUPLICATE_OP_KEY" });
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
