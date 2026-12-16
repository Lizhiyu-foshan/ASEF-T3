import { createHash } from "node:crypto";

export interface OperationSpec {
  action: string;
  target: string;
  paramsJson: string;
}

export type PolicyVerdict = "ALLOW" | "DENY" | "REQUIRE_HUMAN";
export type ExecutionOutcome = "SUCCESS" | "RESPONSE_LOST";
export type CancelOutcome = "STOP_CONFIRMED" | "STOP_UNCONFIRMED";
export type ProbeResult = "RESULT_EXISTS" | "RESULT_ABSENT" | "PROBE_UNKNOWN";

export type GatewayState =
  | "IDLE"
  | "DISPATCHED"
  | "EXECUTED"
  | "UNKNOWN"
  | "FAILED"
  | "CANCELLED"
  | "CANCEL_UNCONFIRMED";

export type DispatchResult =
  | { ok: true; state: GatewayState; result?: string }
  | { ok: false; state: GatewayState; code: string };

export type ReconcileResult =
  | { ok: true; state: GatewayState }
  | { ok: false; state: GatewayState; code: string };

export interface Gateway {
  dispatch(
    spec: OperationSpec,
    key: string,
    policyVerdict: PolicyVerdict,
    outcome: ExecutionOutcome,
  ): DispatchResult;
  reconcile(key: string, probe: ProbeResult): ReconcileResult;
  cancel(key: string, outcome: CancelOutcome): ReconcileResult;
  stateOf(key: string): GatewayState;
  resultOf(key: string): string | undefined;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`);
  return `{${entries.join(",")}}`;
}

export function operationKey(spec: OperationSpec): string {
  const canonical = canonicalJson({
    action: spec.action,
    target: spec.target,
    paramsJson: spec.paramsJson,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

interface KeyRecord {
  state: GatewayState;
  result?: string;
}

export function createGateway(): Gateway {
  const records = new Map<string, KeyRecord>();

  const stateOf = (key: string): GatewayState =>
    records.get(key)?.state ?? "IDLE";

  const resultOf = (key: string): string | undefined => {
    const record = records.get(key);
    return record?.state === "EXECUTED" ? record.result : undefined;
  };

  const simulateExecution = (key: string, outcome: ExecutionOutcome): DispatchResult => {
    if (outcome === "SUCCESS") {
      const result = `executed:${key}`;
      records.set(key, { state: "EXECUTED", result });
      return { ok: true, state: "EXECUTED", result };
    }
    records.set(key, { state: "UNKNOWN" });
    return { ok: true, state: "UNKNOWN" };
  };

  const dispatch = (
    _spec: OperationSpec,
    key: string,
    policyVerdict: PolicyVerdict,
    outcome: ExecutionOutcome,
  ): DispatchResult => {
    if (policyVerdict !== "ALLOW") {
      return { ok: false, state: stateOf(key), code: "REJECTED_BY_POLICY" };
    }

    const current = stateOf(key);
    switch (current) {
      case "IDLE":
      case "FAILED":
        return simulateExecution(key, outcome);
      case "EXECUTED":
        return { ok: false, state: "EXECUTED", code: "ALREADY_EXECUTED" };
      case "UNKNOWN":
        return { ok: false, state: "UNKNOWN", code: "UNKNOWN_RECONCILIATION_REQUIRED" };
      case "CANCELLED":
        return { ok: false, state: "CANCELLED", code: "CANCELLED_NO_REPLACEMENT" };
      case "CANCEL_UNCONFIRMED":
        return {
          ok: false,
          state: "CANCEL_UNCONFIRMED",
          code: "CANCEL_UNCONFIRMED_NO_REPLACEMENT",
        };
      case "DISPATCHED":
        return { ok: false, state: "DISPATCHED", code: "DISPATCH_IN_PROGRESS" };
    }
  };

  const reconcile = (key: string, probe: ProbeResult): ReconcileResult => {
    const current = stateOf(key);
    if (current !== "UNKNOWN" && current !== "CANCEL_UNCONFIRMED") {
      return { ok: false, state: current, code: "NOT_RECONCILABLE" };
    }

    if (probe === "RESULT_EXISTS") {
      const result = `executed:${key}`;
      records.set(key, { state: "EXECUTED", result });
      return { ok: true, state: "EXECUTED" };
    }
    if (probe === "RESULT_ABSENT") {
      const nextState: GatewayState = current === "UNKNOWN" ? "FAILED" : "CANCELLED";
      records.set(key, { state: nextState });
      return { ok: true, state: nextState };
    }
    return { ok: false, state: current, code: "STILL_UNKNOWN" };
  };

  const cancel = (key: string, outcome: CancelOutcome): ReconcileResult => {
    const current = stateOf(key);
    if (current === "EXECUTED") {
      return { ok: false, state: "EXECUTED", code: "ALREADY_EXECUTED" };
    }
    if (current === "CANCELLED" || current === "CANCEL_UNCONFIRMED" || current === "DISPATCHED") {
      return { ok: false, state: current, code: "NOT_CANCELLABLE" };
    }

    const nextState: GatewayState =
      outcome === "STOP_CONFIRMED" ? "CANCELLED" : "CANCEL_UNCONFIRMED";
    records.set(key, { state: nextState });
    return { ok: true, state: nextState };
  };

  return { dispatch, reconcile, cancel, stateOf, resultOf };
}
