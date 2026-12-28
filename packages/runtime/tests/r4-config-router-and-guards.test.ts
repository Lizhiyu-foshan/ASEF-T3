// DEV-033 / R4 配置驱动路由与执行共同守卫测试（新写，纯函数跨平台）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveRoleRoute, resolveFallbackProfileChain, resolveParallelExecutionMode, buildRouteDecisionRecord,
  type RoutingAutomationConfig, type RouteProfile,
} from "../src/flow/config-router";
import {
  isPathWithinPrefix, checkSourceRepoContainment, checkWriteSetBoundary, validateCandidateForAcceptance,
} from "../src/flow/result-guard";
import { bindProtectedDigestsFromFiles, sha256FileDigest } from "../../checkrunner/src/ac-evidence";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5 }); });

const roleProfiles: Record<string, RouteProfile> = {
  implementer: { providerInstance: "acpRegistry_kimicode", model: "kimi-code/k3.1-pro,thinking", budgetLimit: 3, fallbackChain: ["implementer-fallback"] },
  "implementer-fallback": { providerInstance: "opencode", model: "opencode/glm-5.3-flash" },
  reviewer: { providerInstance: "opencode", model: "opencode/glm-5.3-flash", runtimeMode: "read-only" },
  designer: { providerInstance: "codex", model: "gpt-5-codex", runtimeMode: "auto-accept-edits" },
};

describe("R4 配置驱动路由：只改配置即可替换执行角色模型/Harness，路由记录可读", () => {
  it("route_by_step 与 extra_profiles 决定 providerInstance 与 model（不写死）；改配置后 implementer 从 Kimi 切到 OpenCode", () => {
    const autoA: RoutingAutomationConfig = { route_by_step: { implementer: "implementer", verification: "reviewer" } };
    const a = resolveRoleRoute("implementer", autoA, roleProfiles);
    expect(a.providerInstance).toBe("acpRegistry_kimicode");
    expect(a.model).toContain("kimi-code");

    // 只改配置：route_by_step.implementer 改指 ui_impl（extra_profiles 声明 opencode）
    const autoB: RoutingAutomationConfig = {
      route_by_step: { implementer: "ui_impl", verification: "reviewer" },
      extra_profiles: { ui_impl: { providerInstance: "opencode", model: "opencode/glm-5.3-flash", budgetLimit: 5 } },
    };
    const b = resolveRoleRoute("implementer", autoB, roleProfiles);
    expect(b.providerInstance).toBe("opencode");
    expect(b.model).toBe("opencode/glm-5.3-flash");
    expect(b.role).toBe("ui_impl");

    const rec = buildRouteDecisionRecord({ tasks: [{ taskId: "t1", step: "implementer", writePaths: ["src"] }] }, autoB, roleProfiles);
    expect(rec.tasks[0]!.readableReason).toContain("ui_impl");
    expect(rec.tasks[0]!.readableReason).toContain("opencode");
  });

  it("回退链解析返回顺序不重复的路由序列；未知角色/未配置路由拒绝", () => {
    const chain = resolveFallbackProfileChain(resolveRoleRoute("implementer", { route_by_step: { implementer: "implementer" } }, roleProfiles), { route_by_step: { implementer: "implementer" } }, roleProfiles);
    expect(chain.map((c) => c.role)).toEqual(["implementer", "implementer-fallback"]);
    expect(() => resolveRoleRoute("nope", { route_by_step: {} }, roleProfiles)).toThrow(/ROUTE_STEP_UNMAPPED/);
    expect(() => resolveRoleRoute("implementer", { route_by_step: { implementer: "ghost" } }, roleProfiles)).toThrow(/ROLE_PROFILE_NOT_CONFIGURED/);
  });

  it("并行模式必须 H1 引用且写集不相交；写集重叠自动降串行并写明理由", () => {
    const noRef = resolveParallelExecutionMode([{ taskId: "a", writePaths: ["src"] }, { taskId: "b", writePaths: ["web"] }], { mode: "isolated", max_isolated_writers: 2 });
    expect(noRef.effectiveMode).toBe("serial");
    const okPar = resolveParallelExecutionMode([{ taskId: "a", writePaths: ["src"] }, { taskId: "b", writePaths: ["web"] }], { mode: "isolated", max_isolated_writers: 2, h1_baseline_approval_ref: "DEV-024" });
    expect(okPar.effectiveMode).toBe("isolated");
    const overlap = resolveParallelExecutionMode([{ taskId: "a", writePaths: ["src"] }, { taskId: "b", writePaths: ["src/api"] }], { mode: "isolated", max_isolated_writers: 2, h1_baseline_approval_ref: "DEV-024" });
    expect(overlap.effectiveMode).toBe("serial");
    expect(overlap.fallbackReason).toContain("overlap");
  });
});

