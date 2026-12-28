// R4 确定性程序步骤库（被 T3 工作流 step 调用；也可单测直调）：
// 只做确定性计算/校验/git/测试/导出动作，绝不自行推进业务状态机——控制流与分支全由 T3 工作流掌握（T3 唯一推进权）。
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { spawnSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import path, { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateAndCompilePlan, compilePlanToNodeTestSource } from "../packages/testgen/src/structured-compiler.ts";
import { sha256FileDigest, verifyAcEvidenceChain, bindProtectedDigestsFromFiles, assertProtectedDigestsMatchFiles } from "../packages/checkrunner/src/ac-evidence.ts";
import { checkWriteSetBoundary, checkSourceRepoContainment, isPathWithinPrefix } from "../packages/runtime/src/flow/result-guard.ts";
import { runChecksOnCandidate, verifyMutantsOnSuites, type SuiteCheckSpec, type ExecutedCheckResult } from "../packages/runtime/src/flow/suite-checks.ts";
import { createFrozenTestSuite } from "../packages/testgen/src/test-authorization.ts";
import { normalizePatchText } from "./lib/r4-workflow-ops.mts";

export const PROGRAM_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function pathToFileUrlHooks(hooksFile: string, controlPort: number): string {
  writeFileSync(hooksFile, `export async function restartServer() { const r = await fetch("http://127.0.0.1:${controlPort}/restart", { method: "POST" }); const j = await r.json(); if (!r.ok || !j.restarted) throw new Error("supervisor restart failed: " + JSON.stringify(j)); return true; }\n`, "utf8");
  return pathToFileURL(hooksFile).href;
}

function sha256Hex(s: string | Buffer): string {
  return createHash("sha256").update(s).digest("hex");
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v !== null && typeof v === "object") return "{" + Object.keys(v as Record<string, unknown>).sort().map((k) => JSON.stringify(k) + ":" + canonical((v as Record<string, unknown>)[k])).join(",") + "}";
  return JSON.stringify(v) ?? "null";
}
function canonicalSha(v: unknown): string { return "sha256:" + sha256Hex(canonical(v)); }

/**
 * 从 TAP v13 输出中提取所有 `not ok` 子测试的失败诊断（error/expected/actual），生成紧凑反馈文本。
 * 解决 `.slice(-1500)` 只截日志尾部（全是 ok 行与汇总计数）导致开发 Agent 看不到真实错误原因的问题。
 */
export function extractTapFailureSummary(logText: string, maxChars = 1800): {
  totalNotOk: number;
  failures: Array<{ title: string; error: string; expected: string; actual: string }>;
  text: string;
} {
  const lines = String(logText ?? "").split(/\r?\n/);
  interface Item { title: string; error: string; expected: string; actual: string }
  const items: Item[] = [];
  const unquote = (s: string) => {
    const t = s.trim();
    if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) return t.slice(1, -1);
    return t;
  };
  const readField = (block: string[], key: string): string => {
    for (let i = 0; i < block.length; i++) {
      const m = block[i]!.match(new RegExp(`^(\\s*)${key}:\\s*(.*)$`));
      if (!m) continue;
      const baseIndent = m[1]!.length;
      const val = m[2]!;
      if (/^[|>][-+]?$/.test(val.trim())) {
        const parts: string[] = [];
        for (let j = i + 1; j < block.length; j++) {
          const ln = block[j]!;
          if (ln.trim() === "") { parts.push(""); continue; }
          const ind = ln.length - ln.trimStart().length;
          if (ind <= baseIndent) break;
          parts.push(ln.slice(Math.min(ln.length, baseIndent + 2)));
        }
        return parts.join("\n").trim();
      }
      return unquote(val);
    }
    return "";
  };

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^(\s*)not ok\s+\d+\s*-\s*(.+)$/);
    if (!m) continue;
    const ind = m[1]!.length;
    const block: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const ln = lines[j]!;
      const topM = ln.match(/^(\s*)(ok|not ok)\s+\d+\s*-/) || ln.match(/^1\.\./);
      if (topM && topM[1] !== undefined && topM[1].length <= ind) break;
      block.push(ln);
    }
    items.push({
      title: unquote(m[2]!).slice(0, 240),
      error: readField(block, "error").slice(0, 420),
      expected: readField(block, "expected").slice(0, 180),
      actual: readField(block, "actual").slice(0, 180),
    });
  }

  if (items.length === 0) {
    const nonEmpty = lines.filter((l) => l.trim().length > 0);
    return { totalNotOk: 0, failures: [], text: nonEmpty.slice(-20).join("\n").slice(-maxChars) };
  }

  const shown = items.slice(0, 12);
  const chunks: string[] = [];
  for (let k = 0; k < shown.length; k++) {
    const f = shown[k]!;
    const parts = [`${k + 1}) FAIL: ${f.title}`];
    if (f.error) parts.push(`   error: ${f.error.replace(/\s*\n\s*/g, " | ")}`);
    if (f.expected || f.actual) parts.push(`   expected: ${f.expected.replace(/\s*\n\s*/g, " | ")}  ||  actual: ${f.actual.replace(/\s*\n\s*/g, " | ")}`);
    chunks.push(parts.join("\n"));
  }
  let text = chunks.join("\n");
  if (items.length > shown.length) text += `\n...(另有 ${items.length - shown.length} 个失败未展开，完整日志见 logFile)`;
  if (text.length > maxChars) {
    text = text.slice(0, Math.max(0, maxChars - 24)).trimEnd() + "\n...(已按长度截断，完整日志见 logFile)";
    text = text.slice(0, maxChars);
  }
  return { totalNotOk: items.length, failures: shown, text };
}

function gitRaw(args: string[], cwd?: string): string {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", timeout: 60000, maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed (${r.status}): ${r.stderr || r.stdout}`);
  return r.stdout || "";
}

function git(args: string[], cwd?: string): string {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", timeout: 60000, maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed (${r.status}): ${r.stderr || r.stdout}`);
  return (r.stdout || "").trim();
}

function killTree(pid?: number): void {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* ignore */ } }
  }
}

export function repoSnapshot(dir: string): { head: string; porcelain: string } {
  return { head: git(["rev-parse", "HEAD"], dir), porcelain: git(["status", "--porcelain", "--untracked-files=all"], dir) };
}

export interface SpecTaskItem {
  taskId: string;
  title: string;
  writePaths: string[];
  brief: string;
  dependsOn?: string[];
  role?: string;
}

export interface InspectedSpec {
  ok: boolean;
  code: string;
  errors: string[];
  packageHash?: string;
  goal?: string;
  summaryMdPath?: string;
  acceptance?: Array<Record<string, unknown>>;
  apiRoutes?: string[];
  apiContract?: unknown;
  tasks?: SpecTaskItem[];
  nonGoals?: string[];
  acCount?: number;
}

