// TDD: parallel.worker_roles 配置——只改配置即可让 isolated 并行的两个任务分别绑定不同 Harness profile（跨 Harness 并行）。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assignParallelWorkerRoles, resolveParallelExecutionMode } from "../src/flow/config-router";
import { resolveParallelPlanOp } from "../../../scripts/lib/r4-workflow-ops.mts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

describe("parallel.worker_roles 跨 Harness 并行槽位绑定", () => {
  it("isolated 模式按任务顺序把 worker_roles 分配到各任务 profile；serial 或未配置时返回空映射（不改既有路由）", () => {
    const tasks = [{ taskId: "t-api" }, { taskId: "t-web" }];
    expect(assignParallelWorkerRoles(tasks, "isolated", ["impl_kimi", "impl_oc"])).toEqual({ "t-api": "impl_kimi", "t-web": "impl_oc" });
    expect(assignParallelWorkerRoles(tasks, "serial", ["impl_kimi", "impl_oc"])).toEqual({});
    expect(assignParallelWorkerRoles(tasks, "isolated", undefined)).toEqual({});
    expect(assignParallelWorkerRoles(tasks, "isolated", [])).toEqual({});
  });

  it("resolveParallelPlanOp 返回 slotRoleByTask，且 schema parallel 允许 worker_roles（max_isolated_writers=2 时可过 AJV schema）", async () => {
    const out = resolveParallelPlanOp({
      tasks: [{ taskId: "t-api", writePaths: ["src"] }, { taskId: "t-web", writePaths: ["web"] }],
      parallelCfg: { mode: "isolated", max_isolated_writers: 2, h1_baseline_approval_ref: "DEV-024", worker_roles: ["impl_kimi", "impl_oc"] },
    }) as Record<string, unknown>;
    expect(out.effectiveMode).toBe("isolated");
    expect(out.slotRoleByTask).toEqual({ "t-api": "impl_kimi", "t-web": "impl_oc" });

    const schema = JSON.parse(readFileSync(path.join(ROOT, "config/automation.config.schema.json"), "utf8"));
    expect(schema.properties.parallel.properties.worker_roles).toBeDefined();
    expect(schema.properties.parallel.properties.worker_roles.type).toBe("array");

    const { createRequire } = await import("node:module");
    const Ajv = createRequire(import.meta.url)("ajv");
    const AjvClass = Ajv.default ?? Ajv;
    const ajv = new AjvClass({ allErrors: true, strict: false });
    const validate = ajv.compile(schema);
    const projDigest = "sha256:" + "a".repeat(64);
    const sample = {
      schema_version: "asef.automation/v1",
      project_id: "demo-x",
      project_config_digest: projDigest,
      sources: [{ id: "dir1", kind: "directory", root_ref: "D:/tmp/inbox", include: ["*.md"] }],
      route_by_step: { develop: "impl_kimi" },
      extra_profiles: {
        impl_kimi: { providerInstance: "acpRegistry_kimicode", model: "kimi-code/k3.1-pro,thinking", runtimeMode: "auto" },
        impl_oc: { providerInstance: "opencode", model: "opencode/glm-5.3-flash", runtimeMode: "auto-accept-edits" },
      },
      parallel: { mode: "isolated", max_isolated_writers: 2, worker_roles: ["impl_kimi", "impl_oc"] },
      delivery_cap: "EXPORT_ONLY",
    };
    const ok = validate(sample);
    expect(validate.errors, JSON.stringify(validate.errors)).toBeNull();
    expect(ok).toBe(true);
  });
});
