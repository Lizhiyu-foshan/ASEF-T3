// asef-export v1 —— M8-01/M8-06：唯一 T3 主流程的 EXPORT_ONLY 版本化定义（自包含，无跨目录导入）。
// 语义（评审 §5.1/§5.2）：意图→发件箱→执行→回执 同 SQLite 事务化；opKey 稳定（契约 ID＋摘要）；
// 重启/重跑按原键查证——外部导出恰好一次；Run/Step 结构留证据。无独立推进定时器。
// DEV-033 / R2 修复：事务内先锁后读；同合同同摘要已存在制品原样认领（保留原 exported_at 与字节，避免写后回执前重入假冲突）；
// 已完成回执重入返回原真实 sha256 回执，绝不把 receipt_ref 覆盖为 "already-executed"。
// 宿主约定：Schema/Effect/Option 为环境全局，T3 提供 workflow/step/ask/stop/title。

import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string, o?: { readOnly?: boolean }) => SqlDb };
const nodeFs = require_("node:fs") as typeof import("node:fs");
const nodePath = require_("node:path") as typeof import("node:path");
const nodeCrypto = require_("node:crypto") as typeof import("node:crypto");

declare const T3: any;
declare const Schema: any;
declare const Effect: any;

const { workflow, step } = T3;
const SHA256_RE = /^sha256:[0-9a-f]{64}$/;

export const workflowName = "asef-export";
export const workflowVersion = "v1";
export const steps = ["checks", "export_intent", "export", "export_receipt", "evidence"] as const;

export interface AsefExportPayload {
  storePath: string;   // 效果账 SQLite 文件（效果账跨 Run 持久）
  exportDir: string;   // 导出目录（EXPORT_ONLY 本地导出）
  contractId: string;
  digest: string;      // 冻结合同摘要（受测对象版本）
}

interface SqlStmt { run(...p: unknown[]): { changes?: number | bigint }; get(...p: unknown[]): unknown; }
interface SqlDb { exec(sql: string): void; prepare(sql: string): SqlStmt; close(): void; }

interface WfEffectRow { effect_id: string; state: string; receipt_ref: string | null; attempts: number; }

