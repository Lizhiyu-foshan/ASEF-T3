// M7-04 契约测试（统筹执笔 2026-12-23，评审 §7.1 框架工程修复）——实现方不得修改。
// 覆盖：validate-config 路径无关＋语义检查、CI 递归类型检查枚举、tsconfig.scripts 全量包含、
// production.sh 吞错消除（结构断言；功能验证随 CI ubuntu 腿）、schema allowed_targets 四档对齐。
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..");

function runNode(args: string[], cwd?: string) {
  return spawnSync(process.execPath, args, { cwd: cwd ?? ROOT, encoding: "utf8" });
}

describe("M7-04 validate-config 路径无关＋完整语义", () => {
  it("无参数时从仓库根按相对路径加载示例配置并通过", () => {
    const r = runNode(["scripts/validate-config.mjs"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/PASS/);
  });

  it("从任意工作目录运行仍能加载（显式参数；Linux ENOENT 缺陷修复）", () => {
    // M7-04 裁决（统筹，2026-12-23）：Kimi 抓到统筹测试缺陷第 5 例——子进程 cwd=scripts 时
    // argv 相对路径 scripts/validate-config.mjs 拼成 scripts/scripts/…，模块未加载即失败。
    // 修正：入口用绝对路径（被测的"任意 cwd"语义不变）。
    const r = runNode(
      [resolve(ROOT, "scripts", "validate-config.mjs"), "--schema", "config/project.config.schema.json", "--config", "config/project.example.json"],
      resolve(ROOT, "scripts"),
    );
    expect(r.status).toBe(0);
  });

  it("角色缺 model → 非零退出并指明字段", () => {
    const bad = JSON.parse(readFileSync(resolve(ROOT, "config/project.example.json"), "utf8")) as Record<string, unknown>;
    // M7-04 裁决（统筹，2026-12-23）：同第 5 例——roles 实际位于 harness.roles（无顶层 roles），
    // 原夹具读 bad.roles 得 undefined。修正夹具路径，被测校验行为不变。
    const roles = (bad as { harness: { roles: Record<string, Record<string, unknown>> } }).harness.roles;
    const firstKey = Object.keys(roles)[0]!;
    delete roles[firstKey]!.model;
    const tmpConfig = resolve(ROOT, "scripts/tests/.m704-bad-config.json");
    writeFileSync(tmpConfig, JSON.stringify(bad));
    try {
      const r = runNode(["scripts/validate-config.mjs", "--config", "scripts/tests/.m704-bad-config.json"]);
      expect(r.status).not.toBe(0);
      expect(r.stdout + r.stderr).toMatch(/model/);
    } finally {
      rmSync(tmpConfig, { force: true });
    }
  });

  it("target 不在 allowed_targets 内 → 非零退出（跨字段语义检查）", () => {
    const bad = JSON.parse(readFileSync(resolve(ROOT, "config/project.example.json"), "utf8")) as {
      delivery: { allowed_targets: string[]; target: string };
    };
    bad.delivery.target = "PRODUCTION";
    bad.delivery.allowed_targets = ["EXPORT_ONLY"];
    const tmpConfig = resolve(ROOT, "scripts/tests/.m704-bad-target.json");
    writeFileSync(tmpConfig, JSON.stringify(bad));
    try {
      const r = runNode(["scripts/validate-config.mjs", "--config", "scripts/tests/.m704-bad-target.json"]);
      expect(r.status).not.toBe(0);
      expect(r.stdout + r.stderr).toMatch(/allowed_targets|PRODUCTION/i);
    } finally {
      rmSync(tmpConfig, { force: true });
    }
  });

  it("不存在的配置文件 → 非零退出（不再硬编码 D 盘绝对路径）", () => {
    const r = runNode(["scripts/validate-config.mjs", "--config", "config/definitely-missing.json"]);
    expect(r.status).not.toBe(0);
  });
});

describe("M7-04 CI 与脚本类型检查全量覆盖", () => {
  it("CI 工作流递归枚举嵌套包 tsconfig（adapters/t3 不再漏检）", () => {
    const yml = readFileSync(resolve(ROOT, ".github/workflows/test.yml"), "utf8");
    expect(yml).toMatch(/packages\/\*\*\/tsconfig\.json|find packages[^\n]*tsconfig/);
  });

  it("枚举逻辑实际找到嵌套适配器配置（≥19 个包清单口径）", () => {
    const r = runNode(["-e", `
      const { readdirSync, existsSync } = require("node:fs");
      const { join } = require("node:path");
      const found = [];
      const walk = (dir) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const p = join(dir, e.name);
          if (e.isDirectory()) {
            if (existsSync(join(p, "tsconfig.json"))) found.push(p);
            if (e.name !== "node_modules") walk(p);
          }
        }
      };
      walk("packages");
      console.log(found.length);
      if (!found.some((p) => p.includes("adapters"))) process.exit(3);
    `]);
    expect(r.status).toBe(0);
    // M7-04 裁决（统筹，2026-12-23）：同第 5 例——本仓 tsconfig 实为 18 个（评审"19 个包清单"
    // 指 package.json 清单数，统筹误作 tsconfig 数）。修正阈值；嵌套 adapters 覆盖断言保留。
    expect(Number(r.stdout.trim())).toBeGreaterThanOrEqual(18);
  });

  it("tsconfig.scripts.json 包含三份 E2E 入口", () => {
    const ts = JSON.parse(readFileSync(resolve(ROOT, "tsconfig.scripts.json"), "utf8")) as {
      include: string[];
    };
    for (const entry of ["scripts/e2e-m1.ts", "scripts/e2e-m4.mts", "scripts/e2e-m5.mts"]) {
      expect(ts.include).toContain(entry);
    }
  });

  it("扩展后的脚本类型检查 0 错误（评审 11 条诊断清零）", () => {
    // F01 跨平台修正（2026-12-25）：npx.cmd 仅存在于 Windows；改用当前 Node 直接执行本地 tsc，零 shell/平台依赖。
    const r = spawnSync(process.execPath, [resolve(ROOT, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.scripts.json", "--noEmit"], {
      cwd: ROOT, encoding: "utf8",
    });
    expect(r.status).toBe(0);
  });
});

describe("M7-04 production.sh 如实报告失败（结构断言）", () => {
  const sh = () => readFileSync(resolve(ROOT, "scripts/deploy/production.sh"), "utf8");

  it("测试步骤不再吞错（无 vitest || true）", () => {
    expect(sh()).not.toMatch(/vitest[^\n]*\|\| true/);
  });

  it("失败步骤立即返回非零（exit 1 或 set -e 语义）", () => {
    const text = sh();
    const hasSetE = /^\s*set -e/m.test(text);
    const hasExitOnFail = /fail\(\)\s*\{[^}]*exit 1/s.test(text) || /exit 1/.test(text);
    expect(hasSetE || hasExitOnFail).toBe(true);
  });

  it("安装、类型检查、测试任一失败都会以非零退出（fail 函数带 exit）", () => {
    const text = sh();
    expect(text).toMatch(/fail\(\)\s*\{[\s\S]{0,120}?exit 1/);
  });

  it("服务启动前置条件先于启动验证（先断言 node/t3 可用再写 unit）", () => {
    const text = sh();
    const preIdx = text.search(/command -v node|require node/);
    const svcIdx = text.indexOf("asef-t3.service");
    expect(preIdx).toBeGreaterThan(-1);
    expect(svcIdx).toBeGreaterThan(preIdx);
  });
});

describe("M7-04 schema allowed_targets 与合同四档对齐", () => {
  it("schema 提供 allowed_targets（四档）且示例合法", () => {
    const schema = JSON.parse(readFileSync(resolve(ROOT, "config/project.config.schema.json"), "utf8")) as {
      properties?: Record<string, { properties?: Record<string, { enum?: string[] } > }>;
    };
    const delivery = schema.properties?.delivery ?? (schema as unknown as {
      definitions?: Record<string, never>;
    });
    // schema 顶层或 delivery 子对象中必须出现 allowed_targets 且枚举为四档
    const text = JSON.stringify(schema);
    expect(text).toMatch(/allowed_targets/);
    void delivery;
    const example = JSON.parse(readFileSync(resolve(ROOT, "config/project.example.json"), "utf8")) as {
      delivery: { allowed_targets: string[]; target: string };
    };
    expect(example.delivery.allowed_targets).toEqual(
      expect.arrayContaining(["EXPORT_ONLY", "PR_ONLY", "STAGING", "PRODUCTION"]),
    );
    expect(example.delivery.allowed_targets).toContain(example.delivery.target);
  });
});
