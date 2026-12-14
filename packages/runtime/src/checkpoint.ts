import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { resolveSafePath } from "./paths";

export interface CheckpointInfo {
  id: string;
  label: string;
  createdAtUtc: string;
  headSha: string | null;
  fileCount: number;
  manifestPath: string;
}

interface ManifestFile {
  path: string;
  sha256: string;
}

interface CheckpointManifest {
  id: string;
  label: string;
  createdAtUtc: string;
  headSha: string | null;
  fileCount: number;
  files: ManifestFile[];
}

function toPosixPath(p: string): string {
  return p.split(path.sep).join("/");
}

function collectFiles(dir: string, baseDir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(fullPath, baseDir, out);
    } else if (entry.isFile()) {
      out.push(toPosixPath(path.relative(baseDir, fullPath)));
    }
  }
}

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function readHeadSha(worktree: string): string | null {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: worktree,
    encoding: "utf8",
  });
  if (result.error || result.status !== 0) {
    return null;
  }
  return result.stdout.trim();
}

function readManifest(manifestPath: string): CheckpointManifest {
  return JSON.parse(readFileSync(manifestPath, "utf8")) as CheckpointManifest;
}

function toInfo(manifest: CheckpointManifest, manifestPath: string): CheckpointInfo {
  return {
    id: manifest.id,
    label: manifest.label,
    createdAtUtc: manifest.createdAtUtc,
    headSha: manifest.headSha,
    fileCount: manifest.fileCount,
    manifestPath,
  };
}

export function saveCheckpoint(
  worktree: string,
  checkpointDir: string,
  label: string,
  nowUtc?: string,
): CheckpointInfo {
  const createdAtUtc = nowUtc ?? new Date().toISOString();
  const compactTimestamp = createdAtUtc.replace(/[-:.]/g, "").replace("Z", "");
  const id = `${compactTimestamp}-${randomBytes(2).toString("hex")}`;

  const snapshotDir = path.join(checkpointDir, "snapshots", id);
  const manifestsDir = path.join(checkpointDir, "manifests");
  const manifestPath = path.join(manifestsDir, `${id}.json`);

  const relPaths: string[] = [];
  collectFiles(worktree, worktree, relPaths);
  relPaths.sort();

  const files: ManifestFile[] = [];
  for (const relPath of relPaths) {
    const src = path.join(worktree, relPath);
    const dest = path.join(snapshotDir, relPath);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    files.push({ path: relPath, sha256: sha256File(src) });
  }

  const manifest: CheckpointManifest = {
    id,
    label,
    createdAtUtc,
    headSha: readHeadSha(worktree),
    fileCount: files.length,
    files,
  };

  mkdirSync(manifestsDir, { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

  return toInfo(manifest, manifestPath);
}

export function listCheckpoints(checkpointDir: string): CheckpointInfo[] {
  const manifestsDir = path.join(checkpointDir, "manifests");
  if (!existsSync(manifestsDir)) {
    return [];
  }

  const infos: CheckpointInfo[] = [];
  for (const entry of readdirSync(manifestsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) {
      continue;
    }
    const manifestPath = path.join(manifestsDir, entry.name);
    infos.push(toInfo(readManifest(manifestPath), manifestPath));
  }

  infos.sort((a, b) => a.createdAtUtc.localeCompare(b.createdAtUtc));
  return infos;
}

export function verifyCheckpoint(
  manifestPath: string,
  worktree: string,
): { ok: boolean; mismatches: string[] } {
  const manifest = readManifest(manifestPath);
  const mismatches: string[] = [];

  for (const file of manifest.files) {
    const target = resolveSafePath(worktree, file.path);
    if (!existsSync(target) || !statSync(target).isFile()) {
      mismatches.push(`${file.path} (missing)`);
      continue;
    }
    if (sha256File(target) !== file.sha256) {
      mismatches.push(`${file.path} (hash mismatch)`);
    }
  }

  return { ok: mismatches.length === 0, mismatches };
}

export function restoreCheckpoint(manifestPath: string, worktree: string): void {
  const manifest = readManifest(manifestPath);
  const snapshotDir = path.join(path.dirname(manifestPath), "..", "snapshots", manifest.id);

  for (const file of manifest.files) {
    const src = path.join(snapshotDir, file.path);
    const dest = resolveSafePath(worktree, file.path);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(src, dest);
  }
}
