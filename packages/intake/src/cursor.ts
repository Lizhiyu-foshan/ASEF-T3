import { createRequire } from "node:module";

export interface CursorEntry {
  source: string;
  instance: string;
  cursor: string;
  at: string;
}

export type AdvanceCursorResult = { ok: true } | { ok: false; code: "REGRESSION" };

export interface CursorStore {
  advance(source: string, instance: string, cursor: string, at: string): AdvanceCursorResult;
  get(source: string, instance: string): string | null;
  all(): CursorEntry[];
  close(): void;
}

interface SqlStatement {
  run(...params: string[]): void;
  get(...params: string[]): unknown;
  all(...params: string[]): unknown[];
}

interface SqlDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqlStatement;
  close(): void;
}

type DatabaseConstructor = new (path: string) => SqlDatabase;

// Use createRequire so the built-in module also loads through the CJS bridge
// used by existing harnesses, without adding a SQLite npm dependency.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: DatabaseConstructor;
};

function compareDigitStrings(a: string, b: string): number {
  const normalizedA = a.replace(/^0+(?=\d)/, "");
  const normalizedB = b.replace(/^0+(?=\d)/, "");
  return normalizedA.length - normalizedB.length || (normalizedA < normalizedB ? -1 : normalizedA > normalizedB ? 1 : 0);
}

/** Natural comparison keeps numeric cursor segments ordered (msg-99 < msg-100). */
function compareCursors(a: string, b: string): number {
  if (a === b) return 0;
  const partsA = a.split(/(\d+)/).filter(Boolean);
  const partsB = b.split(/(\d+)/).filter(Boolean);
  const length = Math.max(partsA.length, partsB.length);
  for (let index = 0; index < length; index++) {
    const partA = partsA[index];
    const partB = partsB[index];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    if (partA === partB) continue;
    if (/^\d+$/.test(partA) && /^\d+$/.test(partB)) {
      const numeric = compareDigitStrings(partA, partB);
      if (numeric !== 0) return numeric;
    } else {
      return partA < partB ? -1 : 1;
    }
  }
  return a < b ? -1 : 1;
}

export function openCursorStore(path: string): CursorStore {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS source_cursors (
      source TEXT NOT NULL,
      instance TEXT NOT NULL,
      cursor TEXT NOT NULL,
      at TEXT NOT NULL,
      PRIMARY KEY (source, instance)
    )
  `);

  const select = db.prepare("SELECT cursor, at FROM source_cursors WHERE source = ? AND instance = ?");
  const upsert = db.prepare(`
    INSERT INTO source_cursors (source, instance, cursor, at) VALUES (?, ?, ?, ?)
    ON CONFLICT(source, instance) DO UPDATE SET cursor = excluded.cursor, at = excluded.at
  `);
  const selectAll = db.prepare("SELECT source, instance, cursor, at FROM source_cursors ORDER BY source, instance");

  return {
    advance(source, instance, cursor, at) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const current = select.get(source, instance) as { cursor?: unknown } | undefined;
        if (current && typeof current.cursor === "string") {
          const comparison = compareCursors(cursor, current.cursor);
          if (comparison < 0) {
            db.exec("ROLLBACK");
            return { ok: false, code: "REGRESSION" };
          }
          if (comparison === 0) {
            db.exec("ROLLBACK");
            return { ok: true };
          }
        }
        upsert.run(source, instance, cursor, at);
        db.exec("COMMIT");
        return { ok: true };
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    get(source, instance) {
      const row = select.get(source, instance) as { cursor?: unknown } | undefined;
      return typeof row?.cursor === "string" ? row.cursor : null;
    },

    all() {
      return selectAll.all().map(row => {
        const entry = row as Record<string, unknown>;
        return {
          source: String(entry.source),
          instance: String(entry.instance),
          cursor: String(entry.cursor),
          at: String(entry.at),
        };
      });
    },

    close() {
      db.close();
    },
  };
}
