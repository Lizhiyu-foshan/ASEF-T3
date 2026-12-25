import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface CursorStore {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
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

function isDictionary(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
      writeFileSync(filePath + ".tmp", JSON.stringify(values), "utf8");
      renameSync(filePath + ".tmp", filePath);
    },
  };
}
