import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { buildListenerEnvelope } from "./envelope";
import type { ListenerDocument, ListenerSource } from "./envelope";
import type { CursorStore } from "./store";
import type { ListenerPollResult } from "./t3chat";

export interface DirectoryListenerOptions {
  projectId: string;
  rootDir: string;
  sourceInstanceId?: string;
  stabilityMs?: number;
  includeExtensions?: string[];
  nowMs?: () => number;
  nowUtc?: () => string;
  store: CursorStore;
  /** 授权撤回检查：返回 true 时本轮不发出事件也不推进游标。 */
  isRevoked?: () => boolean;
  /** 运行入口统一 PRD 默认权威状态（默认 DRAFT，与既有 I01 契约一致）。 */
  defaultDocumentStatus?: "DRAFT" | "APPROVED";
}

interface ScannedFile {
  path: string;
  sig: string;
  extension: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWithin(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
}

function sourceFor(extension: string): ListenerSource {
  const normalized = extension.toLowerCase();
  if (normalized === ".md") return "REQUIREMENT_DOC";
  if (normalized === ".log" || normalized === ".txt") return "LOG";
  return "MINUTES";
}

function scanDirectory(rootDir: string, extensions: Set<string>): {
  files: Map<string, ScannedFile>;
  ignored: number;
} {
  if (!statSync(rootDir).isDirectory()) throw new Error("directory listener root is not a directory");
  const rootReal = realpathSync(rootDir);
  const files = new Map<string, ScannedFile>();
  const visited = new Set<string>();
  let ignored = 0;

  function walk(directory: string, relativeDirectory: string): void {
    const realDirectory = realpathSync(directory);
    if (visited.has(realDirectory)) return;
    visited.add(realDirectory);

    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = entry.name;
      const fullPath = join(directory, name);
      const rel = relativeDirectory === "" ? name : `${relativeDirectory}/${name}`;
      if (name.startsWith(".")) {
        ignored += 1;
        continue;
      }

      let isDirectory = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        const realTarget = realpathSync(fullPath);
        if (!isWithin(rootReal, realTarget)) {
          ignored += 1;
          continue;
        }
        const targetStat = statSync(realTarget);
        isDirectory = targetStat.isDirectory();
        isFile = targetStat.isFile();
      }

      if (name === "node_modules" && isDirectory) {
        ignored += 1;
        continue;
      }
      if (isDirectory) {
        walk(fullPath, rel);
        continue;
      }
      if (!isFile || name.endsWith(".tmp") || name.endsWith(".part") || name.endsWith("~")) {
        ignored += 1;
        continue;
      }
      const extension = extname(name);
      if (!extensions.has(extension)) {
        ignored += 1;
        continue;
      }
      const stat = statSync(fullPath);
      files.set(rel, { path: resolve(fullPath), sig: `${stat.size}:${stat.mtimeMs}`, extension });
    }
  }

  walk(rootDir, "");
  return { files, ignored };
}

