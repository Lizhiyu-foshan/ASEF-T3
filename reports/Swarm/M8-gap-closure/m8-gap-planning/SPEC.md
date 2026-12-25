# SPEC — m8-gap-planning

**角色与红线（必读）**：
- 你是受控沙箱实现者（KimiCode）。本沙箱是独立 git clone，已脱离主仓 remote；**严禁修改/新增/删除任何测试文件**（`packages/**/tests/**`、`scripts/tests/**` 全部禁止触碰），**严禁修改 `tsconfig*.json`、`package.json`、`package-lock.json`、`vitest.config.ts`、`.gitignore`**。
- **只允许创建/修改下方「允许写入文件」列出的文件**，其他一切文件一律不改（包括 `SPEC.md` 本身）。不执行任何 `git commit` / `git push` / `git checkout`，不访问沙箱目录之外的任何路径。
- 只用 Node 内置模块与同包已有相对导入（禁止跨包 rootDir import，禁止新增 npm 依赖）。包 tsconfig 开启了 `strict` 与 `noUncheckedIndexedAccess`（数组下标返回 `T | undefined`，必须处理 undefined）。
- 先阅读沙箱根目录 `scripts/tests/` 下对应的契约测试文件（协调者编写，逐字理解每个断言），再实现源码；完成后在**沙箱根目录**运行下面列出的验证命令，全部通过后，在最终回复里列出「实际修改/新增文件清单、验证命令与真实退出码/通过数」。

## 验证命令（全部须在沙箱根目录执行并通过）
- `npx vitest run scripts/tests/m8-gap-propagation-contract.test.mts`
- `npx vitest run packages/planning/tests`
- `npx tsc -p packages/planning/tsconfig.json --noEmit`


## 允许写入文件（严格白名单，唯一 1 个新文件）
- 新建 `packages/planning/src/propagation.ts`
（**不得修改任何既有文件**，包括 `baseline.ts` / `dependency.ts` / `impact.ts` / `plan.ts`；只用 Node 内置模块或纯类型导入。）

## 背景
M8-04 要求「变更沿依赖图生成失效和重跑清单」「旧授权和撤回资产不得用于新 Attempt」「版本对照、受影响节点、失效决定、复用依据和最小重验集合」。现有 `baseline.ts`（做源/合同 diff 但不沿资产依赖图传播）与 `dependency.ts`（有 propagateInvalidation 但不比对源 revision/hash、不处理撤回源/合同授权撤销/WITHDRAWN 禁复用，且静默忽略未知依赖引用）是分离的。本模块把两者闭环成单一纯函数。

## 导出精确类型与函数签名
```ts
export interface PropagationSource {
  sourceId: string;
  revision: string;
  contentHash?: string;
}
export interface PropagationAsset {
  assetId: string;
  kind: string;
  dependsOn: string[]; // 元素可以是已知 sourceId 或已知 assetId
  status?: "ACTIVE" | "WITHDRAWN"; // 省略视为 ACTIVE
}
export interface PropagationInput {
  oldSources: readonly PropagationSource[];
  newSources: readonly PropagationSource[];
  oldContractDigest: string;
  newContractDigest: string;
  assets: readonly PropagationAsset[];
}
export type PropagationErrorCode = "CYCLE_REJECTED" | "UNKNOWN_DEPENDENCY_REF" | "DUPLICATE_ASSET_ID" | "INVALID_INPUT";
export interface AffectedAssetDetail {
  assetId: string;
  reasons: Array<"SOURCE_REVISION_CHANGED" | "SOURCE_WITHDRAWN" | "CONTRACT_CHANGED" | "TRANSITIVE_INVALIDATION">;
  viaAssetIds: string[];    // 导致其受影响的上游（直接依赖的）受影响资产 assetId 列表，去重排序
  fromSourceIds: string[];  // 根因来源 sourceId（变化的或撤回的源）并集，去重排序；纯 CONTRACT_CHANGED 链可为 []
}
export interface PropagationSuccess {
  ok: true;
  changedSourceIds: string[];
  withdrawnSourceIds: string[];
  contractChanged: boolean;
  affected: AffectedAssetDetail[];
  invalidated: string[];
  authorizationRevoked: string[];
  withdrawnExcluded: string[];
  reverify: string[];
  reusable: Array<{ assetId: string; basis: "INPUT_AND_DEPENDENCY_CLOSURE_UNCHANGED" }>;
  unaffected: string[];
}
export type PropagationResult = PropagationSuccess | { ok: false; code: PropagationErrorCode; detail?: string };

export function computeBaselinePropagation(input: PropagationInput): PropagationResult;
```

## 精确语义（确定性，所有输出数组按字符串字典序升序排序、去重；比较用 `a < b ? -1 : a > b ? 1 : 0`）
所有 `assetId` 排序规则为升序；`reasons` 数组也按字典序升序排序。

