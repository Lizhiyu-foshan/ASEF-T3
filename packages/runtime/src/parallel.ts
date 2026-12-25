import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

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
  workDir: string;
  taskId: string;
  filesChanged: string[];
  patch: string;
  patchSha256: string;
}

export interface ParallelRunInput {
  mode?: "serial" | "isolated";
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
  integrationLog: Array<{
    taskId: string;
    patchSha256: string;
    ok: boolean;
    detail?: string;
    atMs: number;
  }>;
}

interface TaskExecution {
  task: ParallelTaskSpec;
  outcome: TaskRunOutcome;
  afterSnapshot: Map<string, string>;
}

function sha256Hex(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function normalizeWritePath(writePath: string): string {
  const slashed = writePath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  return path.posix.normalize(slashed).replace(/\/+$/g, "");
}

function isSkippedDirectory(name: string): boolean {
  return (
    name === ".git" ||
    name === "node_modules" ||
    name.startsWith(".tmp-") ||
    name.startsWith(".db-") ||
    name.startsWith(".cache-")
  );
}

function snapshotWorkDir(workDir: string): Map<string, string> {
  const snapshot = new Map<string, string>();

  function walk(directory: string, relativeDirectory: string): void {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolutePath = path.join(directory, entry.name);
      const stats = lstatSync(absolutePath);
      if (stats.isSymbolicLink()) {
        continue;
      }

      const relativePath = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name;
      if (stats.isDirectory()) {
        if (!isSkippedDirectory(entry.name)) {
          walk(absolutePath, relativePath);
        }
      } else if (stats.isFile()) {
        snapshot.set(relativePath, sha256Hex(readFileSync(absolutePath)));
      }
    }
  }

  walk(workDir, "");
  return snapshot;
}

