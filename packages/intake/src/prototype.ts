// M2-07 原型登记（AC-63/64/65）：仅登记不访问（结构性零外部请求）。
// 脱敏：URL query/fragment 全剥离（令牌/会话不残留）；userinfo（user:pass@host）拒绝。

export interface PrototypeRegistration {
  system: string;
  urlSanitized: string;
  urlOriginalInternal: string;   // 原始 URL 仅内部留存（凭据剥离后）；不得进入日志/导出
  urlStatus: "REGISTERED" | "CAPTURED" | "DEAD";
  role?: string;
  viewport?: string;
  referenceScope: string[];
  exclusions: string[];
  disposition: "REFERENCE_ONLY" | "CANDIDATE";
  externalRequestCount: 0;       // 结构性常量：本模块从不发起网络请求
  deadReason?: string;
  snapshotRef?: string;
  snapshotSha256?: string;
  capturedAt?: string;
}

export interface PrototypeInput {
  system: string;
  url: string;
  role?: string;
  viewport?: string;
  referenceScope: string[];
  exclusions: string[];
  disposition: "REFERENCE_ONLY" | "CANDIDATE";
}

/** 剥离 query 与 fragment（令牌/会话参数不残留）；userinfo 凭据拒绝。 */
export function sanitizeUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("URL_SCHEME");
  if (parsed.username || parsed.password) {
    const err = new Error("URL contains embedded credentials");
    (err as Error & { code: string }).code = "URL_CREDENTIALS";
    throw err;
  }
  return parsed.origin + parsed.pathname;
}

export function registerPrototype(input: PrototypeInput): PrototypeRegistration {
  return {
    system: input.system,
    urlSanitized: sanitizeUrl(input.url),
    urlOriginalInternal: input.url,
    urlStatus: "REGISTERED",
    role: input.role,
    viewport: input.viewport,
    referenceScope: [...input.referenceScope],
    exclusions: [...input.exclusions],
    disposition: input.disposition,
    externalRequestCount: 0,
  };
}

export function markCaptured(
  reg: PrototypeRegistration,
  snapshotRef: string,
  snapshotSha256: string,
  capturedAt: string,
): PrototypeRegistration {
  return {
    ...reg,
    urlStatus: "CAPTURED",
    snapshotRef,
    snapshotSha256,
    capturedAt,
  };
}

/** 链接失效/采集未获授权 → DEAD＋补证提示；原快照摘要不变（AC-65）。 */
export function markDead(reg: PrototypeRegistration, reason: string): PrototypeRegistration {
  return { ...reg, urlStatus: "DEAD", deadReason: reason };
}

/** 后继快照差异：仅比较摘要是否变化；原快照摘要永不改写（AC-65）。 */
export function diffSnapshotVersions(
  previousSha256: string | undefined,
  newSha256: string,
): { changed: boolean; previousSha256Preserved: string | undefined } {
  return { changed: previousSha256 !== newSha256, previousSha256Preserved: previousSha256 };
}

/** Project only a digest and authorized scope into a business attempt.
 * The ACLs and approved plan come from trusted records, never from page text. */
export function projectReference(
  source: PrototypeRegistration & { withdrawn?: boolean },
  acl: Record<"project" | "role" | "source" | "provider", readonly string[]>,
  plan: { tools: readonly string[]; scopes: readonly string[] },
): { snapshotSha256: string; scopes: string[]; tools: string[]; network: false } {
  if (source.withdrawn) throw new Error("REFERENCE_WITHDRAWN");
  const { snapshotSha256 } = source;
  if (!snapshotSha256 || !/^sha256:[a-f0-9]{64}$/.test(snapshotSha256) || !source.snapshotRef) {
    throw new Error("SNAPSHOT_REQUIRED");
  }
  const limits = [acl.project, acl.role, acl.source, acl.provider, source.referenceScope];
  const scopes = [...new Set(plan.scopes)].filter(scope =>
    scope.trim() && !source.exclusions.includes(scope) &&
    limits.every(list => Array.isArray(list) && list.includes(scope))
  );
  if (!scopes.length) throw new Error("REFERENCE_OUT_OF_SCOPE");
  // Only existing offline file permissions can cross this boundary.
  const tools = plan.tools.filter(tool => tool === "read" || tool === "edit");
  return { snapshotSha256, scopes, tools, network: false };
}
