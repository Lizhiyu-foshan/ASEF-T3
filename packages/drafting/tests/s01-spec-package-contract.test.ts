// S01 Spec-Package 契约测试（统筹执笔 2026-12-25）——测试受保护，实现方不得修改。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  validateSpecPackageInput, renderSummaryMarkdown, writeSpecPackage,
  verifyWrittenSpecPackage, identifyClarificationGaps,
  type SpecPackageInput,
} from "../src/spec-package";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });
function tempDir() { const d = mkdtempSync(join(tmpdir(), "s01-")); dirs.push(d); return d; }
function sha(s: string) { return "sha256:" + "a".repeat(64); }

function validPkg(over: Partial<SpecPackageInput> = {}): SpecPackageInput {
  return {
    projectId: "repair-demo",
    proposalSlug: "p-login",
    revision: 1,
    goal: "375px 下单击登录恰好一次请求并显示过期提示",
    nonGoals: ["不做账号体系改造"],
    sources: [
      { id: "S1", sourceType: "IM", objectRef: "t3chat:t1:msg1", revision: "1", excerpt: "手机上点登录会跳两次" },
      { id: "S2", sourceType: "REQUIREMENT_DOC", objectRef: "docs/login.md", revision: "1", excerpt: "375px 3秒内登录成功" },
    ],
    claims: [
      { id: "C1", kind: "FACT", text: "当前375px单击发两次请求", sourceRefs: ["S1"] },
      { id: "C2", kind: "REQUIREMENT", text: "单击只发一次请求", sourceRefs: ["S2"] },
    ],
    requirements: [
      { id: "REQ-1", user: "移动端用户", scenario: "点击登录", text: "单击只发一次请求", priority: "MUST", rationale: "防重复提交", claimRefs: ["C2"] },
    ],
    acs: [
      { id: "AC-1", requirementIds: ["REQ-1"], given: "375px视口有效账号", when: "单击登录", then: "仅1次请求且3秒内进入成功页", stage: "CANDIDATE", judge: "RULE", command: "npm test -- login", protectedDigest: sha(""), mandatory: true },
    ],
    workItems: [
      { id: "W1", title: "修复按钮监听与守卫", dependsOn: [], readScope: ["web/**"], writeScope: ["web/**"], acIds: ["AC-1"] },
    ],
    ...over,
  };
}

function codes(issues: Array<{ code: string }>) { return issues.map((i) => i.code); }

describe("S01-A Spec-Package 预编译校验", () => {
  it("正常合法输入校验 issues 为空", () => {
    expect(validateSpecPackageInput(validPkg())).toEqual([]);
  });
  it("强制需求缺来源依据 / 引用未知 claim 拒绝（UNGROUNDED_REQUIREMENT）", () => {
    const p = validPkg({ requirements: [{ ...validPkg().requirements[0]!, claimRefs: ["NOPE"] }] });
    expect(codes(validateSpecPackageInput(p))).toContain("UNGROUNDED_REQUIREMENT");
    const p2 = validPkg({ requirements: [{ ...validPkg().requirements[0]!, claimRefs: [] }] });
    expect(codes(validateSpecPackageInput(p2))).toContain("UNGROUNDED_REQUIREMENT");
  });
  it("未解决的 COUNTER 反证阻止通过；列入 resolvedCounters 后放行", () => {
    const counter = { id: "C-CTR", kind: "COUNTER" as const, text: "日志显示并非双击而是防抖失效", sourceRefs: ["S1"] };
    const p = validPkg({ claims: [...validPkg().claims, counter] });
    expect(codes(validateSpecPackageInput(p))).toContain("COUNTER_UNRESOLVED");
    const ok = validPkg({ claims: [...validPkg().claims, counter], resolvedCounters: ["C-CTR"] });
    expect(validateSpecPackageInput(ok)).toEqual([]);
  });
  it("强制 AC 缺 command 或 protectedDigest 拒绝（AC_FIELD_MISSING）", () => {
    const a = validPkg({ acs: [{ ...validPkg().acs[0]!, command: "  " }] });
    expect(codes(validateSpecPackageInput(a))).toContain("AC_FIELD_MISSING");
    const b = validPkg({ acs: [{ ...validPkg().acs[0]!, protectedDigest: undefined }] });
    expect(codes(validateSpecPackageInput(b))).toContain("AC_FIELD_MISSING");
  });
  it("计划环 / 自环（CYCLE_IN_PLAN）与悬空依赖（DANGLING_DEP）拒绝", () => {
    const cyc = validPkg({ workItems: [
      { id: "A", title: "A", dependsOn: ["B"], readScope: [], writeScope: ["a/"], acIds: ["AC-1"] },
      { id: "B", title: "B", dependsOn: ["A"], readScope: [], writeScope: ["b/"], acIds: [] },
    ] });
    expect(codes(validateSpecPackageInput(cyc))).toContain("CYCLE_IN_PLAN");
    const self = validPkg({ workItems: [{ ...validPkg().workItems[0]!, dependsOn: ["W1"] }] });
    expect(codes(validateSpecPackageInput(self))).toContain("CYCLE_IN_PLAN");
    const dangling = validPkg({ workItems: [{ ...validPkg().workItems[0]!, dependsOn: ["GHOST"] }] });
    expect(codes(validateSpecPackageInput(dangling))).toContain("DANGLING_DEP");
  });
  it("强制 AC 未被任务覆盖（AC_UNCOVERED）拒绝", () => {
    const p = validPkg({ workItems: [{ ...validPkg().workItems[0]!, acIds: [] }] });
    expect(codes(validateSpecPackageInput(p))).toContain("AC_UNCOVERED");
  });
  it("无依赖的两个任务写同一路径报 WRITE_SCOPE_CONFLICT；有传递依赖串行则允许", () => {
    const w = validPkg().workItems;
    const conflict = validPkg({ workItems: [w[0]!, { ...w[0]!, id: "W2", acIds: [] }] });
    expect(codes(validateSpecPackageInput(conflict))).toContain("WRITE_SCOPE_CONFLICT");
    const serial = validPkg({ workItems: [w[0]!, { ...w[0]!, id: "W2", dependsOn: ["W1"], acIds: [] }] });
    expect(codes(validateSpecPackageInput(serial))).not.toContain("WRITE_SCOPE_CONFLICT");
  });
  it("目录穿越 projectId/proposalSlug 拒绝（INVALID_ID）", () => {
    expect(codes(validateSpecPackageInput(validPkg({ proposalSlug: "../escape" })))).toContain("INVALID_ID");
    expect(codes(validateSpecPackageInput(validPkg({ projectId: "a/b" })))).toContain("INVALID_ID");
  });
});

