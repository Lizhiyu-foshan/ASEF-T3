// M3-01 编排策略模块（能力目录／重试上限／子任务预算／路由切换）。
// 来源：KimiCode v1.49.0（T3 ACP，thread mcp:2dd72df6-7a94-47bb-9801-b97e8b1e166c，
// 沙箱 D:\ASEF-T3\sandboxes\m301），统筹方审查后集成。集成适配：共享类型与 levelRank
// 改从 ./policy 导入（沙箱内为本地副本），其余逻辑与沙箱实现逐行一致。
// 纯策略层：无 IO、无网络、无数据库访问。
import { levelRank, type RiskLevel, type Budget, type BudgetUsage, type RouteCandidate } from "./policy";

export type { RiskLevel, Budget, BudgetUsage, RouteCandidate };

const RISK_LEVEL_KEYS: ReadonlySet<string> = new Set(["L0", "L1", "L2", "L3", "L4"]);

function isRiskLevel(value: unknown): value is RiskLevel {
  return typeof value === "string" && RISK_LEVEL_KEYS.has(value);
}

function codedError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

export interface CapabilityEntry {
  harness: string;
  actions: readonly string[];
  maxLevel: RiskLevel;
  dataDomains: readonly string[];
  network: boolean;
}

export interface CapabilityCatalog {
  entries: readonly CapabilityEntry[];
}

export function buildCatalog(entries: readonly CapabilityEntry[]): CapabilityCatalog {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.harness)) {
      throw codedError("DUPLICATE_HARNESS", `Duplicate harness: ${entry.harness}`);
    }
    seen.add(entry.harness);
    if (!isRiskLevel(entry.maxLevel)) {
      throw codedError("INVALID_LEVEL", `Invalid maxLevel: ${String(entry.maxLevel)}`);
    }
  }
  return { entries: [...entries] };
}

export function catalogAllows(
  catalog: CapabilityCatalog,
  harness: string,
  request: { action: string; level?: RiskLevel; dataDomain?: string; network?: boolean },
): { allowed: boolean; reason: string } {
  const entry = catalog.entries.find((item) => item.harness === harness);
  if (!entry) {
    return { allowed: false, reason: "UNKNOWN_HARNESS" };
  }
  if (!entry.actions.includes(request.action)) {
    return { allowed: false, reason: "ACTION_NOT_GRANTED" };
  }
  if (request.level !== undefined && levelRank(request.level) > levelRank(entry.maxLevel)) {
    return { allowed: false, reason: "LEVEL_EXCEEDS_HARNESS" };
  }
  if (request.dataDomain !== undefined && !entry.dataDomains.includes(request.dataDomain)) {
    return { allowed: false, reason: "DOMAIN_NOT_GRANTED" };
  }
  if (request.network === true && !entry.network) {
    return { allowed: false, reason: "NETWORK_NOT_GRANTED" };
  }
  return { allowed: true, reason: "ALLOWED" };
}

export interface RetryPolicy {
  maxAttemptsPerRoute: number;
  maxRouteSwitches: number;
}

export function canRetry(rp: RetryPolicy, attemptsOnRoute: number, switchesSoFar: number): boolean {
  return attemptsOnRoute < rp.maxAttemptsPerRoute && switchesSoFar < rp.maxRouteSwitches;
}

export type AllocateResult =
  | { ok: true; sub: Budget }
  | { ok: false; code: "SUB_BUDGET_EXCEEDS_PARENT_REMAINING"; dimension: keyof Budget };

const BUDGET_DIMENSIONS: readonly (keyof Budget)[] = [
  "attempts",
  "handoffs",
  "fixes",
  "activeMinutes",
  "costUsdCents",
];

export function allocateSubBudget(
  parent: Budget,
  parentUsage: BudgetUsage,
  requested: Budget,
): AllocateResult {
  for (const dimension of BUDGET_DIMENSIONS) {
    const remaining = Math.max(0, parent[dimension] - parentUsage[dimension]);
    if (requested[dimension] > remaining) {
      return { ok: false, code: "SUB_BUDGET_EXCEEDS_PARENT_REMAINING", dimension };
    }
  }
  return { ok: true, sub: { ...requested } };
}

