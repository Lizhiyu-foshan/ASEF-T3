// 设计 Agent 主用/回退路由契约测试（统筹执笔 2026-12-25，依据 DEV-029：实际 Codex CLI 主用设计，额度耗尽 fallback 到开发 Agent Kimi Code）——实现方不得修改。
import { describe, it, expect } from "vitest";
import {
  routeDesignGeneration, type DesignModelTarget, type DesignRouterOptions,
} from "../../packages/drafting/src/design-router";

function makeTarget(name: string, role: string, impl: (prompt: string) => Promise<string>, cls?: (e: unknown) => any): DesignModelTarget {
  return { name, role, invoke: impl, ...(cls ? { classifyError: cls } : {}) };
}

describe("routeDesignGeneration（Codex CLI 主用 → 开发 Agent fallback）", () => {
  it("1. 主用 Codex CLI 一次正常非空返回 → 直接成功且不调用 fallback", async () => {
    let fbCalled = 0;
    const primary = makeTarget("codex-cli", "design", async () => '{"spec":"from codex"}');
    const fallback = makeTarget("kimi-code", "dev-fallback", async () => { fbCalled++; return '{"spec":"from kimi"}'; });
    const r = await routeDesignGeneration("prompt", { primary, fallback });
    expect(r.ok).toBe(true);
    expect(r.text).toBe('{"spec":"from codex"}');
    expect(r.usedAgent).toBe("codex-cli");
    expect(r.fallbackTriggered).toBe(false);
    expect(r.primaryUsedAttempts).toBe(1);
    expect(r.fallbackUsedAttempts).toBe(0);
    expect(fbCalled).toBe(0);
  });

  it("2. 主用报额度超额（insufficient_quota / usage limit / 429）或限流 → 立即切换 fallback 开发 Agent，绝不重试主用且如实标 usedAgent", async () => {
    for (const [errMsg, expectedKind] of [
      ["Error: insufficient_quota (code 429)", "QUOTA_EXHAUSTED"],
      ["usage limit reached for this week", "QUOTA_EXHAUSTED"],
      ["429 Too Many Requests", "RATE_LIMITED"],
    ] as const) {
      let pCalls = 0, fCalls = 0;
      const primary = makeTarget("codex-cli", "design", async () => { pCalls++; throw new Error(errMsg); });
      const fallback = makeTarget("kimi-code", "dev-fallback", async () => { fCalls++; return '{"ok":true}'; });
      const r = await routeDesignGeneration("prompt", { primary, fallback, maxAttempts: 5 });
      expect(r.ok).toBe(true);
      expect(r.text).toBe('{"ok":true}');
      expect(r.usedAgent).toBe("kimi-code"); // 透明标注是 fallback 产出，绝不冒充 codex
      expect(r.fallbackTriggered).toBe(true);
      expect(r.fallbackReason).toBe(expectedKind);
      expect(pCalls).toBe(1);
      expect(r.primaryUsedAttempts).toBe(1); // 超额绝不重试主用
      expect(r.fallbackUsedAttempts).toBe(1);
      expect(r.attemptsLog.map((a) => a.agent)).toEqual(["codex-cli", "kimi-code"]);
    }
  });

  it("3. 主用普通业务错误（非配额/非不可用，如 JSON 写错）→ 不偷换 fallback 掩盖，预算内主用重试后如实失败", async () => {
    let pCalls = 0, fCalls = 0;
    const primary = makeTarget("codex-cli", "design", async () => { pCalls++; throw new Error("bad json schema from model"); });
    const fallback = makeTarget("kimi-code", "dev-fallback", async () => { fCalls++; return "{}"; });
    const r = await routeDesignGeneration("prompt", { primary, fallback, maxAttempts: 3 });
    expect(r.ok).toBe(false);
    expect(r.text).toBeNull();
    expect(r.fallbackTriggered).toBe(false);
    expect(fCalls).toBe(0);
    expect(pCalls).toBe(3);
    expect(r.primaryUsedAttempts).toBe(3);
    expect(r.usedAgent).toBe("codex-cli");
  });

  it("4. 主用连续返回空白字符串（空响应）→ 第 2 次仍空即切 fallback（PRIMARY_EMPTY_RESPONSE），不无限空烧", async () => {
    let pCalls = 0;
    const primary = makeTarget("codex-cli", "design", async () => { pCalls++; return "   \n  "; });
    const fallback = makeTarget("kimi-code", "dev-fallback", async () => '{"rescued":true}');
    const r = await routeDesignGeneration("prompt", { primary, fallback, maxAttempts: 6 });
    expect(r.ok).toBe(true);
    expect(r.text).toBe('{"rescued":true}');
    expect(r.usedAgent).toBe("kimi-code");
    expect(r.fallbackTriggered).toBe(true);
    expect(r.fallbackReason).toBe("PRIMARY_EMPTY_RESPONSE");
    expect(pCalls).toBe(2); // 第 1 次空给一次机会，第 2 次空即切，绝不发起第 3 次主用
    expect(r.primaryUsedAttempts).toBe(2);
  });

  it("5. fallback 自身也失败 → 诚实 ok:false、text:null，不伪造任何文本", async () => {
    const primary = makeTarget("codex-cli", "design", async () => { throw new Error("insufficient_quota"); });
    const fallback = makeTarget("kimi-code", "dev-fallback", async () => { throw new Error("kimi also down"); });
    const r = await routeDesignGeneration("prompt", { primary, fallback, maxAttempts: 5 });
    expect(r.ok).toBe(false);
    expect(r.text).toBeNull();
    expect(r.fallbackTriggered).toBe(true);
    expect(r.usedAgent).toBe("kimi-code");
  });

  it("6. 配置显式声明主用不可用（primaryAvailable=false，如运维已知额度耗尽）→ 0 次调用主用直接走 fallback；自定义 classifyError 也生效", async () => {
    let pCalls = 0;
    const primary = makeTarget("codex-cli", "design", async () => { pCalls++; return "should not be called"; });
    const fallback = makeTarget("kimi-code", "dev-fallback", async () => '{"from":"fallback"}');
    const r = await routeDesignGeneration("prompt", { primary, fallback, primaryAvailable: false });
    expect(pCalls).toBe(0);
    expect(r.primaryUsedAttempts).toBe(0);
    expect(r.ok).toBe(true);
    expect(r.usedAgent).toBe("kimi-code");
    expect(r.fallbackTriggered).toBe(true);
    expect(r.fallbackReason).toBe("MODEL_UNAVAILABLE");

    // 自定义 classifyError 映射专有异常
    const p2 = makeTarget("codex-cli", "design", async () => { throw { code: "WEEKLY_CAP" }; }, (e) => {
      return (e as { code?: string })?.code === "WEEKLY_CAP" ? "QUOTA_EXHAUSTED" : null;
    });
    const r2 = await routeDesignGeneration("p", { primary: p2, fallback });
    expect(r2.fallbackTriggered).toBe(true);
    expect(r2.fallbackReason).toBe("QUOTA_EXHAUSTED");
    expect(r2.usedAgent).toBe("kimi-code");
  });
});