describe("S01-B 落盘目录、清单摘要与防篡改读回", () => {
  it("生成 spec-packages/<project>/<slug>/r1 全部结构文件，manifest 不含自身摘要且 verify 通过", () => {
    const root = tempDir();
    const input = validPkg();
    const r = writeSpecPackage(root, input);
    expect(r.dir).toBe(join(root, "spec-packages", "repair-demo", "p-login", "r1"));
    for (const f of ["summary.md", "manifest.json", "sources.json", "requirements.json", "spec.json", "constraints.json", "baseline.json", "acceptance.json", "backlog.json", "plan.json", "trace.json", "review.json"]) {
      expect(existsSync(join(r.dir, f)), f).toBe(true);
    }
    expect(r.files).not.toContain("manifest.json");
    const m = JSON.parse(readFileSync(r.manifestPath, "utf8"));
    expect(m.files["manifest.json"]).toBeUndefined();
    expect(readFileSync(join(r.dir, "summary.md"), "utf8")).toBe(renderSummaryMarkdown(input));

    const v = verifyWrittenSpecPackage(r.dir);
    expect(v.ok).toBe(true);
    expect(v.packageHash).toBe(r.packageHash);
  });

  it("手工篡改 summary.md 或 requirements.json 后 verify 立即检出（禁止双份手工维护）", () => {
    const root = tempDir();
    const r = writeSpecPackage(root, validPkg());
    writeFileSync(join(r.dir, "summary.md"), "手工改写的摘要（未改结构化源）", "utf8");
    expect(verifyWrittenSpecPackage(r.dir).ok).toBe(false);

    const r2 = writeSpecPackage(root, validPkg());
    expect(verifyWrittenSpecPackage(r2.dir).ok).toBe(true);
    const reqPath = join(r2.dir, "requirements.json");
    writeFileSync(reqPath, readFileSync(reqPath, "utf8").replace("单击只发一次请求", "篡改"), "utf8");
    expect(verifyWrittenSpecPackage(r2.dir).ok).toBe(false);
  });

  it("非法输入拒绝落盘且不创建规格包目录（INVALID_SPEC_PACKAGE）", () => {
    const root = tempDir();
    expect(() => writeSpecPackage(root, validPkg({ acs: [] }))).toThrow();
    expect(existsSync(join(root, "spec-packages"))).toBe(false);
  });
});

describe("S01-C B 场景首次澄清缺口（提案 §4.1 示例）", () => {
  it("空 facts 时问出处理人数与重启保留，给出全部四项缺口且不改写输入", () => {
    const facts: Record<string, unknown> = {};
    const qs = identifyClarificationGaps(facts);
    const ids = qs.map((q) => q.id);
    expect(ids).toContain("Q-CLAIMER-COUNT");
    expect(ids).toContain("Q-PERSIST");
    expect(ids.length).toBe(4);
    const qText = qs.map((q) => q.question).join(" ");
    expect(qText).toContain("几位处理人");
    expect(qText).toContain("重启");
    expect(Object.keys(facts)).toHaveLength(0);
  });
  it("收到『只允许一位，需要保留』等回答后已答项不再追问", () => {
    const qs = identifyClarificationGaps({
      claimerCount: 1, persistAcrossRestart: true,
      statusFlow: ["待处理", "处理中", "已完成"], whoCreates: "成员",
    });
    expect(qs).toEqual([]);
    const partial = identifyClarificationGaps({ claimerCount: 1, persistAcrossRestart: true });
    expect(partial.map((q) => q.id)).not.toContain("Q-CLAIMER-COUNT");
    expect(partial.map((q) => q.id)).not.toContain("Q-PERSIST");
  });
});
