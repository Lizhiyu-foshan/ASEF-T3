# SPEC — m8-gap-intake

**角色与红线（必读）**：
- 你是受控沙箱实现者（KimiCode）。本沙箱是独立 git clone，已脱离主仓 remote；**严禁修改/新增/删除任何测试文件**（`packages/**/tests/**`、`scripts/tests/**` 全部禁止触碰），**严禁修改 `tsconfig*.json`、`package.json`、`package-lock.json`、`vitest.config.ts`、`.gitignore`**。
- **只允许创建/修改下方「允许写入文件」列出的文件**，其他一切文件一律不改（包括 `SPEC.md` 本身）。不执行任何 `git commit` / `git push` / `git checkout`，不访问沙箱目录之外的任何路径。
- 只用 Node 内置模块与同包已有相对导入（禁止跨包 rootDir import，禁止新增 npm 依赖）。包 tsconfig 开启了 `strict` 与 `noUncheckedIndexedAccess`（数组下标返回 `T | undefined`，必须处理 undefined）。
- 先阅读沙箱根目录 `scripts/tests/` 下对应的契约测试文件（协调者编写，逐字理解每个断言），再实现源码；完成后在**沙箱根目录**运行下面列出的验证命令，全部通过后，在最终回复里列出「实际修改/新增文件清单、验证命令与真实退出码/通过数」。

## 验证命令（全部须在沙箱根目录执行并通过）
- `npx vitest run scripts/tests/m8-gap-intake-contract.test.mts`
- `npx vitest run packages/intake/tests`
- `npx tsc -p packages/intake/tsconfig.json --noEmit`


## 允许写入文件（严格白名单，除此之外 0 改动）
1. 修改 `packages/intake/src/github-issues.ts`
2. 新建 `packages/intake/src/im-channel.ts`
（不得改 `adapters.ts` / `intake.ts` / `replay.ts` / `normalize.ts` 等其他文件。）

## Part A：修复 `packages/intake/src/github-issues.ts` 轮询误隔离缺陷（AC-34）
**实测缺陷**：现实现把 `occurred_at` / `received_at` 设为每次抓取时的 `nowUtc()`，导致同一条未变化的 Issue 第二次 fetch 后 ingest 到真实 `createIntake()` 时，因 `delivery_id` 相同而 envelope 字节不同被判 `QUARANTINED`（同投递键不同内容）。修后必须：信封对同一上游版本**完全确定（不含抓取时钟）**。

精确修改要求（保持导出类型/函数签名向后兼容，既有 `m802r-contract.test.ts` 必须全绿）：
- `GitHubIssue` 增加可选字段 `updatedAt?: string`；`isIssue` 继续接受无 `updatedAt` 的对象（若存在则须为 string）。
- `runGh` 的 `--json` 参数改为 `"number,title,body,state,updatedAt"`。
- 对每个 issue：`body = issue.body ?? ""`，`contentHash = sha256(body)`（与现行相同）。
  - 若 `issue.updatedAt` 存在且 `!Number.isNaN(Date.parse(issue.updatedAt))`（有效时间）：
    - `atIso = new Date(issue.updatedAt).toISOString()`
    - `sourceRevision = String(Date.parse(issue.updatedAt))`（毫秒数字符串，compareRevisions 按数值比较，单调递增）
  - 否则（无 `updatedAt` 或无效时间）：
    - `atIso = "1970-01-01T00:00:00.000Z"`（缺上游时间戳时的固定哨兵值，绝不放 nowUtc，保证重复 fetch 字节一致）
    - `sourceRevision = idPart(JSON.stringify({ number: issue.number, title: issue.title, body: issue.body ?? null, state: issue.state }))`（保留原哈希公式兼容无 updatedAt 夹具）
  - `identity = [repo, issue.number, sourceRevision, "UPSERT"].join("\0")`（同现行）；`signal_id = "sig-github-" + idPart(identity)`、`delivery_id = "github-issue-" + idPart(identity)`（同现行）。
  - `occurred_at = atIso`，**`received_at = atIso`**（与现行其他 5 个文件适配器 `received_at = occurredAt` 惯例一致，**严禁再用 nowUtc/fetchedAt**）。
  - 其余字段（`project_id: repo`、`source: "IM"`、`source_instance: "github-issues:" + repo`、`source_object_id: "issue-" + number`、`operation: "UPSERT"`、`actor_ref`、`classification: "internal"`、`excerpt`、`locator`、`message`、`links`）保持现行不变。
  - 第 3 个参数 `nowUtc` 保留在签名里以兼容现有调用方（可不使用或仅内部校验用，**绝不写入信封字段**）。`limit` 非正整数抛 `RangeError`、空 repo 抛错行为保持不变。

