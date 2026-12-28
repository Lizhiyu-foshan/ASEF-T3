// 验证 DEV-034 沙箱代演器的场景硬护栏与审计身份标识（不冒充用户亲签）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxActorAnswerGate, sandboxActorAnswerClarify } from "../lib/r4-sandbox-actor.mts";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ignore */ } } });

function fakeT3(dir: string): string {
  const fp = join(dir, "fake-t3.mjs");
  writeFileSync(fp, `process.stdout.write("Delivered.\\n");`, "utf8");
  return fp;
}

describe("DEV-034 沙箱代演器护栏", () => {
  it("正式任务 R4 正常/中断恢复与 P1-b 一律抛错拒绝代演", () => {
    const d = mkdtempSync(join(tmpdir(), "sbact-")); dirs.push(d);
    for (const bad of ["R4-NORMAL", "R4-RECOVERY", "P1-b", "PRODUCTION"]) {
      const cfg = { t3Exe: "unused", t3BaseDir: d, scenario: bad as any, personaLabel: "engineer-x", t3NodeScript: fakeT3(d) } as any;
      expect(() => sandboxActorAnswerGate(cfg, { runId: "r1", askName: "h1_gate_r1", choice: "approve", scenarioPresetInstruction: "x" })).toThrow(/SANDBOX_ACTOR_FORBIDDEN_SCENARIO/);
    }
  });

  it("P1-c 沙箱场景允许代演且审计写明 SANDBOX_ROLE_PLAY_ENGINEER 与 isUserPersonalSignature=false", () => {
    const d = mkdtempSync(join(tmpdir(), "sbact-ok-")); dirs.push(d);
    const auditPath = join(d, "audit.jsonl");
    const fakeScript = join(d, "fake-t3.mjs");
    writeFileSync(fakeScript, `process.stdout.write("Delivered.\\n");`, "utf8");
    const cfg = { t3Exe: "unused", t3BaseDir: d, scenario: "P1-c" as const, personaLabel: "sandbox-engineer-01", auditPath, t3NodeScript: fakeScript };
    const r = sandboxActorAnswerGate(cfg, { runId: "run-abc", askName: "h1_gate_r2", choice: "reject", reason: "请修改取消规则", scenarioPresetInstruction: "P1-c 演练脚本第2步：拒绝并要求修改取消规则" });
    expect(r.ok).toBe(true);
    expect(r.stdout).toBe("Delivered.");
    expect(r.auditPath).toBe(auditPath);
    const lines = readFileSync(auditPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines[0].signerIdentity).toBe("SANDBOX_ROLE_PLAY_ENGINEER");
    expect(lines[0].isUserPersonalSignature).toBe(false);
    expect(lines[0].scenario).toBe("P1-c");
    expect("userQuoteVerbatim" in lines[0]).toBe(false);
    void sandboxActorAnswerClarify;
  });
});
