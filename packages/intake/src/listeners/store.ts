import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface CursorStore {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export interface StagedCursorStore extends CursorStore {
  /** 把暂存写入落到 backing store（仅在收件箱事务 COMMIT 成功后调用）。 */
  flush(): void;
  /** 丢弃暂存写入（回滚/崩溃恢复时调用），backing 保持不变。 */
  discard(): void;
  /** 返回当前暂存写入快照（用于同事务写入 SQLite listener_kv）。 */
  snapshotDelta(): Record<string, unknown>;
  hasPending(): boolean;
}

function isDictionary(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneJson<T>(v: T): T {
  if (v === undefined) return v;
  return structuredClone(v);
}

export function createStagedCursorStore(backing: CursorStore): StagedCursorStore {
  const overlay = new Map<string, unknown>();
  return {
    get(key) {
      return overlay.has(key) ? overlay.get(key) : backing.get(key);
    },
    set(key, val) {
      overlay.set(key, cloneJson(val));
    },
    flush() {
      for (const [k, v] of overlay.entries()) backing.set(k, cloneJson(v));
      overlay.clear();
    },
    discard() {
      overlay.clear();
    },
    snapshotDelta() {
      const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const [k, v] of overlay.entries()) out[k] = cloneJson(v);
      return out;
    },
    hasPending() {
      return overlay.size > 0;
    },
  };
}

export function createMemoryStore(): CursorStore {
  const values = new Map<string, unknown>();
  return {
    get: (key) => values.get(key),
    set: (key, value) => {
      values.set(key, value);
    },
  };
}

export function createFileStore(filePath: string): CursorStore {
  const values: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  if (existsSync(filePath)) {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!isDictionary(parsed)) throw new TypeError("cursor store must contain a JSON object");
    Object.assign(values, parsed);
  }

  return {
    get: (key) => values[key],
    set: (key, value) => {
      values[key] = value;
      mkdirSync(dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(values, null, 2), "utf8");
      renameSync(tmp, filePath);
    },
  };
}
