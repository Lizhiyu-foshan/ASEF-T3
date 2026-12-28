// R4 配置驱动的角色路由解析（DEV-033）：执行角色、T3 provider instance、模型、写域、预算、回退链全部来自配置与批准计划，不写死场景或模型。
export interface RouteProfile {
  providerInstance?: string;
  provider?: string; // 兼容仓库既有 extra_profiles 写法（provider 即 T3 instanceId）
  model: string;
  runtimeMode?: string;
  interactionMode?: string;
  timeout?: string;
  fallbackChain?: string[];
  writeScope?: string[];
  budgetLimit?: number;
}

export interface RoutingAutomationConfig {
  route_by_step: Record<string, string>;
  extra_profiles?: Record<string, RouteProfile>;
  parallel?: { mode?: string; h1_baseline_approval_ref?: string; max_isolated_writers?: number; worker_roles?: string[] };
  budget_overrides?: Record<string, number>;
}

export interface ResolvedRoleRoute {
  step: string;
  role: string;
  providerInstance: string;
  model: string;
  runtimeMode: string;
  interactionMode?: string;
  timeout: string;
  fallbackChain: string[];
  writeScope: string[];
  budgetLimit: number | null;
  routeSource: string;
}

export interface PlanTaskInput {
  taskId: string;
  step: string;
  roleOverride?: string;
  writePaths: string[];
  dependsOn?: string[];
  budgetLimit?: number;
}

function assertNonBlank(s: unknown, code: string): asserts s is string {
  if (typeof s !== "string" || s.trim() === "") throw Object.assign(new Error(code), { code });
}

export function resolveRoleProfile(role: string, automation: RoutingAutomationConfig, roleProfiles: Record<string, RouteProfile>): RouteProfile & { providerInstance: string } {
  const raw = automation.extra_profiles?.[role] ?? roleProfiles[role];
  if (!raw) throw Object.assign(new Error(`ROLE_PROFILE_NOT_CONFIGURED: ${role}`), { code: "ROLE_PROFILE_NOT_CONFIGURED" });
  const inst = raw.providerInstance ?? raw.provider;
  assertNonBlank(inst, `ROLE_PROFILE_PROVIDER_MISSING:${role}`);
  assertNonBlank(raw.model, `ROLE_PROFILE_MODEL_MISSING:${role}`);
  return { ...raw, providerInstance: inst };
}

export function resolveRoleRoute(
  step: string,
  automation: RoutingAutomationConfig,
  roleProfiles: Record<string, RouteProfile>,
  opts?: { roleOverride?: string; taskBudgetLimit?: number; taskWritePaths?: string[] },
): ResolvedRoleRoute {
  const role = opts?.roleOverride ?? automation.route_by_step?.[step];
  if (!role || typeof role !== "string") {
    throw Object.assign(new Error(`ROUTE_STEP_UNMAPPED: no route_by_step entry for '${step}'`), { code: "ROUTE_STEP_UNMAPPED" });
  }
  const p = resolveRoleProfile(role, automation, roleProfiles);
  const budgetOverride = automation.budget_overrides?.[role];
  return {
    step,
    role,
    providerInstance: p.providerInstance,
    model: p.model,
    runtimeMode: p.runtimeMode === "read-only" ? "auto-accept-edits" : (p.runtimeMode ?? "auto-accept-edits"),
    interactionMode: p.interactionMode ?? (p.runtimeMode === "read-only" ? "plan" : "default"),
    timeout: p.timeout ?? "15 minutes",
    fallbackChain: Array.isArray(p.fallbackChain) ? [...p.fallbackChain] : [],
    writeScope: opts?.taskWritePaths ?? p.writeScope ?? [],
    budgetLimit: opts?.taskBudgetLimit ?? p.budgetLimit ?? (typeof budgetOverride === "number" ? budgetOverride : null),
    routeSource: opts?.roleOverride ? `task.roleOverride=${role}` : `route_by_step.${step}=${role}`,
  };
}

export function resolveFallbackProfileChain(
  primary: ResolvedRoleRoute,
  automation: RoutingAutomationConfig,
  roleProfiles: Record<string, RouteProfile>,
): ResolvedRoleRoute[] {
  const chain: ResolvedRoleRoute[] = [primary];
  const seen = new Set([primary.role]);
  for (const fbRole of primary.fallbackChain) {
    if (seen.has(fbRole)) continue;
    seen.add(fbRole);
    const p = resolveRoleProfile(fbRole, automation, roleProfiles);
    chain.push({
      ...primary,
      role: fbRole,
      providerInstance: p.providerInstance,
      model: p.model,
      runtimeMode: p.runtimeMode ?? primary.runtimeMode,
      timeout: p.timeout ?? primary.timeout,
      routeSource: `fallbackChain from ${primary.role} -> ${fbRole}`,
    });
  }
  return chain;
}

