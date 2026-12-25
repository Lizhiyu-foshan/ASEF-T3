# SPEC — m8-gap-drafting

**角色与红线（必读）**：
- 你是受控沙箱实现者（KimiCode）。本沙箱是独立 git clone，已脱离主仓 remote；**严禁修改/新增/删除任何测试文件**（`packages/**/tests/**`、`scripts/tests/**` 全部禁止触碰），**严禁修改 `tsconfig*.json`、`package.json`、`package-lock.json`、`vitest.config.ts`、`.gitignore`**。
- **只允许创建/修改下方「允许写入文件」列出的文件**，其他一切文件一律不改（包括 `SPEC.md` 本身）。不执行任何 `git commit` / `git push` / `git checkout`，不访问沙箱目录之外的任何路径。
- 只用 Node 内置模块与同包已有相对导入（禁止跨包 rootDir import，禁止新增 npm 依赖）。包 tsconfig 开启了 `strict` 与 `noUncheckedIndexedAccess`（数组下标返回 `T | undefined`，必须处理 undefined）。
- 先阅读沙箱根目录 `scripts/tests/` 下对应的契约测试文件（协调者编写，逐字理解每个断言），再实现源码；完成后在**沙箱根目录**运行下面列出的验证命令，全部通过后，在最终回复里列出「实际修改/新增文件清单、验证命令与真实退出码/通过数」。

## 验证命令（全部须在沙箱根目录执行并通过）
- `npx vitest run scripts/tests/m8-gap-freeze-v2-contract.test.mts`
- `npx vitest run packages/drafting/tests`
- `npx tsc -p packages/drafting/tsconfig.json --noEmit`


## 允许写入文件（严格白名单，唯一 1 个新文件）
- 新建 `packages/drafting/src/freeze-v2.ts`
（**不得修改任何既有文件**，尤其 `freeze.ts` / `draft.ts` / `review.ts` / `extract.ts` / `spec-package.ts` 一律不动，保证 `m803-contract.test.ts` 等全部旧测试逐字节不变继续通过。）

## 背景
旧 `freezeDraft` 产出简化 `FrozenContract`（`contract_id`、`contract_digest`、`ac_id`、`source_claims`），缺 TaskContract v2 的 17 个必填字段（schema: `asef.task/v2`，根与嵌套对象均 `additionalProperties: false`）。本模块在**不改动旧 `freezeDraft` 的前提下**新增 `freezeTaskContractV2`：先完整复用 `freezeDraft` 的全部门与顺序，再产出严格符合 TaskContract v2 JSON Schema 且自哈希 `contract_hash` 正确的合同对象，并附带评审/冻结追溯元数据 `trace`。

## 同包导入与 JCS 哈希规则（重要）
- 可导入同包：`import { canonicalJson, sha256 } from "./draft";`（type `Draft` 也从 `./draft`），`import { computeReviewDigest } from "./review"`（如需）、type `Finding` 从 `./review`，`import { freezeDraft } from "./freeze"`、type `Resolution, Signatory, ResolvedFinding` 从 `./freeze`。
- 只用同包相对导入与 Node 内置模块（**禁止** import `packages/contracts` 或 `ajv` 或 `canonicalize`——包 tsconfig 不允许跨包根目录引用）。
- `contract_hash` 计算：令 `unsigned` 为不含 `contract_hash` 的完整合同对象，则 `contract_hash = sha256(canonicalJson(unsigned))`（`./draft` 的 `canonicalJson` 对 ASCII 键递归排序与 RFC 8785 一致，`sha256` 返回 `"sha256:<hex>"`）。外层测试会用真 `verifyContractHash` 与真 Ajv 校验，必须通过！

