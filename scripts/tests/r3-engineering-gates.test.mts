// DEV-033 / R3 工程维护回归测试（新写，非受保护旧件）：
// ① tsconfig.scripts.json 自动覆盖全部 .mts/.ts 且全量 0 类型诊断；
// ② 收口评审门核验 23 个指定 ID，20 项通过、必需项 SKIP/TODO、C 系列失败均不得判绿；
// ③ 多位里程碑（M10 等）解析与比较不再用单位数正则或字符串比较。
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve, relative, sep, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function walkScripts(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkScripts(p));
    else if (/\.(mts|ts)$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push(resolve(p));
  }
  return out;
}

function makeTap(opts: { okIds: string[]; notOk?: Array<{ id: string; skip?: boolean }>; skippedInSummary?: number; summaryPass?: number }): string {
  const lines: string[] = ["TAP version 13"];
  let n = 0;
  for (const id of opts.okIds) {
    n++;
    lines.push(`ok ${n} - ${id} 用例说明`);
  }
  for (const f of opts.notOk ?? []) {
    n++;
    lines.push(`${f.skip ? "ok" : "not ok"} ${n} - ${f.id} 用例说明${f.skip ? " # SKIP env" : ""}`);
  }
  const pass = opts.summaryPass ?? opts.okIds.length;
  lines.push("1.." + n, `# tests ${n}`, `# pass ${pass}`, `# fail ${(opts.notOk ?? []).filter((x) => !x.skip).length}`, `# skipped ${opts.skippedInSummary ?? 0}`, `# todo 0`);
  return lines.join("\n");
}

const ALL23 = [
  "C01", "C02", "C03", "C04", "C05", "C06",
  ...Array.from({ length: 17 }, (_, i) => "R" + String(i + 1).padStart(2, "0")),
];

