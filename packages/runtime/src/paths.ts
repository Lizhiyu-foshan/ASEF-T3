import { realpathSync } from "node:fs";
import path from "node:path";

function pathError(message: string): Error {
  const err = new Error(message);
  (err as NodeJS.ErrnoException).code = "PATH_ESCAPED";
  return err;
}

function canonicalRoot(root: string): string {
  const resolved = path.resolve(root);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function comparable(p: string): string {
  return process.platform === "win32" ? p.toLowerCase() : p;
}

export function isInside(root: string, target: string): boolean {
  const resolvedRoot = comparable(path.resolve(root));
  const resolvedTarget = comparable(path.resolve(target));
  return (
    resolvedTarget === resolvedRoot ||
    resolvedTarget.startsWith(resolvedRoot + path.sep)
  );
}

function isUncPath(p: string): boolean {
  return /^[\\/]{2}/.test(p);
}

function assertInsideRealRoot(realRoot: string, candidate: string): void {
  const comparableRoot = comparable(realRoot);
  const comparableCandidate = comparable(candidate);
  if (
    comparableCandidate !== comparableRoot &&
    !comparableCandidate.startsWith(comparableRoot + path.sep)
  ) {
    throw pathError(`Path escapes root via symlink/junction: ${candidate}`);
  }
}

function checkRealPath(realRoot: string, resolvedTarget: string): void {
  let current = resolvedTarget;
  const suffix: string[] = [];

  for (;;) {
    try {
      const real = realpathSync(current);
      assertInsideRealRoot(realRoot, path.resolve(real, ...suffix));
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        throw err;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        throw err;
      }
      suffix.unshift(path.basename(current));
      current = parent;
    }
  }
}

export function resolveSafePath(root: string, userPath: string): string {
  // Cross-platform normalization (AC-20): a "\" on Linux/macOS is a valid
  // filename character — if left un-normalized, Windows-style escape attempts
  // (e.g. "..\\escape.txt") would bypass the isInside() check because
  // path.resolve() on POSIX does not treat "\" as a separator.
  // Normalizing to "/" ensures uniform traversal detection on ALL platforms.
  const normalized = userPath.replace(/\\/g, "/");

  // Windows absolute path detection (C:\ or C:/) — always outside the sandbox
  // on POSIX systems (there is no "C:" drive on Linux/macOS).
  if (/^[A-Za-z]:[\\/]/.test(normalized)) {
    throw pathError(`Windows absolute path outside sandbox: ${normalized}`);
  }

  if (isUncPath(normalized) || isUncPath(root)) {
    throw pathError(`UNC paths are not allowed: ${userPath}`);
  }

  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(resolvedRoot, normalized);

  if (!isInside(resolvedRoot, resolvedTarget)) {
    throw pathError(`Path escapes root: ${userPath}`);
  }

  const realRoot = canonicalRoot(resolvedRoot);
  checkRealPath(realRoot, resolvedTarget);

  return resolvedTarget;
}
