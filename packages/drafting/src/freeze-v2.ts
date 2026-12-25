import { canonicalJson, sha256 } from "./draft";
import type { Draft } from "./draft";
import type { Finding } from "./review";
import { freezeDraft } from "./freeze";
import type { Resolution, Signatory, ResolvedFinding } from "./freeze";

export interface FreezeV2Context {
  task_id: string;
  revision: number;
  proposal_ref: string;
  owner_ref: string;
  objective: string;
  non_goals: string[];
  repository: { id: string; base_ref: string; base_sha: string };
  scope: {
    read_paths: string[];
    write_paths: string[];
    network: "none" | "approved-endpoints";
    tools: string[];
    data_class: string;
    harness_external_actions?: string[];
  };
  routing: { allowed_harnesses: string[]; capabilities_by_step?: boolean };
  risk: { ceiling: "L0" | "L1" | "L2" | "L3"; policy_ref: string };
  budget: {
    attempts: number;
    handoffs: number;
    fixes: number;
    active_minutes: number;
    cost_usd_cents: number;
  };
  acceptance_mode: "RULE" | "HUMAN" | "MIXED";
  delivery: {
    target: "EXPORT_ONLY" | "PR_ONLY" | "STAGING" | "PRODUCTION";
    gateway_actions: string[];
    environment_ref?: string;
    observation_ref?: string;
    recovery_ref?: string;
    required_writebacks?: string[];
  };
  checksByAcId?: Record<string, string[]>;
  defaultChecks?: string[];
  stageByAcId?: Record<string, string>;
  judgeByAcId?: Record<string, string>;
  source_refs?: string[];
}

export interface FreezeV2Input {
  draft: Draft;
  findings: Finding[];
  resolutions: Resolution[];
  signatory: Signatory;
  authorizedRoles: readonly string[];
  reviewDigest: string;
  v2: FreezeV2Context;
}

export type FreezeV2ErrorCode =
  | "NO_REVIEW"
  | "REVIEW_DIGEST_MISMATCH"
  | "CONFLICT_UNRESOLVED"
  | "AMBIGUITY_UNRESOLVED"
  | "UNAUTHORIZED_SIGNATORY"
  | "FINDING_DRAFT_MISMATCH"
  | "AC_WITHOUT_CLAIM"
  | "UNKNOWN_CLAIM_REF"
  | "INVALID_V2_FIELD"
  | "CHECKS_REQUIRED";

export interface FreezeV2Trace {
  draftDigest: string;
  reviewDigest: string;
  legacyContractDigest: string;
  findingsResolved: ResolvedFinding[];
}

export type FreezeV2Result =
  | { ok: true; contract: Record<string, unknown>; trace: FreezeV2Trace }
  | { ok: false; code: FreezeV2ErrorCode };

const STAGES = ["CANDIDATE", "PR", "BUILD", "STAGING", "PRODUCTION", "OBSERVATION"] as const;
const JUDGES = ["RULE", "HUMAN", "MIXED"] as const;
const PROPOSAL_REF = /^[A-Za-z0-9._-]+@[0-9]+$/;
const BASE_SHA = /^[0-9a-f]{40}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringArray(value: unknown, minimumLength = 0): value is string[] {
  return Array.isArray(value)
    && value.length >= minimumLength
    && value.every(isNonEmptyString);
}

function isIntegerAtLeast(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum;
}

function isOneOf(value: unknown, allowed: readonly string[]): boolean {
  return typeof value === "string" && allowed.includes(value);
}

function hasValidV2Fields(draft: Draft, v2: FreezeV2Context): boolean {
  if (!isRecord(v2)
    || !isNonEmptyString(draft.projectId)
    || !isNonEmptyString(v2.task_id)
    || !isNonEmptyString(v2.owner_ref)
    || !isNonEmptyString(v2.objective)
    || !isIntegerAtLeast(v2.revision, 1)
    || typeof v2.proposal_ref !== "string"
    || !PROPOSAL_REF.test(v2.proposal_ref)
    || !isStringArray(v2.non_goals)) {
    return false;
  }

  const sourceRefs: unknown = v2.source_refs;
  if (sourceRefs !== undefined && !isStringArray(sourceRefs)) return false;

  const repository: unknown = v2.repository;
  if (!isRecord(repository)
    || !isNonEmptyString(repository.id)
    || !isNonEmptyString(repository.base_ref)
    || typeof repository.base_sha !== "string"
    || !BASE_SHA.test(repository.base_sha)) {
    return false;
  }

  const scope: unknown = v2.scope;
  if (!isRecord(scope)
    || !isStringArray(scope.read_paths)
    || !isStringArray(scope.write_paths, 1)
    || !isOneOf(scope.network, ["none", "approved-endpoints"])
    || !isStringArray(scope.tools, 1)
    || !isNonEmptyString(scope.data_class)
    || (scope.harness_external_actions !== undefined
      && !isStringArray(scope.harness_external_actions))) {
    return false;
  }

  const routing: unknown = v2.routing;
  if (!isRecord(routing)
    || !isStringArray(routing.allowed_harnesses, 1)
    || (routing.capabilities_by_step !== undefined
      && typeof routing.capabilities_by_step !== "boolean")) {
    return false;
  }

  const risk: unknown = v2.risk;
  if (!isRecord(risk)
    || !isOneOf(risk.ceiling, ["L0", "L1", "L2", "L3"])
    || !isNonEmptyString(risk.policy_ref)) {
    return false;
  }

  const budget: unknown = v2.budget;
  if (!isRecord(budget)
    || !isIntegerAtLeast(budget.attempts, 1)
    || !isIntegerAtLeast(budget.handoffs, 0)
    || !isIntegerAtLeast(budget.fixes, 0)
    || !isIntegerAtLeast(budget.active_minutes, 1)
    || !isIntegerAtLeast(budget.cost_usd_cents, 0)) {
    return false;
  }

  if (!isOneOf(v2.acceptance_mode, JUDGES)) return false;

  const delivery: unknown = v2.delivery;
  if (!isRecord(delivery)
    || !isOneOf(delivery.target, ["EXPORT_ONLY", "PR_ONLY", "STAGING", "PRODUCTION"])
    || !isStringArray(delivery.gateway_actions)
    || (delivery.environment_ref !== undefined && !isNonEmptyString(delivery.environment_ref))
    || (delivery.observation_ref !== undefined && !isNonEmptyString(delivery.observation_ref))
    || (delivery.recovery_ref !== undefined && !isNonEmptyString(delivery.recovery_ref))
    || (delivery.required_writebacks !== undefined
      && !isStringArray(delivery.required_writebacks))) {
    return false;
  }

  for (const ac of draft.acs) {
    const stage = v2.stageByAcId?.[ac.acId] ?? "CANDIDATE";
    const judge = v2.judgeByAcId?.[ac.acId] ?? "RULE";
    if (!isOneOf(stage, STAGES) || !isOneOf(judge, JUDGES)) return false;
  }

  return true;
}