describe("R3 tsconfig.scripts.json 自动覆盖与诊断清零", () => {
  it("所有 scripts/**/*.mts|.ts 均在 tsc 工程内，无被排除的 TS 脚本", () => {
    const cfgPath = join(ROOT, "tsconfig.scripts.json");
    const raw = ts.readConfigFile(cfgPath, ts.sys.readFile);
    expect(raw.error).toBeUndefined();
    const parsed = ts.parseJsonConfigFileContent(raw.config, ts.sys, ROOT, { types: ["node"] }, cfgPath);
    const inProj = new Set(parsed.fileNames.map((f) => resolve(f)));
    const actual = walkScripts(join(ROOT, "scripts"));
    expect(actual.length).toBeGreaterThanOrEqual(66);
    const missing = actual.filter((f) => !inProj.has(f)).map((f) => relative(ROOT, f));
    expect(missing).toEqual([]);
    // 明示例外检查：exclude 不得把任何实际存在的脚本文件排除掉
    const rawExclude = ((raw.config as { exclude?: string[] }).exclude ?? []);
    const excludedActual = actual.filter((f) => rawExclude.some((ex: string) => f.includes(ex.replace(/[*?]/g, "")) && !ex.includes("*")));
    expect(excludedActual).toEqual([]);
  }, 60000);

  it("全量脚本在 tsconfig.scripts.json 选项下 tsc 语义诊断为 0（含 32 条旧诊断清零）", () => {
    const cfgPath = join(ROOT, "tsconfig.scripts.json");
    const raw = ts.readConfigFile(cfgPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(raw.config, ts.sys, ROOT, { types: ["node"] }, cfgPath);
    const opts = { ...parsed.options, types: ["node"], typeRoots: [join(ROOT, "node_modules", "@types")] };
    const prog = ts.createProgram(parsed.fileNames, opts);
    const diags = ts.getPreEmitDiagnostics(prog);
    const summary = diags.map((d) => `${d.file ? relative(ROOT, d.file.fileName).split(sep).join("/") : "<global>"}:${d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`);
    expect(summary).toEqual([]);
  }, 120000);
});

describe("R3 评审独立用例门：23 个指定 ID 严格核验", () => {
  it("模块导出必需 ID 清单与纯判定函数", async () => {
    const mod = await import("../lib/review-gate.mts");
    expect(mod.REQUIRED_REVIEW_IDS).toHaveLength(23);
    expect([...mod.REQUIRED_REVIEW_IDS].sort()).toEqual([...ALL23].sort());
  });

  it("23 项全 ok、0 跳过、0 失败、exit=0 才 PASS（含缩进 TAP 行）", async () => {
    const { evaluateReviewGate } = await import("../lib/review-gate.mts");
    const tap = makeTap({ okIds: ALL23 }).split("\n").map((l) => (l.startsWith("ok") ? "    " + l : l)).join("\n");
    const r = evaluateReviewGate(tap, 0);
    expect(r.pass).toBe(true);
    expect(r.okIds).toHaveLength(23);
    expect(evaluateReviewGate(makeTap({ okIds: ALL23 }), 1).pass).toBe(false);
  });

  it("仅 20 项通过、其余 3 项失败（即便恰好是 R04/R05/R06）也不得判绿", async () => {
    const { evaluateReviewGate } = await import("../lib/review-gate.mts");
    const okIds = ALL23.filter((id) => !["R04", "R05", "R06"].includes(id));
    const tap = makeTap({ okIds, notOk: [{ id: "R04" }, { id: "R05" }, { id: "R06" }], summaryPass: 20 });
    expect(evaluateReviewGate(tap, 1).pass).toBe(false);
    expect(evaluateReviewGate(tap, 0).pass).toBe(false);
  });

  it("必需项被跳过（# SKIP 或 summary skipped>0，即便 pass=23）也不得判绿", async () => {
    const { evaluateReviewGate } = await import("../lib/review-gate.mts");
    const okIds = ALL23.filter((id) => !["R04", "R05", "R06"].includes(id));
    const skipTap = makeTap({ okIds, notOk: [{ id: "R04", skip: true }, { id: "R05", skip: true }, { id: "R06", skip: true }], skippedInSummary: 3, summaryPass: 20 });
    expect(evaluateReviewGate(skipTap, 0).pass).toBe(false);
    const passCountIncludesSkip = makeTap({ okIds: ALL23, skippedInSummary: 1, summaryPass: 23 }).replace("ok 1 - C01", "ok 1 - C01 用例说明 # SKIP".replace(" 用例说明", ""));
    expect(evaluateReviewGate(passCountIncludesSkip, 0).pass).toBe(false);
    // summary skipped>0 即便每行未标 SKIP 也不放行
    expect(evaluateReviewGate(makeTap({ okIds: ALL23, skippedInSummary: 2, summaryPass: 23 }), 0).pass).toBe(false);
  });

  it("C 系列失败或未知测试 not ok 均判 FAIL", async () => {
    const { evaluateReviewGate } = await import("../lib/review-gate.mts");
    const okIds = ALL23.filter((id) => id !== "C02");
    expect(evaluateReviewGate(makeTap({ okIds, notOk: [{ id: "C02" }] }), 1).pass).toBe(false);
    const extraFail = makeTap({ okIds: ALL23 }) + "\nnot ok 24 - EXTRA-1 unexpected failure\n";
    expect(evaluateReviewGate(extraFail, 1).pass).toBe(false);
  });
});

describe("R3 多位里程碑与脚本静态接线", () => {
  it("parseMilestoneStage 支持 M0..M999 多位数，拒绝非法输入", async () => {
    const { parseMilestoneStage } = await import("../lib/review-gate.mts");
    expect(parseMilestoneStage("M10")).toEqual({ ok: true, stage: "M10", num: 10 });
    expect(parseMilestoneStage("m12")).toEqual({ ok: true, stage: "M12", num: 12 });
    expect(parseMilestoneStage("M7").num).toBe(7);
    for (const bad of ["M", "X7", "M-1", "M1a", "M10.5"]) expect(parseMilestoneStage(bad).ok).toBe(false);
  });

  it("audit-stage / stage-close / cross-audit 统一使用多位数里程碑解析且 audit-stage 不用字符串比较或 pass>=20", () => {
    for (const f of ["audit-stage.mts", "stage-close.mts", "cross-audit.mts"]) {
      const text = readFileSync(join(ROOT, "scripts", f), "utf8");
      expect(text.includes("/^M[0-9]$/")).toBe(false);
    }
    const a = readFileSync(join(ROOT, "scripts", "audit-stage.mts"), "utf8");
    expect(a.includes('stage >= "M7"')).toBe(false);
    expect(a.includes("pass >= 20")).toBe(false);
    expect(a.includes("allowedRed")).toBe(false);
    expect(a.includes("evaluateReviewGate")).toBe(true);
  });
});
