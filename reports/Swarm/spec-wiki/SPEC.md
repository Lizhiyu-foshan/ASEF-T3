# SPEC — 决策者 MD Wiki 生成器 `packages/drafting/src/spec-wiki.ts`

**角色与红线**：
- 你是受控沙箱实现者（KimiCode）。只允许**新建 1 个文件**：`packages/drafting/src/spec-wiki.ts`。
- **严禁**修改/新增/删除任何测试文件、`tsconfig*.json`、`package.json`、`SPEC.md` 或任何既有源码。不执行 git commit/push，不离开沙箱目录。
- 只用 Node 内置模块（`node:fs`、`node:path`）与同包类型 `import type { SpecPackageInput } from "./spec-package"`。开启 `strict` 与 `noUncheckedIndexedAccess`。
- 先读 `scripts/tests/spec-wiki-contract.test.mts` 逐条对齐断言。

## 验证命令（沙箱根目录全部 exit 0）
1. `npx vitest run scripts/tests/spec-wiki-contract.test.mts`
2. `npx vitest run packages/drafting/tests`
3. `npx tsc -p packages/drafting/tsconfig.json --noEmit`

## 设计背景（DEV-032）
- JSON 文件保留给 Agent 交接；给人类决策者看的必须是**人话 Markdown Wiki**：能互相点击跳转、能一键返回首页，且全部内容**从 `SpecPackageInput` 程序化生成**（确定性、零 `Date.now()`、不手工改写事实原文）。
- 决策卡正文通过 `formatWikiLinkForDecisionCard` 直接放可点击的 Wiki 链接。

## 精确导出
```ts
export interface SpecWikiResult {
  wikiDir: string;
  indexPath: string;     // <wikiDir>/index.md 绝对路径
  pages: string[];       // 5 个生成的 MD 绝对路径（indexPath 排第一个）
}

export function writeSpecWiki(input: SpecPackageInput, wikiDir: string): SpecWikiResult;
export function formatWikiLinkForDecisionCard(indexPath: string): string;
```

## 5 个固定文件名（全部直接写在 `wikiDir` 根下，无更深子目录）
1. `index.md`（Wiki 首页与目录导航）
2. `01-requirements.md`（需求与范围）
3. `02-acceptance.md`（验收标准：给定 / 当发生 / 预期结果）
4. `03-work-items.md`（任务拆分与写域边界）
5. `04-sources.md`（来源与原始依据追溯）

## 生成内容与链接规则（务必满足测试 3 与测试 4 的机械链接检查！）
### 锚点命名规范（HTML 显式锚点 `<a id="..."></a>`，测试按 `id="..."` 精确检查存在性）
- 需求锚点：`id="req-<slug>"`（把 `requirement.id` 中的非 `[a-zA-Z0-9_-]` 字符替换为 `-` 得到 `<slug>`；例如 `req-1` → 锚点 `req-req-1` 或直接用 `slug`？**统一直接用 `id="<slug>"`**，如 `req-1` → `<a id="req-1"></a>`，跨页链接也写 `#req-1`——测试 4 用正则 `/01-.*\.md#req-1|#req-1/` 匹配到 `#req-1` 即可！保持直接 `<a id="${slugOf(req.id)}"></a>` 并链接 `./01-requirements.md#${slugOf(req.id)}` 最简单一致！）。
- AC 锚点：`<a id="${slugOf(ac.id)}"></a>`（如 `AC-A` → `id="AC-A"` 或统一小写 `ac-a` 都可以，只要链接里 `#...` 与目标 `<a id="...">` 完全一致即可！测试 3 逐个核对链接里的 anchor 在目标文件有 `id="<anchor>"`）。
- 任务锚点：`<a id="${slugOf(w.id)}"></a>`（如 `wi-api`）。
- **重要**：所有跨页链接格式必须严格写成 `](./01-requirements.md#<anchor>)` 或 `./02-acceptance.md` 等——测试用正则 `/\]\(([^)#\s]+\.md)(?:#([^)\s]+))?\)/g` 提取链接，所以**链接括号内不能出现空格，文件后缀必须是 `.md`，# 后是锚点**；锚点字符串里不能含空格或 `)` 或 `#`。

### 各页面必备内容与互链（满足测试 4 与可读性）
1. **每个非首页页面（01～04）第一行或顶部**都放：`[← 返回 Wiki 首页](./index.md)`。
2. **`index.md`**：
   - 标题 `# 规格包概览与导航`，正文列出目标 `input.goal`、非目标列表 `input.nonGoals`（原文列出）、版本 `input.revision`、项目 `input.projectId`。
   - 导航表列出到其他 4 个 `.md` 文件的 Markdown 链接（如 `[需求与范围](./01-requirements.md)` 等）及一句话导读。
   - 简要列出 2~5 条核心 AC 的人话摘要并链接到 `./02-acceptance.md#<ac锚点>`，以及任务列表链接到 `./03-work-items.md#<任务锚点>`（让首页就有 ≥4 个有效链接）。