## Part B：新建 `packages/intake/src/im-channel.ts`（IM 适配器＋来源分流/日志不改代码门）
只用 Node 内置 `node:fs`、`node:crypto` 与同包类型导入（如 `import type { SignalV2Envelope } from "./adapters"`，相对无扩展名或按包内现有风格）。导出以下精确名称与签名：

### 1. 类型
```ts
export interface ImMessageEntry {
  messageId: string;
  at: string;
  authorId: string;
  authorType: "USER" | "BOT" | "SYSTEM";
  text: string;
  scope: "PUBLIC_GROUP" | "PROJECT_CHANNEL" | "PRIVATE_DM";
  projectId?: string;
  version?: number;
  replyToId?: string;
}
export interface ImAdapterMeta {
  projectId: string;
  sourceInstance?: string;
  selfBotIds?: readonly string[];
  allowPrivateDm?: boolean;
}
export interface ImAdaptReport {
  totalInput: number;
  emitted: number;
  skipped: Array<{ messageId: string; reason: "BOT_ECHO" | "SELF_LOOP" | "PRIVATE_DM_EXCLUDED" | "INVALID_RECORD" }>;
}
export type ChannelSignalBucket = "REQUIREMENT_CANDIDATE" | "INVESTIGATION_ONLY" | "REFERENCE_ONLY" | "DECISION_INPUT" | "OBSERVATION";
export interface ChannelRoutingDecision {
  signalId: string;
  projectId: string;
  source: string;
  bucket: ChannelSignalBucket;
  proposalEligible: boolean;
  codeChangePermittedWithoutHumanGate: boolean;
  reason: string;
}
```

### 2. `adaptImMessages(entries: readonly ImMessageEntry[], meta: ImAdapterMeta): { envelopes: SignalV2Envelope[]; report: ImAdaptReport }`
- `meta.projectId` 非空字符串，否则 `throw new TypeError(...)`。
- `sourceInstance = meta.sourceInstance ?? "im:" + meta.projectId`。
- 对每个元素按以下**优先级**判定（命中即跳过并记入 `report.skipped`，`messageId` 取 `typeof e?.messageId === "string" ? e.messageId : ""`）：
  1. `INVALID_RECORD`：非对象、`messageId` 非非空字符串（trim 后非空）、`text` 非 trim 后非空、`at` 无法被 `Date.parse` 解析、或 `version` 已提供但不是正整数（`Number.isInteger(version) && version >= 1`）。
  2. `BOT_ECHO`：`authorType === "BOT"`。
  3. `SELF_LOOP`：`meta.selfBotIds` 包含 `authorId`。
  4. `PRIVATE_DM_EXCLUDED`：`scope === "PRIVATE_DM"` 且 `!meta.allowPrivateDm`（默认拒绝私聊扩散）。
