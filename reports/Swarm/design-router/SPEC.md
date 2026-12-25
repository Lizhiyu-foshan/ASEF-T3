# SPEC — 设计 Agent 主用/回退路由器 `packages/drafting/src/design-router.ts`

**角色与红线**：
- 你是受控沙箱实现者（KimiCode）。只允许**新建 1 个文件**：`packages/drafting/src/design-router.ts`。
- **严禁**修改/新增/删除任何测试文件（`packages/**/tests/**`、`scripts/tests/**`）、`tsconfig*.json`、`package.json`、`SPEC.md` 或任何既有源码。不执行 git commit/push，不离开沙箱目录。
- 只用 Node 内置模块或纯 TS（不需要任何外部库）。开启 `strict` 与 `noUncheckedIndexedAccess`，注意下标 undefined。
- 先读 `scripts/tests/design-router-contract.test.mts` 逐条对齐断言。

## 验证命令（沙箱根目录全部 exit 0）
1. `npx vitest run scripts/tests/design-router-contract.test.mts`
2. `npx vitest run packages/drafting/tests`
3. `npx tsc -p packages/drafting/tsconfig.json --noEmit`

## 精确导出类型与签名
```ts
export type DesignFailureKind = "QUOTA_EXHAUSTED" | "RATE_LIMITED" | "MODEL_UNAVAILABLE" | "MODEL_ERROR";

export interface DesignModelTarget {
  name: string;
  role: string;
  invoke: (prompt: string) => Promise<string>;
  classifyError?: (err: unknown) => DesignFailureKind | null;
}

export interface DesignRouterOptions {
  primary: DesignModelTarget;       // 主用设计模型（如 Codex CLI）
  fallback: DesignModelTarget;      // fallback（如开发 Agent Kimi Code）
  maxAttempts?: number;             // 主用普通错误时的最大尝试次数上限（默认 3）
  primaryAvailable?: boolean;       // 默认 true；显式 false 表示运维已知主用不可用，直接走 fallback（0 次调主用）
}

export interface DesignAttemptLogEntry {
  agent: string;
  role: string;
  attemptNo: number;              // 该 agent 自己的第几次调用（从 1 开始）
  outcome: "OK" | "FAILED" | "EMPTY";
  errorKind?: string;
  message?: string;
  atMs: number;
}

export interface DesignRouteOutcome {
  ok: boolean;
  text: string | null;
  usedAgent: string;              // 成功时为实际返回非空文本的那个 agent.name；全失败时为最后一次尝试的 agent.name
  primaryUsedAttempts: number;
  fallbackUsedAttempts: number;
  fallbackTriggered: boolean;
  fallbackReason: "QUOTA_EXHAUSTED" | "RATE_LIMITED" | "MODEL_UNAVAILABLE" | "PRIMARY_EMPTY_RESPONSE" | null;
  attemptsLog: DesignAttemptLogEntry[];
  exhaustedReason?: string;
}

export function routeDesignGeneration(prompt: string, opts: DesignRouterOptions): Promise<DesignRouteOutcome>;
```

