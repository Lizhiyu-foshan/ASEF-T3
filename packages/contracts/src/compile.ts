import { validateTaskContract } from "./validate";
import { computeContractHash, canonicalJson, sha256Hex } from "./digest";

export interface TaskV2CompileInput {
  project_id: string;
  task_id: string;
  revision: number;
  proposal_ref: string;
  owner_ref: string;
  source_refs?: string[];
  objective: string;
  non_goals: string[];
  repository: { id: string; base_ref: string; base_sha: string };
  acceptance_criteria: Array<{
    id: string;
    given: string;
    when: string;
    then: string;
    checks: string[];
    stage?: string;
    judge?: string;
    claim_refs?: string[];
  }>;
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
}

export type CompileResult =
  | { ok: true; contract: Record<string, any> }
  | { ok: false; code: string; missing?: string[]; errors?: string[] };

export interface LegacyFreeze {
  contract_id?: string;
  acceptance_criteria: Array<{
    ac_id: string;
    given: string;
    when: string;
    then: string;
    source_claims?: string[];
  }>;
  [key: string]: unknown;
}

export type MigrateLegacyInput = {
  frozen: LegacyFreeze;
  project_id: string;
  proposal_ref: string;
  objective: string;
  repository: TaskV2CompileInput["repository"];
  scope: TaskV2CompileInput["scope"];
  delivery: TaskV2CompileInput["delivery"];
  checksByAcId: Record<string, string[]>;
  non_goals?: string[];
  task_id?: string;
  owner_ref?: string;
  revision?: number;
  routing?: TaskV2CompileInput["routing"];
  budget?: TaskV2CompileInput["budget"];
};

export interface H1Binding {
  kind: "H1";
  proposal_ref: string;
  contract_hashes: string[];
  binding_digest: string;
}

export interface H2Binding {
  kind: "H2";
  proposal_ref: string;
  package_hash: string;
  contract_hashes: string[];
  plan_hash: string;
  test_digest: string;
  config_digest: string;
  binding_digest: string;
}

const BASE_SHA_PATTERN = /^[0-9a-f]{40}$/;
const ZERO_BASE_SHA = "0".repeat(40);

function asRecord(value: unknown): Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

function setIfDefined(target: Record<string, any>, key: string, value: unknown): void {
  if (value !== undefined) target[key] = value;
}

function collectMissingFields(input: TaskV2CompileInput): string[] {
  const missing: string[] = [];
  const repository = asRecord(input.repository);
  const scope = asRecord(input.scope);
  const risk = asRecord(input.risk);
  const routing = asRecord(input.routing);
  const delivery = asRecord(input.delivery);

  const requireString = (value: unknown, path: string): void => {
    if (typeof value !== "string" || value.trim().length === 0) missing.push(path);
  };
  const requireArray = (value: unknown, path: string): void => {
    if (!Array.isArray(value)) missing.push(path);
  };

  requireString(input.project_id, "project_id");
  requireString(input.task_id, "task_id");
  requireString(input.proposal_ref, "proposal_ref");
  requireString(input.owner_ref, "owner_ref");
  requireString(input.objective, "objective");
  requireString(repository.id, "repository.id");
  requireString(repository.base_ref, "repository.base_ref");
  requireString(repository.base_sha, "repository.base_sha");
  requireString(scope.data_class, "scope.data_class");
  requireString(risk.policy_ref, "risk.policy_ref");

  requireArray(input.non_goals, "non_goals");
  requireArray(input.acceptance_criteria, "acceptance_criteria");
  requireArray(scope.read_paths, "scope.read_paths");
  requireArray(scope.write_paths, "scope.write_paths");
  requireArray(scope.tools, "scope.tools");
  requireArray(routing.allowed_harnesses, "routing.allowed_harnesses");
  requireArray(delivery.gateway_actions, "delivery.gateway_actions");

  if (Array.isArray(input.acceptance_criteria)) {
    if (input.acceptance_criteria.length === 0) missing.push("acceptance_criteria");
    input.acceptance_criteria.forEach((criterion, index) => {
      const checks = asRecord(criterion).checks;
      if (!Array.isArray(checks) || checks.length === 0) {
        missing.push(`acceptance_criteria[${index}].checks`);
      }
    });
  }

  return missing;
}

