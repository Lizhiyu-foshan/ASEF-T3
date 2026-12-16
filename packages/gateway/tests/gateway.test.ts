// 验收测试（合同）——统筹对话执笔，实现方不得修改。
// M3-03：受控网关（AC-08/09 未授权无动作、AC-16 操作键＋UNKNOWN 对账、AC-19 取消不启动替代者）。
import { describe, it, expect } from "vitest";
import { createGateway, operationKey, type OperationSpec } from "../src/gateway";

const spec = (over: Partial<OperationSpec> = {}): OperationSpec =>
  ({ action: "write_shared", target: "task-1", paramsJson: '{"patch":"1"}', ...over });

describe("B.0 操作键", () => {
  it("同 spec 同键；任一字段不同异键", () => {
    const k1 = operationKey(spec());
    const k2 = operationKey(spec());
    expect(k1).toBe(k2);
    expect(operationKey(spec({ target: "task-2" }))).not.toBe(k1);
    expect(operationKey(spec({ paramsJson: '{"patch":"2"}' }))).not.toBe(k1);
  });

  it("键为 64 位小写 hex", () => {
    expect(operationKey(spec())).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("B.1 策略门（AC-08/09：未授权无动作）", () => {
  it("REQUIRE_HUMAN → REJECTED_BY_POLICY，状态机零变化", () => {
    const g = createGateway();
    const r = g.dispatch(spec(), operationKey(spec()), "REQUIRE_HUMAN", "SUCCESS");
    expect(r).toEqual({ ok: false, state: "IDLE", code: "REJECTED_BY_POLICY" });
    expect(g.stateOf(operationKey(spec()))).toBe("IDLE");
  });

  it("DENY → REJECTED_BY_POLICY", () => {
    const g = createGateway();
    expect(g.dispatch(spec(), operationKey(spec()), "DENY", "SUCCESS").code).toBe("REJECTED_BY_POLICY");
    expect(g.stateOf(operationKey(spec()))).toBe("IDLE");
  });
});

describe("B.1 成功路径与幂等（AC-16 接收端计数为 1）", () => {
  it("ALLOW + SUCCESS → EXECUTED 并记录结果", () => {
    const g = createGateway();
    const r = g.dispatch(spec(), operationKey(spec()), "ALLOW", "SUCCESS");
    expect(r).toEqual({ ok: true, state: "EXECUTED", result: "executed:" + operationKey(spec()) });
    expect(g.resultOf(operationKey(spec()))).toBe("executed:" + operationKey(spec()));
  });

  it("同 key 重复 dispatch → ALREADY_EXECUTED（不二次执行）", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "SUCCESS");
    expect(g.dispatch(spec(), k, "ALLOW", "SUCCESS")).toEqual({ ok: false, state: "EXECUTED", code: "ALREADY_EXECUTED" });
    expect(g.resultOf(k)).toBe("executed:" + k);
  });
});

describe("B.2 丢响应 → UNKNOWN → 对账（AC-16）", () => {
  it("ALLOW + RESPONSE_LOST → UNKNOWN（先 UNKNOWN）", () => {
    const g = createGateway();
    const k = operationKey(spec());
    expect(g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST")).toEqual({ ok: true, state: "UNKNOWN" });
    expect(g.stateOf(k)).toBe("UNKNOWN");
  });

  it("UNKNOWN 不得盲目重发", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST");
    expect(g.dispatch(spec(), k, "ALLOW", "SUCCESS")).toEqual({ ok: false, state: "UNKNOWN", code: "UNKNOWN_RECONCILIATION_REQUIRED" });
  });

  it("读回 RESULT_EXISTS → EXECUTED（补证，不二次执行）", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST");
    expect(g.reconcile(k, "RESULT_EXISTS")).toEqual({ ok: true, state: "EXECUTED" });
    expect(g.stateOf(k)).toBe("EXECUTED");
  });

  it("读回 RESULT_ABSENT → FAILED（确未执行，可重发）", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST");
    expect(g.reconcile(k, "RESULT_ABSENT")).toEqual({ ok: true, state: "FAILED" });
    const retry = g.dispatch(spec(), k, "ALLOW", "SUCCESS");
    expect(retry).toEqual({ ok: true, state: "EXECUTED", result: "executed:" + k });
  });

  it("探针仍 UNKNOWN → 维持 UNKNOWN＋STILL_UNKNOWN", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST");
    expect(g.reconcile(k, "PROBE_UNKNOWN")).toEqual({ ok: false, state: "UNKNOWN", code: "STILL_UNKNOWN" });
  });
});

