// 各源轮询周期解析与门控纯函数（DEV-033 / R1；使 automation 与 poll_defaults 中的源周期在运行入口真正生效）。
export interface PollDefaultsLike {
  directory_rescan_ms?: number;
  github_poll_ms?: number;
  bot_poll_ms?: number;
  [k: string]: unknown;
}

function positiveNumber(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function resolveSourcePollIntervalMs(
  source: Record<string, unknown>,
  pollDefaults: PollDefaultsLike = {},
  fallbackLoopMs = 1500,
): number {
  const perSource = positiveNumber(source.poll_ms) ?? positiveNumber(source.poll_interval_ms);
  if (perSource !== null) return perSource;
  const kind = String(source.kind ?? "");
  if (kind === "directory") return positiveNumber(pollDefaults.directory_rescan_ms) ?? fallbackLoopMs;
  if (kind === "github") return positiveNumber(pollDefaults.github_poll_ms) ?? fallbackLoopMs;
  if (kind === "bot") return positiveNumber(pollDefaults.bot_poll_ms) ?? fallbackLoopMs;
  return fallbackLoopMs;
}

export function shouldPollSource(lastPollAtMs: number | null, nowMs: number, intervalMs: number): boolean {
  if (lastPollAtMs === null) return true;
  return nowMs - lastPollAtMs >= intervalMs;
}

export function createIntervalGatedPoller<T extends { emitted: unknown[]; stats: Record<string, unknown> }>(opts: {
  id: string;
  intervalMs: number;
  nowMs?: () => number;
  poll: () => T;
}) {
  let lastPollAtMs: number | null = null;
  const nowMs = opts.nowMs ?? (() => Date.now());
  return {
    id: opts.id,
    intervalMs: opts.intervalMs,
    poll(): T {
      const now = nowMs();
      if (!shouldPollSource(lastPollAtMs, now, opts.intervalMs)) {
        return { emitted: [], stats: { skippedByInterval: true, intervalMs: opts.intervalMs } } as unknown as T;
      }
      lastPollAtMs = now;
      return opts.poll();
    },
  };
}

export function resolveEffectiveIntervalMs(
  source: Record<string, unknown>,
  pollDefaults: PollDefaultsLike = {},
  opts: { explicitLoopPollMs?: number; defaultLoopMs?: number } = {},
): number {
  const perSource = positiveNumber(source.poll_ms) ?? positiveNumber(source.poll_interval_ms);
  if (perSource !== null) return perSource;
  const kind = String(source.kind ?? "");
  const loopMs = positiveNumber(opts.explicitLoopPollMs) ?? positiveNumber(opts.defaultLoopMs) ?? 1500;
  if (kind === "directory") {
    // 显式 --poll-ms 表示调用方指定本地目录巡检节奏；未显式指定时吃 poll_defaults.directory_rescan_ms
    if (positiveNumber(opts.explicitLoopPollMs) !== null) return loopMs;
    return positiveNumber(pollDefaults.directory_rescan_ms) ?? loopMs;
  }
  // github / bot 网络源不被高频目录循环带去刷 API，始终吃各自配置的周期
  return resolveSourcePollIntervalMs(source, pollDefaults, loopMs);
}

export function computeLoopIntervalMs(activeIntervalsMs: number[], explicitPollMs?: number): number {
  const exp = positiveNumber(explicitPollMs);
  if (exp !== null) return exp;
  if (activeIntervalsMs.length === 0) return 1500;
  return Math.max(50, Math.min(1500, ...activeIntervalsMs));
}
