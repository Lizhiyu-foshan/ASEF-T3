export interface BatchSpec {
  batchId: string;
  target: number;
}

export interface BatchState {
  batchId: string;
  target: number;
  state: "PENDING" | "OBSERVED";
  observedSamples?: number;
}

export type PromotionState = "RUNNING" | "HOLD" | "STOPPED" | "COMPLETED";

export interface PromotionSnapshot {
  promotionId: string;
  releaseId: string;
  digest: string;
  state: PromotionState;
  currentIndex: number;
  batches: readonly BatchState[];
  stopReason?: "METRIC_BREACH" | "LATENCY_BREACH" | "READBACK_MISMATCH";
}

export interface ObservationInput {
  samples: number;
  metricsOk: boolean;
  latencyOk: boolean;
}

type StopReason = NonNullable<PromotionSnapshot["stopReason"]>;

type ObservationErrorCode =
  | "UNKNOWN_PROMOTION"
  | "INVALID_INPUT"
  | "NO_PENDING_BATCH"
  | "SAMPLE_SHORTFALL"
  | "METRIC_BREACH"
  | "LATENCY_BREACH"
  | "TERMINAL";

export interface PromotionGate {
  start(p: {
    promotionId: string;
    releaseId: string;
    digest: string;
    batches: readonly BatchSpec[];
  }):
    | { ok: true; firstBatchId: string }
    | { ok: false; code: "DUPLICATE_PROMOTION" | "INVALID_INPUT" | "INVALID_BATCHES" };

  readback(promotionId: string, observedDigest: string):
    | { ok: true; currentIndex: number }
    | { ok: false; code: "UNKNOWN_PROMOTION" | "INVALID_INPUT" | "READBACK_MISMATCH" };

  recordObservation(promotionId: string, obs: ObservationInput):
    | { ok: true; batchId: string; batchState: "OBSERVED"; promotionState: PromotionState }
    | { ok: false; code: Exclude<ObservationErrorCode, "SAMPLE_SHORTFALL"> }
    | {
        ok: false;
        code: "SAMPLE_SHORTFALL";
        batchId: string;
        batchState: "PENDING";
        promotionState: "HOLD";
      };

  advance(promotionId: string):
    | { ok: true; state: "RUNNING" | "COMPLETED"; currentBatchId: string | undefined }
    | { ok: false; code: "UNKNOWN_PROMOTION" | "NOT_OBSERVED" | "READBACK_REQUIRED" | "TERMINAL" };

  state(promotionId: string): PromotionSnapshot | undefined;
}

interface PromotionRecord {
  promotionId: string;
  releaseId: string;
  digest: string;
  state: PromotionState;
  currentIndex: number;
  batches: BatchState[];
  readbackCredential?: { batchIndex: number; digest: string };
  stopReason?: StopReason;
}

const SHA256 = /^sha256:[0-9a-f]{64}$/;

