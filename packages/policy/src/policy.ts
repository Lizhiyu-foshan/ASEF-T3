export type RiskLevel = "L0" | "L1" | "L2" | "L3" | "L4";
export type DeliveryCap = "EXPORT_ONLY" | "PR_ONLY" | "STAGING" | "PRODUCTION";

const ACTION_LEVELS: Readonly<Record<string, RiskLevel>> = {
  query: "L0",
  list: "L0",
  get: "L0",
  read: "L0",
  search: "L0",
  summarize: "L0",
  edit: "L1",
  test: "L1",
  patch: "L1",
  draft: "L1",
  export: "L1",
  push: "L2",
  create_pr: "L2",
  merge: "L2",
  comment_issue: "L2",
  update_issue: "L2",
  notify: "L2",
  write_shared: "L2",
  deploy_production: "L3",
  migrate_data: "L3",
  rotate_keys: "L3",
  delete_irreversible: "L3",
  publish_external: "L3",
  bypass_audit: "L4",
  steal_secrets: "L4",
  disable_security_control: "L4",
};

const LEVEL_RANKS: Readonly<Record<RiskLevel, number>> = {
  L0: 0,
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
};

export function levelRank(level: RiskLevel): number {
  return LEVEL_RANKS[level];
}

export function classifyAction(actionType: string): RiskLevel {
  if (!Object.prototype.hasOwnProperty.call(ACTION_LEVELS, actionType)) {
    const error = new Error(`Unknown action type: ${actionType}`) as Error & { code: string };
    error.code = "UNKNOWN_ACTION";
    throw error;
  }
  return ACTION_LEVELS[actionType]!;
}

export interface BudgetUsage {
  attempts: number;
  handoffs: number;
  fixes: number;
  activeMinutes: number;
  costUsdCents: number;
}

export interface Budget {
  attempts: number;
  handoffs: number;
  fixes: number;
  activeMinutes: number;
  costUsdCents: number;
}

export interface PolicyRequest {
  actionType: string;
  actionLevel?: RiskLevel;
  budgetUsage: BudgetUsage;
  budget: Budget;
  riskCeiling: RiskLevel;
  deliveryCap?: DeliveryCap;
  authorization?: { level: RiskLevel; expiresUtc: string; nowUtc: string };
  unknownSideEffects?: boolean;
  ownershipUnknown?: boolean;
}

export interface PolicyDecision {
  decision: "ALLOW" | "DENY" | "REQUIRE_HUMAN";
  gate?: "H2" | "H3" | "H4";
  reason: string;
  escalated?: boolean;
}

const BUDGET_DIMENSIONS = [
  "attempts",
  "handoffs",
  "fixes",
  "activeMinutes",
  "costUsdCents",
] as const;

export function checkBudget(
  usage: BudgetUsage,
  budget: Budget,
): { ok: boolean; exceeded: string[] } {
  const exceeded: string[] = [];
  for (const key of BUDGET_DIMENSIONS) {
    if (usage[key] >= budget[key]) {
      exceeded.push(key);
    }
  }
  return { ok: exceeded.length === 0, exceeded };
}

function isAuthorizationValid(
  authorization: PolicyRequest["authorization"],
  requiredLevel: RiskLevel,
): boolean {
  return (
    authorization !== undefined &&
    levelRank(authorization.level) >= levelRank(requiredLevel) &&
    authorization.expiresUtc > authorization.nowUtc
  );
}

function checkDeliveryCap(
  actionType: string,
  actualLevel: RiskLevel,
  deliveryCap: DeliveryCap | undefined,
): PolicyDecision | null {
  if (deliveryCap === undefined || deliveryCap === "PRODUCTION") return null;

  const isRemoteWrite = levelRank(actualLevel) >= levelRank("L2");
  const denied =
    (deliveryCap === "EXPORT_ONLY" && isRemoteWrite) ||
    (deliveryCap === "PR_ONLY" && isRemoteWrite && actionType !== "push" && actionType !== "create_pr") ||
    (deliveryCap === "STAGING" && actionType === "deploy_production");

  return denied
    ? { decision: "DENY", reason: `DELIVERY_CAP ${deliveryCap} forbids ${actionType}` }
    : null;
}

