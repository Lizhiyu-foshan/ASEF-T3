import { spawnSync } from "node:child_process";

function runGit(args: string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.error) {
    const err = new Error(`git ${args.join(" ")} failed: ${result.error.message}`);
    (err as NodeJS.ErrnoException).code = "GIT_FAILED";
    throw err;
  }
  if (result.status !== 0) {
    const err = new Error(
      `git ${args.join(" ")} failed (exit ${String(result.status)}): ${result.stderr}`,
    );
    (err as NodeJS.ErrnoException).code = "GIT_FAILED";
    throw err;
  }
  return result.stdout.trim();
}

export function createWorktree(
  repoPath: string,
  worktreePath: string,
  baseRef?: string,
): { headSha: string } {
  const args = ["worktree", "add", worktreePath];
  if (baseRef !== undefined) {
    args.push(baseRef);
  }
  runGit(args, repoPath);
  const headSha = runGit(["rev-parse", "HEAD"], worktreePath);
  return { headSha };
}

export function removeWorktree(repoPath: string, worktreePath: string): void {
  runGit(["worktree", "remove", "--force", worktreePath], repoPath);
}