describe("B.3 取消（AC-19）", () => {
  it("UNKNOWN 下 STOP_CONFIRMED → CANCELLED；取消后不启动替代者", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST");
    expect(g.cancel(k, "STOP_CONFIRMED")).toEqual({ ok: true, state: "CANCELLED" });
    expect(g.dispatch(spec(), k, "ALLOW", "SUCCESS")).toEqual({ ok: false, state: "CANCELLED", code: "CANCELLED_NO_REPLACEMENT" });
  });

  it("取消未确认 → CANCEL_UNCONFIRMED，不启动替代者", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST");
    expect(g.cancel(k, "STOP_UNCONFIRMED")).toEqual({ ok: true, state: "CANCEL_UNCONFIRMED" });
    expect(g.dispatch(spec(), k, "ALLOW", "SUCCESS")).toEqual({ ok: false, state: "CANCEL_UNCONFIRMED", code: "CANCEL_UNCONFIRMED_NO_REPLACEMENT" });
  });

  it("CANCEL_UNCONFIRMED 读回 RESULT_ABSENT → CANCELLED（确已停）", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST");
    g.cancel(k, "STOP_UNCONFIRMED");
    expect(g.reconcile(k, "RESULT_ABSENT")).toEqual({ ok: true, state: "CANCELLED" });
  });

  it("CANCEL_UNCONFIRMED 读回 RESULT_EXISTS → EXECUTED（如实记账，不重启）", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST");
    g.cancel(k, "STOP_UNCONFIRMED");
    expect(g.reconcile(k, "RESULT_EXISTS")).toEqual({ ok: true, state: "EXECUTED" });
    expect(g.stateOf(k)).toBe("EXECUTED");
  });

  it("EXECUTED 不可取消；CANCELLED 不可再取消", () => {
    const g = createGateway();
    const k1 = operationKey(spec({ target: "a" }));
    g.dispatch(spec({ target: "a" }), k1, "ALLOW", "SUCCESS");
    expect(g.cancel(k1, "STOP_CONFIRMED")).toEqual({ ok: false, state: "EXECUTED", code: "ALREADY_EXECUTED" });
    const k2 = operationKey(spec({ target: "b" }));
    g.dispatch(spec({ target: "b" }), k2, "ALLOW", "RESPONSE_LOST");
    g.cancel(k2, "STOP_CONFIRMED");
    expect(g.cancel(k2, "STOP_CONFIRMED")).toEqual({ ok: false, state: "CANCELLED", code: "NOT_CANCELLABLE" });
  });
});

describe("B.2/B.3 组合：FAILED 再次丢响应", () => {
  it("FAILED 重试又 RESPONSE_LOST → 再 UNKNOWN；读回 EXISTS → EXECUTED", () => {
    const g = createGateway();
    const k = operationKey(spec());
    g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST");
    g.reconcile(k, "RESULT_ABSENT");
    expect(g.dispatch(spec(), k, "ALLOW", "RESPONSE_LOST")).toEqual({ ok: true, state: "UNKNOWN" });
    expect(g.reconcile(k, "RESULT_EXISTS")).toEqual({ ok: true, state: "EXECUTED" });
    expect(g.resultOf(k)).toBe("executed:" + k);
  });
});
