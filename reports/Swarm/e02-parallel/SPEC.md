# SPEC — E02 首批：受控隔离并行执行器（默认串行＋DEV-024 窄例外＋写域与隔离预检＋唯一串行集成者）

**角色与红线**：
- 你是受控沙箱实现者（KimiCode）。只允许**新建 1 个文件**：`packages/runtime/src/parallel.ts`。
- **严禁**修改/新增/删除任何测试文件（`packages/**/tests/**`、`scripts/tests/**` 一律禁碰）、`tsconfig*.json`、`package.json`、`SPEC.md`，或修改任何既有 src 文件。不执行 git commit/push，不离开本沙箱目录。
- 只用 Node 内置模块（`node:fs`、`node:path`、`node:crypto` 等）与纯 TS 类型。包 tsconfig 开启 `strict` 与 `noUncheckedIndexedAccess`（下标访问返回 `T | undefined`，必须处理）。
- 先读沙箱根目录 `scripts/tests/e02-parallel-contract.test.mts` 逐条对齐断言，再实现。

## 验证命令（沙箱根目录全部 exit 0）
1. `npx vitest run scripts/tests/e02-parallel-contract.test.mts`
2. `npx vitest run packages/runtime/tests`（须确认 runtime 测试目录是否存在；不存在文件不算失败，退出码须 0——可用 `npx vitest run packages/runtime` 或先检查目录，若目录无测试报告说明即可；也可运行 `npx vitest run packages/checkrunner` 确认无影响）
3. `npx tsc -p packages/runtime/tsconfig.json --noEmit`

## 导出精确类型与函数
```ts
export interface TaskIsolation {
  port: number;
  tmpDir: string;
  dbPath: string;
  cacheDir: string;
}

export interface ParallelTaskSpec {
  taskId: string;
  writePaths: string[];
  workDir: string;
  isolation: TaskIsolation;
  timeoutMs?: number;
  run: (ctx: { taskId: string; workDir: string }) => Promise<void>;
}

export interface IntegratePatchContext {
  integrationDir: string;
  workDir: string;          // 该任务工作副本目录，供 integrate 从其中复制产物
  taskId: string;
  filesChanged: string[];
  patch: string;
  patchSha256: string;
}

export interface ParallelRunInput {
  mode?: "serial" | "isolated";      // 默认 "serial"
  specPackageHash: string;
  frozenSpecPackage: boolean;
  h1BaselineApprovalRef?: string;
  maxParallel?: number;
  tasks: ParallelTaskSpec[];
  integrationDir: string;
  integrate: (ctx: IntegratePatchContext) => Promise<{ ok: boolean; detail?: string }>;
}

export interface TaskRunOutcome {
  taskId: string;
  startMs: number;
  endMs: number;
  filesChanged: string[];
  outOfScopeFiles: string[];
  scopeOk: boolean;
  integrated: boolean;
  patchSha256: string;
}

export interface ParallelRunResult {
  ok: boolean;
  modeUsed: "serial" | "isolated";
  fallbackReason: string | null;
  h1BaselineApprovalRef: string | null;
  overlapMs: number;
  overlapProven: boolean;
  maxConcurrentActive: number;
  integratorCount: number;
  tasks: TaskRunOutcome[];
  integrationLog: Array<{ taskId: string; patchSha256: string; ok: boolean; detail?: string; atMs: number }>;
}

export function runParallelOrSerial(input: ParallelRunInput): Promise<ParallelRunResult>;
```

## 精确行为规则
### 1. 模式选择预检（顺序固定，先命中先用；回退 serial 时 modeUsed="serial" 且 fallbackReason=对应码；默认 serial 时 fallbackReason=null）
- 若 `input.mode !== "isolated"`（含 undefined 或 "serial"）：直接走 serial，`fallbackReason = null`。
- 若 `input.mode === "isolated"`，依次检查：
  1. `input.frozenSpecPackage !== true` → 回退，原因 `"SPEC_NOT_FROZEN"`。
  2. `specPackageHash` 不匹配 `/^sha256:[0-9a-f]{64}$/` → 回退，原因 `"INVALID_SPEC_HASH"`。
  3. `h1BaselineApprovalRef` 非非空 trim 后字符串 → 回退，原因 `"MISSING_H1_APPROVAL_REF"`。
  4. 有效并行上限 `cap = Math.min(2, input.maxParallel ?? 2)`（若 `maxParallel` 非正数或非法按 1 处理）；`input.tasks.length > cap`（例如传 3 个任务）→ 回退，原因 `"PARALLEL_LIMIT_EXCEEDED"`。（空 tasks 数组不因此回退。）
  5. 写域两两重叠检查（规范化：反斜杠 `\\` 全替换为正斜杠 `/`、去掉首尾多余 `/` 后用 `path.posix.normalize` 清理并去末尾 `/`）：两个不同任务 A、B 若存在 `wa ∈ A.writePaths`、`wb ∈ B.writePaths` 满足 `wa === wb` 或 `wa.startsWith(wb + "/")` 或 `wb.startsWith(wa + "/")` → 回退，原因 `"WRITE_SCOPE_OVERLAP"`。
  6. 隔离资源冲突检查：任意两任务的 `port` 相同（有效整数时），或 `tmpDir`/`dbPath`/`cacheDir` 三者任一对应的 `path.resolve(...)` 规范化绝对路径在两个任务间相同 → 回退，原因 `"ISOLATION_CONFLICT"`。
