import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { SpecPackageInput } from "./spec-package";

export interface SpecWikiResult {
  wikiDir: string;
  indexPath: string;
  pages: string[];
}

const HOME_LINK = "[← 返回 Wiki 首页](./index.md)";

function slugOf(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "-") || "item";
}

function claimAnchor(id: string): string {
  return `claim-${slugOf(id)}`;
}

function sourceAnchor(id: string): string {
  return `src-${slugOf(id)}`;
}

function listOrNone(values: string[]): string {
  return values.length > 0 ? values.join("、") : "无";
}

function renderIndex(input: SpecPackageInput): string {
  const lines = [
    "# 规格包概览与导航",
    "",
    `- 项目：${input.projectId}`,
    `- 版本：${input.revision}`,
    "",
    "## 目标",
    "",
    input.goal,
    "",
    "## 非目标",
    "",
    ...(input.nonGoals.length > 0 ? input.nonGoals.map((nonGoal) => `- ${nonGoal}`) : ["- 无"]),
    "",
    "## 页面导航",
    "",
    "| 页面 | 导读 |",
    "| --- | --- |",
    "| [需求与范围](./01-requirements.md) | 查看目标范围、逐条需求及其原始依据。 |",
    "| [验收标准](./02-acceptance.md) | 按给定、当发生、预期结果核对验收条件。 |",
    "| [任务拆分](./03-work-items.md) | 查看开发任务、依赖关系与读写边界。 |",
    "| [来源与原始依据](./04-sources.md) | 追溯事实、需求claim与来源原文。 |",
    "",
    "## 核心验收标准",
    "",
  ];

  const coreAcs = input.acs.slice(0, 5);
  if (coreAcs.length === 0) {
    lines.push("- 无");
  } else {
    for (const ac of coreAcs) {
      lines.push(`- [${ac.id}](./02-acceptance.md#${slugOf(ac.id)})：${ac.then}`);
    }
  }

  lines.push("", "## 开发任务", "");
  if (input.workItems.length === 0) {
    lines.push("- 无");
  } else {
    for (const item of input.workItems) {
      lines.push(`- [${item.id} ${item.title}](./03-work-items.md#${slugOf(item.id)})`);
    }
  }

  return `${lines.join("\n")}\n`;
}

function renderRequirements(input: SpecPackageInput): string {
  const lines = [
    HOME_LINK,
    "",
    "# 需求与范围",
    "",
    "## 范围说明",
    "",
    `目标：${input.goal}`,
    "",
    "非目标：",
    ...(input.nonGoals.length > 0 ? input.nonGoals.map((nonGoal) => `- ${nonGoal}`) : ["- 无"]),
  ];

  for (const requirement of input.requirements) {
    const relatedAcs = input.acs.filter((ac) => ac.requirementIds.includes(requirement.id));
    lines.push(
      "",
      `<a id="${slugOf(requirement.id)}"></a>`,
      `## ${requirement.id}：${requirement.text}`,
      "",
      `- 谁：${requirement.user}`,
      `- 在什么场景：${requirement.scenario}`,
      `- 要什么：${requirement.text}`,
      `- 优先级：${requirement.priority}`,
      `- 依据说明：${requirement.rationale}`,
      "",
      "相关验收标准：",
      ...(relatedAcs.length > 0
        ? relatedAcs.map((ac) => `- [${ac.id}](./02-acceptance.md#${slugOf(ac.id)})`)
        : ["- 无"]),
      "",
      "原始依据：",
      ...(requirement.claimRefs.length > 0
        ? requirement.claimRefs.map(
            (claimId) => `- [${claimId}](./04-sources.md#${claimAnchor(claimId)})`,
          )
        : ["- 无"]),
    );
  }

  return `${lines.join("\n")}\n`;
}

function renderAcceptance(input: SpecPackageInput): string {
  const lines = [
    HOME_LINK,
    "",
    "# 验收标准",
    "",
    "每条验收标准均按「给定 → 当发生 → 预期结果」阅读。",
  ];

  for (const ac of input.acs) {
    const relatedWorkItems = input.workItems.filter((item) => item.acIds.includes(ac.id));
    lines.push(
      "",
      `<a id="${slugOf(ac.id)}"></a>`,
      `## ${ac.id}`,
      "",
      `- 给定：${ac.given}`,
      `- 当：${ac.when}`,
      `- 预期：${ac.then}`,
      "",
      `检查命令：${ac.command ?? "（默认测试）"}｜阶段：${ac.stage}｜判定方式：${ac.judge}｜强制项：${ac.mandatory ? "是" : "否"}`,
      "",
      "对应需求：",
      ...(ac.requirementIds.length > 0
        ? ac.requirementIds.map(
            (requirementId) =>
              `- [${requirementId}](./01-requirements.md#${slugOf(requirementId)})`,
          )
        : ["- 无"]),
      "",
      "负责开发任务：",
      ...(relatedWorkItems.length > 0
        ? relatedWorkItems.map(
            (item) => `- [${item.id} ${item.title}](./03-work-items.md#${slugOf(item.id)})`,
          )
        : ["- 无"]),
    );
  }

  return `${lines.join("\n")}\n`;
}