export function freezeTaskContractV2(input: FreezeV2Input): FreezeV2Result {
  const frozen = freezeDraft(
    input.draft,
    input.findings,
    input.resolutions,
    input.signatory,
    input.authorizedRoles,
    input.reviewDigest,
  );
  if (!frozen.ok) return { ok: false, code: frozen.code };

  const claimIds = new Set(input.draft.claims.map((claim) => claim.claimId));
  for (const ac of input.draft.acs) {
    if (ac.sourceClaimIds.length === 0) return { ok: false, code: "AC_WITHOUT_CLAIM" };
    if (ac.sourceClaimIds.some((claimId) => !claimIds.has(claimId))) {
      return { ok: false, code: "UNKNOWN_CLAIM_REF" };
    }
  }

  const { draft, v2 } = input;
  if (!hasValidV2Fields(draft, v2)) return { ok: false, code: "INVALID_V2_FIELD" };

  const acceptanceCriteria: Array<Record<string, unknown>> = [];
  for (const ac of draft.acs) {
    const candidate = v2.checksByAcId?.[ac.acId];
    const fallback = v2.defaultChecks;
    let checks: string[];
    if (isStringArray(candidate, 1)) {
      checks = [...candidate];
    } else if (isStringArray(fallback, 1)) {
      checks = [...fallback];
    } else {
      return { ok: false, code: "CHECKS_REQUIRED" };
    }

    acceptanceCriteria.push({
      id: ac.acId,
      given: ac.given,
      when: ac.when,
      then: ac.then,
      claim_refs: [...ac.sourceClaimIds],
      checks,
      stage: v2.stageByAcId?.[ac.acId] ?? "CANDIDATE",
      judge: v2.judgeByAcId?.[ac.acId] ?? "RULE",
    });
  }

  const unsigned: Record<string, unknown> = {
    schema_version: "asef.task/v2",
    project_id: draft.projectId,
    task_id: v2.task_id,
    revision: v2.revision,
    proposal_ref: v2.proposal_ref,
    owner_ref: v2.owner_ref,
    objective: v2.objective,
    non_goals: [...v2.non_goals],
    ...(v2.source_refs === undefined ? {} : { source_refs: [...v2.source_refs] }),
    repository: {
      id: v2.repository.id,
      base_ref: v2.repository.base_ref,
      base_sha: v2.repository.base_sha,
    },
    acceptance_criteria: acceptanceCriteria,
    scope: {
      read_paths: [...v2.scope.read_paths],
      write_paths: [...v2.scope.write_paths],
      network: v2.scope.network,
      tools: [...v2.scope.tools],
      data_class: v2.scope.data_class,
      ...(v2.scope.harness_external_actions === undefined
        ? {}
        : { harness_external_actions: [...v2.scope.harness_external_actions] }),
    },
    routing: {
      allowed_harnesses: [...v2.routing.allowed_harnesses],
      ...(v2.routing.capabilities_by_step === undefined
        ? {}
        : { capabilities_by_step: v2.routing.capabilities_by_step }),
    },
    risk: { ceiling: v2.risk.ceiling, policy_ref: v2.risk.policy_ref },
    budget: {
      attempts: v2.budget.attempts,
      handoffs: v2.budget.handoffs,
      fixes: v2.budget.fixes,
      active_minutes: v2.budget.active_minutes,
      cost_usd_cents: v2.budget.cost_usd_cents,
    },
    acceptance_mode: v2.acceptance_mode,
    delivery: {
      target: v2.delivery.target,
      gateway_actions: [...v2.delivery.gateway_actions],
      ...(v2.delivery.environment_ref === undefined
        ? {}
        : { environment_ref: v2.delivery.environment_ref }),
      ...(v2.delivery.observation_ref === undefined
        ? {}
        : { observation_ref: v2.delivery.observation_ref }),
      ...(v2.delivery.recovery_ref === undefined
        ? {}
        : { recovery_ref: v2.delivery.recovery_ref }),
      ...(v2.delivery.required_writebacks === undefined
        ? {}
        : { required_writebacks: [...v2.delivery.required_writebacks] }),
    },
  };

  const contract = { ...unsigned, contract_hash: sha256(canonicalJson(unsigned)) };
  return {
    ok: true,
    contract,
    trace: {
      draftDigest: draft.contractDigest,
      reviewDigest: input.reviewDigest,
      legacyContractDigest: frozen.frozenContract.contract_digest,
      findingsResolved: frozen.frozenContract.findings_resolved,
    },
  };
}