- 未跳过的生成信封 `SignalV2Envelope`（必须能过真实 `intake.ingest` 的 v2 schema 校验！）：
  - `schema_version: "asef.signal/v2"`、`source: "IM"`、`operation: "UPSERT"`、`project_id: entry.projectId ?? meta.projectId`、`source_instance: sourceInstance`、`source_object_id: entry.messageId`、`source_revision: String(version)`（`version = entry.version ?? 1`）。
  - 所有字段对同输入确定（**不含任何 `Date.now()` / 当前时钟**）：
    - `content_hash = "sha256:" + createHash("sha256").update(entry.text, "utf8").digest("hex")`
    - `const projectId = entry.projectId ?? meta.projectId`，`identity = [projectId, sourceInstance, entry.messageId, String(version)].join("\0")`，`delivery_id = "delivery-im-" + sha256Hex(identity).slice(0, 24)`（【2026-12-26 协调者 SPEC 公式修订裁决，Kimi 线程 mcp:63238b51 指出原公式漏 projectId 与跨项目测试冲突】：真实 `intake` 投递去重键是 `[source_instance, delivery_id]`，不含 project_id；若哈希不含 projectId，不同项目共用 sourceInstance+messageId 会撞投递键误隔离。纳入有效 projectId 后：同一项目+sourceInstance+messageId+version 重投信封字节完全一致 → `DUPLICATE`；同项目同版本异文 → `QUARANTINED`；跨项目同 messageId → delivery_id 不同各自 `ACCEPTED`，互不合并且不互相隔离）。
    - `signal_id = "sig-im-" + sha256Hex(sourceInstance + "\0" + entry.messageId + "\0" + String(version)).slice(0, 24)`（与 delivery 键确定关联）。
    - `occurred_at = new Date(entry.at).toISOString()`、`received_at = occurred_at`。
    - `excerpt = entry.text`、`actor_ref = "im:" + entry.authorId`、`classification = entry.scope === "PRIVATE_DM" ? "restricted" : "internal"`、`locator = sourceInstance + "#" + entry.messageId`。
    - `message = JSON.stringify({ authorId: entry.authorId, scope: entry.scope, ...(entry.replyToId !== undefined ? { replyToId: entry.replyToId } : {}) })`。
  - 不要给 `document` 或 `prototype` 字段（IM 不需要）。可先核对 `packages/intake/src/schemas/asef.signal.v2.schema.json` 确保所有必填字段齐全合法。
- `report.totalInput = entries.length`，`report.emitted = envelopes.length`，`skipped` 按输入顺序追加。

### 3. `createImFileAdapter(filePath: string, meta: ImAdapterMeta)`
返回类型：`{ fetch(): SignalV2Envelope[]; readonly report: ImAdaptReport }`。
- `fetch()` 读取 `readFileSync(filePath, "utf8")` JSON.parse（须为数组，否则抛 TypeError），调 `adaptImMessages`，更新内部 `lastReport` 并返回 `envelopes`。
- 返回对象的 `report` 用 **getter**（`get report() { return lastReport; }`）返回最近一次结果；初始化为 `{ totalInput: 0, emitted: 0, skipped: [] }`。两次 `fetch()` 同文件返回逐字节相同的 envelopes 数组。

### 4. `classifyChannelEnvelope(env: SignalV2Envelope): ChannelRoutingDecision`
- `codeChangePermittedWithoutHumanGate` **恒为 `false`**（任何来源信号都不能绕过 H1/H2 直接改代码）。
- `signalId = env.signal_id`、`projectId = env.project_id`、`source = env.source`。
- 分支规则：
  - `source === "LOG"` → `bucket: "INVESTIGATION_ONLY"`、`proposalEligible: false`（AC-35 只有日志不改代码）。
  - `source === "REFERENCE_PROTOTYPE"` → `bucket: "REFERENCE_ONLY"`、`proposalEligible: false`（未采纳参考原型不直接形成提案/强制测试）。
  - `source === "MINUTES"` → 若 `env.document?.status === "DRAFT"` 则 `bucket: "OBSERVATION"`、`proposalEligible: false`；否则 `bucket: "DECISION_INPUT"`、`proposalEligible: true`。
  - `source === "REQUIREMENT_DOC"` → `bucket: "REQUIREMENT_CANDIDATE"`，`proposalEligible`：若 `env.document?.status` 为 `"DRAFT"` 或 `"SUPERSEDED"` 则 `false`，否则 `true`。
  - `source === "BUG"` 或 `"IM"` → `bucket: "REQUIREMENT_CANDIDATE"`、`proposalEligible: true`。
  - 其他兜底 → `bucket: "OBSERVATION"`、`proposalEligible: false`。
  - `reason` 写简明英文或中文原因说明。

### 5. `computeChangeAttemptBudget(envelopes: readonly SignalV2Envelope[], requestedMaxAttempts: number)`
返回类型：`{ logOnly: boolean; maxAttempts: number; changeAttemptLimit: number; reason: string }`。
- `logOnly = envelopes.length > 0 && envelopes.every((e) => e.source === "LOG")`。
- 若 `envelopes.length === 0 || logOnly` → `{ logOnly, maxAttempts: 0, changeAttemptLimit: 0, reason }`（AC-35 纯日志变更 Attempt 为 0）。
- 否则 `n = Number.isFinite(requestedMaxAttempts) ? Math.max(0, Math.floor(requestedMaxAttempts)) : 0` → `{ logOnly: false, maxAttempts: n, changeAttemptLimit: n, reason }`。