export function compileToTaskV2(input: TaskV2CompileInput): CompileResult {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, code: "INVALID_INPUT" };
  }

  const baseSha = asRecord(input.repository).base_sha;
  if (baseSha === ZERO_BASE_SHA) return { ok: false, code: "ZERO_BASE_SHA" };
  if (
    (typeof baseSha === "string" && baseSha.trim().length > 0 && !BASE_SHA_PATTERN.test(baseSha)) ||
    (baseSha !== undefined && baseSha !== null && typeof baseSha !== "string")
  ) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      errors: ["repository.base_sha must match ^[0-9a-f]{40}$"],
    };
  }

  const missing = collectMissingFields(input);
  if (missing.length > 0) return { ok: false, code: "MISSING_FIELDS", missing };

  const repository = asRecord(input.repository);
  const scope = asRecord(input.scope);
  const routing = asRecord(input.routing);
  const risk = asRecord(input.risk);
  const budget = asRecord(input.budget);
  const delivery = asRecord(input.delivery);

  const contract: Record<string, any> = {
    schema_version: "asef.task/v2",
    project_id: input.project_id,
    task_id: input.task_id,
    revision: input.revision,
    proposal_ref: input.proposal_ref,
    owner_ref: input.owner_ref,
    objective: input.objective,
    non_goals: input.non_goals,
    repository: {
      id: repository.id,
      base_ref: repository.base_ref,
      base_sha: repository.base_sha,
    },
    acceptance_criteria: input.acceptance_criteria.map((criterion) => {
      const source = asRecord(criterion);
      const mapped: Record<string, any> = {
        id: source.id,
        given: source.given,
        when: source.when,
        then: source.then,
        checks: source.checks,
        stage: source.stage === undefined ? "CANDIDATE" : source.stage,
        judge: source.judge === undefined ? "RULE" : source.judge,
      };
      setIfDefined(mapped, "claim_refs", source.claim_refs);
      return mapped;
    }),
    scope: {
      read_paths: scope.read_paths,
      write_paths: scope.write_paths,
      network: scope.network,
      tools: scope.tools,
      data_class: scope.data_class,
    },
    routing: { allowed_harnesses: routing.allowed_harnesses },
    risk: { ceiling: risk.ceiling, policy_ref: risk.policy_ref },
    budget: {
      attempts: budget.attempts,
      handoffs: budget.handoffs,
      fixes: budget.fixes,
      active_minutes: budget.active_minutes,
      cost_usd_cents: budget.cost_usd_cents,
    },
    acceptance_mode: input.acceptance_mode,
    delivery: {
      target: delivery.target,
      gateway_actions: delivery.gateway_actions,
    },
  };

  setIfDefined(contract, "source_refs", input.source_refs);
  setIfDefined(contract.scope, "harness_external_actions", scope.harness_external_actions);
  setIfDefined(contract.routing, "capabilities_by_step", routing.capabilities_by_step);
  setIfDefined(contract.delivery, "environment_ref", delivery.environment_ref);
  setIfDefined(contract.delivery, "observation_ref", delivery.observation_ref);
  setIfDefined(contract.delivery, "recovery_ref", delivery.recovery_ref);
  setIfDefined(contract.delivery, "required_writebacks", delivery.required_writebacks);

  contract.contract_hash = computeContractHash(contract);
  const validation = validateTaskContract(contract);
  if (!validation.ok) {
    return { ok: false, code: "SCHEMA_INVALID", errors: validation.errors };
  }
  return { ok: true, contract };
}

export function migrateLegacyFreeze(input: MigrateLegacyInput): CompileResult {
  const frozen = input.frozen;
  return compileToTaskV2({
    project_id: input.project_id,
    task_id: input.task_id ?? frozen.contract_id ?? `task-${input.project_id}`,
    revision: input.revision ?? 1,
    proposal_ref: input.proposal_ref,
    owner_ref: input.owner_ref ?? "unassigned-owner",
    objective: input.objective,
    non_goals: input.non_goals ?? [],
    repository: input.repository,
    acceptance_criteria: frozen.acceptance_criteria.map((criterion) => ({
      id: criterion.ac_id,
      given: criterion.given,
      when: criterion.when,
      then: criterion.then,
      checks: input.checksByAcId?.[criterion.ac_id] ?? [],
      claim_refs: criterion.source_claims,
      stage: "CANDIDATE",
      judge: "RULE",
    })),
    scope: input.scope,
    routing: input.routing ?? {
      allowed_harnesses: ["codex", "acpRegistry_kimicode"],
    },
    risk: { ceiling: "L1", policy_ref: "rule:asef-policy-v1" },
    budget: input.budget ?? {
      attempts: 3,
      handoffs: 2,
      fixes: 2,
      active_minutes: 60,
      cost_usd_cents: 500,
    },
    acceptance_mode: "MIXED",
    delivery: input.delivery,
  });
}

export function computePackageHash(manifest: Record<string, unknown>): string {
  const payload = { ...manifest };
  delete payload.package_hash;
  delete payload.signatures;
  delete payload.cache;
  return `sha256:${sha256Hex(canonicalJson(payload))}`;
}

function sortedContractHashes(contracts: Array<Record<string, unknown>>): string[] {
  return [...new Set(contracts.map((contract) => computeContractHash(contract)))].sort();
}

function bindingDigest(payload: Record<string, unknown>): string {
  return `sha256:${sha256Hex(canonicalJson(payload))}`;
}

export function bindH1(input: {
  proposalRef: string;
  contracts: Array<Record<string, unknown>>;
}): H1Binding {
  const payload = {
    kind: "H1" as const,
    proposal_ref: input.proposalRef,
    contract_hashes: sortedContractHashes(input.contracts),
  };
  return { ...payload, binding_digest: bindingDigest(payload) };
}

export function bindH2(input: {
  proposalRef: string;
  packageHash: string;
  contracts: Array<Record<string, unknown>>;
  planHash: string;
  testDigest: string;
  configDigest: string;
}): H2Binding {
  const payload = {
    kind: "H2" as const,
    proposal_ref: input.proposalRef,
    package_hash: input.packageHash,
    contract_hashes: sortedContractHashes(input.contracts),
    plan_hash: input.planHash,
    test_digest: input.testDigest,
    config_digest: input.configDigest,
  };
  return { ...payload, binding_digest: bindingDigest(payload) };
}
