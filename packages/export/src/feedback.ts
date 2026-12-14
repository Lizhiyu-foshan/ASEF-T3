// 反馈去重（AC-14）：无新事实不重复推送。状态键 = 规范化状态的 SHA-256。
// 注：规范化逻辑与 @asef/contracts digest.ts 同源（排序键＋紧凑 JSON＋sha256）。
// 待构建管线建立后改为从 contracts 导入，消除重复（M1 收尾重构项）。
import { createHash } from "node:crypto";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(src).sort()) out[k] = canonicalize(src[k]);
    return out;
  }
  return value;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function reportKey(state: unknown): string {
  return sha256Hex(JSON.stringify(canonicalize(state)));
}

export function shouldSendReport(stateHash: string, lastSentStateHash: string | null): boolean {
  return stateHash !== lastSentStateHash;
}