## 导出精确类型
```ts
import type { Draft } from "./draft";
import type { Finding } from "./review";
import type { Resolution, Signatory, ResolvedFinding } from "./freeze";

export interface FreezeV2Context {
  task_id: string;
  revision: number;
  proposal_ref: string;
  owner_ref: string;
  objective: string;
  non_goals: string[];
  repository: { id: string; base_ref: string; base_sha: string };
  scope: {
    read_paths: string[]; write_paths: string[]; network: "none" | "approved-endpoints";
    tools: string[]; data_class: string; harness_external_actions?: string[];
  };
  routing: { allowed_harnesses: string[]; capabilities_by_step?: boolean };
  risk: { ceiling: "L0" | "L1" | "L2" | "L3"; policy_ref: string };
  budget: { attempts: number; handoffs: number; fixes: number; active_minutes: number; cost_usd_cents: number };
  acceptance_mode: "RULE" | "HUMAN" | "MIXED";
  delivery: {
    target: "EXPORT_ONLY" | "PR_ONLY" | "STAGING" | "PRODUCTION";
    gateway_actions: string[]; environment_ref?: string; observation_ref?: string;
    recovery_ref?: string; required_writebacks?: string[];
  };
  checksByAcId?: Record<string, string[]>;
  defaultChecks?: string[];
  stageByAcId?: Record<string, string>;
  judgeByAcId?: Record<string, string>;
  source_refs?: string[];
}

export interface FreezeV2Input {
  draft: Draft;
  findings: Finding[];
  resolutions: Resolution[];
  signatory: Signatory;
  authorizedRoles: readonly string[];
  reviewDigest: string;
  v2: FreezeV2Context;
}

export type FreezeV2ErrorCode =
  | "NO_REVIEW" | "REVIEW_DIGEST_MISMATCH" | "CONFLICT_UNRESOLVED" | "AMBIGUITY_UNRESOLVED"
  | "UNAUTHORIZED_SIGNATORY" | "FINDING_DRAFT_MISMATCH"
  | "AC_WITHOUT_CLAIM" | "UNKNOWN_CLAIM_REF" | "INVALID_V2_FIELD" | "CHECKS_REQUIRED";

export interface FreezeV2Trace {
  draftDigest: string;
  reviewDigest: string;
  legacyContractDigest: string;
  findingsResolved: ResolvedFinding[];
}

export type FreezeV2Result =
  | { ok: true; contract: Record<string, unknown>; trace: FreezeV2Trace }
  | { ok: false; code: FreezeV2ErrorCode };

export function freezeTaskContractV2(input: FreezeV2Input): FreezeV2Result;
```

## 严格校验顺序与返回码（不可颠倒！）
1. **先调 `freezeDraft(input.draft, input.findings, input.resolutions, input.signatory, input.authorizedRoles, input.reviewDigest)`**：若 `!fr.ok` → 原样 `return { ok: false, code: fr.code }`。（保证 NO_REVIEW → FINDING_DRAFT_MISMATCH → REVIEW_DIGEST_MISMATCH → CONFLICT/AMBIGUITY_UNRESOLVED → UNAUTHORIZED_SIGNATORY 的原门序 100% 保留。）
2. **AC 来源追溯检查**：遍历 `input.draft.acs`（数组顺序）：若 `ac.sourceClaimIds.length === 0` → `AC_WITHOUT_CLAIM`；若任一 id 不在 `new Set(input.draft.claims.map(c => c.claimId))` 中 → `UNKNOWN_CLAIM_REF`。
3. **v2 字段格式校验**：任何一项不符 → 返回 `{ ok: false, code: "INVALID_V2_FIELD" }`：
   - `draft.projectId`、`v2.task_id`、`v2.owner_ref`、`v2.objective` 均为 trim 后非空字符串。
   - `v2.revision` 为整数且 `>= 1`。
   - `v2.proposal_ref` 匹配正则 `/^[A-Za-z0-9._-]+@[0-9]+$/`。
   - `v2.non_goals` 为数组且每项为非空（trim 后非空）字符串（空数组 `[]` 允许）。
   - `v2.repository`：`id`、`base_ref` trim 后非空字符串，`base_sha` 匹配 `/^[0-9a-f]{40}$/`。
   - `v2.scope`：`read_paths` 为数组（元素均非空字符串）、`write_paths` 为长度 >=1 的非空字符串数组、`network ∈ ["none","approved-endpoints"]`、`tools` 为长度 >=1 的非空字符串数组、`data_class` trim 后非空；可选 `harness_external_actions` 若定义则须为元素非空字符串数组。
   - `v2.routing`：`allowed_harnesses` 为长度 >=1 的非空字符串数组；可选 `capabilities_by_step` 若定义须为 boolean。
   - `v2.risk`：`ceiling ∈ ["L0","L1","L2","L3"]`，`policy_ref` trim 后非空。
   - `v2.budget`：`attempts` 整数 >=1、`handoffs` 整数 >=0、`fixes` 整数 >=0、`active_minutes` 整数 >=1、`cost_usd_cents` 整数 >=0。
   - `v2.acceptance_mode ∈ ["RULE","HUMAN","MIXED"]`。
   - `v2.delivery`：`target ∈ ["EXPORT_ONLY","PR_ONLY","STAGING","PRODUCTION"]`，`gateway_actions` 为数组（每项 trim 后非空字符串，允许空数组），可选 `environment_ref`/`observation_ref`/`recovery_ref` 若定义须非空字符串，可选 `required_writebacks` 若定义须为元素非空字符串数组。
   - 对每个 `draft.acs` 用到的 stage（`v2.stageByAcId?.[ac.acId] ?? "CANDIDATE"`）必须 ∈ `["CANDIDATE","PR","BUILD","STAGING","PRODUCTION","OBSERVATION"]`；judge（`v2.judgeByAcId?.[ac.acId] ?? "RULE"`）必须 ∈ `["RULE","HUMAN","MIXED"]`。
