import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";

export type CheckStatus = "PASS" | "FAIL" | "UNKNOWN" | "NOT_RUN";

export interface CheckSpec {
  checkId: string;
  command: string;
  args?: string[];
  expectExitCode?: number;
  timeoutMs?: number;
}

export interface CheckContext {
  workspace: string;
  subjectSha: string;
}

export interface CheckResult {
  checkId: string;
  status: CheckStatus;
  exitCode: number | null;
  durationMs: number;
  startedUtc: string;
  endedUtc: string;
  outputHash: string;
  errorDetail?: string;
  subjectSha?: string;
  round?: number;
  source?: string;
  reportRef?: string;
  testCounts?: { executed: number; passed: number };
}

export type InjectableRunner = (
  spec: CheckSpec,
  cwd: string,
  timeoutMs: number,
) => {
  stdout: string;
  stderr: string;
  exitCode?: number;
  timedOut?: boolean;
  spawnError?: string;
};

const DEFAULT_TIMEOUT_MS = 60_000;

const realRunner: InjectableRunner = (spec, cwd, timeoutMs) => {
  if (!existsSync(cwd)) {
    return {
      stdout: "",
      stderr: "",
      spawnError: `workspace does not exist: ${cwd}`,
    };
  }

  const result = spawnSync(spec.command, spec.args ?? [], {
    cwd,
    timeout: timeoutMs,
    encoding: "utf8",
  });

  const timedOut =
    result.error != null &&
    "code" in result.error &&
    (result.error as NodeJS.ErrnoException).code === "ETIMEDOUT";

  let spawnError: string | undefined;
  if (result.error && !timedOut) {
    spawnError = result.error.message;
  }

  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    exitCode: result.status ?? undefined,
    timedOut,
    spawnError,
  };
};

export function runChecks(
  specs: CheckSpec[],
  context: CheckContext,
  runner: InjectableRunner = realRunner,
): CheckResult[] {
  const results: CheckResult[] = [];

  for (const spec of specs) {
    const expectExitCode = spec.expectExitCode ?? 0;
    const timeoutMs = spec.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const startedUtc = new Date().toISOString();
    const startTime = Date.now();

    let stdout = "";
    let stderr = "";
    let exitCode: number | null = null;
    let status: CheckStatus = "UNKNOWN";
    let errorDetail: string | undefined;

    try {
      const raw = runner(spec, context.workspace, timeoutMs);
      stdout = raw.stdout ?? "";
      stderr = raw.stderr ?? "";
      exitCode = raw.exitCode ?? null;

      if (raw.timedOut) {
        status = "UNKNOWN";
        errorDetail = `Check "${spec.checkId}" timed out after ${timeoutMs}ms`;
      } else if (raw.spawnError) {
        status = "UNKNOWN";
        errorDetail = `Check "${spec.checkId}" failed to start: ${raw.spawnError}`;
      } else if (exitCode === null) {
        status = "UNKNOWN";
        errorDetail = `Check "${spec.checkId}" exited without an exit code`;
      } else if (exitCode === expectExitCode) {
        status = "PASS";
      } else {
        status = "FAIL";
      }
    } catch (err) {
      status = "UNKNOWN";
      exitCode = null;
      errorDetail = `Check "${spec.checkId}" threw: ${err instanceof Error ? err.message : String(err)}`;
    }

    const endedUtc = new Date().toISOString();
    const durationMs = Date.now() - startTime;
    const outputHash = createHash("sha256")
      .update(stdout + "\u0000" + stderr, "utf8")
      .digest("hex");

    const result: CheckResult = {
      checkId: spec.checkId,
      status,
      exitCode,
      durationMs,
      startedUtc,
      endedUtc,
      outputHash,
      subjectSha: context.subjectSha,
    };
    if (errorDetail !== undefined) {
      result.errorDetail = errorDetail;
    }
    results.push(result);
  }

  return results;
}
