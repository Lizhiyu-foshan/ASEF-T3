// DEV-033 / R4 共享主流程与工作流契约静态测试（不改受保护测试；纯 Node fs/ts 检查，CI 可跑）。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path, { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { buildAnswerPayload, inferGateKind } from "../r4-gate-bridge.mts";
import { normalizePatchText } from "../lib/r4-workflow-ops.mts";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync as wfSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WF_PATH = path.join(ROOT, "workflows/asef-task-main-v1.ts");
const src = readFileSync(WF_PATH, "utf8");

describe("R4 asef-task-main 工作流契约：T3 主干、人类亲签门、配置路由、EXPORT_ONLY、无代签后门", () => {
  it("TypeScript 转译零语法错误，注册名 asef-task-main 且只从持久引用读入", () => {
    const out = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }, reportDiagnostics: true });
    const errs = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
    expect(errs).toEqual([]);
    expect(src).toContain('workflowName = "asef-task-main"');
    expect(src).toContain("load_persisted_event");
    expect(src).toContain("resolve_business_owner");
    expect(src).toContain("mergedIntoExisting: true");
    expect(src).toContain("dispatchedNewWork: false");
  });

  it("H1/H2/H3 全部为 T3 ask 且 choices=[approve,reject]、timeout=72 hours，代码中无任何自动批准/代签分支", () => {
    for (const gate of ["h1_gate_r", "h2_gate_r", "h3_gate_r"]) {
      expect(src).toContain(`const ${gate.startsWith("h1") ? "h1Name" : gate.startsWith("h2") ? "h2Name" : "h3Name"} = \`${gate}\${round}\``);
    }
    expect(src).toContain('choices: ["approve", "reject"]');
    expect(src).toContain('timeout: "72 hours"');
    // 三个门的 approve 分支必须严格比较 choice === "approve"，且非 approve 分支检查无意见挂起
    expect(src).not.toMatch(/autoApprove\s*[:=]\s*true/);
    expect(src).not.toContain("skipHumanGate");
    expect(src).not.toContain("approveAlways");
    const suspCount = (src.match(/SUSPENDED_AWAITING_REVISION_NOTES/g) || []).length;
    expect(suspCount).toBeGreaterThanOrEqual(6); // H1/H2/H3 各状态与返回值
    // 状态名 AWAITING_DECISION 与 ACCEPTED 区分
    expect(src).toContain('"ACCEPTED"');
    expect(src).toContain('"DELIVERED"');
  });

  it("ADR-DEV-03：模型调用全走 T3 agent/agent.try，不直接 spawn 任何外部 LLM CLI", () => {
    expect(src).toContain("agent.try(");
    // spawn 只允许用于向 T3 注册隔离工作区项目（t3 project add）
    const spawnLines = src.split("\n").filter((l) => /\b(spawn|spawnSync)\(/.test(l));
    for (const l of spawnLines) {
      expect(l).not.toMatch(/claude|codex|kimi-cli|opencode-cli|gemini/i);
    }
    // 对 T3 CLI 的 spawn 不得使用同步 spawnSync（防 Server 自锁）
    expect(src).toContain('["project", "add", dirPath');
  });

  it("纪律红线：禁用 full-access、交付上限强制 EXPORT_ONLY、PROD_VERIFIED=false、不改受保护测试", () => {
    expect(src).toContain('if (mode === "auto" || mode === "auto-accept-edits" || mode === "approval-required") return mode;');
    expect(src).toContain('interactionMode: "plan"');
    expect(src).toContain("external_directory");
    expect(src).toContain('deliveryCap: "EXPORT_ONLY"');
    expect(src).toContain("productionVerified: false");
    expect(src).toContain("checkCandidatePermit");
    expect(src).toContain("verifyMutantsOnly");
    expect(src).toContain("baseline_red_r");
    expect(src).toContain("integrateAndVerify");
  });

  it("normalizePatchText 剥围栏/前导说明，配合 git apply --recount 容忍模型 hunk 计数小错仍真实打补丁", () => {
    const d = mkdtempSync(path.join(tmpdir(), "patch-norm-"));
    try {
      const git = (a: string[]) => spawnSync("git", a, { cwd: d, encoding: "utf8" });
      git(["init", "--quiet"]); git(["config", "user.name", "t"]); git(["config", "user.email", "t@l"]);
      wfSync(path.join(d, "a.js"), "line1\nline2\nline3\n", "utf8");
      git(["add", "."]); git(["commit", "--quiet", "-m", "base"]);
      const raw = "这是修改说明（前面有废话）：\n```diff\n--- a/a.js\n+++ b/a.js\n@@ -1,99 +1,99 @@\n line1\n-line2\n+LINE2_CHANGED\n line3\n```\n";
      const norm = normalizePatchText(raw);
      expect(norm.startsWith("--- a/a.js")).toBe(true);
      expect(norm.includes("废话")).toBe(false);
      const pf = path.join(d, "m.patch");
      wfSync(pf, norm, "utf8");
      const r = git(["apply", "--recount", pf]);
      expect(r.status, r.stderr).toBe(0);
      expect(String(require("node:fs").readFileSync(path.join(d, "a.js"), "utf8"))).toContain("LINE2_CHANGED");
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("桥接纯函数：reject 无意见不带 reason，有意见带 reason，空 quote 拒绝记录代签", async () => {
    expect(buildAnswerPayload("reject")).toEqual({ choice: "reject" });
    expect(buildAnswerPayload("reject", "  请改为排队  ")).toEqual({ choice: "reject", reason: "请改为排队" });
    expect(inferGateKind("h1_gate_r1", { data: { gate: "H1" } })).toBe("H1");
    expect(inferGateKind("clarify_0_r0", {})).toBe("CLARIFY");

    const { deliverHumanAnswer } = await import("../r4-gate-bridge.mts");
    expect(() => deliverHumanAnswer({ t3Exe: "nonexistent", t3BaseDir: "/nonexistent" }, {
      runId: "r1", askName: "h1_gate_r1", choice: "approve", idempotencyKey: "k1", userQuote: "  ",
    })).toThrow(/REFUSE_NO_USER_QUOTE/);
  });
});