function normPrefix(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}
function writePrefixesOverlap(a: string, b: string): boolean {
  const na = normPrefix(a), nb = normPrefix(b);
  return na === nb || na.startsWith(nb + "/") || nb.startsWith(na + "/");
}

/** DEV-024 并行门：isolated 必须有 h1_baseline_approval_ref 且任务写集互不相交；否则自动降 serial 并写明理由（不谎报并行）。 */
export function resolveParallelExecutionMode(
  tasks: Array<{ taskId: string; writePaths: string[] }>,
  parallelCfg: RoutingAutomationConfig["parallel"] = {},
): { effectiveMode: "serial" | "isolated"; maxParallel: number; h1BaselineApprovalRef: string | null; fallbackReason: string | null } {
  const mode = parallelCfg.mode === "isolated" ? "isolated" : "serial";
  const maxAllowed = Math.max(1, Number(parallelCfg.max_isolated_writers ?? 1));
  if (mode === "serial") {
    return { effectiveMode: "serial", maxParallel: 1, h1BaselineApprovalRef: parallelCfg.h1_baseline_approval_ref ?? null, fallbackReason: "parallel.mode=serial in config" };
  }
  if (!parallelCfg.h1_baseline_approval_ref) {
    return { effectiveMode: "serial", maxParallel: 1, h1BaselineApprovalRef: null, fallbackReason: "parallel.mode=isolated requires h1_baseline_approval_ref (DEV-024); falling back to serial" };
  }
  for (let i = 0; i < tasks.length; i++) {
    for (let j = i + 1; j < tasks.length; j++) {
      for (const pa of tasks[i]!.writePaths) {
        for (const pb of tasks[j]!.writePaths) {
          if (writePrefixesOverlap(pa, pb)) {
            return { effectiveMode: "serial", maxParallel: 1, h1BaselineApprovalRef: parallelCfg.h1_baseline_approval_ref, fallbackReason: `write set overlap between ${tasks[i]!.taskId} and ${tasks[j]!.taskId} (${pa} vs ${pb}); falling back to serial` };
          }
        }
      }
    }
  }
  return {
    effectiveMode: "isolated",
    maxParallel: Math.max(2, Math.min(maxAllowed, Math.max(tasks.length, 2))),
    h1BaselineApprovalRef: parallelCfg.h1_baseline_approval_ref,
    fallbackReason: null,
  };
}

/** 配置级跨 Harness 并行槽位绑定：isolated 并行时按任务顺序把 parallel.worker_roles 映射为各任务执行 profile。 */
export function assignParallelWorkerRoles(
  tasks: Array<{ taskId: string }>,
  effectiveMode: "serial" | "isolated",
  workerRolesRaw?: unknown,
): Record<string, string> {
  if (effectiveMode !== "isolated" || !Array.isArray(workerRolesRaw)) return {};
  const roles = workerRolesRaw.map((r) => String(r ?? "").trim()).filter(Boolean);
  if (roles.length === 0) return {};
  const out: Record<string, string> = {};
  for (let i = 0; i < tasks.length; i++) {
    out[String(tasks[i]!.taskId)] = roles[i % roles.length]!;
  }
  return out;
}

export function buildRouteDecisionRecord(plan: { tasks: PlanTaskInput[]; parallel?: RoutingAutomationConfig["parallel"] }, automation: RoutingAutomationConfig, roleProfiles: Record<string, RouteProfile>) {
  const par = resolveParallelExecutionMode(plan.tasks, plan.parallel ?? automation.parallel);
  const tasks = plan.tasks.map((t) => {
    const r = resolveRoleRoute(t.step, automation, roleProfiles, { roleOverride: t.roleOverride, taskBudgetLimit: t.budgetLimit, taskWritePaths: t.writePaths });
    const chain = resolveFallbackProfileChain(r, automation, roleProfiles).map((x) => `${x.role}(${x.providerInstance}:${x.model})`);
    return {
      taskId: t.taskId, step: t.step, role: r.role, providerInstance: r.providerInstance, model: r.model,
      runtimeMode: r.runtimeMode, timeout: r.timeout, writePaths: t.writePaths, dependsOn: t.dependsOn ?? [],
      budgetLimit: r.budgetLimit, fallbackChainReadable: chain,
      readableReason: `计划步骤 ${t.step} 按配置 ${r.routeSource} 解析到角色 ${r.role}（Harness=${r.providerInstance}，模型=${r.model}，写域=${t.writePaths.join(",")}，预算上限=${r.budgetLimit ?? "未单列"}），回退顺序 ${chain.join(" -> ")}`,
    };
  });
  return { parallelDecision: par, tasks };
}