function sha256Hex(text: string): string {
  return "sha256:" + nodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function readAdoptableArtifact(file: string, contractId: string, digest: string): { ok: boolean; receiptRef: string } {
  if (!nodeFs.existsSync(file)) return { ok: false, receiptRef: "" };
  const raw = nodeFs.readFileSync(file, "utf8");
  try {
    const parsed = JSON.parse(raw) as { contract_id?: unknown; digest?: unknown };
    if (parsed.contract_id === contractId && parsed.digest === digest) {
      return { ok: true, receiptRef: sha256Hex(raw) };
    }
  } catch { /* fall through to conflict */ }
  return { ok: false, receiptRef: "" };
}

export default workflow(
  workflowName,
  {
    version: 1,
    payload: Schema.Struct({
      storePath: Schema.String,
      exportDir: Schema.String,
      contractId: Schema.String,
      digest: Schema.String,
    }),
    returns: Schema.Unknown,
  },
  Effect.fn(function* (payload: AsefExportPayload) {
    const opKey = `export.write/${payload.contractId}/${payload.digest}`;
    const artifactFile = nodePath.join(payload.exportDir, `${payload.contractId}.export.json`);

    // Step 1 checks：冻结合同摘要格式校验（候选门——不合格拒绝，零导出）
    const checksOk = yield* step(
      "checks",
      { returns: Schema.Boolean },
      Effect.sync(() => /^sha256:[0-9a-f]{64}$/.test(payload.digest) && payload.contractId.length > 0),
    );
    if (!checksOk) {
      return { ok: false, code: "CANDIDATE_REJECTED", opKey };
    }

    // Step 2 export_intent：先 BEGIN IMMEDIATE 再 SELECT（消除并发/重入读写竞态），效果账原键查证＋意图落库同事务
    const intent = yield* step(
      "export_intent",
      { returns: Schema.Unknown },
      Effect.sync((): { effectId: string; alreadyExecuted: boolean; resumableIntent: boolean; storedReceiptRef: string | null } => {
        const db: SqlDb = new DatabaseSync(payload.storePath);
        try {
          db.exec(`CREATE TABLE IF NOT EXISTS wf_effects (
            op_key TEXT PRIMARY KEY, effect_id TEXT NOT NULL, state TEXT NOT NULL,
            receipt_ref TEXT, attempts INTEGER NOT NULL DEFAULT 0, updated_utc TEXT NOT NULL)`);
          db.exec(`CREATE TABLE IF NOT EXISTS wf_outbox (
            effect_id TEXT PRIMARY KEY, op_key TEXT NOT NULL, status TEXT NOT NULL)`);
          db.exec("BEGIN IMMEDIATE");
          try {
            const row = db.prepare("SELECT effect_id, state, receipt_ref, attempts FROM wf_effects WHERE op_key = ?").get(opKey) as WfEffectRow | undefined;
            if (row?.state === "EXECUTED") {
              db.exec("COMMIT");
              const stored = row.receipt_ref && SHA256_RE.test(row.receipt_ref) ? row.receipt_ref : null;
              return { effectId: row.effect_id, alreadyExecuted: true, resumableIntent: false, storedReceiptRef: stored };
            }
            if (row?.state === "FROZEN_H4") {
              throw new Error("FROZEN_H4: 人工对账入口，禁止自动重试");
            }
            const now = new Date().toISOString();
            if (row && (row.state === "INTENT" || row.state === "RECEIPT_UNKNOWN")) {
              db.exec("COMMIT");
              return { effectId: row.effect_id, alreadyExecuted: false, resumableIntent: true, storedReceiptRef: row.receipt_ref };
            }
            const effectId = "wf-" + nodeCrypto.randomBytes(8).toString("hex");
            db.prepare("INSERT INTO wf_effects (op_key, effect_id, state, attempts, updated_utc) VALUES (?, ?, 'INTENT', 0, ?)").run(opKey, effectId, now);
            db.prepare("INSERT INTO wf_outbox (effect_id, op_key, status) VALUES (?, ?, 'pending')").run(effectId, opKey);
            db.exec("COMMIT");
            return { effectId, alreadyExecuted: false, resumableIntent: false, storedReceiptRef: null };
          } catch (e) {
            try { db.exec("ROLLBACK"); } catch { /* ignore */ }
            throw e;
          }
        } finally {
          db.close();
        }
      }),
    );

    // Step 3 export：磁盘原子写＋同合同同摘要幂等认领（保留首次写入的 exported_at 与原始字节）
    const artifact = yield* step(
      "export",
      { returns: Schema.Unknown },
      Effect.sync((): { skipped: boolean; receiptRef: string } => {
        if (intent.alreadyExecuted) {
          if (intent.storedReceiptRef) return { skipped: true, receiptRef: intent.storedReceiptRef };
          const adoptDone = readAdoptableArtifact(artifactFile, payload.contractId, payload.digest);
          if (adoptDone.ok) return { skipped: true, receiptRef: adoptDone.receiptRef };
          throw new Error("EFFECT_EXECUTED_BUT_ARTIFACT_MISSING: 效果账为 EXECUTED 但导出制品缺失或内容不符，转人工对账");
        }

        nodeFs.mkdirSync(payload.exportDir, { recursive: true });
        if (nodeFs.existsSync(artifactFile)) {
          const adopt = readAdoptableArtifact(artifactFile, payload.contractId, payload.digest);
          if (adopt.ok) {
            // 崩溃续跑或重复重入：制品已在且属于同一合同同一摘要 -> 认领原文件原回执摘要，不重新生成时间戳
            return { skipped: true, receiptRef: adopt.receiptRef };
          }
          throw new Error("EXPORT_CONFLICT: 同名制品存在但所属合同或合同摘要不同");
        }

        const artifactBody = JSON.stringify({
          contract_id: payload.contractId,
          digest: payload.digest,
          exported_at: new Date().toISOString(),
          target: "EXPORT_ONLY",
        }, null, 2);
        const tmp = `${artifactFile}.${process.pid}.tmp`;
        nodeFs.writeFileSync(tmp, artifactBody, "utf8");
        nodeFs.renameSync(tmp, artifactFile);
        return { skipped: false, receiptRef: sha256Hex(artifactBody) };
      }),
    );

    // Step 4 export_receipt：回执同事务落账（EXECUTED）＋清发件箱；已 EXECUTED 的首张真实回执永不覆盖
    const receipt = yield* step(
      "export_receipt",
      { returns: Schema.String },
      Effect.sync((): string => {
        const db: SqlDb = new DatabaseSync(payload.storePath);
        try {
          db.exec("BEGIN IMMEDIATE");
          try {
            const cur = db.prepare("SELECT effect_id, state, receipt_ref, attempts FROM wf_effects WHERE op_key = ?").get(opKey) as WfEffectRow | undefined;
            const now = new Date().toISOString();
            if (cur?.state === "EXECUTED" && cur.receipt_ref && SHA256_RE.test(cur.receipt_ref)) {
              db.prepare("DELETE FROM wf_outbox WHERE op_key = ?").run(opKey);
              db.exec("COMMIT");
              return cur.receipt_ref;
            }
            db.prepare("UPDATE wf_effects SET state = 'EXECUTED', receipt_ref = ?, attempts = attempts + 1, updated_utc = ? WHERE op_key = ?").run(artifact.receiptRef, now, opKey);
            db.prepare("DELETE FROM wf_outbox WHERE op_key = ?").run(opKey);
            db.exec("COMMIT");
            return artifact.receiptRef;
          } catch (e) {
            try { db.exec("ROLLBACK"); } catch { /* ignore */ }
            throw e;
          }
        } finally {
          db.close();
        }
      }),
    );

    // Step 5 evidence：回执必须是真实 sha256 制品摘要（拒绝 "already-executed" 占位或空回执）
    yield* step(
      "evidence",
      { returns: Schema.Boolean },
      Effect.sync(() => SHA256_RE.test(receipt)),
    );

    return {
      ok: true,
      opKey,
      receiptRef: receipt,
      resumed: intent.alreadyExecuted || intent.resumableIntent || artifact.skipped,
      exportDigest: receipt,
    };
  }),
);
