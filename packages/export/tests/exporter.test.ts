// M1-06 验收测试（合同）——统筹对话自测（本任务非委派）。
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { buildExportPackage, readManifest } from "../src/exporter";
import { verifyExportPackage } from "../src/verify";
import { reportKey } from "../src/feedback";

const outBase = path.join("tmp-test-export");

function freshOut(): string {
  const dir = path.join(outBase, `pkg-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const input = {
  task: { task_id: "t217", revision: 3, subjectSha: "a".repeat(40) },
  contract: { schema_version: "asef.task/v2", objective: "demo", contract_hash: "sha256:" + "1".repeat(64) },
  changesPatch: "diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -1 +1 @@\n-old\n+new\n",
  verification: [
    { checkId: "unit", status: "PASS", exitCode: 0 },
    { checkId: "e2e", status: "PASS", exitCode: 0 },
  ],
  evidenceEvents: [
    { event_id: "evt_1", type: "TASK_CONTRACTED", previous_hash: "genesis", event_hash: "sha256:" + "2".repeat(64) },
  ],
  timeLedgerTotals: { DIRECT_CONTROL: 25, APPROVAL: 10 },
};

describe("buildExportPackage (01 §9.3 子集)", () => {
  const dir = freshOut();
  let built: ReturnType<typeof buildExportPackage>;

  it("creates the package with manifest and all artifacts", () => {
    built = buildExportPackage(input, dir);
    expect(built.artifacts.map((a) => a.path)).toEqual([
      "changes.patch",
      "verification.json",
      "evidence/events.jsonl",
      "time-ledger.json",
      "contract.json",
    ]);
    expect(readFileSync(path.join(dir, "changes.patch"), "utf8")).toContain("diff --git");
  });

  it("manifest lists every artifact with sha256 and self-hash file exists", () => {
    const { manifest, manifestSha256 } = readManifest(dir);
    expect(manifest.artifacts).toHaveLength(built.artifacts.length);
    expect(manifest.task.task_id).toBe("t217");
    expect(manifestSha256).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("offline verification passes on an intact package (AC-23)", () => {
    const v = verifyExportPackage(dir);
    expect(v.ok).toBe(true);
    expect(v.manifestIntact).toBe(true);
    expect(v.mismatches).toEqual([]);
  });

  it("detects a tampered artifact (AC-23)", () => {
    writeFileSync(path.join(dir, "changes.patch"), "tampered");
    const v = verifyExportPackage(dir);
    expect(v.ok).toBe(false);
    expect(v.mismatches.some((m) => m.path === "changes.patch")).toBe(true);
  });

  it("detects a removed artifact", () => {
    const dir2 = freshOut();
    buildExportPackage(input, dir2);
    rmSync(path.join(dir2, "verification.json"));
    const v = verifyExportPackage(dir2);
    expect(v.ok).toBe(false);
    expect(v.mismatches.some((m) => m.path === "verification.json" && m.problem === "missing")).toBe(true);
  });
});

describe("feedback dedup (AC-14 无新事实不重复推送)", () => {
  it("same state hashes identically regardless of key order", () => {
    expect(reportKey({ a: 1, b: 2 })).toBe(reportKey({ b: 2, a: 1 }));
  });
});