function hasWriteScopeOverlap(tasks: ParallelTaskSpec[]): boolean {
  for (const [index, taskA] of tasks.entries()) {
    const pathsA = taskA.writePaths.map(normalizeWritePath);
    for (const taskB of tasks.slice(index + 1)) {
      const pathsB = taskB.writePaths.map(normalizeWritePath);
      for (const pathA of pathsA) {
        for (const pathB of pathsB) {
          if (
            pathA === pathB ||
            pathA.startsWith(`${pathB}/`) ||
            pathB.startsWith(`${pathA}/`)
          ) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

function hasIsolationConflict(tasks: ParallelTaskSpec[]): boolean {
  for (const [index, taskA] of tasks.entries()) {
    for (const taskB of tasks.slice(index + 1)) {
      if (
        Number.isInteger(taskA.isolation.port) &&
        taskA.isolation.port === taskB.isolation.port
      ) {
        return true;
      }
      if (
        path.resolve(taskA.isolation.tmpDir) === path.resolve(taskB.isolation.tmpDir) ||
        path.resolve(taskA.isolation.dbPath) === path.resolve(taskB.isolation.dbPath) ||
        path.resolve(taskA.isolation.cacheDir) === path.resolve(taskB.isolation.cacheDir)
      ) {
        return true;
      }
    }
  }
  return false;
}

function isolatedFallbackReason(input: ParallelRunInput): string | null {
  if (input.frozenSpecPackage !== true) {
    return "SPEC_NOT_FROZEN";
  }
  if (!/^sha256:[0-9a-f]{64}$/.test(input.specPackageHash)) {
    return "INVALID_SPEC_HASH";
  }
  if (
    typeof input.h1BaselineApprovalRef !== "string" ||
    input.h1BaselineApprovalRef.trim().length === 0
  ) {
    return "MISSING_H1_APPROVAL_REF";
  }

  const requestedCap = input.maxParallel ?? 2;
  const validRequestedCap =
    Number.isFinite(requestedCap) && requestedCap > 0 ? requestedCap : 1;
  const cap = Math.min(2, validRequestedCap);
  if (input.tasks.length > cap) {
    return "PARALLEL_LIMIT_EXCEEDED";
  }
  if (hasWriteScopeOverlap(input.tasks)) {
    return "WRITE_SCOPE_OVERLAP";
  }
  if (hasIsolationConflict(input.tasks)) {
    return "ISOLATION_CONFLICT";
  }
  return null;
}

export async function runParallelOrSerial(
  input: ParallelRunInput,
): Promise<ParallelRunResult> {
  const isolatedRequested = input.mode === "isolated";
  const fallbackReason = isolatedRequested ? isolatedFallbackReason(input) : null;
  const modeUsed: "serial" | "isolated" =
    isolatedRequested && fallbackReason === null ? "isolated" : "serial";
  const h1BaselineApprovalRef =
    modeUsed === "isolated" ? (input.h1BaselineApprovalRef ?? null) : null;

  let activeRunners = 0;
  let maxConcurrentActive = 0;

  async function runOne(task: ParallelTaskSpec): Promise<TaskExecution> {
    const beforeSnapshot = snapshotWorkDir(task.workDir);
    activeRunners += 1;
    maxConcurrentActive = Math.max(maxConcurrentActive, activeRunners);
    const startMs = Date.now();
    let runFailed = false;

    try {
      await task.run({ taskId: task.taskId, workDir: task.workDir });
    } catch {
      runFailed = true;
    } finally {
      activeRunners -= 1;
    }

    const endMs = Date.now();
    const afterSnapshot = snapshotWorkDir(task.workDir);
    const allPaths = new Set([...beforeSnapshot.keys(), ...afterSnapshot.keys()]);
    const filesChanged = [...allPaths]
      .filter((filePath) => beforeSnapshot.get(filePath) !== afterSnapshot.get(filePath))
      .sort();
    const writePaths = task.writePaths.map(normalizeWritePath);
    const outOfScopeFiles = filesChanged
      .filter(
        (filePath) =>
          !writePaths.some(
            (writePath) =>
              filePath === writePath || filePath.startsWith(`${writePath}/`),
          ),
      )
      .sort();
    const scopeOk =
      !runFailed && filesChanged.length > 0 && outOfScopeFiles.length === 0;

    return {
      task,
      afterSnapshot,
      outcome: {
        taskId: task.taskId,
        startMs,
        endMs,
        filesChanged,
        outOfScopeFiles,
        scopeOk,
        integrated: false,
        patchSha256: "",
      },
    };
  }

  const executions: TaskExecution[] = [];
  if (modeUsed === "isolated") {
    executions.push(...(await Promise.all(input.tasks.map(runOne))));
  } else {
    for (const task of input.tasks) {
      executions.push(await runOne(task));
    }
  }

  let overlapMs = 0;
  if (modeUsed === "isolated") {
    for (const [index, executionA] of executions.entries()) {
      for (const executionB of executions.slice(index + 1)) {
        const overlap = Math.max(
          0,
          Math.min(executionA.outcome.endMs, executionB.outcome.endMs) -
            Math.max(executionA.outcome.startMs, executionB.outcome.startMs),
        );
        overlapMs = Math.max(overlapMs, overlap);
      }
    }
  }

  const integrationLog: ParallelRunResult["integrationLog"] = [];
  for (const execution of executions) {
    const { outcome, task, afterSnapshot } = execution;
    if (!outcome.scopeOk) {
      continue;
    }

    const patch = JSON.stringify(
      outcome.filesChanged.map((filePath) => ({
        path: filePath,
        sha256: afterSnapshot.get(filePath) ?? null,
      })),
    );
    const patchSha256 = `sha256:${sha256Hex(patch)}`;
    outcome.patchSha256 = patchSha256;

    try {
      const integrationResult = await input.integrate({
        integrationDir: input.integrationDir,
        workDir: task.workDir,
        taskId: task.taskId,
        filesChanged: outcome.filesChanged,
        patch,
        patchSha256,
      });
      const integrationOk = integrationResult.ok === true;
      outcome.integrated = integrationOk;
      integrationLog.push({
        taskId: task.taskId,
        patchSha256,
        ok: integrationOk,
        ...(integrationResult.detail === undefined
          ? {}
          : { detail: integrationResult.detail }),
        atMs: Date.now(),
      });
      if (!integrationOk) {
        break;
      }
    } catch {
      outcome.integrated = false;
      integrationLog.push({
        taskId: task.taskId,
        patchSha256,
        ok: false,
        atMs: Date.now(),
      });
      break;
    }
  }

  const outcomeMap = new Map<string, TaskRunOutcome>();
  for (const execution of executions) {
    outcomeMap.set(execution.outcome.taskId, execution.outcome);
  }
  const ok = input.tasks.every((task) => {
    const outcome = outcomeMap.get(task.taskId);
    return outcome !== undefined && outcome.scopeOk && outcome.integrated;
  });

  return {
    ok,
    modeUsed,
    fallbackReason,
    h1BaselineApprovalRef,
    overlapMs,
    overlapProven: modeUsed === "isolated" && overlapMs > 0,
    maxConcurrentActive,
    integratorCount: input.tasks.length > 0 ? 1 : 0,
    tasks: executions.map((execution) => execution.outcome),
    integrationLog,
  };
}
