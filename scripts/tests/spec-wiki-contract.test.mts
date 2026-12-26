// Spec Wiki 决策者友好互链文档生成器契约测试（统筹执笔 2026-12-26，依据 DEV-032）——实现方不得修改。
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  writeSpecWiki, formatWikiLinkForDecisionCard,
} from "../../packages/drafting/src/spec-wiki";
import type { SpecPackageInput } from "../../packages/drafting/src/spec-package";

const input: SpecPackageInput = {
  projectId: "b-ticket-mvp", proposalSlug: "ticket-progress-mvp", revision: 1,
  goal: "做一个故障处理小工具，让大家知道故障单谁在处理",
  nonGoals: ["不做登录账号", "不做外部通知"],
  sources: [
    { id: "src-1", sourceType: "CHAT", objectRef: "t3chat:thread-1", revision: "1", excerpt: "报了故障以后，想看谁在处理，能先做个小工具吗？" },
  ],
  claims: [
    { id: "c-1", kind: "REQUIREMENT", text: "希望能看到工单由谁处理", sourceRefs: ["src-1"] },
  ],
  requirements: [
    { id: "req-1", user: "团队成员", scenario: "群里报了故障后", text: "登记故障并能看出谁在跟进", priority: "MUST", rationale: "原始诉求", claimRefs: ["c-1"] },
    { id: "req-2", user: "团队成员", scenario: "两人同时看到工单", text: "只能一人认领成功", priority: "MUST", rationale: "防多人重复处理", claimRefs: ["c-1"] },
  ],
  acs: [
    { id: "AC-A", requirementIds: ["req-1"], given: "空数据库启动", when: "请求列表", then: "看到空列表", stage: "CANDIDATE", judge: "RULE", command: "npm test", protectedDigest: "sha256:" + "a".repeat(64), mandatory: true },
    { id: "AC-B", requirementIds: ["req-2"], given: "一张待处理工单", when: "甲乙同时认领", then: "仅一人成功，另一人看到冲突提示", stage: "CANDIDATE", judge: "RULE", command: "npm test", protectedDigest: "sha256:" + "a".repeat(64), mandatory: true },
  ],
  workItems: [
    { id: "wi-api", title: "后端接口与存储", dependsOn: [], readScope: ["src"], writeScope: ["src"], acIds: ["AC-A", "AC-B"] },
    { id: "wi-web", title: "单页界面", dependsOn: [], readScope: ["web"], writeScope: ["web"], acIds: ["AC-B"] },
  ],
  constraints: ["使用 Node 内置模块"],
};

function tempDir() { return mkdtempSync(path.join(tmpdir(), "spec-wiki-test-")); }

function extractLinks(md: string): Array<{ file: string; anchor: string | null }> {
  const out: Array<{ file: string; anchor: string | null }> = [];
  const re = /\]\(([^)#\s]+\.md)(?:#([^)\s]+))?\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md)) !== null) out.push({ file: m[1]!, anchor: m[2] ?? null });
  return out;
}

describe("writeSpecWiki（决策者 MD Wiki：互链、返回、单源生成、卡链）", () => {
  it("1. 生成 index.md 首页 + 4 个主题页共 5 个 MD 文件，文件均真实存在且返回 indexPath", () => {
    const dir = tempDir();
    try {
      const r = writeSpecWiki(input, dir);
      expect(existsSync(r.indexPath)).toBe(true);
      expect(path.resolve(r.wikiDir)).toBe(path.resolve(dir));
      expect(r.pages).toHaveLength(5);
      for (const p of r.pages) expect(existsSync(p)).toBe(true);
      const idx = readFileSync(r.indexPath, "utf8");
      expect(idx).toContain(input.goal);
      expect(idx).toContain("不做登录账号");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("2. 确定性单源生成（不含时间戳随机值，两次调用逐字节一致）且 AC given/when/then 原文完整保留", () => {
    const d1 = tempDir(), d2 = tempDir();
    try {
      const r1 = writeSpecWiki(input, d1), r2 = writeSpecWiki(input, d2);
      for (let i = 0; i < r1.pages.length; i++) {
        expect(readFileSync(r1.pages[i]!, "utf8")).toBe(readFileSync(r2.pages[i]!, "utf8"));
      }
      const allText = r1.pages.map((p) => readFileSync(p, "utf8")).join("\n");
      for (const ac of input.acs) {
        expect(allText).toContain(ac.given);
        expect(allText).toContain(ac.when);
        expect(allText).toContain(ac.then);
      }
      expect(allText).toContain("报了故障以后，想看谁在处理，能先做个小工具吗？");
    } finally { rmSync(d1, { recursive: true, force: true }); rmSync(d2, { recursive: true, force: true }); }
  });

  it("3. 互链零死链：所有 MD 链接目标文件真实存在，#anchor 锚点在目标文件中存在对应 id 属性", () => {
    const dir = tempDir();
    try {
      const r = writeSpecWiki(input, dir);
      let linkCount = 0;
      for (const page of r.pages) {
        const md = readFileSync(page, "utf8");
        const links = extractLinks(md);
        expect(links.length).toBeGreaterThan(0);
        for (const l of links) {
          const target = path.resolve(path.dirname(page), l.file);
          expect(existsSync(target), `dead link ${l.file} from ${page}`).toBe(true);
          if (l.anchor) {
            const tContent = readFileSync(target, "utf8");
            expect(tContent.includes(`id="${l.anchor}"`), `missing anchor ${l.anchor} in ${l.file}`).toBe(true);
          }
          linkCount++;
        }
      }
      expect(linkCount).toBeGreaterThanOrEqual(10);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("4. 双向回链：除首页外各页含返回 index.md 链接；验收页可回跳需求与任务页；任务页可跳到验收页", () => {
    const dir = tempDir();
    try {
      const r = writeSpecWiki(input, dir);
      for (const p of r.pages.filter((p) => p !== r.indexPath)) {
        const md = readFileSync(p, "utf8");
        expect(extractLinks(md).some((l) => l.file.endsWith("index.md"))).toBe(true);
      }
      const allText = r.pages.map((p) => readFileSync(p, "utf8")).join("\n");
      // 需求与 AC 间互链存在
      expect(allText).toMatch(/01-.*\.md#req-1|#req-1/);
      expect(allText).toMatch(/02-.*\.md#|#ac-/i);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("5. formatWikiLinkForDecisionCard 输出可放进决策卡正文的 Markdown 链接（含 file:/// 绝对路径与 index.md）", () => {
    const dir = tempDir();
    try {
      const r = writeSpecWiki(input, dir);
      const link = formatWikiLinkForDecisionCard(r.indexPath);
      expect(link).toContain("](file:///");
      expect(link).toContain("index.md");
      expect(link.startsWith("[")).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("6. 特殊字符事实原样保留且跨页互链仍有效（不会被转义破坏跳转链接）", () => {
    const dir = tempDir();
    const special = { ...input, acs: [{ ...input.acs[0]!, then: "仅一人成功，另一人收到 [冲突] & 提示 <勿改>" }] };
    try {
      const r = writeSpecWiki(special as SpecPackageInput, dir);
      const allText = r.pages.map((p) => readFileSync(p, "utf8")).join("\n");
      expect(allText).toContain("仅一人成功，另一人收到 [冲突] & 提示 <勿改>");
      for (const p of r.pages) {
        for (const l of extractLinks(readFileSync(p, "utf8"))) {
          expect(existsSync(path.resolve(path.dirname(p), l.file))).toBe(true);
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
