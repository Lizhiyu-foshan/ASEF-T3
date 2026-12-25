import { randomBytes } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

function lockError(): Error {
  const error = new Error("Another daemon instance is already running");
  (error as NodeJS.ErrnoException).code = "INSTANCE_ALREADY_RUNNING";
  return error;
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

function createLock(lockFilePath: string): string {
  const token = randomBytes(16).toString("hex");
  const contents = JSON.stringify({
    pid: process.pid,
    token,
    acquiredAt: new Date().toISOString(),
  });
  const fd = openSync(lockFilePath, "wx");
  try {
    writeFileSync(fd, contents, "utf8");
  } finally {
    closeSync(fd);
  }
  return token;
}

function retryCreate(lockFilePath: string): string {
  try {
    return createLock(lockFilePath);
  } catch (error) {
    if (errorCode(error) === "EEXIST") {
      throw lockError();
    }
    throw error;
  }
}

function acquireStaleLock(lockFilePath: string): string {
  let originalContents: string;
  let originalMtimeMs: number;
  let originalIno: number;
  try {
    originalContents = readFileSync(lockFilePath, "utf8");
    const stats = statSync(lockFilePath);
    originalMtimeMs = stats.mtimeMs;
    originalIno = stats.ino;
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return retryCreate(lockFilePath);
    }
    throw error;
  }

  let parsed: unknown;
  let validLock = true;
  try {
    parsed = JSON.parse(originalContents) as unknown;
  } catch {
    validLock = false;
  }
  const pid =
    validLock && parsed !== null && typeof parsed === "object"
      ? (parsed as { pid?: unknown }).pid
      : undefined;
  const validPid = typeof pid === "number" && Number.isInteger(pid) && pid > 0;

  if (validPid) {
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (errorCode(error) === "ESRCH") {
        alive = false;
      }
    }
    if (alive) {
      throw lockError();
    }
  } else if (Date.now() - originalMtimeMs < 60_000) {
    // A malformed lock may still be in the process of being written.
    throw lockError();
  }

  let currentContents: string;
  let currentMtimeMs: number;
  let currentIno: number;
  try {
    currentContents = readFileSync(lockFilePath, "utf8");
    const stats = statSync(lockFilePath);
    currentMtimeMs = stats.mtimeMs;
    currentIno = stats.ino;
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return retryCreate(lockFilePath);
    }
    throw error;
  }

  if (
    currentContents !== originalContents ||
    currentMtimeMs !== originalMtimeMs ||
    currentIno !== originalIno
  ) {
    throw lockError();
  }

  try {
    unlinkSync(lockFilePath);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      throw lockError();
    }
  }
  return retryCreate(lockFilePath);
}

export function acquireInstanceLock(lockFilePath: string): {
  lockFilePath: string;
  pid: number;
  release(): void;
} {
  mkdirSync(path.dirname(lockFilePath), { recursive: true });

  let token: string;
  try {
    token = createLock(lockFilePath);
  } catch (error) {
    if (errorCode(error) !== "EEXIST") {
      throw error;
    }
    token = acquireStaleLock(lockFilePath);
  }

  let released = false;
  return {
    lockFilePath,
    pid: process.pid,
    release() {
      if (released) {
        return;
      }
      released = true;
      try {
        const current = JSON.parse(readFileSync(lockFilePath, "utf8")) as { token?: unknown };
        if (current.token === token) {
          unlinkSync(lockFilePath);
        }
      } catch {
        // Releasing is idempotent and never removes an unreadable or replaced lock.
      }
    },
  };
}