export function createDirectoryListener(options: DirectoryListenerOptions): { poll(): ListenerPollResult } {
  const sourceInstance = options.sourceInstanceId ?? "dir";
  const stabilityMs = options.stabilityMs ?? 2000;
  const extensions = new Set(options.includeExtensions ?? [".md", ".json", ".log", ".txt"]);
  const nowMs = options.nowMs ?? Date.now;
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());
  const trackedKey = `dir:tracked:${sourceInstance}:${options.rootDir}`;

  function poll(): ListenerPollResult {
    if (options.isRevoked?.()) {
      return { emitted: [], stats: { offline: false, revoked: true, scanned: 0, ignored: 0, unstable: 0, unchanged: 0, deleted: 0, emittedCount: 0 } };
    }
    const emitted: Array<Record<string, any>> = [];
    let files = new Map<string, ScannedFile>();
    let ignored = 0;
    let unstable = 0;
    let unchanged = 0;
    let deleted = 0;

    const result = (offline: boolean): ListenerPollResult => ({
      emitted: offline ? [] : emitted,
      stats: {
        offline,
        scanned: files.size,
        ignored,
        unstable,
        unchanged,
        deleted: offline ? 0 : deleted,
        emittedCount: offline ? 0 : emitted.length,
      },
    });

    try {
      const scan = scanDirectory(options.rootDir, extensions);
      files = scan.files;
      ignored = scan.ignored;
    } catch {
      return result(true);
    }

    const storedTracked = options.store.get(trackedKey);
    const tracked = new Set<string>(Array.isArray(storedTracked)
      ? storedTracked.filter((value): value is string => typeof value === "string")
      : []);

    try {
      const observedMs = nowMs();
      for (const [rel, file] of files) {
        const signatureKey = `dir:sig:${options.rootDir}:${rel}`;
        const storedSignature = options.store.get(signatureKey);
        const matchingSignature = isObject(storedSignature)
          && storedSignature.sig === file.sig
          && typeof storedSignature.sinceMs === "number";
        if (!matchingSignature) {
          options.store.set(signatureKey, { sig: file.sig, sinceMs: observedMs });
          if (stabilityMs > 0) {
            unstable += 1;
            continue;
          }
        } else if (observedMs - (storedSignature.sinceMs as number) < stabilityMs) {
          unstable += 1;
          continue;
        }

        const text = readFileSync(file.path, "utf8");
        const contentHash = "sha256:" + createHash("sha256").update(text, "utf8").digest("hex");
        const objectId = "dir:" + rel;
        const objectKey = `dir:obj:${sourceInstance}:${objectId}`;
        const storedObject = options.store.get(objectKey);
        const previous = isObject(storedObject) ? storedObject : undefined;
        if (previous !== undefined && previous.tracked !== false && previous.contentHash === contentHash) {
          unchanged += 1;
          tracked.add(rel);
          continue;
        }

        const oldRevision = typeof previous?.revNum === "number" && Number.isFinite(previous.revNum)
          ? previous.revNum
          : 0;
        const revNum = oldRevision + 1;
        const receivedAt = nowUtc();
        const source = sourceFor(file.extension);
        const document: ListenerDocument | undefined = source === "REQUIREMENT_DOC" ? {
          title: basename(rel),
          status: options.defaultDocumentStatus ?? "DRAFT",
          snapshot_ref: file.path,
          snapshot_sha256: contentHash,
          locator: file.path,
        } : undefined;
        emitted.push(buildListenerEnvelope({
          projectId: options.projectId,
          sourceInstance,
          source,
          sourceObjectId: objectId,
          sourceRevision: String(revNum),
          operation: "UPSERT",
          occurredAt: receivedAt,
          receivedAt,
          actorRef: "dir:file",
          text,
          locator: file.path,
          ...(document !== undefined ? { document } : {}),
        }));
        options.store.set(objectKey, {
          ...previous,
          contentHash,
          revNum,
          receivedAt,
          occurredAt: receivedAt,
          source,
          text,
          locator: file.path,
          tracked: true,
          ...(document !== undefined ? { document } : {}),
        });
        tracked.add(rel);
      }

      for (const rel of [...tracked].sort()) {
        if (files.has(rel)) continue;
        const objectId = "dir:" + rel;
        const objectKey = `dir:obj:${sourceInstance}:${objectId}`;
        const storedObject = options.store.get(objectKey);
        const previous = isObject(storedObject) ? storedObject : undefined;
        if (previous !== undefined && previous.tracked !== false) {
          const candidate = previous.source;
          const source: ListenerSource = candidate === "IM" || candidate === "REQUIREMENT_DOC"
            || candidate === "MINUTES" || candidate === "LOG"
            ? candidate
            : sourceFor(extname(rel));
          const oldRevision = typeof previous.revNum === "number" && Number.isFinite(previous.revNum)
            ? previous.revNum
            : 0;
          const revNum = oldRevision + 1;
          const receivedAt = nowUtc();
          const locator = typeof previous.locator === "string"
            ? previous.locator
            : resolve(options.rootDir, ...rel.split("/"));
          const text = typeof previous.text === "string" ? previous.text : "";
          emitted.push(buildListenerEnvelope({
            projectId: options.projectId,
            sourceInstance,
            source,
            sourceObjectId: objectId,
            sourceRevision: String(revNum),
            operation: "DELETE",
            occurredAt: receivedAt,
            receivedAt,
            actorRef: "dir:file",
            text,
            locator,
          }));
          options.store.set(objectKey, {
            ...previous,
            source,
            revNum,
            receivedAt,
            occurredAt: receivedAt,
            locator,
            tracked: false,
          });
          options.store.set(`dir:sig:${options.rootDir}:${rel}`, null);
          deleted += 1;
        }
        tracked.delete(rel);
      }
      options.store.set(trackedKey, [...tracked].sort());
    } catch {
      return result(true);
    }

    return result(false);
  }

  return { poll };
}