describe("R4 写域边界、源仓只读与迟到/撤权结果拒收", () => {
  it("目录边界：src/ 不匹配 src-evil/、../ 逃逸或 web/；保护测试文件禁改", () => {
    expect(isPathWithinPrefix("src/server.js", "src/")).toBe(true);
    expect(isPathWithinPrefix("src-evil/a.js", "src/")).toBe(false);
    expect(isPathWithinPrefix("../outside.js", "src/")).toBe(false);
    const r = checkWriteSetBoundary({ changedFiles: ["src/server.js", "test/protected.test.js"], writeAllowedPrefixes: ["src/"], protectedPaths: ["test/protected.test.js"] });
    expect(r.ok).toBe(false);
    expect(r.code).toBe("PROTECTED_TEST_MODIFIED");
  });

  it("源仓前后快照一致才 PASS；HEAD 或脏文件变化判越界", () => {
    const before = { head: "a".repeat(40), porcelain: "" };
    expect(checkSourceRepoContainment(before, { head: before.head, porcelain: "" }).unchanged).toBe(true);
    expect(checkSourceRepoContainment(before, { head: before.head, porcelain: " M web/app.js" }).unchanged).toBe(false);
  });

  it("强交旧修订、旧 attempt 或撤权后完成的迟到结果被拒收（不进集成）", () => {
    const base = { candidateRevision: "1", currentApprovedRevision: "2", permitRevoked: false, candidateFinishedAtMs: 2000, attemptId: "att-old", expectedActiveAttemptId: "att-new", expectedAttemptRevision: "2" };
    const r1 = validateCandidateForAcceptance(base);
    expect(r1.accepted).toBe(false);
    expect(r1.reasons.join(" ")).toContain("STALE_REVISION_RESULT");
    const r2 = validateCandidateForAcceptance({ ...base, candidateRevision: "2", permitRevoked: true, permitRevokedAtMs: 1500 });
    expect(r2.accepted).toBe(false);
    expect(r2.reasons.join(" ")).toContain("PERMIT_REVOKED");
    expect(validateCandidateForAcceptance({ ...base, candidateRevision: "2", attemptId: "att-new" }).accepted).toBe(true);
  });

  it("签署前由程序计算真实保护测试摘要覆盖模型占位串（根治 A1/A2 错位复发）", () => {
    const d = mkdtempSync(join(tmpdir(), "bind-dig-")); dirs.push(d);
    const fp = join(d, "prot.test.js");
    writeFileSync(fp, "console.log('real protected test');");
    const bound = bindProtectedDigestsFromFiles([{ id: "AC-1", protectedDigest: "e3b0c442" }, { id: "AC-2", protectedDigest: "123" }], { defaultFilePath: fp });
    expect(bound[0]!.protectedDigest).toBe(sha256FileDigest(fp));
    expect(bound[1]!.protectedDigest).toBe(bound[0]!.protectedDigest);
    expect(() => bindProtectedDigestsFromFiles([{ id: "AC-3" }], {})).toThrow(/PROTECTED_FILE/);
  });
});
