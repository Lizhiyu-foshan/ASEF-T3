// EXPORT_ONLY 交付包构建（01 §9.3 结构子集）。零网络：仅 node:fs/path/crypto。
// AC-44 结构性保证：本模块源码不含任何网络 API（由静态自检测试锁定）。
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, copyFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";

export interface ExportInput {
  task: { task_id: string; revision: number; subjectSha: string };
  contract: unknown;                    // 已验证的 TaskContract（含 contract_hash）
  changesPatch: string;                 // git diff 文本（可应用于 base）
  verification: unknown;                // CheckResult[]（checkrunner 输出）
  evidenceEvents: unknown[];            // Evidence 事件（ledger 输出）
  timeLedgerTotals: Record<string, number>;
  handoffEvents?: unknown[];
  decisionRecords?: unknown[];
  changeImpact?: unknown;
}

export interface BuiltPackage {
  packageDir: string;
  manifestPath: string;
  artifacts: Array<{ path: string; sha256: string }>;
  manifestSha256: string;
}

function sha256File(p: string): string {
  return "sha256:" + createHash("sha256").update(readFileSync(p)).digest("hex");
}

function sha256Text(t: string): string {
  return "sha256:" + createHash("sha256").update(t, "utf8").digest("hex");
}

function toJsonl(items: unknown[]): string {
  return items.map((i) => JSON.stringify(i)).join("\n") + (items.length ? "\n" : "");
}

/**
 * 构建 EXPORT_ONLY 交付包：
 * delivery/
 *   manifest.json + manifest.sha256
 *   changes.patch
 *   verification.json
 *   evidence/events.jsonl
 *   time-ledger.json
 *   handoffs.jsonl / decisions.jsonl / change-impact.json （有则写）
 *   contract.json
 */
export function buildExportPackage(input: ExportInput, outDir: string): BuiltPackage {
  mkdirSync(outDir, { recursive: true });
  mkdirSync(path.join(outDir, "evidence"), { recursive: true });

  const write = (rel: string, content: string): string => {
    const p = path.join(outDir, rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, content, "utf8");
    return path.relative(outDir, p).split(path.sep).join("/");
  };

  const artifacts: Array<{ path: string; sha256: string }> = [];

  const add = (rel: string, content: string): void => {
    const relNorm = write(rel, content);
    artifacts.push({ path: relNorm, sha256: sha256Text(content) });
  };

  add("changes.patch", input.changesPatch);
  add("verification.json", JSON.stringify(input.verification, null, 2));
  add("evidence/events.jsonl", toJsonl(input.evidenceEvents));
  add("time-ledger.json", JSON.stringify(input.timeLedgerTotals, null, 2));
  add("contract.json", JSON.stringify(input.contract, null, 2));
  if (input.handoffEvents) add("handoffs.jsonl", toJsonl(input.handoffEvents));
  if (input.decisionRecords) add("decisions.jsonl", toJsonl(input.decisionRecords));
  if (input.changeImpact) add("change-impact.json", JSON.stringify(input.changeImpact, null, 2));

  const manifest = {
    schema_version: "asef.export/v1",
    task: input.task,
    created_utc: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    artifacts,
    exporter: { name: "@asef/export", version: "0.1.0" },
  };
  const manifestJson = JSON.stringify(manifest, null, 2);
  const manifestSha256 = sha256Text(manifestJson); // 与落盘字节一致（verify 按文件内容重哈希）
  const manifestRel = write("manifest.json", manifestJson);
  write("manifest.sha256", manifestSha256 + "  manifest.json\n");

  return {
    packageDir: outDir,
    manifestPath: manifestRel,
    artifacts,
    manifestSha256,
  };
}

/** 便捷：把已有文件（如 git bundle）作为附件纳入包 */
export function addFileArtifact(outDir: string, sourcePath: string, rel: string): void {
  const dest = path.join(outDir, rel);
  mkdirSync(path.dirname(dest), { recursive: true });
  copyFileSync(sourcePath, dest);
}

export function readManifest(pkgDir: string): {
  manifest: {
    schema_version: string;
    task: { task_id: string; revision: number; subjectSha: string };
    created_utc: string;
    artifacts: Array<{ path: string; sha256: string }>;
  };
  manifestSha256: string;
} {
  const manifest = JSON.parse(readFileSync(path.join(pkgDir, "manifest.json"), "utf8"));
  const manifestSha256 = readFileSync(path.join(pkgDir, "manifest.sha256"), "utf8").split("  ")[0]?.trim() ?? "";
  return { manifest, manifestSha256 };
}

export function fileExists(p: string): boolean {
  return existsSync(p);
}

export { sha256File, sha256Text };
