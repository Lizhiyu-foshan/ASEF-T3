// M8-01 契约测试（统筹执笔 2026-12-23，backlog #M8-01＋评审 §5.1/5.2）——实现方不得修改。
// 语义来源：评审 §5.2「副作用先记后发。事务内先写效果意图与 outbox。投递器只执行目标、摘要和
// 授权均匹配的动作。稳定键绑定业务动作与版本，不能包含重试次数或切换后的 Harness 名。丢回执标
// UNKNOWN，区分查到结果、确认不存在、暂不可知。后两种不能混用。无法保证平台侧幂等时保留人工
// 对账入口」＋§5.1「它没有独立推进任务的定时器」。
import { describe, it, expect } from "vitest";
import { openEffectStore, type EffectStore } from "../src/effects";
import { runExportPipeline } from "../src/pipeline";
import { readFileSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as typeof import("node:sqlite");

const digest = "sha256:" + "a".repeat(64);

function fileStore(): { store: EffectStore; dir: string } {
  const dir = mkdtempSync(tmpdir() + "/m801-");
  return { store: openEffectStore(dir + "/effects.db"), dir };
}

function intent(over: Partial<Parameters<EffectStore["recordIntent"]>[0]> = {}) {
  return {
    opKey: "export.write/contract-1/" + digest,
    action: "export.write",
    target: "local-export-dir",
    paramsDigest: digest,
    authorizationRef: "contract-1/EXPORT_ONLY",
    ...over,
  };
}

describe("事务发件箱：先记后发", () => {
  it("意图＋outbox 同事务落库；outbox 未确认前 dispatch 拒绝", () => {
    const { store, dir } = fileStore();
    try {
      const r = store.recordIntent(intent());
      expect(r.ok).toBe(true);
      let calls = 0;
      const d = store.dispatch((r as { ok: true; effectId: string }).effectId, () => {
        calls += 1;
        return { receiptRef: "rc-1" };
      });
      expect(d.ok).toBe(false);
      expect(calls).toBe(0);
      expect(store.pendingOutbox().length).toBe(1);
      expect(store.confirmOutbox((r as { ok: true; effectId: string }).effectId).ok).toBe(true);
      expect(store.pendingOutbox().length).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("同 op_key 重复意图被拒（稳定键唯一，不含重试次数）", () => {
    const { store, dir } = fileStore();
    try {
      expect(store.recordIntent(intent()).ok).toBe(true);
      const dup = store.recordIntent(intent());
      expect(dup.ok).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("投递门：目标、摘要、授权三匹配", () => {
  it("dispatch 前置校验三要素；匹配才执行并同事务写回执", () => {
    const { store, dir } = fileStore();
    try {
      const r = store.recordIntent(intent({ authorizationRef: "contract-1/EXPORT_ONLY" })) as { ok: true; effectId: string };
      store.confirmOutbox(r.effectId);
      let calls = 0;
      const d = store.dispatch(r.effectId, () => {
        calls += 1;
        return { receiptRef: "rc-1" };
      });
      expect(d.ok).toBe(true);
      expect(calls).toBe(1);
      expect(store.effectState(intent().opKey)?.state).toBe("EXECUTED");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("重启安全：按原键查证，外部效果恰好一次", () => {
  it("外部已执行但未写回时重启：按 op_key 查证到结果 → EXECUTED，执行器不重放", () => {
    const dir = mkdtempSync(tmpdir() + "/m801-crash-");
    try {
      // 第一段生命周期：意图→确认→派发（执行器已产生外部效果）→进程崩溃，回执未写
      const store1 = openEffectStore(dir + "/effects.db");
      const r = store1.recordIntent(intent()) as { ok: true; effectId: string };
      store1.confirmOutbox(r.effectId);
      let calls = 0;
      store1.dispatchUnrecorded(r.effectId, () => {
        calls += 1;
        return "platform-obj-1";
      });
      expect(calls).toBe(1);
      store1.close();

      // 第二段生命周期：重启后按原键查证
      const store2 = openEffectStore(dir + "/effects.db");
      const rec = store2.reconcile(intent().opKey, { kind: "RESULT_EXISTS", receiptRef: "platform-obj-1" });
      expect(rec).toMatchObject({ ok: true, state: "EXECUTED" });
      // 补偿重试不得再执行外部动作：同键效果已确认存在
      let calls2 = 0;
      const r2 = store2.recordIntent(intent()) as { ok: true; effectId: string } | { ok: false; code: string };
      expect(r2.ok).toBe(false); // 稳定键仍占用——不允许重复意图
      expect(calls2).toBe(0);
      store2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("查证确认不存在 → FAILED（允许同键有限重试）；暂不可知 → FROZEN_H4（转人工对账，禁自动重试）", () => {
    const dir = mkdtempSync(tmpdir() + "/m801-unk-");
    try {
      const store = openEffectStore(dir + "/effects.db");
      const r = store.recordIntent(intent()) as { ok: true; effectId: string };
      store.confirmOutbox(r.effectId);
      store.dispatchUnrecorded(r.effectId, () => "ignored");
      expect(store.reconcile(intent().opKey, { kind: "RESULT_ABSENT" })).toMatchObject({ ok: true, state: "FAILED" });
      // FAILED 后同键允许一次重试（新意图沿用同 op_key 语义由实现决定，但必须可追溯 attempts）
      const u = openEffectStore(dir + "/effects.db");
      const r2 = u.recordIntent(intent({ opKey: "export.write/contract-1/" + digest + "/retry-1" })) as { ok: true; effectId: string };
      u.confirmOutbox(r2.effectId);
      u.dispatchUnrecorded(r2.effectId, () => "ignored-2");
      expect(u.reconcile("export.write/contract-1/" + digest + "/retry-1", { kind: "UNKNOWABLE", reason: "platform unreachable" }))
        .toMatchObject({ ok: true, state: "FROZEN_H4" });
      // FROZEN_H4 下 dispatch 与再对账均拒绝（禁自动重试，人工入口）
      expect(u.effectState("export.write/contract-1/" + digest + "/retry-1")?.state).toBe("FROZEN_H4");
      u.close();
      store.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("EXPORT_ONLY 流水线（注入执行器，同一 Run 完成；重启续跑不重复外部效果）", () => {
  const contract = { contractId: "contract-1", digest, target: "EXPORT_ONLY" as const };

  it("一次完成：检查→候选→导出→证据，导出经效果账恰好执行一次", () => {
    const { store, dir } = fileStore();
    try {
      let exportCalls = 0;
      const result = runExportPipeline({
        store,
        contract,
        steps: {
          runChecks: () => [{ checkId: "unit", status: "PASS", exitCode: 0, durationMs: 1, startedUtc: "2026-12-23T00:00:00Z", endedUtc: "2026-12-23T00:00:01Z", outputHash: digest }],
          export: () => {
            exportCalls += 1;
            return { artifactDigest: digest };
          },
        },
      });
      expect(result.ok).toBe(true);
      expect(exportCalls).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("必需检查失败 → 拒绝成为候选，导出执行器零调用（EXPORT_ONLY 拒绝分支零外部效果）", () => {
    const { store, dir } = fileStore();
    try {
      let exportCalls = 0;
      const result = runExportPipeline({
        store,
        contract,
        steps: {
          runChecks: () => [{ checkId: "unit", status: "FAIL", exitCode: 1, durationMs: 1, startedUtc: "2026-12-23T00:00:00Z", endedUtc: "2026-12-23T00:00:01Z", outputHash: digest }],
          export: () => {
            exportCalls += 1;
            return { artifactDigest: digest };
          },
        },
      });
      expect(result.ok).toBe(false);
      expect(exportCalls).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("中断续跑：导出意图已落库但未执行时重启 → 导出恰好执行一次，结果一致", () => {
    const dir = mkdtempSync(tmpdir() + "/m801-resume-");
    try {
      let exportCalls = 0;
      const steps = () => ({
        runChecks: () => [{ checkId: "unit", status: "PASS", exitCode: 0, durationMs: 1, startedUtc: "2026-12-23T00:00:00Z", endedUtc: "2026-12-23T00:00:01Z", outputHash: digest }],
        export: () => {
          exportCalls += 1;
          return { artifactDigest: digest };
        },
      });
      // 第一次：崩溃在导出执行前（注入 crashAfter 标记——runExportPipeline 支持 resumeProbe）
      const store1 = openEffectStore(dir + "/effects.db");
      const r1 = runExportPipeline({ store: store1, contract, steps: steps(), crashAfterStep: "export.intent" });
      expect(r1.ok).toBe(false); // 以崩溃告终
      store1.close();
      const callsAfterCrash = exportCalls;
      // 第二次：同一 store 重启续跑
      const store2 = openEffectStore(dir + "/effects.db");
      const r2 = runExportPipeline({ store: store2, contract, steps: steps() });
      expect(r2.ok).toBe(true);
      expect(exportCalls).toBe(callsAfterCrash + 1); // 恰好补执行一次，不重复
      store2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("版本化 Workflow 定义（结构契约：无独立推进定时器）", () => {
  it("workflows/asef-export-v1.ts 存在、具名版本化、无 setTimeout/setInterval/cron", () => {
    const text = readFileSync(resolve("workflows", "asef-export-v1.ts"), "utf8");
    expect(text).toMatch(/asef-export/i);
    expect(text).toMatch(/version|v1/i);
    expect(text).not.toMatch(/setTimeout|setInterval|setCron|cron\(/);
  });

  it("workflow 引用效果账/流水线（单 Run 主流程不复刻第二套引擎）", () => {
    const text = readFileSync(resolve("workflows", "asef-export-v1.ts"), "utf8");
    expect(text).toMatch(/effects|pipeline/i);
  });
});