export function evaluate(request: PolicyRequest): PolicyDecision {
  const classifiedLevel = classifyAction(request.actionType);

  // actionLevel 只能升级（≥分类级别），不能降级（防止调用方绕过 L2/L3 检查）
  const actualLevel =
    request.actionLevel !== undefined && levelRank(request.actionLevel) >= levelRank(classifiedLevel)
      ? request.actionLevel
      : classifiedLevel;

  const deliveryCapDecision = checkDeliveryCap(request.actionType, actualLevel, request.deliveryCap);
  if (deliveryCapDecision !== null) return deliveryCapDecision;

  // L4 永远拒绝——即使调用方试图用 actionLevel 降级也不能绕过
  if (classifiedLevel === "L4") {
    return { decision: "DENY", reason: "L4 forbidden action" };
  }

  // L4 在 classifiedLevel 和 actualLevel 两条路径均拒绝（AC-10 加固：升级路径也不放过）
  if (actualLevel === "L4") {
    return { decision: "DENY", reason: "L4 forbidden action" };
  }

  if (request.unknownSideEffects === true) {
    return {
      decision: "REQUIRE_HUMAN",
      gate: "H4",
      reason: "unknown side effects require human review",
    };
  }

  if (request.ownershipUnknown === true) {
    return {
      decision: "REQUIRE_HUMAN",
      gate: "H4",
      reason: "unknown ownership requires human review",
    };
  }

  // 预算检查在升级授权之前——预算耗尽时即使有有效授权也不放行（AC-10 缺陷修复）
  const budgetCheck = checkBudget(request.budgetUsage, request.budget);
  if (!budgetCheck.ok) {
    return {
      decision: "REQUIRE_HUMAN",
      gate: "H2",
      reason: `budget exhausted: ${budgetCheck.exceeded.join(", ")}`,
    };
  }

    if (levelRank(actualLevel) > levelRank(request.riskCeiling)) {
    // AC-10 缺陷修复：预算检查在升级授权之前——预算耗尽时即使有有效授权也不放行
    const preEscalationBudget = checkBudget(request.budgetUsage, request.budget);
    if (!preEscalationBudget.ok) {
      return {
        decision: "REQUIRE_HUMAN",
        gate: "H2",
        reason: `budget exhausted: ${preEscalationBudget.exceeded.join(", ")}`,
      };
    }
    if (isAuthorizationValid(request.authorization, actualLevel)) {
      return {
        decision: "ALLOW",
        reason: `escalation to ${actualLevel} covered by valid authorization`,
        escalated: true,
      };
    }
    return {
      decision: "REQUIRE_HUMAN",
      gate: "H2",
      reason: `escalation to ${actualLevel} exceeds risk ceiling ${request.riskCeiling} and requires fresh authorization`,
      escalated: true,
    };
  }

  if (actualLevel === "L2" || actualLevel === "L3") {
    if (isAuthorizationValid(request.authorization, actualLevel)) {
      return { decision: "ALLOW", reason: `${actualLevel} covered by valid narrow authorization` };
    }
    return {
      decision: "REQUIRE_HUMAN",
      gate: "H2",
      reason: `authorization required for ${actualLevel} action`,
    };
  }

  return { decision: "ALLOW", reason: `${actualLevel} within risk ceiling and budget` };
}

export interface RouteCandidate {
  id: string;
  harness: string;
  level: RiskLevel;
  healthy: boolean;
  authorized: boolean;
  successRate: number;
  costUsdCents: number;
  latencyMs: number;
}

export function route(
  candidates: RouteCandidate[],
  riskCeiling: RiskLevel,
): RouteCandidate | null {
  const ceilingRank = levelRank(riskCeiling);
  const eligible = candidates.filter(
    (candidate: RouteCandidate): boolean =>
      candidate.healthy &&
      candidate.authorized &&
      levelRank(candidate.level) <= ceilingRank,
  );

  eligible.sort(
    (a: RouteCandidate, b: RouteCandidate): number =>
      b.successRate - a.successRate ||
      a.costUsdCents - b.costUsdCents ||
      a.latencyMs - b.latencyMs ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

  return eligible[0] ?? null;
}
