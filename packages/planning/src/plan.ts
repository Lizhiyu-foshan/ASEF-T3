import { createHash } from "node:crypto";

export interface AcceptanceCriterion {
  acId: string;
  sourceClaimIds: string[];
}

export interface ImplementationStep {
  stepId: string;
  acIds: string[];
  dependsOn: string[];
  writeScope: string[];
  budgetMinutes: number;
  checkIds: string[];
  recovery: string;
}

export interface BuildImplementationPlanInput {
  planId: string;
  acs: AcceptanceCriterion[];
  steps: ImplementationStep[];
}

export interface ImplementationPlan {
  planId: string;
  steps: ImplementationStep[];
  digest: string;
}

export type PlanErrorCode =
  | "PLAN_CYCLE_REJECTED"
  | "WRITE_SCOPE_CONFLICT"
  | "AC_NOT_COVERED"
  | "UNKNOWN_AC_REF"
  | "INVALID_INPUT";

export type BuildImplementationPlanResult =
  | { ok: true; plan: ImplementationPlan }
  | { ok: false; code: PlanErrorCode };

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

function digestPlan(planId: string, steps: ImplementationStep[]): string {
  const sortedSteps = steps
    .map((step) => ({
      ...step,
      acIds: [...step.acIds],
      dependsOn: [...step.dependsOn],
      writeScope: [...step.writeScope],
      checkIds: [...step.checkIds],
    }))
    .sort((left, right) => (left.stepId < right.stepId ? -1 : left.stepId > right.stepId ? 1 : 0));
  const normalized = JSON.stringify(canonicalize({ planId, steps: sortedSteps }));
  return `sha256:${createHash("sha256").update(normalized).digest("hex")}`;
}

export function buildImplementationPlan(
  input: BuildImplementationPlanInput,
): BuildImplementationPlanResult {
  if (
    input === null ||
    typeof input !== "object" ||
    typeof input.planId !== "string" ||
    input.planId.trim() === "" ||
    !Array.isArray(input.acs) ||
    !Array.isArray(input.steps)
  ) {
    return { ok: false, code: "INVALID_INPUT" };
  }

  for (const ac of input.acs) {
    if (
      ac === null ||
      typeof ac !== "object" ||
      typeof ac.acId !== "string" ||
      ac.acId.trim() === "" ||
      !isStringArray(ac.sourceClaimIds)
    ) {
      return { ok: false, code: "INVALID_INPUT" };
    }
  }

  for (const step of input.steps) {
    if (
      step === null ||
      typeof step !== "object" ||
      typeof step.stepId !== "string" ||
      step.stepId.trim() === "" ||
      !isStringArray(step.acIds) ||
      !isStringArray(step.dependsOn) ||
      !isStringArray(step.writeScope) ||
      typeof step.budgetMinutes !== "number" ||
      !Number.isFinite(step.budgetMinutes) ||
      step.budgetMinutes <= 0 ||
      !isStringArray(step.checkIds) ||
      typeof step.recovery !== "string"
    ) {
      return { ok: false, code: "INVALID_INPUT" };
    }
  }

  const registeredAcIds = new Set(input.acs.map((ac) => ac.acId));
  if (input.steps.some((step) => step.acIds.some((acId) => !registeredAcIds.has(acId)))) {
    return { ok: false, code: "UNKNOWN_AC_REF" };
  }

  const stepById = new Map<string, ImplementationStep>();
  for (const step of input.steps) {
    if (stepById.has(step.stepId)) {
      return { ok: false, code: "INVALID_INPUT" };
    }
    stepById.set(step.stepId, step);
  }
  if (input.steps.some((step) => step.dependsOn.some((stepId) => !stepById.has(stepId)))) {
    return { ok: false, code: "INVALID_INPUT" };
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (stepId: string): boolean => {
    if (visiting.has(stepId)) return true;
    if (visited.has(stepId)) return false;
    const step = stepById.get(stepId);
    if (step === undefined) return false;

    visiting.add(stepId);
    for (const dependencyId of step.dependsOn) {
      if (hasCycle(dependencyId)) return true;
    }
    visiting.delete(stepId);
    visited.add(stepId);
    return false;
  };
  if (input.steps.some((step) => hasCycle(step.stepId))) {
    return { ok: false, code: "PLAN_CYCLE_REJECTED" };
  }

  const scopeOwners = new Map<string, string>();
  for (const step of input.steps) {
    for (const scope of step.writeScope) {
      const owner = scopeOwners.get(scope);
      if (owner !== undefined && owner !== step.stepId) {
        return { ok: false, code: "WRITE_SCOPE_CONFLICT" };
      }
      scopeOwners.set(scope, step.stepId);
    }
  }

  const coveredAcIds = new Set(input.steps.flatMap((step) => step.acIds));
  if (input.acs.some((ac) => !coveredAcIds.has(ac.acId))) {
    return { ok: false, code: "AC_NOT_COVERED" };
  }

  const steps = input.steps.map((step) => ({
    ...step,
    acIds: [...step.acIds],
    dependsOn: [...step.dependsOn],
    writeScope: [...step.writeScope],
    checkIds: [...step.checkIds],
  }));
  return {
    ok: true,
    plan: {
      planId: input.planId,
      steps,
      digest: digestPlan(input.planId, steps),
    },
  };
}
