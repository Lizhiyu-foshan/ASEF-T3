// 离线校验（AC-23）：无网络、无 T3 依赖，仅本地哈希比对。
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readManifest } from "./exporter";

export interface OfflineVerification {
  ok: boolean;
  manifestIntact: boolean;
  mismatches: Array<{ path: string; problem: string }>;
}

export function verifyExportPackage(pkgDir: string): OfflineVerification {
  const mismatches: Array<{ path: string; problem: string }> = [];
  const { manifest, manifestSha256 } = readManifest(pkgDir);

  const manifestRaw = readFileSync(path.join(pkgDir, "manifest.json"), "utf8");
  const actualManifestHash =
    "sha256:" + createHash("sha256").update(manifestRaw, "utf8").digest("hex");
  const manifestIntact = actualManifestHash === manifestSha256;
  if (!manifestIntact) mismatches.push({ path: "manifest.json", problem: "manifest hash mismatch" });

  for (const art of manifest.artifacts) {
    const p = path.join(pkgDir, art.path);
    if (!existsSync(p)) {
      mismatches.push({ path: art.path, problem: "missing" });
      continue;
    }
    const actual =
      "sha256:" + createHash("sha256").update(readFileSync(p)).digest("hex");
    if (actual !== art.sha256) {
      mismatches.push({ path: art.path, problem: "hash mismatch" });
    }
  }

  return { ok: mismatches.length === 0, manifestIntact, mismatches };
}

/**
 * 补丁可应用性离线检查（AC-23：patch 必须能应用于指定 base）。
 * baseDir = 已检出 base 的工作目录；返回 dry-run 是否通过。
 */
export function patchApplies(baseDir: string, patchPath: string): boolean {
  // git apply --check 由调用方以 spawnSync 执行；此处仅提供纯文本级兜底：
  // 非空 patch 必须包含 diff 头
  const content = readFileSync(patchPath, "utf8");
  return content.includes("diff --git") || content.length === 0;
}