## 精确路由规则（必须严格满足测试与边界）
1. **显式不可用**：若 `opts.primaryAvailable === false` → **一次都不调用 `primary`**，`primaryUsedAttempts=0`，`fallbackTriggered=true`，`fallbackReason="MODEL_UNAVAILABLE"`，直接进入 fallback 调用流程。
2. **主用调用循环**（`maxPrimary = opts.maxAttempts ?? 3`，若 `<1` 或非有限数按 1 处理）：
   - 每次调用前计数 `primaryCalls++`（`primaryUsedAttempts` 记真实发起的调用次数）。
   - `invoke(prompt)` 成功 resolve：
     - 返回值是 `typeof text === "string"` 且 `text.trim().length > 0` → 追加 `attemptsLog`（`outcome:"OK"`），立即返回 `{ ok: true, text, usedAgent: opts.primary.name, primaryUsedAttempts, fallbackUsedAttempts: 0, fallbackTriggered: false, fallbackReason: null, attemptsLog }`。
     - 返回空/纯空白字符串 → 追加 `attemptsLog`（`outcome:"EMPTY"`），统计连续空响应次数 `emptyStreak++`：**若 `emptyStreak >= 2`** → **立即切换到 fallback**（不再进行第 3 次主用调用！），`fallbackTriggered=true`、`fallbackReason="PRIMARY_EMPTY_RESPONSE"`；若 `emptyStreak === 1`（第 1 次空）→ 给主用一次机会继续循环（若已达 `maxPrimary` 循环结束则返回 `ok:false`——但注意测试 `maxAttempts=6` 时第 2 次空必须切走，所以第 2 次空触发 `emptyStreak>=2` 一定优先于 `maxPrimary` 上限判断！）。
   - `invoke` 抛错（reject）：把 `err` 归类为 `DesignFailureKind`（自定义 `classifyError` **优先**：若 `opts.primary.classifyError` 返回非 null 值则以它为准；为 null 再用默认分类器）：
     - 默认分类器匹配 `Error.message` 或 `String(err)`（不区分大小写）：
       - `insufficient_quota`、`quota` 附近含 `exceeded/exhaust/limit/run out`、`usage limit`、`exceeded your`、`额度`（含 不足/用尽/耗尽/超限）→ **`QUOTA_EXHAUSTED`**；
       - 若未命中 `QUOTA_EXHAUSTED`，匹配 `\b429\b` 或 `too many requests` 或 `rate limit` / `ratelimit` → **`RATE_LIMITED`**（注意顺序：如测试里 `"429 Too Many Requests"` 期望 `RATE_LIMITED`，而 `"Error: insufficient_quota (code 429)"` 含 `insufficient_quota` 必须先判 `QUOTA_EXHAUSTED`——按上述顺序先查 QUOTA 再查 RATE_LIMIT 即可同时满足！另 `"usage limit reached for this week"` 含 `usage limit` → `QUOTA_EXHAUSTED` ✓）；
       - `econnrefused`、`enotfound`、`unavailable`、`service unavailable`、`502`/`503` → `MODEL_UNAVAILABLE`；
       - 其余 → `MODEL_ERROR`。
     - 追加 `attemptsLog`（`outcome:"FAILED"`, `errorKind`）。
     - **若 `errorKind` 为 `QUOTA_EXHAUSTED` 或 `RATE_LIMITED` 或 `MODEL_UNAVAILABLE`** → **立即切换 fallback**（主用绝不重试！），`fallbackTriggered=true`，`fallbackReason` 设为该 kind（三者都属于 `fallbackReason` 允许联合类型 `"QUOTA_EXHAUSTED" | "RATE_LIMITED" | "MODEL_UNAVAILABLE" | "PRIMARY_EMPTY_RESPONSE"`）。
     - **若 `errorKind === "MODEL_ERROR"`（普通错误）** → 不切 fallback，继续主用循环直至达到 `maxPrimary` 次。若耗尽仍未成功 → 直接返回 `{ ok: false, text: null, usedAgent: opts.primary.name, primaryUsedAttempts, fallbackUsedAttempts: 0, fallbackTriggered: false, fallbackReason: null, attemptsLog, exhaustedReason: "primary model_error attempts exhausted" }`（**绝不调 fallback！**）。
   - 若 `maxPrimary` 用尽且因非切 fallback 条件结束（例如第 1 次空后再无剩余次数）→ 返回 `ok:false, text:null, usedAgent: opts.primary.name, fallbackTriggered:false`。
3. **Fallback 调用流程**（`fallbackTriggered` 已置 true，`fallbackReason` 已赋值）：
   - 调用 `opts.fallback.invoke(prompt)`：
     - 成功返回非空非空白字符串 → 追加 `attemptsLog`（`agent: fallback.name, outcome: "OK"`），`fallbackUsedAttempts=1`，返回 `{ ok: true, text, usedAgent: opts.fallback.name, primaryUsedAttempts, fallbackUsedAttempts: 1, fallbackTriggered: true, fallbackReason, attemptsLog }`。
     - 返回空或抛错 → 再尝试 1 次（fallback 最多尝试 2 次，`fallbackUsedAttempts` 记真实次数；每次均记入 `attemptsLog`）。若 2 次都失败/空 → 返回 `{ ok: false, text: null, usedAgent: opts.fallback.name, primaryUsedAttempts, fallbackUsedAttempts: fallbackCalls, fallbackTriggered: true, fallbackReason, attemptsLog, exhaustedReason: "fallback attempts exhausted" }`。
   - 任何路径**绝不修改 prompt、绝不伪造 text、绝不把 fallback 成功结果标成 primary.name**。