/** 读取模型产出的 Spec-Package（spec.json + acceptance.json + plan.json）并做程序级硬校验、写人类可读 spec-review.md。 */
export function inspectSpecPackage(specDir: string): InspectedSpec {
  const errors: string[] = [];
  for (const f of ["spec.json", "acceptance.json", "plan.json"]) {
    if (!existsSync(join(specDir, f))) errors.push(`MISSING_FILE: ${f} not in ${specDir}`);
  }
  if (errors.length) return { ok: false, code: "SPEC_FILES_MISSING", errors };

  let spec: Record<string, unknown>, acc: Array<Record<string, unknown>>, plan: Record<string, unknown>;
  try {
    spec = JSON.parse(readFileSync(join(specDir, "spec.json"), "utf8"));
    const aRaw = JSON.parse(readFileSync(join(specDir, "acceptance.json"), "utf8"));
    acc = Array.isArray(aRaw) ? aRaw : (aRaw.acceptance_criteria ?? aRaw.acs ?? []);
    plan = JSON.parse(readFileSync(join(specDir, "plan.json"), "utf8"));
  } catch (e) { return { ok: false, code: "SPEC_JSON_INVALID", errors: [String(e)] }; }

  if (!Array.isArray(acc) || acc.length === 0) errors.push("ACCEPTANCE_EMPTY: acceptance.json must be a non-empty array");
  for (const a of acc ?? []) {
    if (!a || typeof (a.id ?? a.ac_id) !== "string" || typeof a.then !== "string" || a.then.trim() === "") {
      errors.push("AC_SHAPE_INVALID: each AC needs id and non-blank then");
    }
  }
  const rawTasks = Array.isArray(plan?.tasks) ? plan.tasks : [];
  if (rawTasks.length === 0) errors.push("PLAN_TASKS_EMPTY: plan.json needs non-empty tasks[] with writePaths");

  const tasks: SpecTaskItem[] = rawTasks.map((t: Record<string, unknown>, i: number) => ({
    taskId: String(t.taskId ?? t.task_id ?? `task-${i + 1}`),
    title: String(t.title ?? t.name ?? `task-${i + 1}`),
    writePaths: Array.isArray(t.writePaths) ? (t.writePaths as unknown[]).map(String) : (Array.isArray(t.write_paths) ? (t.write_paths as unknown[]).map(String) : []),
    brief: String(t.brief ?? t.objective ?? t.description ?? ""),
    dependsOn: Array.isArray(t.dependsOn) ? (t.dependsOn as unknown[]).map(String) : [],
    ...(t.role ? { role: String(t.role) } : {}),
  }));
  for (const t of tasks) {
    if (t.writePaths.length === 0) errors.push(`TASK_WRITE_PATHS_EMPTY: ${t.taskId} has no writePaths`);
    for (const wp of t.writePaths) {
      if (wp.includes("..") || path.isAbsolute(wp)) errors.push(`TASK_WRITE_PATH_UNSAFE: ${t.taskId} writePath ${wp}`);
    }
    if (!t.brief.trim()) errors.push(`TASK_BRIEF_EMPTY: ${t.taskId} missing brief/objective`);
  }

  const normAc: Array<Record<string, any>> = (acc ?? []).map((a) => ({ ...(a as Record<string, any>), id: String(a.id ?? a.ac_id) }));
  const pkgFiles = ["spec.json", "acceptance.json", "plan.json", "test-intents.json"].filter((f) => existsSync(join(specDir, f)));
  const pkgEntries = pkgFiles.map((f) => [f, sha256FileDigest(join(specDir, f))]);
  const packageHash = canonicalSha(pkgEntries);
  const goal = String(spec.objective ?? spec.goal ?? spec.title ?? "未命名目标");
  const apiRoutes: string[] = Array.isArray(spec.apiRoutes) ? (spec.apiRoutes as unknown[]).map(String) : (Array.isArray(spec.api_routes) ? (spec.api_routes as unknown[]).map(String) : []);
  const apiContract: unknown = spec.apiContract ?? spec.api_contract ?? null;
  const nonGoals = Array.isArray(spec.non_goals) ? (spec.non_goals as unknown[]).map(String) : (Array.isArray(spec.nonGoals) ? (spec.nonGoals as unknown[]).map(String) : []);

  if (errors.length) return { ok: false, code: "SPEC_SCHEMA_INVALID", errors, packageHash, goal };

  const summaryMdPath = join(specDir, "spec-review.md");
  const md = [
    `# Spec-Package 评审摘要（${goal}）`,
    "",
    `- 规格包摘要 \`packageHash\`：\`${packageHash}\`（机器文件 \`spec.json\`、\`acceptance.json\`、\`plan.json\` 供 Agent/工具使用）`,
    `- 非目标：${nonGoals.length ? nonGoals.join("；") : "见 spec.json"}`,
    "",
    "## 验收标准（AC）",
    ...normAc.map((a, i) => `${i + 1}. **${a.id}**：GIVEN ${a.given ?? "—"} / WHEN ${a.when ?? "—"} / THEN ${a.then}`),
    "",
    "## 声明的 API 路由",
    ...(apiRoutes.length ? apiRoutes.map((r) => `- \`${r}\``) : ["- （未声明 apiRoutes）"]),
    "",
    "## API 响应契约（测试与实现共同依据）",
    "```json",
    JSON.stringify(apiContract, null, 2) ?? "null",
    "```",
    "",
    "## 开发任务与写域",
    ...tasks.map((t) => `- **${t.taskId}**（${t.title}）：写域 \`${t.writePaths.join(", ")}\`；依赖 ${t.dependsOn?.length ? t.dependsOn.join(", ") : "无"}`),
    "",
    "## 跳转",
    "- [机器规格 spec.json](./spec.json)",
    "- [验收标准 acceptance.json](./acceptance.json)",
    "- [任务计划 plan.json](./plan.json)",
    "",
  ].join("\n");
  writeFileSync(summaryMdPath, md, "utf8");

  return { ok: true, code: "SPEC_OK", errors: [], packageHash, goal, summaryMdPath, acceptance: normAc, apiRoutes, apiContract, tasks, nonGoals, acCount: normAc.length };
}

