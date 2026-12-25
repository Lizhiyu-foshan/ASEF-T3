export type DesignFailureKind =
  | "QUOTA_EXHAUSTED"
  | "RATE_LIMITED"
  | "MODEL_UNAVAILABLE"
  | "MODEL_ERROR";

export interface DesignModelTarget {
  name: string;
  role: string;
  invoke: (prompt: string) => Promise<string>;
  classifyError?: (err: unknown) => DesignFailureKind | null;
}

export interface DesignRouterOptions {
  primary: DesignModelTarget;
  fallback: DesignModelTarget;
  maxAttempts?: number;
  primaryAvailable?: boolean;
}

export interface DesignAttemptLogEntry {
  agent: string;
  role: string;
  attemptNo: number;
  outcome: "OK" | "FAILED" | "EMPTY";
  errorKind?: string;
  message?: string;
  atMs: number;
}

export interface DesignRouteOutcome {
  ok: boolean;
  text: string | null;
  usedAgent: string;
  primaryUsedAttempts: number;
  fallbackUsedAttempts: number;
  fallbackTriggered: boolean;
  fallbackReason:
    | "QUOTA_EXHAUSTED"
    | "RATE_LIMITED"
    | "MODEL_UNAVAILABLE"
    | "PRIMARY_EMPTY_RESPONSE"
    | null;
  attemptsLog: DesignAttemptLogEntry[];
  exhaustedReason?: string;
}

type FallbackReason = Exclude<DesignRouteOutcome["fallbackReason"], null>;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function defaultClassifyError(err: unknown): DesignFailureKind {
  const message = errorMessage(err);

  // Quota signals must win even when the same error also contains HTTP 429.
  if (
    /insufficient_quota|usage limit|exceeded your/i.test(message) ||
    (/quota/i.test(message) && /exceed|exhaust|limit|run\s*out/i.test(message)) ||
    (/额度/.test(message) && /不足|用尽|耗尽|超限/.test(message))
  ) {
    return "QUOTA_EXHAUSTED";
  }
  if (/\b429\b|too many requests|rate limit|ratelimit/i.test(message)) {
    return "RATE_LIMITED";
  }
  if (/econnrefused|enotfound|unavailable|\b(?:502|503)\b/i.test(message)) {
    return "MODEL_UNAVAILABLE";
  }
  return "MODEL_ERROR";
}

function classifyError(
  target: DesignModelTarget,
  err: unknown,
): DesignFailureKind {
  return target.classifyError?.(err) ?? defaultClassifyError(err);
}

function normalizedMaxAttempts(maxAttempts: number | undefined): number {
  const requested = maxAttempts ?? 3;
  return Number.isFinite(requested) && requested >= 1
    ? Math.floor(requested)
    : 1;
}

export async function routeDesignGeneration(
  prompt: string,
  opts: DesignRouterOptions,
): Promise<DesignRouteOutcome> {
  const attemptsLog: DesignAttemptLogEntry[] = [];
  const maxPrimary = normalizedMaxAttempts(opts.maxAttempts);
  let primaryUsedAttempts = 0;
  let fallbackUsedAttempts = 0;
  let emptyStreak = 0;

  const runFallback = async (
    fallbackReason: FallbackReason,
  ): Promise<DesignRouteOutcome> => {
    for (let attemptNo = 1; attemptNo <= 2; attemptNo += 1) {
      fallbackUsedAttempts += 1;
      try {
        const text = await opts.fallback.invoke(prompt);
        if (typeof text === "string" && text.trim().length > 0) {
          attemptsLog.push({
            agent: opts.fallback.name,
            role: opts.fallback.role,
            attemptNo,
            outcome: "OK",
            atMs: Date.now(),
          });
          return {
            ok: true,
            text,
            usedAgent: opts.fallback.name,
            primaryUsedAttempts,
            fallbackUsedAttempts,
            fallbackTriggered: true,
            fallbackReason,
            attemptsLog,
          };
        }
        attemptsLog.push({
          agent: opts.fallback.name,
          role: opts.fallback.role,
          attemptNo,
          outcome: "EMPTY",
          atMs: Date.now(),
        });
      } catch (err) {
        attemptsLog.push({
          agent: opts.fallback.name,
          role: opts.fallback.role,
          attemptNo,
          outcome: "FAILED",
          errorKind: classifyError(opts.fallback, err),
          message: errorMessage(err),
          atMs: Date.now(),
        });
      }
    }

    return {
      ok: false,
      text: null,
      usedAgent: opts.fallback.name,
      primaryUsedAttempts,
      fallbackUsedAttempts,
      fallbackTriggered: true,
      fallbackReason,
      attemptsLog,
      exhaustedReason: "fallback attempts exhausted",
    };
  };

  if (opts.primaryAvailable === false) {
    return runFallback("MODEL_UNAVAILABLE");
  }

  while (primaryUsedAttempts < maxPrimary) {
    const attemptNo = primaryUsedAttempts + 1;
    primaryUsedAttempts = attemptNo;

    try {
      const text = await opts.primary.invoke(prompt);
      if (typeof text === "string" && text.trim().length > 0) {
        attemptsLog.push({
          agent: opts.primary.name,
          role: opts.primary.role,
          attemptNo,
          outcome: "OK",
          atMs: Date.now(),
        });
        return {
          ok: true,
          text,
          usedAgent: opts.primary.name,
          primaryUsedAttempts,
          fallbackUsedAttempts: 0,
          fallbackTriggered: false,
          fallbackReason: null,
          attemptsLog,
        };
      }

      emptyStreak += 1;
      attemptsLog.push({
        agent: opts.primary.name,
        role: opts.primary.role,
        attemptNo,
        outcome: "EMPTY",
        atMs: Date.now(),
      });
      if (emptyStreak >= 2) {
        return runFallback("PRIMARY_EMPTY_RESPONSE");
      }
    } catch (err) {
      emptyStreak = 0;
      const errorKind = classifyError(opts.primary, err);
      attemptsLog.push({
        agent: opts.primary.name,
        role: opts.primary.role,
        attemptNo,
        outcome: "FAILED",
        errorKind,
        message: errorMessage(err),
        atMs: Date.now(),
      });

      if (errorKind !== "MODEL_ERROR") {
        return runFallback(errorKind);
      }
      if (primaryUsedAttempts >= maxPrimary) {
        return {
          ok: false,
          text: null,
          usedAgent: opts.primary.name,
          primaryUsedAttempts,
          fallbackUsedAttempts: 0,
          fallbackTriggered: false,
          fallbackReason: null,
          attemptsLog,
          exhaustedReason: "primary model_error attempts exhausted",
        };
      }
    }
  }

  return {
    ok: false,
    text: null,
    usedAgent: opts.primary.name,
    primaryUsedAttempts,
    fallbackUsedAttempts: 0,
    fallbackTriggered: false,
    fallbackReason: null,
    attemptsLog,
  };
}
