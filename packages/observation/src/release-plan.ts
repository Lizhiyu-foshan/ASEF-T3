import {
  isValidObservationBatch,
  type ObservationBatch,
} from "./observation-spec";

export interface PreauthorizedH4 {
  condition: string;
  recoveryPlanId: string;
  signedBy: string;
  at: string;
}

export interface ReleasePlanInput {
  releaseId: string;
  artifactDigest: string;
  batches: readonly ObservationBatch[];
  h3AuthorizationRef: string;
  preauthorizedH4?: PreauthorizedH4;
}

export interface ReleasePlan {
  releaseId: string;
  artifactDigest: string;
  batches: ObservationBatch[];
  h3AuthorizationRef: string;
  preauthorizedH4?: PreauthorizedH4;
}

export type ReleasePlanResult =
  | { ok: true; plan: ReleasePlan }
  | { ok: false; code: "INVALID_INPUT" };

export function buildReleasePlan(input: ReleasePlanInput): ReleasePlanResult {
  if (
    !input.releaseId ||
    !input.artifactDigest ||
    input.batches.length === 0 ||
    !input.batches.every(isValidObservationBatch) ||
    !input.h3AuthorizationRef ||
    (input.preauthorizedH4 !== undefined &&
      (!input.preauthorizedH4.condition ||
        !input.preauthorizedH4.recoveryPlanId ||
        !input.preauthorizedH4.signedBy ||
        !input.preauthorizedH4.at))
  ) {
    return { ok: false, code: "INVALID_INPUT" };
  }

  return {
    ok: true,
    plan: {
      releaseId: input.releaseId,
      artifactDigest: input.artifactDigest,
      batches: input.batches.map((batch) => ({ ...batch })),
      h3AuthorizationRef: input.h3AuthorizationRef,
      ...(input.preauthorizedH4 === undefined
        ? {}
        : { preauthorizedH4: { ...input.preauthorizedH4 } }),
    },
  };
}
