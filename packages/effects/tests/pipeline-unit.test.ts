import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { openEffectStore } from "../src/effects";
import {
  determineCandidate,
  runExportPipeline,
  type CheckResult,
  type PipelineSteps,
} from "../src/pipeline";

const digest = `sha256:${"c".repeat(64)}`;
const contract = {
  contractId: "contract-pipeline",
  digest,
  target: "EXPORT_ONLY" as const,
};
const baseOpKey = `export.write/${contract.contractId}/${digest}`;

function check(overrides: Partial<CheckResult> = {}): CheckResult {
  return {
    checkId: "unit",
    status: "PASS",
    exitCode: 0,
    durationMs: 1,
    startedUtc: "2026-12-23T00:00:00Z",
    endedUtc: "2026-12-23T00:00:01Z",
    outputHash: digest,
    ...overrides,
  };
}

function fixture() {
  const dir = mkdtempSync(`${tmpdir()}/m801-pipeline-unit-`);
  return { dir, store: openEffectStore(`${dir}/effects.db`) };
}

describe("inline candidate semantics", () => {
  it("rejects empty, conflicting, and zero-test evidence", () => {
    expect(determineCandidate([]).candidate).toBe(false);
    expect(determineCandidate([
      check(),
      check({ status: "FAIL", exitCode: 1 }),
    ]).candidate).toBe(false);
    expect(determineCandidate([
      check({ testCounts: { executed: 0, passed: 0 } }),
    ]).candidate).toBe(false);
    expect(determineCandidate([
      check(),
      check({ checkId: "typecheck" }),
    ]).candidate).toBe(true);
    expect(determineCandidate([check()], ["unit", "missing"]))
      .toMatchObject({ candidate: false, missing: ["missing"] });
    expect(determineCandidate([
      check(),
      check({ checkId: "optional", status: "FAIL" }),
    ], ["unit"]).candidate).toBe(true);
  });
});

describe("EXPORT_ONLY pipeline resume and retry", () => {
  it("reuses an executed receipt without rerunning checks or export", () => {
    const { dir, store } = fixture();
    try {
      let checks = 0;
      let exports = 0;
      const steps: PipelineSteps = {
        runChecks: () => {
          checks += 1;
          return [check()];
        },
        export: () => {
          exports += 1;
          return { artifactDigest: digest };
        },
      };
      const first = runExportPipeline({ store, contract, steps });
      const second = runExportPipeline({ store, contract, steps });
      expect(first).toMatchObject({ ok: true, reused: false, receiptRef: digest });
      expect(second).toMatchObject({ ok: true, reused: true, receiptRef: digest });
      expect(checks).toBe(1);
      expect(exports).toBe(1);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not replay an unknown outcome; after RESULT_ABSENT it uses retry-1", () => {
    const { dir, store } = fixture();
    try {
      let exports = 0;
      let failNext = true;
      const steps: PipelineSteps = {
        runChecks: () => [check()],
        export: () => {
          exports += 1;
          if (failNext) {
            failNext = false;
            throw new Error("receipt lost");
          }
          return { artifactDigest: digest };
        },
      };
      expect(runExportPipeline({ store, contract, steps }))
        .toMatchObject({ ok: false, code: "RECEIPT_UNKNOWN" });
      expect(runExportPipeline({ store, contract, steps }))
        .toMatchObject({ ok: false, code: "RECONCILIATION_REQUIRED" });
      expect(exports).toBe(1);

      expect(store.reconcile(baseOpKey, { kind: "RESULT_ABSENT" }))
        .toMatchObject({ ok: true, state: "FAILED" });
      const retried = runExportPipeline({ store, contract, steps });
      expect(retried).toMatchObject({
        ok: true,
        opKey: `${baseOpKey}/retry-1`,
        receiptRef: digest,
      });
      expect(store.effectState(`${baseOpKey}/retry-1`)).toMatchObject({
        state: "EXECUTED",
        attempts: 1,
      });
      expect(exports).toBe(2);

      expect(runExportPipeline({
        store,
        contract,
        steps: {
          runChecks: () => {
            throw new Error("fresh checks must not invalidate a receipt");
          },
          export: steps.export,
        },
      })).toMatchObject({ ok: true, opKey: `${baseOpKey}/retry-1`, reused: true });
      expect(exports).toBe(2);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed retry reaches the finite retry limit without another export", () => {
    const { dir, store } = fixture();
    try {
      let exports = 0;
      const steps: PipelineSteps = {
        runChecks: () => [check()],
        export: () => {
          exports += 1;
          throw new Error("confirmed failure setup");
        },
      };
      runExportPipeline({ store, contract, steps });
      store.reconcile(baseOpKey, { kind: "RESULT_ABSENT" });
      runExportPipeline({ store, contract, steps });
      expect(exports).toBe(2);
      store.reconcile(`${baseOpKey}/retry-1`, { kind: "RESULT_ABSENT" });

      expect(runExportPipeline({ store, contract, steps }))
        .toMatchObject({ ok: false, code: "RETRY_LIMIT_EXCEEDED" });
      expect(exports).toBe(2);
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