/** 由测试角色结构化意图编译并落保护测试套件（放在实现者写域之外），计算真实套件摘要与 AC 绑定。 */
export function buildProtectedTestSuite(input: {
  specDir: string;
  outDir: string;
  testIntentsPath?: string;
  testDir?: string;
  apiRoutes?: string[];
  capabilities?: { supportedStepKinds: string[]; apiRoutes?: string[] };
}) {
  const candidates = [
    input.testIntentsPath ? String(input.testIntentsPath) : "",
    join(input.specDir, "test-intents.json"),
    input.testDir ? join(input.testDir, "test-intents.json") : "",
  ].filter(Boolean);
  const intentsPath = candidates.find((p) => existsSync(p)) ?? candidates[0]!;
  if (!existsSync(intentsPath)) return { ok: false, code: "TEST_INTENTS_MISSING", errors: [`test-intents.json missing (tried: ${candidates.join(", ")})`] };
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(intentsPath, "utf8")); } catch (e) { return { ok: false, code: "TEST_INTENTS_INVALID_JSON", errors: [String(e)] }; }
  const cases = Array.isArray(parsed) ? parsed : ((parsed as Record<string, unknown>).cases ?? []);
  const rawAcs = JSON.parse(readFileSync(join(input.specDir, "acceptance.json"), "utf8")) as Array<Record<string, unknown>>;
  const acs = rawAcs.map((a) => ({ id: String(a.id ?? a.ac_id) })) as Array<{ id: string }>;

  const supported = input.capabilities?.supportedStepKinds ?? ["http", "http_concurrent", "restart_process", "command"];
  const plan = validateAndCompilePlan({
    acs,
    cases: cases as never,
    capabilities: {
      supportedStepKinds: supported,
      ...(input.apiRoutes ?? input.capabilities?.apiRoutes ? { apiRoutes: input.apiRoutes ?? input.capabilities?.apiRoutes } : {}),
    },
  });

  mkdirSync(input.outDir, { recursive: true });
  writeFileSync(join(input.outDir, "plan-validation.json"), JSON.stringify(plan, null, 2), "utf8");

  if (plan.overallStatus !== "ALL_COMPILED") {
    return {
      ok: false, code: "TEST_SUITE_NOT_RUN_OR_UNCOVERED_AC",
      notRunCount: plan.notRunCount,
      uncoveredMandatoryAcIds: plan.uncoveredMandatoryAcIds,
      humanRubric: plan.cases.filter((c) => c.status === "NOT_RUN").map((c) => ({ caseId: c.caseId, acId: c.acId, issues: c.issues, rubric: c.humanRubric })),
      planPath: join(input.outDir, "plan-validation.json"),
    };
  }

  const code = compilePlanToNodeTestSource(plan);
  const suiteFile = join(input.outDir, "r5-protected-suite.test.mjs");
  writeFileSync(suiteFile, code, "utf8");
  const frozen = createFrozenTestSuite([{ path: "r5-protected-suite.test.mjs", content: code }]);
  // 生成测试 import 目标 src 的方式：编译套件为纯 HTTP/命令黑盒测试（BASE_URL 注入），可在任意候选副本旁运行！
  // 若需读被测目录文件（如 restart 或 start/stop 命令），cwd 设为候选目录即可，无需放进 test/ 子目录！
  const pkgFiles = [intentsPath, ...["spec.json", "acceptance.json", "plan.json"].map((f) => join(input.specDir, f))];
  // packageHash 在 inspectSpecPackage 内另行计算；此处仅引用，无需改写
  void pkgFiles;
  return {
    ok: true, code: "SUITE_COMPILED",
    suiteFilePath: suiteFile, protectedDigest: sha256FileDigest(suiteFile),
    testIntentsPathUsed: intentsPath,
    suiteBundleDigest: frozen.bundleDigest, caseCount: plan.cases.length, planValidationPath: join(input.outDir, "plan-validation.json"),
    suitePlan: plan.cases.map((c) => ({ caseId: c.caseId, acId: c.acId, title: c.title })),
  };
}

/** 冻结前由程序绑定真实保护测试摘要并生成 v2 合同 JSON（写新 frozen/ 目录，不覆盖模型草稿原件）。 */
export function bindAndFreezeContract(input: {
  specDir: string; suiteFilePath: string; baseSha: string; repositoryId?: string;
  deliveryCap?: string; budgetAttempts?: number;
}) {
  const insp = inspectSpecPackage(input.specDir);
  if (!insp.ok) return { ok: false, code: insp.code, errors: insp.errors };
  const bound: Array<Record<string, any>> = bindProtectedDigestsFromFiles(insp.acceptance!, { defaultFilePath: input.suiteFilePath }) as Array<Record<string, any>>;
  assertProtectedDigestsMatchFiles(bound as unknown as Parameters<typeof assertProtectedDigestsMatchFiles>[0], [input.suiteFilePath]);

  // 为每条 AC 绑定 checkId 与 test-name-pattern（编译测试名格式为 "<acId> <caseId> <title>"，按 ^<acId>\s 精确选中该 AC 的用例）
  const acsFinal: Array<Record<string, any>> = bound.map((a: Record<string, any>) => {
    const id = String(a.id);
    const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, (ch) => "\\" + ch);
    return { ...(a as Record<string, any>), checkIds: [`check-${id}`], testNamePattern: "^" + escRe(id) + "\\s" };
  });
  assertProtectedDigestsMatchFiles(acsFinal as unknown as Parameters<typeof assertProtectedDigestsMatchFiles>[0], [input.suiteFilePath]);

  const frozenDir = join(input.specDir, "frozen");
  mkdirSync(frozenDir, { recursive: true });
  const contractBody = {
    schema_version: "asef.task/v2",
    contract_id: `contract-${sha256Hex(input.specDir + JSON.stringify(acsFinal)).slice(0, 12)}`,
    objective: insp.goal,
    repository: { id: input.repositoryId ?? "local-project", base_ref: "main", base_sha: input.baseSha },
    acceptance_criteria: acsFinal.map((a) => ({ id: a.id, given: a.given, when: a.when, then: a.then, checks: a.checkIds, protectedDigest: a.protectedDigest })),
    tasks: insp.tasks,
    delivery: { target: input.deliveryCap ?? "EXPORT_ONLY", gateway_actions: ["export"] },
    budget: { attempts: input.budgetAttempts ?? 3 },
    protected_digest: sha256FileDigest(input.suiteFilePath),
    package_hash: insp.packageHash,
  };
  const contractHash = canonicalSha(contractBody);
  writeFileSync(join(frozenDir, "acceptance.json"), JSON.stringify(acsFinal, null, 2), "utf8");
  writeFileSync(join(frozenDir, "contract.json"), JSON.stringify({ ...contractBody, contract_hash: contractHash }, null, 2), "utf8");
  return { ok: true, code: "CONTRACT_FROZEN", contractId: contractBody.contract_id, contractHash, protectedDigest: sha256FileDigest(input.suiteFilePath), acceptancePath: join(frozenDir, "acceptance.json"), contractPath: join(frozenDir, "contract.json"), acceptance: acsFinal, packageHash: insp.packageHash };
}

/** 从源目录或 git bundle 克隆隔离副本（去 origin、core.autocrlf=false、固定 baseSha）。 */
export function cloneIsolated(baseSource: string, baseSha: string, destDir: string): string {
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(path.dirname(destDir), { recursive: true });
  git(["clone", "--quiet", "--no-checkout", baseSource, destDir]);
  git(["checkout", "--quiet", "--detach", baseSha], destDir);
  git(["remote", "remove", "origin"], destDir);
  const remotes = git(["remote", "-v"], destDir);
  if (remotes !== "") throw new Error("ISOLATED_ORIGIN_NOT_EMPTY: " + remotes);
  return git(["rev-parse", "HEAD"], destDir);
}

export function prepareIsolatedWorkspaces(input: { baseSource: string; baseSha: string; workRoot: string; tasks: Array<{ taskId: string; writePaths: string[] }>; integrationOnly?: boolean }) {
  const workspaces: Record<string, string> = {};
  for (const t of input.tasks ?? []) {
    if (t.taskId.includes("..") || t.taskId.includes("/")) throw new Error("UNSAFE_TASK_ID");
    const dir = join(input.workRoot, "tasks", t.taskId);
    cloneIsolated(input.baseSource, input.baseSha, dir);
    workspaces[t.taskId] = dir;
  }
  const integrationDir = join(input.workRoot, "integration");
  cloneIsolated(input.baseSource, input.baseSha, integrationDir);
  return { ok: true, workspaces, integrationDir, baseSha: input.baseSha, sourceSnapshotAfterClone: existsSync(input.baseSource) && !input.baseSource.endsWith(".bundle") && existsSync(join(input.baseSource, ".git")) ? repoSnapshot(input.baseSource) : null };
}

