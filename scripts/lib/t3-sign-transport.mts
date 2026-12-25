// 真实 T3 CLI Transport（供 dual-sign 桥与 createMultiChannelSigner 引擎调用）——数组参数 + process.execPath 直调 t3.mjs，不经 shell，UTF-8 干净。
import { spawnSync } from "node:child_process";
import type { DualSignSpec, SignChoice, T3SignTransport } from "../../packages/policy/src/dual-sign.ts";
import type { T3SignChannelPort } from "../../packages/policy/src/signing/adapters.ts";

const DEFAULT_LAUNCHER = "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";

export function createRealT3Transport(launcherPath = process.env.ASEF_T3_LAUNCHER ?? DEFAULT_LAUNCHER): T3SignTransport {
  function cli(args: string[], timeoutMs = 20000) {
    const r = spawnSync(process.execPath, [launcherPath, ...args], { encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
    return { code: r.status ?? -1, stdout: r.stdout || "", stderr: r.stderr || "" };
  }
  return {
    startGate(spec: Required<DualSignSpec>) {
      const opts = (spec as { options?: string[] }).options;
      const input = JSON.stringify({
        decisionId: spec.decisionId,
        kind: spec.kind,
        summary: spec.summary,
        bindingDigest: spec.bindingDigest,
        ...(opts ? { options: opts } : { options: ["APPROVE", "REJECT"] }),
      });
      const r = cli(["workflow", "start", "asef_decision_gate", "--key", `gate-${spec.decisionId}`, "--input", input, "--json"], 30000);
      if (r.code !== 0) throw new Error(`t3 start asef_decision_gate failed: ${r.stderr.slice(0, 200)}`);
      const j = JSON.parse(r.stdout) as { run: { runId: string } };
      return { runId: j.run.runId };
    },
    show(runId: string) {
      const r = cli(["workflow", "show", runId, "--json"]);
      if (r.code !== 0) throw new Error(`t3 workflow show failed: ${r.stderr.slice(0, 200)}`);
      const j = JSON.parse(r.stdout) as { run: { status: string }; steps: Array<{ name: string; status: string; result?: unknown }> };
      return { run: { status: j.run.status }, steps: j.steps };
    },
    signal(runId: string, waitName: string, choice: SignChoice, signalId: string) {
      const payload = JSON.stringify({ choice });
      const r = cli(["workflow", "signal", payload, "--run", runId, "--wait", waitName, "--id", signalId]);
      return { ok: r.code === 0, stdout: r.stdout, error: r.stderr };
    },
  };
}

/** 供框架 createMultiChannelSigner（createT3WorkflowChannel）直接使用的真实 T3 端口：透传 options，取消走 workflow cancel */
export function createRealT3EnginePort(launcherPath = process.env.ASEF_T3_LAUNCHER ?? DEFAULT_LAUNCHER): T3SignChannelPort {
  function cli(args: string[], timeoutMs = 20000) {
    const r = spawnSync(process.execPath, [launcherPath, ...args], { encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
    return { code: r.status ?? -1, stdout: r.stdout || "", stderr: r.stderr || "" };
  }
  return {
    startGate(spec) {
      const input = JSON.stringify({
        decisionId: spec.decisionId,
        kind: spec.kind,
        summary: spec.summary,
        bindingDigest: spec.bindingDigest,
        options: spec.options,
      });
      const r = cli(["workflow", "start", "asef_decision_gate", "--key", `engine-gate-${spec.decisionId}`, "--input", input, "--json"], 30000);
      if (r.code !== 0) throw new Error(`t3 start asef_decision_gate failed: ${(r.stderr || r.stdout).slice(0, 200)}`);
      const j = JSON.parse(r.stdout) as { run: { runId: string } };
      // T3 工作流 choices = payload.options.length>=2 ? payload.options : ["APPROVE","REJECT"]，与输入严格一致
      return { runId: j.run.runId, choices: [...spec.options] };
    },
    show(runId) {
      const r = cli(["workflow", "show", runId, "--json"]);
      if (r.code !== 0) throw new Error(`t3 workflow show failed: ${r.stderr.slice(0, 200)}`);
      const j = JSON.parse(r.stdout) as { run: { status: string }; steps: Array<{ name: string; status: string; result?: unknown }> };
      return { run: { status: j.run.status }, steps: j.steps };
    },
    signal(runId, waitName, choice, signalId) {
      const payload = JSON.stringify({ choice });
      const r = cli(["workflow", "signal", payload, "--run", runId, "--wait", waitName, "--id", signalId]);
      return { ok: r.code === 0, stdout: r.stdout + r.stderr };
    },
    cancel(runId, reason) {
      cli(["workflow", "cancel", runId, "--reason", reason]);
    },
  };
}
