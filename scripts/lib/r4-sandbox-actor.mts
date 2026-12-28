// DEV-034 授权的「沙箱受测工程师角色」代演器（仅限 P1-a、P1-c 与机制测试沙箱使用）。
// 硬护栏（代码级强制，不靠自觉）：
//   - scenario 只能是 "P1-a" | "P1-c" | "MECHANISM_TEST"；传正式任务（如 R4-NORMAL、R4-RECOVERY、P1-b 等）一律抛 SANDBOX_ACTOR_FORBIDDEN_SCENARIO；
//   - 审计记录 signerIdentity 固定为 "SANDBOX_ROLE_PLAY_ENGINEER"，引用字段名为 scenarioPresetInstruction（演练预设指令），绝不使用 userQuoteVerbatim（不冒充用户亲签）。
import fs from "node:fs";
import path from "node:path";
import { runT3Cli, type GateBridgeOpts } from "../r4-gate-bridge.mts";

export type SandboxScenario = "P1-a" | "P1-c" | "MECHANISM_TEST";
const ALLOWED_SCENARIOS = new Set<SandboxScenario>(["P1-a", "P1-c", "MECHANISM_TEST"]);

export interface SandboxActorConfig extends GateBridgeOpts {
  scenario: SandboxScenario;
  personaLabel: string; // 例如 "sandbox-handover-engineer-01"
  authorizationRef?: string; // 默认 DEV-034
  auditPath?: string; // 默认 <t3BaseDir>/sandbox-actor-audit.jsonl
}

function assertSandboxAllowed(cfg: SandboxActorConfig): void {
  if (!ALLOWED_SCENARIOS.has(cfg.scenario)) {
    throw Object.assign(new Error(`SANDBOX_ACTOR_FORBIDDEN_SCENARIO: scenario '${String(cfg.scenario)}' 不在 DEV-034 授权的代演范围（仅 P1-a / P1-c / MECHANISM_TEST）。正式任务与 P1-b 必须由用户本人亲签。`), { code: "SANDBOX_ACTOR_FORBIDDEN_SCENARIO" });
  }
  if (!cfg.personaLabel || !cfg.personaLabel.trim()) throw new Error("personaLabel is required for sandbox role-play audit");
}

export function sandboxActorAnswerGate(cfg: SandboxActorConfig, input: {
  runId: string; askName: string; choice: string; reason?: string; scenarioPresetInstruction: string; idempotencyKey?: string;
}): { ok: boolean; stdout: string; auditPath: string } {
  assertSandboxAllowed(cfg);
  const choice = String(input.choice ?? "").trim();
  if (choice !== "approve" && choice !== "reject") throw new Error("sandbox gate choice must be approve or reject");
  const signal: Record<string, string> = { choice };
  if (input.reason !== undefined && input.reason.trim() !== "") signal.reason = input.reason.trim();
  const idem = input.idempotencyKey ?? `sandbox-${cfg.scenario}-${input.askName}-${choice}-${input.reason ? Buffer.from(input.reason).toString("hex").slice(0, 10) : "noreason"}`;
  const r = runT3Cli(cfg, ["workflow", "signal", JSON.stringify(signal), "--run", input.runId, "--wait", input.askName, "--id", idem]);
  const ok = r.status === 0 && /Delivered\.|Already delivered\./.test(r.stdout);

  const auditPath = cfg.auditPath ?? path.join(cfg.t3BaseDir, "sandbox-actor-audit.jsonl");
  fs.mkdirSync(path.dirname(auditPath), { recursive: true });
  const entry = {
    recordedAtUtc: new Date().toISOString(),
    signerIdentity: "SANDBOX_ROLE_PLAY_ENGINEER",
    isUserPersonalSignature: false,
    authorizationRef: cfg.authorizationRef ?? "DEV-034",
    scenario: cfg.scenario,
    personaLabel: cfg.personaLabel,
    runId: input.runId, askName: input.askName,
    signal, idempotencyKey: idem,
    scenarioPresetInstruction: input.scenarioPresetInstruction,
    t3Exit: r.status, t3Stdout: r.stdout.trim(), t3Stderr: r.stderr.trim().slice(0, 300), ok,
  };
  fs.appendFileSync(auditPath, JSON.stringify(entry) + "\n", "utf8");
  return { ok, stdout: r.stdout.trim(), auditPath };
}

export function sandboxActorAnswerClarify(cfg: SandboxActorConfig, input: {
  runId: string; askName: string; choice: string; reason?: string; scenarioPresetInstruction: string; idempotencyKey?: string;
}): { ok: boolean; stdout: string; auditPath: string } {
  assertSandboxAllowed(cfg);
  const choice = String(input.choice ?? "").trim();
  if (!choice) throw new Error("clarify choice must be non-empty");
  const signal: Record<string, string> = { choice };
  if (input.reason !== undefined && input.reason.trim() !== "") signal.reason = input.reason.trim();
  const idem = input.idempotencyKey ?? `sandbox-clar-${input.askName}-${Buffer.from(choice).toString("hex").slice(0, 12)}`;
  const r = runT3Cli(cfg, ["workflow", "signal", JSON.stringify(signal), "--run", input.runId, "--wait", input.askName, "--id", idem]);
  const ok = r.status === 0 && /Delivered\.|Already delivered\./.test(r.stdout);
  const auditPath = cfg.auditPath ?? path.join(cfg.t3BaseDir, "sandbox-actor-audit.jsonl");
  fs.mkdirSync(path.dirname(auditPath), { recursive: true });
  fs.appendFileSync(auditPath, JSON.stringify({
    recordedAtUtc: new Date().toISOString(),
    signerIdentity: "SANDBOX_ROLE_PLAY_ENGINEER", isUserPersonalSignature: false,
    authorizationRef: cfg.authorizationRef ?? "DEV-034", scenario: cfg.scenario, personaLabel: cfg.personaLabel,
    kind: "CLARIFY", runId: input.runId, askName: input.askName, signal, scenarioPresetInstruction: input.scenarioPresetInstruction, ok,
  }) + "\n", "utf8");
  return { ok, stdout: r.stdout.trim(), auditPath };
}