function changedFilesInRepo(dir: string): string[] {
  const raw = gitRaw(["status", "--porcelain", "--untracked-files=all"], dir);
  if (!raw.trim()) return [];
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue;
    let p = line.slice(3).trim();
    if (p.includes(" -> ")) p = p.split(" -> ")[1]!;
    p = p.replace(/^"|"$/g, "");
    if (p && p !== "node_modules" && !p.startsWith("node_modules/")) out.push(p.replace(/\\/g, "/"));
  }
  return [...new Set(out)];
}


// ── 模块级候选监督器与套件执行器（integrateAndVerify / verifyMutantsOnly 共用） ──
function allocPortPairModule(): [number, number] {
  const r = spawnSync(process.execPath, ["-e", "const net=require('net');const a=net.createServer(),b=net.createServer();a.listen(0,'127.0.0.1',()=>{b.listen(0,'127.0.0.1',()=>{const pa=a.address().port,pb=b.address().port;a.close(()=>b.close(()=>process.stdout.write(pa+','+pb)));});});"], { encoding: "utf8", timeout: 5000 });
  const parts = (r.stdout || "").trim().split(",");
  const pa = Number(parts[0]), pb = Number(parts[1]);
  if (!pa || !pb || pa === pb) throw new Error("failed to allocate distinct port pair: " + r.stdout);
  return [pa, pb];
}

interface SupHandleMod { proc: ChildProcess; controlPort: number; appPort: number; stop: () => Promise<void> }

async function startSupModule(cwdDir: string, tag: string, candidateServer: NonNullable<Parameters<typeof runSuiteInDirModule>[0]["candidateServer"]>, logsDir: string): Promise<SupHandleMod> {
  mkdirSync(logsDir, { recursive: true });
  let healthy = false;
  let proc: ChildProcess | null = null;
  let controlPort = 0, appPort = 0;
  let supOutFile = "", supErrFile = "";
  for (let attempt = 0; attempt < 3 && !healthy; attempt++) {
    [controlPort, appPort] = allocPortPairModule();
    const supCfg = {
      appCommand: candidateServer.appCommand, appArgs: candidateServer.appArgs,
      env: candidateServer.env ?? {}, ...(candidateServer.readyPath ? { readyPath: candidateServer.readyPath } : {}),
      cwd: cwdDir, port: appPort, controlPort, readyMarkerPath: join(logsDir, `sup-ready-${tag}-${Date.now()}.json`),
    };
    const cfgFile = join(logsDir, `sup-cfg-${tag}-${Date.now()}-${attempt}.json`);
    writeFileSync(cfgFile, JSON.stringify(supCfg, null, 2), "utf8");
    const supScript = join(PROGRAM_ROOT, "scripts/lib/candidate-supervisor.mjs");
    supOutFile = join(logsDir, `sup-out-${tag}-${Date.now()}-${attempt}.log`);
    supErrFile = join(logsDir, `sup-err-${tag}-${Date.now()}-${attempt}.log`);
    writeFileSync(supOutFile, "", "utf8");
    writeFileSync(supErrFile, "", "utf8");
    const { openSync } = await import("node:fs");
    const outFd = openSync(supOutFile, "a"), errFd = openSync(supErrFile, "a");
    proc = spawn(process.execPath, [supScript, cfgFile], { stdio: ["ignore", outFd, errFd], windowsHide: true });
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      if (proc.exitCode !== null) break;
      try {
        const r = await fetch(`http://127.0.0.1:${controlPort}/health`);
        if (r.ok) { healthy = true; break; }
      } catch { /* retry */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!healthy && proc.pid) killTree(proc.pid);
  }
  if (!healthy || !proc) {
    const errTail = existsSync(supErrFile) ? readFileSync(supErrFile, "utf8").slice(-800) : "";
    throw new Error(`candidate supervisor failed health check (app port ${appPort}): ${errTail}`);
  }
  const pRef = proc;
  const stop = async () => {
    try { await fetch(`http://127.0.0.1:${controlPort}/shutdown`, { method: "POST" }); } catch { /* ignore */ }
    const ts = Date.now();
    while (pRef.exitCode === null && Date.now() - ts < 8000) await new Promise((r) => setTimeout(r, 100));
    if (pRef.exitCode === null && pRef.pid) killTree(pRef.pid);
  };
  return { proc: pRef, controlPort, appPort, stop };
}

function makeHooksFile(hooksFile: string, controlPort: number): string {
  writeFileSync(hooksFile, `export async function restartServer() { const r = await fetch("http://127.0.0.1:${controlPort}/restart", { method: "POST" }); const j = await r.json(); if (!r.ok || !j.restarted) throw new Error("supervisor restart failed: " + JSON.stringify(j)); return true; }\n`, "utf8");
  return pathToFileURL(hooksFile).href;
}

interface SuiteRunParams {
  dirPath: string; tag: string; candidateSha: string; protectedSuiteFilePath: string; suiteRel: string;
  checks: Array<{ checkId: string; args: string[]; command?: string; env?: Record<string, string> }>;
  candidateServer?: { appCommand: string; appArgs: string[]; env?: Record<string, string>; readyPath?: string };
  logsDir: string; onlyAc?: Record<string, unknown>;
}

async function runSuiteInDirModule(p: SuiteRunParams) {
  const suiteInDir = join(p.dirPath, p.suiteRel);
  mkdirSync(path.dirname(suiteInDir), { recursive: true });
  copyFileSync(p.protectedSuiteFilePath, suiteInDir);
  const sup = p.candidateServer ? await startSupModule(p.dirPath, p.tag, p.candidateServer, p.logsDir) : null;
  const baseEnv: Record<string, string> = sup
    ? { BASE_URL: `http://127.0.0.1:${sup.appPort}`, ASEF_HOOKS_MODULE: makeHooksFile(join(p.logsDir, `hooks-${p.tag}-${Date.now()}.mjs`), sup.controlPort) }
    : {};
  const specs: SuiteCheckSpec[] = p.checks.map((c) => ({
    checkId: c.checkId, command: c.command ?? process.execPath,
    args: c.args.map((a) => (a === "__PROTECTED_SUITE__" ? suiteInDir : a)),
    suiteFilePath: suiteInDir,
    env: { ...baseEnv, ...(c.env ?? {}) },
    timeoutMs: 120000,
  }));
  try {
    if (p.onlyAc) {
      const acId = String(p.onlyAc.id);
      const pat = typeof p.onlyAc.testNamePattern === "string" && p.onlyAc.testNamePattern ? String(p.onlyAc.testNamePattern) : undefined;
      const args = pat
        ? ["--test", "--test-reporter=tap", `--test-name-pattern=${pat}`, suiteInDir]
        : ["--test", "--test-reporter=tap", suiteInDir];
      const r = runChecksOnCandidate([{ checkId: `check-${acId}`, command: process.execPath, args, suiteFilePath: suiteInDir, env: baseEnv, timeoutMs: 120000 }], p.dirPath, p.candidateSha, p.logsDir);
      const r0 = r.results[0]!;
      return { overall: r, perAc: [{ ...r0, acId, testId: `${acId}::pattern` }] };
    }
    const overall = runChecksOnCandidate(specs, p.dirPath, p.candidateSha, p.logsDir);
    return { overall, perAc: [] as Array<Record<string, unknown>> };
  } finally {
    if (sup) await sup.stop();
  }
}