- 未触发回退 → `modeUsed = "isolated"`，`fallbackReason = null`；`result.h1BaselineApprovalRef` 在 isolated 模式下为传入的 ref，serial 模式恒为 `null`（serial 不需要引用）。

### 2. 工作副本变更文件快照（不依赖 git，也能抓未跟踪新文件）
- 在开始 `run` 前，对工作副本目录 `workDir` 做文件快照：递归收集所有普通文件的 POSIX 相对路径（**跳过**目录 `.git`、`node_modules`、`.tmp-*`、`.db-*`、`.cache-*` 以及非普通文件；注意用 `lstatSync`/`readdirSync({withFileTypes:true})` 忽略符号链接避免越界），记录每文件 sha256。
- `startMs = Date.now()` 在调用 `await task.run({ taskId, workDir })` **之前**记录（run 外层用计数器 `activeRunners` 记录进入时 `activeRunners++`、`maxConcurrentActive = Math.max(maxConcurrentActive, activeRunners)`，`finally` 中 `activeRunners--`）。
- `run` 返回后先记录 `endMs = Date.now()`，再重新快照，比较得到 `filesChanged`（新增、删除或内容哈希变化的相对 POSIX 路径，排序去重）。
- `outOfScopeFiles`：对 `filesChanged` 中每个路径 `f`（POSIX 格式），若没有任何 `writePaths` 条目（同样规范化）满足 `f === wp || f.startsWith(wp + "/")` → 记入 `outOfScopeFiles`（排序）。
- `scopeOk = filesChanged.length > 0 && outOfScopeFiles.length === 0`。
- 若 `run` 抛错：视为 `endMs` 记时、快照对比得出已写文件，`scopeOk = false`（执行失败不得集成半成品），内部捕获错误不中断整个流程，记 `integrationLog` 或不写 integrate。

### 3. 执行与并发/时间交叠测量
- `modeUsed === "serial"`：用 `for` 循环**逐个 await** 执行每个任务 → 实测 `maxConcurrentActive` 必为 1，`overlapMs` 计算结果必为 0，`overlapProven = false`。
- `modeUsed === "isolated"`：同时启动全部任务（因前面已保证 `tasks.length <= 2`，用 `Promise.all(tasks.map(runOne))` 并发执行）→ 两个真实任务都跑时 `maxConcurrentActive` 实测为 2。
- `overlapMs`：取所有任务 `[startMs, endMs]` 区间两两交集的最大值 `max(0, min(endA, endB) - max(startA, startB))`（少于 2 个任务或 serial 模式下恒为 0——注意 serial 模式任务首尾相接甚至 1ms 缝隙也应保证 `overlapMs === 0`，所以 serial 模式直接硬置 `overlapMs = 0`）。
- `overlapProven = (modeUsed === "isolated" && overlapMs > 0)`。

### 4. 唯一集成者串行集成（实现与集成阶段分离！）
- **等所有任务的 run 阶段全部完成后**（不要在某个任务 run 还在写时开始集成它），由**唯一集成者**按 `input.tasks` 原始顺序串行处理：
  - `integratorCount = input.tasks.length > 0 ? 1 : 0`。
  - 对每个任务：若 `scopeOk === false` → 不调用 `integrate`，`integrated = false`（越界补丁绝不进集成目录！）。
  - 若 `scopeOk === true`：构造 `patch`（建议为 JSON 字符串：`JSON.stringify(filesChanged.map(f => ({ path: f, sha256: sha256HexOfFileContent })))`）并计算 `patchSha256 = "sha256:" + sha256Hex(patch)`。调用 **await** `await input.integrate({ integrationDir: input.integrationDir, workDir: task.workDir, taskId: task.taskId, filesChanged: outcome.filesChanged, patch, patchSha256 })`（必须串行 await，绝不并发调用 `integrate`），把 `{ taskId, patchSha256, ok, detail, atMs: Date.now() }` 追加进 `integrationLog`。
  - 若 `integrate` 返回 `r.ok === true` → `outcome.integrated = true`；若返回 `ok:false` 或抛异常 → `integrated = false`，并向 `integrationLog` 记录 `ok:false` 后 `break` 停止后续任务集成（防止半链继续叠加）。

### 5. 返回与 ok 判定
- `tasks` 返回顺序与 `input.tasks` 顺序一致。
- `ok = input.tasks.every(t => outcomeMap.get(t.taskId)!.scopeOk && outcomeMap.get(t.taskId)!.integrated)`（空任务数组时 `every` 为 true → `ok: true`）。