1. **入参校验与重复检测**：
   - `input` 非对象或 `oldSources`/`newSources`/`assets` 非数组或 `oldContractDigest`/`newContractDigest` 非字符串 → `INVALID_INPUT`。
   - 源项缺非空 `sourceId`/`revision` 字符串 → `INVALID_INPUT`。
   - 资产项缺非空 `assetId` 字符串、`kind` 非字符串、`dependsOn` 非字符串数组、`status` 若非 undefined 非 `"ACTIVE"`/`"WITHDRAWN"` → `INVALID_INPUT`。
   - 重复 `assetId` → `{ ok: false, code: "DUPLICATE_ASSET_ID" }`（在 UNKNOWN_DEPENDENCY_REF 和 CYCLE 之前判）。
2. **源差异计算**（按 `sourceId` 对齐）：
   - `oldSources` 与 `newSources` 都有同一 `sourceId`：若 `old.revision !== new.revision`，或 `old.contentHash` 与 `new.contentHash` 至少一方有定义且二者 `?? ""` 不相等 → 记入 `changedSourceIds`。
   - `oldSources` 有而 `newSources` 没有的 `sourceId` → 记入 `withdrawnSourceIds`（来源撤回）。
   - `newSources` 新增的 `sourceId`（旧无新有）不触发失效（只把可引用集合扩大）。
   - 两个列表都排序。
   - `contractChanged = oldContractDigest !== newContractDigest`。
3. **依赖引用与环校验**：
   - 合法引用集合 = 全部已知 `sourceId`（`oldSources ∪ newSources`）∪ 全部已知 `assetId`。
   - 任一资产 `dependsOn` 含不在合法集合中的元素 → `{ ok: false, code: "UNKNOWN_DEPENDENCY_REF" }`（不静默忽略！）。
   - 只在**资产→资产**边（`dependsOn` 元素是另一个 `assetId`）上做有向环检测：发现环 → `{ ok: false, code: "CYCLE_REJECTED" }`（含自环 `A dependsOn A`）。源不是资产，指向源 Id 的边不参与资产间环。
4. **影响计算（先直接原因，再按拓扑序做传递闭包）**：
   - 直接受影响种子（资产 A）：
     - `dependsOn` 与 `changedSourceIds` 有交集 → reason `"SOURCE_REVISION_CHANGED"`，这些交集中的 sourceId 加入根因源集合 `rootSources[A]`。
     - `dependsOn` 与 `withdrawnSourceIds` 有交集 → reason `"SOURCE_WITHDRAWN"`，这些交集中的 sourceId 加入 `rootSources[A]`。
     - `contractChanged && A.kind === "AUTHORIZATION"` → reason `"CONTRACT_CHANGED"`（合同变化使全部旧授权失效，与 baseline.ts 一致；不自动失效无关非授权资产）。
   - 传递传播：对所有资产做拓扑排序（上游被依赖资产先处理；无资产依赖的按 assetId 序），按拓扑序遍历资产 Y：
     - 找出 Y 的 `dependsOn` 中**也是资产 ID 且已进入受影响集合**的上游资产集合 `U`。
     - 若 `U` 非空：给 Y 的 `reasons` 加 `"TRANSITIVE_INVALIDATION"`；把 `U` 的全部元素加入 Y 的 `viaAssetIds`；把每个 `u ∈ U` 的 `rootSources[u]` 全部并入 `rootSources[Y]`；把 Y 标记为受影响。
   - 收尾去重并排序每个受影响资产的 `reasons`、`viaAssetIds`、`fromSourceIds`。
5. **输出分区（严格遵守）**：
   - `affected`：全部受影响资产（含受影响 WITHDRAWN 资产）的 `AffectedAssetDetail[]`，按 `assetId` 排序。
   - `invalidated`：受影响且 `status !== "WITHDRAWN"` 的资产 `assetId`（排序）。
   - `authorizationRevoked`：受影响且 `kind === "AUTHORIZATION"` 的资产 `assetId`（排序——这些旧授权不得用于新 Attempt）。
   - `withdrawnExcluded`：**所有** `status === "WITHDRAWN"` 资产的 `assetId`（不论是否受影响，排序）。撤回资产一律不得复用、不得重验。
   - `reverify`（最小重验集合）：受影响且非 WITHDRAWN 且 `kind === "TEST"` 的资产 `assetId`（去重排序）。
   - `unaffected`：未受影响且非 WITHDRAWN 的资产 `assetId`（排序）。
   - `reusable`：与 `unaffected` 对应的 `{ assetId, basis: "INPUT_AND_DEPENDENCY_CLOSURE_UNCHANGED" }` 数组（按 assetId 排序；WITHDRAWN 永不进入）。

先读 `scripts/tests/m8-gap-propagation-contract.test.mts` 对照断言实现。
