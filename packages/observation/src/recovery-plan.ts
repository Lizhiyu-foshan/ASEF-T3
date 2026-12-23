import { createHash } from "node:crypto";
import type { ReleasePlan } from "./release-plan";

export interface RecoveryPlanInput {
  planId: string;
  validForDigest: string;
  steps: readonly string[];
  maxRecoveryMinutes: number;
}

export interface RecoveryPlan {
  planId: string;
  validForDigest: string;
  steps: string[];
  maxRecoveryMinutes: number;
  digest: string;
}

export interface RecoveryContext {
  releasePlan: ReleasePlan;
  currentDigest: string;
  trigger: string;
  currentDeployment: {
    digest: string;
    irreversibleMigration: boolean;
  };
}

export type RecoveryRejectCode =
  | "NO_PREAUTHORIZED_H4"
  | "H4_CONDITION_MISMATCH"
  | "RECOVERY_PLAN_MISMATCH"
  | "INVALID_FOR_DIGEST"
  | "IRREVERSIBLE_MIGRATION";

export type RecoveryValidation =
  | { ok: true; recoveryAllowed: true }
  | { ok: false; code: RecoveryRejectCode };

export function buildRecoveryPlan(input: RecoveryPlanInput): { plan: RecoveryPlan } {
  const steps = [...input.steps];
  const canonicalJson = JSON.stringify({
    maxRecoveryMinutes: input.maxRecoveryMinutes,
    planId: input.planId,
    steps,
    validForDigest: input.validForDigest,
  });
  const digest = createHash("sha256").update(canonicalJson).digest("hex");

  return {
    plan: {
      planId: input.planId,
      validForDigest: input.validForDigest,
      steps,
      maxRecoveryMinutes: input.maxRecoveryMinutes,
      digest: `sha256:${digest}`,
    },
  };
}

export function validateRecoveryPlan(
  plan: RecoveryPlan,
  context: RecoveryContext,
): RecoveryValidation {
  const preauthorizedH4 = context.releasePlan.preauthorizedH4;
  if (preauthorizedH4 === undefined) {
    return { ok: false, code: "NO_PREAUTHORIZED_H4" };
  }
  if (preauthorizedH4.condition !== context.trigger) {
    return { ok: false, code: "H4_CONDITION_MISMATCH" };
  }
  if (preauthorizedH4.recoveryPlanId !== plan.planId) {
    return { ok: false, code: "RECOVERY_PLAN_MISMATCH" };
  }
  if (plan.validForDigest !== context.currentDigest) {
    return { ok: false, code: "INVALID_FOR_DIGEST" };
  }
  if (context.currentDeployment.irreversibleMigration) {
    return { ok: false, code: "IRREVERSIBLE_MIGRATION" };
  }
  return { ok: true, recoveryAllowed: true };
}