export function chargeParent(parentUsage: BudgetUsage, childUsage: BudgetUsage): BudgetUsage {
  return {
    attempts: parentUsage.attempts + childUsage.attempts,
    handoffs: parentUsage.handoffs + childUsage.handoffs,
    fixes: parentUsage.fixes + childUsage.fixes,
    activeMinutes: parentUsage.activeMinutes + childUsage.activeMinutes,
    costUsdCents: parentUsage.costUsdCents + childUsage.costUsdCents,
  };
}

export interface RouteSwitchInput {
  prev: { candidateId: string; usage: BudgetUsage; switches: number };
  candidates: readonly RouteCandidate[];
  catalog: CapabilityCatalog;
  requiredActions: readonly string[];
  riskCeiling: RiskLevel;
  rp: RetryPolicy;
}

export type RouteSwitchResult =
  | {
      ok: true;
      candidate: RouteCandidate;
      usage: BudgetUsage;
      switches: number;
      eliminated: readonly { candidateId: string; reason: string }[];
    }
  | {
      ok: false;
      code: "NO_CANDIDATE" | "SWITCH_LIMIT_REACHED";
      usage: BudgetUsage;
      switches: number;
      eliminated: readonly { candidateId: string; reason: string }[];
    };

function compareCandidates(a: RouteCandidate, b: RouteCandidate): number {
  if (a.successRate !== b.successRate) return b.successRate - a.successRate;
  if (a.costUsdCents !== b.costUsdCents) return a.costUsdCents - b.costUsdCents;
  if (a.latencyMs !== b.latencyMs) return a.latencyMs - b.latencyMs;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

export function switchRoute(input: RouteSwitchInput): RouteSwitchResult {
  const { prev, candidates, catalog, requiredActions, riskCeiling, rp } = input;
  if (prev.switches >= rp.maxRouteSwitches) {
    return {
      ok: false,
      code: "SWITCH_LIMIT_REACHED",
      usage: prev.usage,
      switches: prev.switches,
      eliminated: [],
    };
  }

  const eliminated: { candidateId: string; reason: string }[] = [];
  const survivors: RouteCandidate[] = [];

  for (const candidate of candidates) {
    let reason: string | undefined;
    if (!candidate.healthy) {
      reason = "UNHEALTHY";
    } else if (!candidate.authorized) {
      reason = "UNAUTHORIZED";
    } else if (levelRank(candidate.level) > levelRank(riskCeiling)) {
      reason = "LEVEL_EXCEEDS_CEILING";
    } else if (
      requiredActions.some(
        (action) => !catalogAllows(catalog, candidate.harness, { action }).allowed,
      )
    ) {
      reason = "CAPABILITY_MISSING";
    }

    if (reason !== undefined) {
      eliminated.push({ candidateId: candidate.id, reason });
    } else {
      survivors.push(candidate);
    }
  }

  survivors.sort(compareCandidates);
  const selected = survivors[0];
  if (!selected) {
    return {
      ok: false,
      code: "NO_CANDIDATE",
      usage: prev.usage,
      switches: prev.switches,
      eliminated,
    };
  }

  return {
    ok: true,
    candidate: selected,
    usage: prev.usage,
    switches: prev.switches + 1,
    eliminated,
  };
}

export interface PlanAuthorization {
  planHash: string;
  level: RiskLevel;
  expiresUtc: string;
  nowUtc: string;
}

export function authorizationUsableForPlan(
  auth: PlanAuthorization,
  currentPlanHash: string,
  requiredLevel: RiskLevel,
): boolean {
  return (
    auth.planHash === currentPlanHash &&
    levelRank(auth.level) >= levelRank(requiredLevel) &&
    auth.expiresUtc > auth.nowUtc
  );
}

export interface WriterEpoch {
  taskId: string;
  epoch: number;
}

export function assertCurrentWriter(stored: WriterEpoch, incoming: WriterEpoch): void {
  if (stored.taskId === incoming.taskId && incoming.epoch < stored.epoch) {
    throw codedError(
      "EPOCH_MISMATCH",
      `Stale writer epoch ${incoming.epoch} for task ${incoming.taskId}; current epoch is ${stored.epoch}`,
    );
  }
}
