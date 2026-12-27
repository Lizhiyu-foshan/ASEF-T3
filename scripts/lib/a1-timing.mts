// A1 登录时间与 hash 判定纯函数（DEV-033 / R2 修正 #success 与 location.hash 比较不一致）。
export const A1_DEADLINE_MS = 3000;

export function normalizeLocationHash(hash: unknown): string {
  const s = typeof hash === "string" ? hash : "";
  return s.startsWith("#") ? s.slice(1) : s;
}

export function isSuccessLocationHash(hash: unknown): boolean {
  return normalizeLocationHash(hash) === "success";
}

export function evaluateDeadlineMs(observedMs: number, deadlineMs: number = A1_DEADLINE_MS): boolean {
  return typeof observedMs === "number" && Number.isFinite(observedMs) && observedMs >= 0 && observedMs <= deadlineMs;
}

export interface A1LoginObservation {
  cdpLoginRequests: number;
  locationHash: string;
  elapsedToSuccessMs: number | null; // 页面内 performance.now() 首次可见时间 - 点击时间；未观测到为 null
  message: string;
}

export function judgeA1LoginCase(
  obs: A1LoginObservation,
  expected: { expectSuccess: boolean; deadlineMs?: number },
): { pass: boolean; reasons: string[]; elapsedToSuccessMs: number | null } {
  const reasons: string[] = [];
  const deadline = expected.deadlineMs ?? A1_DEADLINE_MS;
  if (obs.cdpLoginRequests !== 1) reasons.push(`cdpLoginRequests=${obs.cdpLoginRequests} (expected 1)`);

  if (expected.expectSuccess) {
    if (!isSuccessLocationHash(obs.locationHash)) reasons.push(`locationHash=${JSON.stringify(obs.locationHash)} is not #success`);
    if (!evaluateDeadlineMs(obs.elapsedToSuccessMs ?? Number.NaN, deadline)) {
      reasons.push(`elapsedToSuccessMs=${obs.elapsedToSuccessMs} exceeds deadline ${deadline}ms or was not measured`);
    }
  } else {
    if (isSuccessLocationHash(obs.locationHash)) reasons.push("expired case must not reach #success");
    if (!/失效|过期/.test(String(obs.message ?? ""))) reasons.push(`expired message missing 失效/过期 hint: ${JSON.stringify(obs.message)}`);
  }
  return { pass: reasons.length === 0, reasons, elapsedToSuccessMs: obs.elapsedToSuccessMs };
}
