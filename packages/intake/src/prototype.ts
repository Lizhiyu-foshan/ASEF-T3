// M2-07 原型登记（AC-63/64/65）：仅登记不访问（结构性零外部请求）。
// 脱敏：URL query/fragment 全剥离（令牌/会话不残留）；userinfo（user:pass@host）拒绝。
import path from "node:path";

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
  const credentials = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/@]+@/;
  if (credentials.test(url)) {
    const err = new Error("URL contains embedded credentials");
    (err as Error & { code: string }).code = "URL_CREDENTIALS";
    throw err;
  }
  const protoEnd = url.indexOf("://");
  const rest = protoEnd >= 0 ? url.slice(protoEnd + 3) : url;
  const slash = rest.indexOf("/");
  const origin = slash >= 0 ? rest.slice(0, slash) : rest;
  const pathPart = slash >= 0 ? rest.slice(slash) : "/";
  const cleanPath = pathPart.split("?")[0]?.split("#")[0] ?? "/";
  const proto = protoEnd >= 0 ? url.slice(0, protoEnd + 3) : "";
  return proto + origin + cleanPath;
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

// path 导入保留供调用方扩展（当前无直接使用）
void path;
