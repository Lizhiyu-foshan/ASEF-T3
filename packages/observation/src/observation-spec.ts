export interface ObservationBatch {
  batchId: string;
  targetPercent: number;
  minSamples: number;
  windowMinutes: number;
}

export interface ObservationSpecInput {
  releaseId: string;
  batches: readonly ObservationBatch[];
  metrics: {
    maxErrorRatePercent: number;
    p95Ms: number;
  };
  query: {
    source: string;
    stepSeconds: number;
  };
}

export interface ObservationSpec {
  releaseId: string;
  batches: ObservationBatch[];
  metrics: {
    maxErrorRatePercent: number;
    p95Ms: number;
  };
  query: {
    source: string;
    stepSeconds: number;
  };
}

export type ObservationSpecResult =
  | { ok: true; spec: ObservationSpec }
  | { ok: false; code: "INVALID_INPUT" };

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function isValidObservationBatch(batch: ObservationBatch): boolean {
  return (
    batch.batchId.length > 0 &&
    isPositiveFinite(batch.targetPercent) &&
    batch.targetPercent <= 100 &&
    isPositiveFinite(batch.minSamples) &&
    isPositiveFinite(batch.windowMinutes)
  );
}

export function buildObservationSpec(input: ObservationSpecInput): ObservationSpecResult {
  if (
    !input.releaseId ||
    input.batches.length === 0 ||
    !input.batches.every(isValidObservationBatch) ||
    !Number.isFinite(input.metrics.maxErrorRatePercent) ||
    input.metrics.maxErrorRatePercent < 0 ||
    !isPositiveFinite(input.metrics.p95Ms) ||
    !input.query.source ||
    !isPositiveFinite(input.query.stepSeconds)
  ) {
    return { ok: false, code: "INVALID_INPUT" };
  }

  return {
    ok: true,
    spec: {
      releaseId: input.releaseId,
      batches: input.batches.map((batch) => ({ ...batch })),
      metrics: { ...input.metrics },
      query: { ...input.query },
    },
  };
}