function escapeRegExpStr(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, (ch) => "\\" + ch);
}

export async function verifyMutantsOnly(input: {
  candidateRepoDir: string; candidateSha: string; protectedSuiteFilePath: string;
  protectedSuiteTargetRel?: string;
  checks: Array<{ checkId: string; args: string[]; command?: string; env?: Record<string, string> }>;
  candidateServer?: { appCommand: string; appArgs: string[]; env?: Record<string, string>; readyPath?: string };
  mutants: Array<{ name: string; fileRelPath?: string; find?: string; replace?: string; patchText?: string; expectedAcIds?: string[] }>;
  validAcIds?: string[];
  minMutants?: number;
  requireTargetAcHit?: boolean;
  checkWorkRoot: string; logsDir: string;
}) {
  mkdirSync(input.checkWorkRoot, { recursive: true });
  const suiteRel = input.protectedSuiteTargetRel ?? "test/r5-protected-suite.test.mjs";
  const mutantOut: Array<Record<string, unknown>> = [];
  for (const m of input.mutants ?? []) {
    const mDir = join(input.checkWorkRoot, `mutant-${m.name.replace(/[^A-Za-z0-9_-]/g, "_")}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`);
    cloneIsolated(input.candidateRepoDir, input.candidateSha, mDir);
    let modOk = false, applyError = "";
    if (typeof m.patchText === "string" && m.patchText.trim()) {
      const pf = join(input.checkWorkRoot, `mutant-${m.name}-${Date.now()}.patch`);
      writeFileSync(pf, normalizePatchText(m.patchText), "utf8");
      try {
        git(["apply", "--recount", "--whitespace=nowarn", pf], mDir);
        const changed = changedFilesInRepo(mDir);
        const touchedProtected = changed.some((f) => f === suiteRel || f.startsWith("test/") || f.includes("protected-suite"));
        modOk = changed.length > 0 && !touchedProtected;
        if (!modOk) applyError = touchedProtected ? "mutant patch touched protected/test files" : "patch produced no effective change";
      } catch (e) {
        applyError = (e as Error).message.slice(0, 300);
      }
    } else if (m.fileRelPath && typeof m.find === "string") {
      const targetFile = join(mDir, m.fileRelPath);
      if (!m.fileRelPath.startsWith("test/") && existsSync(targetFile)) {
        const orig = readFileSync(targetFile, "utf8");
        if (m.find && orig.includes(m.find)) {
          writeFileSync(targetFile, orig.replace(m.find, m.replace ?? ""), "utf8");
          modOk = readFileSync(targetFile, "utf8") !== orig;
        }
      }
    }
    const mRunOut = await runSuiteInDirModule({
      dirPath: mDir, tag: "mut-" + m.name + "-" + Math.random().toString(36).slice(2, 5),
      candidateSha: input.candidateSha, protectedSuiteFilePath: input.protectedSuiteFilePath, suiteRel,
      checks: input.checks, ...(input.candidateServer ? { candidateServer: input.candidateServer } : {}), logsDir: input.logsDir,
    });
    const mRun = mRunOut.overall;
    const failedText = mRun.results.map((r) => r.logFile && existsSync(r.logFile) ? readFileSync(r.logFile, "utf8") : "").join("\n");
    const notOkLines = [...failedText.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((x) => x[1]!);
    const targetAcHits = (m.expectedAcIds ?? []).filter((id) => notOkLines.some((l) => l.trim().includes(String(id))));
    // 程序从真实失败测试名解析实际打中的 AC（测试名格式 "<acId> <caseId> <title>"），不受模型自报 expectedAcIds 标签幻觉影响
    const actualFailedAcIds = (input.validAcIds && input.validAcIds.length > 0)
      ? input.validAcIds.filter((id) => {
        const re = new RegExp("^" + escapeRegExpStr(String(id)) + "(\\s|$)");
        return notOkLines.some((l) => re.test(l.trim()));
      })
      : [...new Set(notOkLines.map((l) => /^(AC-[A-Za-z0-9_-]+)(?=\s|$)/.exec(l.trim())?.[1]).filter(Boolean))] as string[];
    const suiteFailedWithTests = mRun.results.some((r) => r.exitCode !== 0 && r.executedCount > 0 && (r.failCount > 0 || r.status === "FAIL"));
    const hitOk = input.requireTargetAcHit
      ? actualFailedAcIds.length > 0
      : ((m.expectedAcIds ?? []).length === 0 ? true : (targetAcHits.length > 0 || actualFailedAcIds.length > 0));
    mutantOut.push({
      name: m.name, modOk, applyError, exitNonZero: mRun.results.some((r) => r.exitCode !== 0),
      caught: modOk && suiteFailedWithTests && hitOk,
      modelExpectedAcIds: m.expectedAcIds ?? [],
      expectedAcIdsHit: targetAcHits,
      actualFailedAcIds,
      modelExpectedMatched: (m.expectedAcIds ?? []).some((x) => actualFailedAcIds.includes(String(x))),
      failedTestTitles: notOkLines.slice(0, 10),
    });
    try { rmSync(mDir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* ignore */ }
  }
  const proposedCount = mutantOut.length;
  const minM = input.minMutants !== undefined && input.minMutants !== null ? Number(input.minMutants) : proposedCount;
  const caughtCount = mutantOut.filter((m) => m.caught === true).length;
  const allCaught = proposedCount > 0 && caughtCount === proposedCount;
  // 达标判据：真实抓红数达到 minM（未指定 minMutants 时默认等于 proposedCount 即要求全部抓到）；多余未应用候选补丁如实记录但不连坐已达标的抓红证据
  const meetsRequirement = caughtCount >= minM;
  return {
    ok: meetsRequirement,
    code: meetsRequirement ? "MUTANT_REQUIREMENT_MET" : "MUTANTS_NOT_ENOUGH_CAUGHT",
    candidateSha: input.candidateSha, mutants: mutantOut,
    mutantsAllCaught: allCaught, meetsRequirement,
    caughtCount, proposedCount, minMutants: minM,
  };
}

/** 单点集成 + 写域边界核验 + 真实候选检查 + AC 逐条证据链 + 针对性变异抓红。 */
export async function integrateAndVerify(input: {
  baseSource: string;
  baseSha: string;
  integrationDir: string;
  checkWorkRoot: string;
  workspaces: Record<string, string>;
  tasks: Array<{ taskId: string; writePaths: string[] }>;
  protectedSuiteFilePath: string;
  protectedSuiteTargetRel?: string; // 复制到 checkDir 中的相对路径（默认 test/r5-protected-suite.test.mjs）
  checks: Array<{ checkId: string; args: string[]; command?: string; env?: Record<string, string> }>; // 默认 node 执行；__PROTECTED_SUITE__ 占位替换为保护套件绝对路径
  candidateServer?: { appCommand: string; appArgs: string[]; env?: Record<string, string>; readyPath?: string };
  frozenAcceptance: Array<Record<string, unknown>>;
  mutants?: Array<{ name: string; fileRelPath?: string; find?: string; replace?: string; patchText?: string; expectedAcIds?: string[] }>;
  minMutants?: number;
  logsDir: string;
}) {
  const errors: string[] = [];
  // 1. 收集各任务补丁并做写域边界/保护测试/空补丁检查
  const taskPatches: Array<{ taskId: string; patch: string; files: string[]; scopeOk: boolean }> = [];
  for (const t of input.tasks) {
    const wd = input.workspaces[t.taskId];
    if (!wd || !existsSync(wd)) { errors.push(`WORKSPACE_MISSING: ${t.taskId}`); continue; }
    const files = changedFilesInRepo(wd);
    const b = checkWriteSetBoundary({ changedFiles: files, writeAllowedPrefixes: t.writePaths, protectedPaths: ["test"] });
    if (!b.ok) errors.push(`IMPLEMENTER_SCOPE_VIOLATION(${t.taskId}): ${JSON.stringify(b)}`);
    if (files.length === 0) errors.push(`EMPTY_IMPLEMENTER_PATCH: ${t.taskId}`);
    const dirPaths = t.writePaths.map((wp) => wp.replace(/\/+$/, ""));
    try { git(["add", "-N", "--", ...dirPaths], wd); } catch { /* ignore intent-to-add errors on clean paths */ }
    const fullPatchForNew = gitRaw(["diff", input.baseSha], wd);
    taskPatches.push({ taskId: t.taskId, patch: fullPatchForNew, files, scopeOk: b.ok });
  }

  // 2. 单点集成者依次应用补丁（唯一 integrator；每轮先把集成工作区干净重置到 baseSha，保证多轮修复可重入）
  let prevCandidate: string | null = null;
  try { prevCandidate = git(["rev-parse", "--verify", "refs/asef/last-candidate"], input.integrationDir); } catch { prevCandidate = null; }
  if (errors.length === 0) {
    git(["reset", "--hard", "--quiet", input.baseSha], input.integrationDir);
    git(["checkout", "--quiet", "--detach", input.baseSha], input.integrationDir);
    git(["clean", "-fd"], input.integrationDir);
    for (const tp of taskPatches) {
      if (!tp.patch.trim()) { errors.push(`EMPTY_DIFF_FOR_TASK: ${tp.taskId}`); continue; }
      const pf = join(input.checkWorkRoot, `patch-${tp.taskId}-${Date.now()}.patch`);
      mkdirSync(input.checkWorkRoot, { recursive: true });
      writeFileSync(pf, tp.patch, "utf8");
      try { git(["apply", "--whitespace=nowarn", pf], input.integrationDir); }
      catch (e) { errors.push(`INTEGRATE_APPLY_FAILED(${tp.taskId}): ${(e as Error).message.slice(0, 200)}`); }
    }
  }

  if (errors.length > 0) {
    return { ok: false, code: "INTEGRATION_OR_SCOPE_REJECTED", errors, candidateSha: null, checksAllPass: false, acChain: null, mutants: [] };
  }

  // 3. 提交候选实现得到真实 candidateSha（不含保护测试文件；tree 与上次候选一致时复用原 candidateSha，保证重入幂等）
  git(["add", "-A"], input.integrationDir);
  const newTree = git(["write-tree"], input.integrationDir);
  let candidateSha = "";
  if (prevCandidate && git(["rev-parse", `${prevCandidate}^{tree}`], input.integrationDir) === newTree) {
    candidateSha = prevCandidate;
  } else {
    git(["-c", "user.name=ASEF-Integrator", "-c", "user.email=asef@local", "commit", "--quiet", "-m", "ASEF R4 single-integrator candidate"], input.integrationDir);
    candidateSha = git(["rev-parse", "HEAD"], input.integrationDir);
    git(["update-ref", "refs/asef/last-candidate", candidateSha], input.integrationDir);
  }
  // 复用旧 candidateSha（tree 相同跳过新建 commit）时也必须把 HEAD 与 index 同步到 candidateSha，保持集成仓干净且 HEAD 与候选一致
  git(["reset", "--hard", "--quiet", candidateSha], input.integrationDir);
  const integHeadClean = git(["status", "--porcelain"], input.integrationDir) === "" && git(["rev-parse", "HEAD"], input.integrationDir) === candidateSha;

  // 4. 候选干净解包检查目录（origin 移除）
  const checkDir = join(input.checkWorkRoot, `candidate-check-${candidateSha.slice(0, 10)}`);
  cloneIsolated(input.integrationDir, candidateSha, checkDir);
  // 复制保护测试到 checkDir（不进 candidate 提交）
  const suiteRel = input.protectedSuiteTargetRel ?? "test/r5-protected-suite.test.mjs";
  const suiteInCheck = join(checkDir, suiteRel);
  mkdirSync(path.dirname(suiteInCheck), { recursive: true });
  copyFileSync(input.protectedSuiteFilePath, suiteInCheck);
  if (sha256FileDigest(suiteInCheck) !== sha256FileDigest(input.protectedSuiteFilePath)) {
    return { ok: false, code: "SUITE_COPY_DIGEST_MISMATCH", errors: ["copied protected test digest mismatch"], candidateSha, checksAllPass: false, acChain: null, mutants: [] };
  }

  // 5. 候选 HTTP 服务监督器生命周期管理（起独立 supervisor OS 进程，避免 spawnSync 死锁）
  const runSuiteForDir = async (dirPath: string, tag: string, onlyAc?: Record<string, unknown>) => runSuiteInDirModule({
    dirPath, tag, candidateSha, protectedSuiteFilePath: input.protectedSuiteFilePath, suiteRel,
    checks: input.checks, ...(input.candidateServer ? { candidateServer: input.candidateServer } : {}), logsDir: input.logsDir,
    ...(onlyAc ? { onlyAc } : {}),
  });

  // 主候选整体套件检查（独立干净实例）
  const mainRun = await runSuiteForDir(checkDir, "candidate");
  const overall = mainRun.overall;
  // 每条 AC 在独立全新克隆 + 独立候选服务实例中单独实测，避免跨 AC / 与整体套件之间的数据状态污染
  const perAcResults: Array<Record<string, unknown>> = [];
  const perAcLogTails: Array<Record<string, unknown>> = [];
  for (const ac of input.frozenAcceptance) {
    const acId = String(ac.id);
    const acDir = join(input.checkWorkRoot, `candidate-ac-${acId.replace(/[^A-Za-z0-9_-]/g, "_")}-${candidateSha.slice(0, 8)}`);
    cloneIsolated(input.integrationDir, candidateSha, acDir);
    const acRun = await runSuiteForDir(acDir, `ac-${acId}`, ac);
    perAcResults.push(...acRun.perAc);
    for (const rr of acRun.overall.results) {
      if (rr.status !== "PASS" && rr.logFile && existsSync(rr.logFile)) {
        perAcLogTails.push({ acId, tail: extractTapFailureSummary(readFileSync(rr.logFile, "utf8"), 1100).text, logFile: rr.logFile });
      }
    }
    try { rmSync(acDir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* ignore */ }
  }

  const acChain = verifyAcEvidenceChain({
    candidateSha,
    acceptance: input.frozenAcceptance.map((a) => ({ id: String(a.id), protectedDigest: a.protectedDigest, command: String(a.command ?? "npm test"), mandatory: a.mandatory !== false, checkIds: Array.isArray(a.checkIds) ? (a.checkIds as string[]) : undefined })),
    protectedFilePaths: [suiteInCheck],
    results: perAcResults as never,
  });

  const minMutants = input.minMutants ?? 0;
  const mutRes = await verifyMutantsOnly({
    candidateRepoDir: input.integrationDir, candidateSha,
    protectedSuiteFilePath: input.protectedSuiteFilePath, protectedSuiteTargetRel: suiteRel,
    checks: input.checks, ...(input.candidateServer ? { candidateServer: input.candidateServer } : {}),
    mutants: input.mutants ?? [], validAcIds: input.frozenAcceptance.map((a) => String(a.id)),
    ...(input.minMutants !== undefined && input.minMutants !== null ? { minMutants } : {}),
    checkWorkRoot: input.checkWorkRoot, logsDir: input.logsDir,
  });
  const mutantOut = mutRes.mutants;
  const mutantsAllCaught = mutRes.ok;
  const ok = integHeadClean && overall.allPassed && acChain.ok && mutantsAllCaught && taskPatches.every((p) => p.scopeOk);
  return {
    ok,
    code: ok ? "CANDIDATE_VERIFIED" : "CANDIDATE_VERIFICATION_FAILED",
    candidateSha,
    integHeadClean,
    boundaryOk: taskPatches.every((p) => p.scopeOk),
    taskPatches: taskPatches.map((p) => ({ taskId: p.taskId, files: p.files, scopeOk: p.scopeOk })),
    checksAllPass: overall.allPassed,
    checkResults: overall.results.map((r) => ({ checkId: r.checkId, exitCode: r.exitCode, passCount: r.passCount, failCount: r.failCount, executedCount: r.executedCount, logFile: r.logFile })),
    acChain: { ok: acChain.ok, traceabilityPercent: acChain.traceabilityPercent, rows: acChain.rows, errors: acChain.errors },
    mutants: mutantOut,
    mutantsAllCaught,
    errors,
    logTails: [
      ...overall.results.filter((r) => r.status !== "PASS" && r.logFile).map((r) => ({ checkId: r.checkId, tail: extractTapFailureSummary(readFileSync(r.logFile!, "utf8"), 2400).text, logFile: r.logFile })),
      ...perAcLogTails,
    ],
  };
}

/** EXPORT_ONLY 本地导出（写 git bundle + patch + manifest；同 candidateSha 重入保留原 manifest 与 exported_at）。 */
export function exportLocalArtifact(input: { candidateRepoDir: string; candidateSha: string; baseSha: string; exportDir: string; contractId: string; taskId: string }) {
  mkdirSync(input.exportDir, { recursive: true });
  const manifestPath = join(input.exportDir, `${input.taskId}.delivery-manifest.json`);
  if (existsSync(manifestPath)) {
    const m = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (m.candidateSha === input.candidateSha && existsSync(m.bundlePath) && existsSync(m.patchPath)
      && sha256FileDigest(m.bundlePath) === m.bundleSha256 && sha256FileDigest(m.patchPath) === m.patchSha256) {
      return { ...m, reused: true };
    }
  }
  const bundlePath = join(input.exportDir, `${input.taskId}-${input.candidateSha.slice(0, 10)}.bundle`);
  const patchPath = join(input.exportDir, `${input.taskId}-${input.candidateSha.slice(0, 10)}.patch`);
  git(["branch", "-f", "asef-delivery", input.candidateSha], input.candidateRepoDir);
  git(["bundle", "create", bundlePath, "asef-delivery"], input.candidateRepoDir);
  writeFileSync(patchPath, git(["diff", `${input.baseSha}..${input.candidateSha}`], input.candidateRepoDir) + "\n", "utf8");
  const manifest = {
    contractId: input.contractId, taskId: input.taskId, candidateSha: input.candidateSha, baseSha: input.baseSha,
    target: "EXPORT_ONLY", bundlePath, patchPath,
    bundleSha256: sha256FileDigest(bundlePath), patchSha256: sha256FileDigest(patchPath),
    exportedAtUtc: new Date().toISOString(), remoteWrites: 0, reused: false,
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  return manifest;
}

/** 在未改基线克隆上运行保护测试套件，证明测试对未实现基线非空判红（非空判真/通用布尔防线）。 */
export async function checkBaselineRed(input: {
  baseSource: string; baseSha: string; protectedSuiteFilePath: string;
  checks: Array<{ checkId: string; args: string[]; command?: string; env?: Record<string, string> }>;
  candidateServer?: { appCommand: string; appArgs: string[]; env?: Record<string, string>; readyPath?: string };
  workDir: string; logsDir: string;
}) {
  mkdirSync(input.logsDir, { recursive: true });
  cloneIsolated(input.baseSource, input.baseSha, input.workDir);
  const suiteRel = "test/r5-protected-suite.test.mjs";
  const suiteInDir = join(input.workDir, suiteRel);
  mkdirSync(path.dirname(suiteInDir), { recursive: true });
  copyFileSync(input.protectedSuiteFilePath, suiteInDir);

  let childSup: import("node:child_process").ChildProcess | null = null;
  let controlPort = 0;
  try {
    let baseEnv: Record<string, string> = {};
    if (input.candidateServer) {
      const pair = spawnSync(process.execPath, ["-e", "const net=require('net');const a=net.createServer(),b=net.createServer();a.listen(0,'127.0.0.1',()=>{b.listen(0,'127.0.0.1',()=>{const pa=a.address().port,pb=b.address().port;a.close(()=>b.close(()=>process.stdout.write(pa+','+pb)));});});"], { encoding: "utf8", timeout: 5000 });
      const [cp, ap] = (pair.stdout || "").trim().split(",").map(Number);
      controlPort = cp!;
      const cfgFile = join(input.logsDir, `baseline-sup-cfg-${Date.now()}.json`);
      const outFile = join(input.logsDir, `baseline-sup-out-${Date.now()}.log`);
      const errFile = join(input.logsDir, `baseline-sup-err-${Date.now()}.log`);
      writeFileSync(cfgFile, JSON.stringify({
        appCommand: input.candidateServer.appCommand, appArgs: input.candidateServer.appArgs,
        env: input.candidateServer.env ?? {}, ...(input.candidateServer.readyPath ? { readyPath: input.candidateServer.readyPath } : {}),
        cwd: input.workDir, port: ap, controlPort: cp, readyMarkerPath: join(input.logsDir, `baseline-sup-ready-${Date.now()}.json`),
      }), "utf8");
      const { openSync } = await import("node:fs");
      const fd1 = openSync(outFile, "a"), fd2 = openSync(errFile, "a");
      childSup = spawn(process.execPath, [join(PROGRAM_ROOT, "scripts/lib/candidate-supervisor.mjs"), cfgFile], { stdio: ["ignore", fd1, fd2], windowsHide: true });
      const hooksFile = join(input.logsDir, `baseline-hooks-${Date.now()}.mjs`);
      writeFileSync(hooksFile, `export async function restartServer() { const r = await fetch("http://127.0.0.1:${controlPort}/restart", { method: "POST" }); const j = await r.json(); if (!r.ok || !j.restarted) throw new Error("supervisor restart failed"); return true; }\n`, "utf8");
      let up = false;
      for (let i = 0; i < 60; i++) {
        try { const r = await fetch(`http://127.0.0.1:${controlPort}/health`); if (r.ok) { up = true; break; } } catch { /* retry */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!up) throw new Error("baseline supervisor failed to start: " + (existsSync(errFile) ? readFileSync(errFile, "utf8").slice(-400) : ""));
      baseEnv = { BASE_URL: `http://127.0.0.1:${ap}`, ASEF_HOOKS_MODULE: pathToFileURL(hooksFile).href };
    }
    const specs: SuiteCheckSpec[] = input.checks.map((c) => ({
      checkId: c.checkId, command: c.command ?? process.execPath,
      args: c.args.map((a) => (a === "__PROTECTED_SUITE__" ? suiteInDir : a)),
      suiteFilePath: suiteInDir, env: { ...baseEnv, ...(c.env ?? {}) }, timeoutMs: 120000,
    }));
    const res = runChecksOnCandidate(specs, input.workDir, input.baseSha, input.logsDir);
    const first = res.results[0];
    const tail = first?.logFile && existsSync(first.logFile) ? readFileSync(first.logFile, "utf8").slice(-1000) : "";
    return {
      ok: true, baselineRan: true, baselineAllPass: res.allPassed,
      baselineFailedAsExpected: !res.allPassed && res.results.some((r) => r.failCount > 0 || r.exitCode !== 0),
      results: res.results.map((r) => ({ checkId: r.checkId, exitCode: r.exitCode, passCount: r.passCount, failCount: r.failCount, executedCount: r.executedCount, logFile: r.logFile })),
      logTail: tail,
    };
  } finally {
    if (childSup) {
      try { await fetch(`http://127.0.0.1:${controlPort}/shutdown`, { method: "POST" }); } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 1200));
      if (childSup.exitCode === null && childSup.pid) killTree(childSup.pid);
    }
    try { rmSync(input.workDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ignore */ }
  }
}

// ── CLI 包装（供 T3 工作流 step 隔离调用）：node --import tsx scripts/r4-pipeline-program.mts --cmd <name> --input <file> --output <file>
export async function dispatchProgram(cmd: string, input: Record<string, any>): Promise<Record<string, any>> {
  const ops = await import("./lib/r4-workflow-ops.mts");
  switch (cmd) {
    case "inspectSpecPackage": return inspectSpecPackage(String(input.specDir)) as unknown as Record<string, any>;
    case "buildProtectedTestSuite": return buildProtectedTestSuite(input as never) as unknown as Record<string, any>;
    case "bindAndFreezeContract": return bindAndFreezeContract(input as never) as unknown as Record<string, any>;
    case "prepareIsolatedWorkspaces": return prepareIsolatedWorkspaces(input as never) as unknown as Record<string, any>;
    case "integrateAndVerify": return (await integrateAndVerify(input as never)) as unknown as Record<string, any>;
    case "checkBaselineRed": return (await checkBaselineRed(input as never)) as unknown as Record<string, any>;
    case "verifyMutantsOnly": return (await verifyMutantsOnly(input as never)) as unknown as Record<string, any>;
    case "exportLocalArtifact": return exportLocalArtifact(input as never) as unknown as Record<string, any>;
    case "snapshotRepo": return ops.snapshotSourceRef(String(input.dir)) as unknown as Record<string, any>;
    case "checkSourceContainment": return checkSourceRepoContainment(input.before, input.after) as unknown as Record<string, any>;
    case "collectTaskEvidence": return { ok: true, items: ops.collectTaskEvidenceTexts(String(input.inboxDbPath), String(input.taskId), input.excludeOutboxId ? String(input.excludeOutboxId) : undefined) };
    case "readBaselineCodeExcerpt": return ops.readBaselineCodeExcerpt(input as never) as unknown as Record<string, any>;
    case "filterClarifyForUser": return { ok: true, ...ops.filterClarifyQuestionsForUser(input.questions) };
    case "extractRequirementText": return { ok: true, text: ops.extractRequirementTextFromEnvelope(input.envelope) };
    case "checkRevisionState": return ops.checkRevisionStateOp(input as never) as unknown as Record<string, any>;
    case "publishSpecForReview": return ops.publishSpecForReviewOp(input as never) as unknown as Record<string, any>;
    case "updateBusinessState": return ops.updateBusinessStateOp(input as never) as unknown as Record<string, any>;
    case "grantPermit": return ops.grantPermitOp(input) as Record<string, any>;
    case "revokePermits": return ops.revokePermitsOp(input) as Record<string, any>;
    case "checkCandidatePermit": return ops.checkCandidatePermitOp(input) as Record<string, any>;
    case "recordActionWithReceipt": return ops.recordActionWithReceiptOp(input as never) as unknown as Record<string, any>;
    case "recordHumanDecision": return ops.recordHumanDecisionOp(input as never) as unknown as Record<string, any>;
    case "auditJournal": return ops.auditJournalOp(input as never) as unknown as Record<string, any>;
    case "resolveRoutes": return ops.resolveRoutesOp(input as never) as unknown as Record<string, any>;
    case "resolveParallelPlan": return ops.resolveParallelPlanOp(input as never) as unknown as Record<string, any>;
    case "echoTaskPlan": {
      const routes = input.routes ?? null;
      return { ok: true, routes } as Record<string, any>;
    }
    default:
      return { ok: false, code: "UNKNOWN_PROGRAM_CMD", cmd };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const cmd = String(get("--cmd") ?? "");
  const inFile = get("--input"), outFile = get("--output");
  const input = inFile && existsSync(inFile) ? JSON.parse(readFileSync(inFile, "utf8")) : {};
  Promise.resolve(dispatchProgram(cmd, input)).then((res) => {
    if (outFile) { mkdirSync(path.dirname(outFile), { recursive: true }); writeFileSync(outFile, JSON.stringify(res, null, 2), "utf8"); }
    process.stdout.write(JSON.stringify(res));
    process.exit(res.ok === false && cmd !== "echoTaskPlan" ? 0 : 0); // 结果通过 JSON ok 字段表达，由 T3 step 明确判读（非零仅表示程序自身崩溃）
  }).catch((e) => { process.stderr.write(String(e?.stack ?? e)); process.exit(1); });
}
