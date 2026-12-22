import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";

export interface T3CallRecord {
  utc: string;
  command: string;
  args: string[];
  exitCode: number | null;
  durationMs: number;
  ok: boolean;
}

export interface T3RunnerResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

export type T3Runner = (args: string[]) => T3RunnerResult;

export interface RunSummary {
  runId: string;
  workflow: string;
  version: number;
  title: string;
  status: string;
  detail: string | null;
  result: unknown;
  pauses: number;
  retired: boolean;
  resumesAt: string | null;
  parentRunId: string | null;
  parentStep: string | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
}

export interface T3Adapter {
  workflowList(): RunSummary[];
  workflowShow(runId: string): { run: any; steps: any[] };
  workflowStart(name: string, key: string, input?: unknown): { runId: string };
  workflowCancel(runId: string, reason?: string): void;
  workflowSignal(runId: string, waitName: string, value: unknown): "delivered" | "buffered";
  workflowWithdraw(runId: string, waitName: string): void;
  workflowQuestions(): Array<{ runId: string; waitName: string; question: any }>;
  getAuditTrail(): T3CallRecord[];
}

export interface T3AdapterOptions {
  launcherPath: string;
  nodePath?: string;
  runner?: T3Runner;
  nowUtc?: () => string;
}

class T3AdapterError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`[${code}] ${message}`);
    this.name = "T3AdapterError";
    this.code = code;
  }
}

function redactSignalPayload(payload: string): string {
  const digest = createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 16);
  return `redacted-payload:sha256:${digest}`;
}

function parseJson<T>(stdout: string): T {
  try {
    return JSON.parse(stdout) as T;
  } catch {
    throw new T3AdapterError(
      "T3_PARSE_ERROR",
      `Failed to parse T3 JSON output: ${stdout.slice(0, 200)}`,
    );
  }
}

function parseQuestions(stdout: string): Array<{ runId: string; waitName: string; question: any }> {
  const lines = stdout.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const questions: Array<{ runId: string; waitName: string; question: any }> = [];

  for (let i = 0; i < lines.length; i += 2) {
    const header = lines[i];
    const payload = lines[i + 1];
    if (header === undefined || payload === undefined) {
      throw new T3AdapterError(
        "T3_PARSE_ERROR",
        `Incomplete questions output near: ${header ?? ""}`.slice(0, 200),
      );
    }
    const parts = header.split(/\s{2,}/).filter((part) => part.length > 0);
    const runId = parts[0];
    const waitName = parts[1];
    if (parts.length !== 2 || runId === undefined || waitName === undefined) {
      throw new T3AdapterError(
        "T3_PARSE_ERROR",
        `Malformed question header: ${header.slice(0, 200)}`,
      );
    }
    questions.push({ runId, waitName, question: parseJson(payload) });
  }

  return questions;
}

export function createT3Adapter(options: T3AdapterOptions): T3Adapter {
  const { launcherPath, nodePath, runner, nowUtc = () => new Date().toISOString() } = options;
  const trail: T3CallRecord[] = [];

  const runCommand = (args: string[], trailArgs: string[] = args): T3RunnerResult => {
    const utc = nowUtc();
    const startedAt = performance.now();
    const fullArgs = ["workflow", ...args];
    const fullTrailArgs = ["workflow", ...trailArgs];
    let result: T3RunnerResult | undefined;

    try {
      result = runner
        ? runner(args)
        : (() => {
            const spawned = spawnSync(nodePath ?? process.execPath, [launcherPath, ...fullArgs], {
              encoding: "utf8",
            });
            return {
              stdout: spawned.stdout ?? "",
              stderr: spawned.stderr ?? "",
              exitCode: spawned.status,
            };
          })();
      return result;
    } finally {
      trail.push({
        utc,
        command: fullArgs[0] ?? "",
        args: [...fullTrailArgs],
        exitCode: result?.exitCode ?? null,
        durationMs: performance.now() - startedAt,
        ok: result?.exitCode === 0,
      });
    }
  };

  const runChecked = (args: string[], trailArgs: string[] = args): T3RunnerResult => {
    const result = runCommand(args, trailArgs);
    if (result.exitCode !== 0) {
      throw new T3AdapterError(
        "T3_COMMAND_FAILED",
        `t3 ${args.join(" ")} exited with code ${String(result.exitCode)}: ${result.stderr.slice(0, 200)}`,
      );
    }
    return result;
  };

  return {
    workflowList(): RunSummary[] {
      const { stdout } = runChecked(["list", "--json"]);
      return parseJson<RunSummary[]>(stdout);
    },

    workflowShow(runId: string): { run: any; steps: any[] } {
      const { stdout } = runChecked(["show", runId, "--json"]);
      return parseJson<{ run: any; steps: any[] }>(stdout);
    },

    workflowStart(name: string, key: string, input?: unknown): { runId: string } {
      const { stdout } = runChecked([
        "start",
        name,
        "--key",
        key,
        "--input",
        JSON.stringify(input ?? {}),
        "--json",
      ]);
      const parsed = parseJson<{ run: { runId: string } }>(stdout);
      return { runId: parsed.run.runId };
    },

    workflowCancel(runId: string, reason?: string): void {
      const args = ["cancel", runId];
      if (reason !== undefined) {
        args.push("--reason", reason);
      }
      runChecked(args);
    },

    workflowSignal(runId: string, waitName: string, value: unknown): "delivered" | "buffered" {
      const payload = JSON.stringify(value);
      const args = ["signal", payload, "--run", runId, "--wait", waitName];
      const trailArgs = [...args];
      trailArgs[1] = redactSignalPayload(payload);
      const { stdout } = runChecked(args, trailArgs);
      if (stdout.includes("Delivered.")) {
        return "delivered";
      }
      if (stdout.includes("Kept until a run waits")) {
        return "buffered";
      }
      throw new T3AdapterError(
        "T3_PARSE_ERROR",
        `Unrecognized signal output: ${stdout.slice(0, 200)}`,
      );
    },

    workflowWithdraw(runId: string, waitName: string): void {
      runChecked(["withdraw", "--run", runId, "--wait", waitName]);
    },

    workflowQuestions(): Array<{ runId: string; waitName: string; question: any }> {
      const { stdout } = runChecked(["questions"]);
      return parseQuestions(stdout);
    },

    getAuditTrail(): T3CallRecord[] {
      return trail.map((record) => ({ ...record, args: [...record.args] }));
    },
  };
}
