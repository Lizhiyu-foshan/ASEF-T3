// 验收测试（合同）——统筹对话执笔，实现方不得修改。AC-60/61/62 核心。
import { describe, it, expect } from "vitest";
import { parseMarkdownDoc, importDoc, compareDocVersions, type DocClause } from "../src/docparse";

const MD = [
  "# 登录体验需求",
  "## 4.2 提交行为",
  "- REQ-217-A: 375px 下点击登录一次，只发送一次请求，3 秒内进入成功页",
  "- status: APPROVED",
  "- REQ-217-B: 接口响应 500 ms 内返回",
  "- status: APPROVED",
  "## 4.3 例外",
  "- REQ-217-C: 讨论稿：也许改成双击确认",
  "- status: DRAFT",
].join("\n");

describe("parseMarkdownDoc (AC-60 定位/AC-62 缺项)", () => {
  it("parses clauses with sectionPath, status, kind, metric", () => {
    const doc = parseMarkdownDoc(MD, "prd-login");
    expect(doc.docId).toBe("prd-login");
    expect(doc.clauses).toHaveLength(3);
    const a = doc.clauses.find((c) => c.clauseId === "REQ-217-A")!;
    expect(a.sectionPath).toContain("4.2");
    expect(a.status).toBe("APPROVED");
    expect(a.metric).toEqual({ value: 3, unit: "秒" });
    const b = doc.clauses.find((c) => c.clauseId === "REQ-217-B")!;
    expect(b.metric).toEqual({ value: 500, unit: "ms" });
    const c = doc.clauses.find((c) => c.clauseId === "REQ-217-C")!;
    expect(c.status).toBe("DRAFT");
    expect(c.kind).toBe("FUNCTIONAL");
  });

  it("empty document -> unparsed entry (AC-62)", () => {
    const doc = parseMarkdownDoc("", "empty-doc");
    expect(doc.clauses).toHaveLength(0);
    expect(doc.unparsed.length).toBeGreaterThan(0);
  });

  it("unclassifiable non-empty lines recorded in unparsed", () => {
    const doc = parseMarkdownDoc("hello world just a line\n", "loose");
    expect(doc.unparsed.length).toBeGreaterThan(0);
  });
});

describe("importDoc (AC-60/61 状态门与去重)", () => {
  const clause = (p: Partial<DocClause>): DocClause =>
    ({ clauseId: "REQ-X", sectionPath: "s", status: "APPROVED", excerpt: "e", kind: "FUNCTIONAL", ...p });

  it("APPROVED with excerpt -> accepted", () => {
    const r = importDoc([clause({})]);
    expect(r.accepted).toHaveLength(1);
  });

  it("DRAFT -> draftCandidates (草稿不覆盖基线)", () => {
    const r = importDoc([clause({ status: "DRAFT" })]);
    expect(r.accepted).toHaveLength(0);
    expect(r.draftCandidates).toHaveLength(1);
  });

  it("APPROVED with empty excerpt -> rejected (AC-62 缺项不放行)", () => {
    const r = importDoc([clause({ excerpt: "" })]);
    expect(r.accepted).toHaveLength(0);
    expect(r.rejected[0]?.reason).toMatch(/missing excerpt/);
  });

  it("duplicate clauseId -> later rejected", () => {
    const r = importDoc([clause({ clauseId: "REQ-DUP" }), clause({ clauseId: "REQ-DUP", excerpt: "other" })]);
    expect(r.accepted).toHaveLength(1);
    expect(r.rejected[0]?.reason).toMatch(/duplicate/);
  });
});

describe("compareDocVersions (版本差异)", () => {
  const base: DocClause[] = [
    { clauseId: "REQ-1", sectionPath: "s", status: "APPROVED", excerpt: "text one", kind: "FUNCTIONAL" },
    { clauseId: "REQ-2", sectionPath: "s", status: "APPROVED", excerpt: "text two", kind: "FUNCTIONAL" },
  ];

  it("detects added/removed/changed by clauseId", () => {
    const next: DocClause[] = [
      { clauseId: "REQ-1", sectionPath: "s", status: "APPROVED", excerpt: "text one CHANGED", kind: "FUNCTIONAL" },
      { clauseId: "REQ-3", sectionPath: "s", status: "APPROVED", excerpt: "new", kind: "FUNCTIONAL" },
    ];
    const d = compareDocVersions(base, next);
    expect(d.added.map((c) => c.clauseId)).toEqual(["REQ-3"]);
    expect(d.removed).toEqual(["REQ-2"]);
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0]?.clauseId).toBe("REQ-1");
  });

  it("no changes -> empty diff", () => {
    const d = compareDocVersions(base, base);
    expect(d.added).toHaveLength(0);
    expect(d.removed).toHaveLength(0);
    expect(d.changed).toHaveLength(0);
  });
});