export function createPromotion(config: { minSamples?: number } = {}): PromotionGate {
  const minSamples = config.minSamples ?? 500;
  const promotions = new Map<string, PromotionRecord>();

  return {
    start({ promotionId, releaseId, digest, batches }) {
      if (!promotionId || !releaseId || !digest) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (!SHA256.test(digest)) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (batches.length === 0) {
        return { ok: false, code: "INVALID_BATCHES" };
      }

      const batchIds = new Set<string>();
      let previousTarget: number | undefined;
      for (const batch of batches) {
        if (
          !batch.batchId ||
          batchIds.has(batch.batchId) ||
          !Number.isInteger(batch.target) ||
          batch.target < 1 ||
          (previousTarget !== undefined && batch.target <= previousTarget)
        ) {
          return { ok: false, code: "INVALID_BATCHES" };
        }
        batchIds.add(batch.batchId);
        previousTarget = batch.target;
      }

      if (promotions.has(promotionId)) {
        return { ok: false, code: "DUPLICATE_PROMOTION" };
      }

      promotions.set(promotionId, {
        promotionId,
        releaseId,
        digest,
        state: "RUNNING",
        currentIndex: 0,
        batches: batches.map((batch) => ({
          batchId: batch.batchId,
          target: batch.target,
          state: "PENDING",
        })),
      });
      return { ok: true, firstBatchId: batches[0]!.batchId };
    },

    readback(promotionId, observedDigest) {
      if (!promotionId || !observedDigest) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      const promotion = promotions.get(promotionId);
      if (promotion === undefined) {
        return { ok: false, code: "UNKNOWN_PROMOTION" };
      }
      if (observedDigest !== promotion.digest) {
        delete promotion.readbackCredential;
        promotion.state = "STOPPED";
        promotion.stopReason = "READBACK_MISMATCH";
        return { ok: false, code: "READBACK_MISMATCH" };
      }
      promotion.readbackCredential = {
        batchIndex: promotion.currentIndex,
        digest: observedDigest,
      };
      return { ok: true, currentIndex: promotion.currentIndex };
    },

    recordObservation(promotionId, obs) {
      if (
        !Number.isInteger(obs.samples) ||
        obs.samples <= 0 ||
        typeof obs.metricsOk !== "boolean" ||
        typeof obs.latencyOk !== "boolean"
      ) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      const promotion = promotions.get(promotionId);
      if (promotion === undefined) {
        return { ok: false, code: "UNKNOWN_PROMOTION" };
      }
      if (promotion.state === "STOPPED" || promotion.state === "COMPLETED") {
        return { ok: false, code: "TERMINAL" };
      }

      const batch = promotion.batches[promotion.currentIndex];
      if (batch === undefined || batch.state === "OBSERVED") {
        return { ok: false, code: "NO_PENDING_BATCH" };
      }
      if (obs.samples < minSamples) {
        promotion.state = "HOLD";
        return {
          ok: false,
          code: "SAMPLE_SHORTFALL",
          batchId: batch.batchId,
          batchState: "PENDING",
          promotionState: "HOLD",
        };
      }
      if (!obs.metricsOk) {
        promotion.state = "STOPPED";
        promotion.stopReason = "METRIC_BREACH";
        return { ok: false, code: "METRIC_BREACH" };
      }
      if (!obs.latencyOk) {
        promotion.state = "STOPPED";
        promotion.stopReason = "LATENCY_BREACH";
        return { ok: false, code: "LATENCY_BREACH" };
      }

      batch.state = "OBSERVED";
      batch.observedSamples = obs.samples;
      promotion.state = "RUNNING";
      return {
        ok: true,
        batchId: batch.batchId,
        batchState: "OBSERVED",
        promotionState: promotion.state,
      };
    },

    advance(promotionId) {
      const promotion = promotions.get(promotionId);
      if (promotion === undefined) {
        return { ok: false, code: "UNKNOWN_PROMOTION" };
      }
      if (promotion.state === "STOPPED" || promotion.state === "COMPLETED") {
        return { ok: false, code: "TERMINAL" };
      }

      const batch = promotion.batches[promotion.currentIndex];
      if (batch?.state !== "OBSERVED") {
        return { ok: false, code: "NOT_OBSERVED" };
      }
      const credential = promotion.readbackCredential;
      if (
        credential === undefined ||
        credential.batchIndex !== promotion.currentIndex ||
        credential.digest !== promotion.digest
      ) {
        return { ok: false, code: "READBACK_REQUIRED" };
      }
      delete promotion.readbackCredential;

      if (promotion.currentIndex === promotion.batches.length - 1) {
        promotion.state = "COMPLETED";
        promotion.currentIndex = promotion.batches.length;
        return { ok: true, state: "COMPLETED", currentBatchId: undefined };
      }

      promotion.currentIndex += 1;
      promotion.state = "RUNNING";
      return {
        ok: true,
        state: "RUNNING",
        currentBatchId: promotion.batches[promotion.currentIndex]!.batchId,
      };
    },

    state(promotionId) {
      const promotion = promotions.get(promotionId);
      if (promotion === undefined) return undefined;

      return {
        promotionId: promotion.promotionId,
        releaseId: promotion.releaseId,
        digest: promotion.digest,
        state: promotion.state,
        currentIndex: promotion.currentIndex,
        batches: promotion.batches.map((batch) => ({ ...batch })),
        ...(promotion.stopReason === undefined ? {} : { stopReason: promotion.stopReason }),
      };
    },
  };
}