4. **AC 检查命令存在性**：对每个 `draft.acs` 中的 AC：先取 `cand = v2.checksByAcId?.[ac.acId]`，若非空数组（长度 >=1 且每项非空字符串）用之；否则取 `fallback = v2.defaultChecks`，若为非空非空字符串数组用之；两者皆无 → 返回 `{ ok: false, code: "CHECKS_REQUIRED" }`。

## 组装 `contract`（严格只放 schema 允许的键！每个嵌套对象都显式逐字段挑选，禁止 ...spread 调用方对象以免混入非法键）
根对象字段（顺序无所谓，canonicalJson 会排序）：
- `schema_version: "asef.task/v2"`
- `project_id: draft.projectId`
- `task_id`、`revision`、`proposal_ref`、`owner_ref`、`objective`、`non_goals`（复制数组）
- 若 `v2.source_refs` 提供：带上 `source_refs: [...v2.source_refs]`；否则若未提供，可省略或从 `draft.claims.flatMap(c => c.sourceRefs)` 去重（若生成则每项须非空字符串；直接省略最稳妥）
- `repository`：只含 `{ id, base_ref, base_sha }`
- `acceptance_criteria`：按 `draft.acs` 顺序映射为 `{ id: ac.acId, given: ac.given, when: ac.when, then: ac.then, claim_refs: [...ac.sourceClaimIds], checks: [...resolvedChecks], stage: resolvedStage, judge: resolvedJudge }`（**绝不带 `ac_id`/`source_claims`**）
- `scope`：`{ read_paths: [...], write_paths: [...], network, tools: [...], data_class, ...(harness_external_actions !== undefined ? { harness_external_actions: [...] } : {}) }`
- `routing`：`{ allowed_harnesses: [...], ...(capabilities_by_step !== undefined ? { capabilities_by_step } : {}) }`
- `risk`：`{ ceiling, policy_ref }`
- `budget`：`{ attempts, handoffs, fixes, active_minutes, cost_usd_cents }`
- `acceptance_mode`
- `delivery`：`{ target, gateway_actions: [...], ...(environment_ref !== undefined ? { environment_ref } : {}), ...(observation_ref !== undefined ? { observation_ref } : {}), ...(recovery_ref !== undefined ? { recovery_ref } : {}), ...(required_writebacks !== undefined ? { required_writebacks: [...] } : {}) }`
- 计算 `contract_hash = sha256(canonicalJson(unsigned))` 后放入 `contract`。
- 根对象**绝不放** `review_digest`/`contract_digest`/`contract_id`/`findings_resolved`（这些信息放在返回值的 `trace` 里！）。
- 返回 `{ ok: true, contract, trace: { draftDigest: input.draft.contractDigest, reviewDigest: input.reviewDigest, legacyContractDigest: fr.frozenContract.contract_digest, findingsResolved: fr.frozenContract.findings_resolved } }`。

先读 `scripts/tests/m8-gap-freeze-v2-contract.test.mts` 对照断言实现。