3. **`01-requirements.md`**：
   - 顶部返回链接；列出范围说明与 `nonGoals`（链接或文字）。
   - 按 `input.requirements` 顺序逐条输出：`<a id="..."></a>` + 二级标题（如 `## ${req.id}：${req.text}` 或标题中含锚点标签），正文用短段落/表格写「谁（user）／在什么场景（scenario）／要什么（text）／优先级（priority）／依据说明（rationale）」（**原文保留**）。
   - 每条需求末尾列出「相关验收标准 → [AC-xxx](./02-acceptance.md#<对应AC锚点>)」（通过 `ac.requirementIds.includes(req.id)` 找到关联 AC），以及「原始依据」（claimRefs 对应 claim 链接到 `./04-sources.md#<claim锚点>` 或文字说明）——这样 `#req-...` 和 `02-...#...` 互链自然满足！
4. **`02-acceptance.md`**：
   - 顶部返回链接；一句话导读（「给定 → 当发生 → 预期结果」）。
   - 按 `input.acs` 顺序逐条输出：`<a id="..."></a>` + 二级标题（如 `## ${ac.id}`），用一个 Markdown 表格展示「给定条件（given）| 触发操作（when）| 预期结果（then）」或分三行短列表（原文**逐字保留**，含测试 6 的特殊字符 `[冲突] & 提示 <勿改>`！注意：表格里若含 `|` 用列表形式更稳——**用三行无序列表** `- 给定：...\n- 当：...\n- 预期：...`，完全不做 HTML 转义也不改写原文！），再一行写「检查命令：${ac.command ?? "（默认测试）"}｜阶段：${ac.stage}｜判定方式：${ac.judge}｜强制项：是/否」。
   - 每条 AC 末尾写两行互链：
     - `对应需求：` 后面跟该 AC `requirementIds` 对应的需求链接 `[${req.id}](./01-requirements.md#<req锚点>)`（**满足测试 4 `01-...md#req-1` 正则**！）。
     - `负责开发任务：` 后面跟包含该 AC `acIds` 的任务链接 `[${w.id} ${w.title}](./03-work-items.md#<w锚点>)`。
5. **`03-work-items.md`**：
   - 顶部返回链接；说明「每个任务只允许写自己 writeScope 的目录，禁止越界写其他目录或共享清单文件」。
   - 按 `input.workItems` 顺序逐条：`<a id="..."></a>` + 二级标题 `## ${w.id}：${w.title}`；写清 `允许写（writeScope）`、`允许读（readScope）`、`前置依赖（dependsOn 或"无"）`；再写 `负责验收：` 跟该任务 `acIds` 对应的链接 `[${acId}](./02-acceptance.md#<ac锚点>)`。
   - 末尾附「全局约束」小节逐条列出 `input.constraints`（若有）。
6. **`04-sources.md`**：
   - 顶部返回链接；先按 `input.claims` 逐条：`<a id="${slugOf(c.id)}"></a>` + `## ${c.id}（${c.kind}）` + 原文 `c.text` + 来源链接（对应 `sourceRefs` 的来源锚点链接 `[${sId}](./04-sources.md#src-...)`——注意同文件内链接也写 `./04-sources.md#...` 全格式确保测试能识别锚点存在！同文件链接用 `./04-sources.md#<sourceAnchor>` 同样能被正则提取并校验 `existsSync` 和 `id` 存在！）。
   - 再按 `input.sources` 逐条：`<a id="src-${slugOf(s.id)}"></a>`（**注意**：若 claim 链接写的是 `#src-${slug}` 必须与此 id 完全一致！统一封装函数 `sourceAnchor(id) = "src-" + slugOf(id)`、`claimAnchor(id) = "claim-" + slugOf(id)` 避免拼错！）+ `## 来源 ${s.id}（${s.sourceType}）` + 出处位置 `objectRef`、版本 `revision` 和原文摘要 `excerpt`（**原文保留**，测试断言原文「报了故障以后，想看谁在处理，能先做个小工具吗？」必须出现在全部文本中！）+ 引用该来源的 claim 链接（如 `[c-1](./04-sources.md#claim-c-1)`）。

### 通用辅助函数
- `slugOf(s: string): string`：把非 `[A-Za-z0-9_-]` 字符替换为 `-`（保证无空格、无 `#`、无 `)`），若结果为空用 `"item"`。
- **严禁**对正文原文做 HTML 转义或删改（测试 2/6 用 `toContain` 逐字检查给定原文）。
- `pages` 数组返回顺序固定：`[indexPath, ...4个主题页绝对路径]`（用 `path.resolve` 确保绝对路径）。

## `formatWikiLinkForDecisionCard(indexPath: string): string`
把本地绝对路径转成 Markdown 链接字符串：
- 将 `indexPath` 的 `\` 全部替换为 `/`；若已是盘符开头（如 `D:/...`），生成 `file:///${路径}`（例如 `file:///D:/ASEF-T3/specs/.../index.md`；若是 `/` 开头 POSIX 路径也拼 `file://${路径}`）。
- 返回 `` `[点击查看规格 Wiki（可跳转查看）](${url})` ``（链接文字可自拟含「规格 Wiki」字样即可，必须满足 `startsWith("[")`、包含 `"](file:///"` 与 `"index.md"`）。