function renderWorkItems(input: SpecPackageInput): string {
  const lines = [
    HOME_LINK,
    "",
    "# 任务拆分与写域边界",
    "",
    "每个任务只允许写自己 writeScope 的目录，禁止越界写其他目录或共享清单文件。",
  ];

  for (const item of input.workItems) {
    lines.push(
      "",
      `<a id="${slugOf(item.id)}"></a>`,
      `## ${item.id}：${item.title}`,
      "",
      `- 允许写（writeScope）：${listOrNone(item.writeScope)}`,
      `- 允许读（readScope）：${listOrNone(item.readScope)}`,
      `- 前置依赖：${listOrNone(item.dependsOn)}`,
      "",
      "负责验收：",
      ...(item.acIds.length > 0
        ? item.acIds.map((acId) => `- [${acId}](./02-acceptance.md#${slugOf(acId)})`)
        : ["- 无"]),
    );
  }

  lines.push("", "## 全局约束", "");
  const constraints = input.constraints ?? [];
  if (constraints.length === 0) {
    lines.push("- 无");
  } else {
    for (const constraint of constraints) lines.push(`- ${constraint}`);
  }

  return `${lines.join("\n")}\n`;
}

function renderSources(input: SpecPackageInput): string {
  const lines = [
    HOME_LINK,
    "",
    "# 来源与原始依据追溯",
    "",
    "## 原始依据",
  ];

  for (const claim of input.claims) {
    lines.push(
      "",
      `<a id="${claimAnchor(claim.id)}"></a>`,
      `## ${claim.id}（${claim.kind}）`,
      "",
      claim.text,
      "",
      "来源：",
      ...(claim.sourceRefs.length > 0
        ? claim.sourceRefs.map(
            (sourceId) => `- [${sourceId}](./04-sources.md#${sourceAnchor(sourceId)})`,
          )
        : ["- 无"]),
    );
  }

  lines.push("", "## 来源原文");
  for (const source of input.sources) {
    const referencingClaims = input.claims.filter((claim) => claim.sourceRefs.includes(source.id));
    lines.push(
      "",
      `<a id="${sourceAnchor(source.id)}"></a>`,
      `## 来源 ${source.id}（${source.sourceType}）`,
      "",
      `- 出处位置：${source.objectRef}`,
      `- 版本：${source.revision}`,
      `- 原文摘要：${source.excerpt}`,
      "",
      "引用该来源的原始依据：",
      ...(referencingClaims.length > 0
        ? referencingClaims.map(
            (claim) => `- [${claim.id}](./04-sources.md#${claimAnchor(claim.id)})`,
          )
        : ["- 无"]),
    );
  }

  return `${lines.join("\n")}\n`;
}

export function writeSpecWiki(input: SpecPackageInput, wikiDir: string): SpecWikiResult {
  const absoluteWikiDir = resolve(wikiDir);
  mkdirSync(absoluteWikiDir, { recursive: true });

  const indexPath = join(absoluteWikiDir, "index.md");
  const pages = [
    indexPath,
    join(absoluteWikiDir, "01-requirements.md"),
    join(absoluteWikiDir, "02-acceptance.md"),
    join(absoluteWikiDir, "03-work-items.md"),
    join(absoluteWikiDir, "04-sources.md"),
  ];
  const contents = [
    renderIndex(input),
    renderRequirements(input),
    renderAcceptance(input),
    renderWorkItems(input),
    renderSources(input),
  ];

  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    const content = contents[index];
    if (page !== undefined && content !== undefined) writeFileSync(page, content, "utf8");
  }

  return { wikiDir: absoluteWikiDir, indexPath, pages };
}

export function formatWikiLinkForDecisionCard(indexPath: string): string {
  const normalizedPath = indexPath.replace(/\\/g, "/");
  const url = normalizedPath.startsWith("/")
    ? `file://${normalizedPath}`
    : `file:///${normalizedPath}`;
  return `[点击查看规格 Wiki（可跳转查看）](${url})`;
}
