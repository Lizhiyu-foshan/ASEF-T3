import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolveSafePath } from "./paths";

export interface LocalCommand {
  name: string;
  command: string;
  args?: string[];
}

export interface ToolGateOptions {
  worktree: string;
  tools: string[];
  localCommands?: LocalCommand[];
  timeoutMs?: number;
}

export interface ToolGate {
  read(relPath: string): string;
  edit(relPath: string, content: string): void;
  runLocal(name: string): {
    stdout: string;
    stderr: string;
    exitCode: number | null;
  };
}

function gateError(code: string, message: string): Error {
  const err = new Error(message);
  (err as NodeJS.ErrnoException).code = code;
  return err;
}

export function createToolGate(options: ToolGateOptions): ToolGate {
  const { worktree, tools, localCommands = [], timeoutMs = 10000 } = options;
  const allowed = new Set(tools);
  const commands = new Map(localCommands.map((cmd) => [cmd.name, cmd]));

  function assertTool(tool: string): void {
    if (!allowed.has(tool)) {
      throw gateError("TOOL_NOT_ALLOWED", `Tool not allowed: ${tool}`);
    }
  }

  return {
    read(relPath: string): string {
      assertTool("read");
      const safePath = resolveSafePath(worktree, relPath);
      return readFileSync(safePath, "utf8");
    },

    edit(relPath: string, content: string): void {
      assertTool("edit");
      const safePath = resolveSafePath(worktree, relPath);
      mkdirSync(path.dirname(safePath), { recursive: true });
      writeFileSync(safePath, content, "utf8");
    },

    runLocal(name: string) {
      assertTool("approved_local_command");
      const cmd = commands.get(name);
      if (!cmd) {
        throw gateError("COMMAND_NOT_ALLOWED", `Command not registered: ${name}`);
      }

      const result = spawnSync(cmd.command, cmd.args ?? [], {
        cwd: worktree,
        timeout: timeoutMs,
        encoding: "utf8",
      });

      const errCode = (result.error as NodeJS.ErrnoException | undefined)?.code;
      if (errCode === "ETIMEDOUT" || result.signal !== null) {
        throw gateError(
          "TOOL_TIMEOUT",
          `Command timed out after ${String(timeoutMs)}ms: ${name}`,
        );
      }
      if (result.error) {
        throw result.error;
      }

      return {
        stdout: result.stdout,
        stderr: result.stderr,
        exitCode: result.status,
      };
    },
  };
}
