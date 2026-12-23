// asef-export v1 —— M8-01/M8-06：唯一 T3 主流程的 EXPORT_ONLY 版本化定义（自包含，无跨目录导入）。
// 语义（评审 §5.1/§5.2）：意图→发件箱→执行→回执 同 SQLite 事务化；opKey 稳定（契约 ID＋摘要）；
// 重启/重跑按原键查证——外部导出恰好一次；Run/Step 结构留证据。无独立推进定时器。
// 宿主约定（v0.1.16+ 实测，参照 workflows/m0-counter.ts）：Schema/Effect/Option 为环境全局，
// T3 只提供 workflow/step/ask/stop/title；注册名＝workflow() 第一个参数。
import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string) => SqlDb };
const nodeFs = require_("node:fs") as typeof import("node:fs");
const nodePath = require_("node:path") as typeof import("node:path");
const nodeCrypto = require_("node:crypto") as typeof import("node:crypto");

declare const T3: any;
declare const Schema: any;
declare const Effect: any;

const { workflow, step } = T3;

export const workflowName = "asef-export";
export const workflowVersion = "v1";
export const steps = ["checks", "export_intent", "export", "export_receipt", "evidence"] as const;

export interface AsefExportPayload {
  storePath: string;   // 效果账 SQLite 文件（效果账跨 Run 持久）
  exportDir: string;   // 导出目录（EXPORT_ONLY 本地导出）
  contractId: string;
  digest: string;      // 冻结合同摘要（受测对象版本）
}

interface SqlStmt { run(...p: unknown[]): unknown; get(...p: unknown[]): unknown; }
interface SqlDb { exec(sql: string): void; prepare(sql: string): SqlStmt; close(): void; }

interface WfEffectRow { effect_id: string; state: string; receipt_ref: string | null; attempts: number; }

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

    // Step 1 checks：冻结合同摘要格式校验（候选门——不合格拒绝，零导出）
    const checksOk = yield* step(
      "checks",
      { returns: Schema.Boolean },
      Effect.sync(() => /^sha256:[0-9a-f]{64}$/.test(payload.digest) && payload.contractId.length > 0),
    );
    if (!checksOk) {
      return { ok: false, code: "CANDIDATE_REJECTED", opKey };
    }

    // Step 2 export_intent：效果账原键查证＋意图落库（同事务）
    const intent = yield* step(
      "export_intent",
      { returns: Schema.Unknown },
      Effect.sync((): { effectId: string; alreadyExecuted: boolean; resumableIntent: boolean } => {
        const db: SqlDb = new DatabaseSync(payload.storePath);
        try {
          db.exec(`CREATE TABLE IF NOT EXISTS wf_effects (
            op_key TEXT PRIMARY KEY, effect_id TEXT NOT NULL, state TEXT NOT NULL,
            receipt_ref TEXT, attempts INTEGER NOT NULL DEFAULT 0, updated_utc TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS wf_outbox (
            effect_id TEXT PRIMARY KEY, op_key TEXT NOT NULL, status TEXT NOT NULL);`);
          const now = new Date().toISOString();
          const row = db.prepare("SELECT effect_id, state, receipt_ref, attempts FROM wf_effects WHERE op_key = ?").get(opKey) as WfEffectRow | undefined;
          if (row?.state === "EXECUTED") {
            return { effectId: row.effect_id, alreadyExecuted: true, resumableIntent: false };
          }
          if (row?.state === "INTENT" || row?.state === "RECEIPT_UNKNOWN") {
            return { effectId: row.effect_id, alreadyExecuted: false, resumableIntent: true };
          }
          if (row?.state === "FROZEN_H4") {
            throw new Error("FROZEN_H4: 人工对账入口，禁止自动重试");
          }
          const effectId = "wf-" + nodeCrypto.randomBytes(8).toString("hex");
          db.exec("BEGIN IMMEDIATE");
          db.prepare("INSERT INTO wf_effects (op_key, effect_id, state, attempts, updated_utc) VALUES (?, ?, 'INTENT', 0, ?)").run(opKey, effectId, now);
          db.prepare("INSERT INTO wf_outbox (effect_id, op_key, status) VALUES (?, ?, 'pending')").run(effectId, opKey);
          db.exec("COMMIT");
          return { effectId, alreadyExecuted: false, resumableIntent: false };
        } finally {
          db.close();
        }
      }),
    );

    // Step 3 export：写导出制品（磁盘幂等——同 digest 文件已在则跳过写入；回执引用＝制品摘要）
    const artifact = yield* step(
      "export",
      { returns: Schema.Unknown },
      Effect.sync((): { skipped: boolean; receiptRef: string } => {
        if (intent.alreadyExecuted) {
          return { skipped: true, receiptRef: "already-executed" };
        }
        nodeFs.mkdirSync(payload.exportDir, { recursive: true });
        const file = nodePath.join(payload.exportDir, `${payload.contractId}.export.json`);
        const artifactBody = JSON.stringify({
          contract_id: payload.contractId,
          digest: payload.digest,
          exported_at: new Date().toISOString(),
          target: "EXPORT_ONLY",
        }, null, 2);
        const artifactDigest = "sha256:" + nodeCrypto.createHash("sha256").update(artifactBody, "utf8").digest("hex");
        if (nodeFs.existsSync(file)) {
          const existing = nodeFs.readFileSync(file, "utf8");
          const existingDigest = "sha256:" + nodeCrypto.createHash("sha256").update(existing, "utf8").digest("hex");
          if (existingDigest === artifactDigest) {
            return { skipped: true, receiptRef: artifactDigest }; // 崩溃续跑：制品已在且摘要一致＝导出已发生
          }
          throw new Error("EXPORT_CONFLICT: 同名制品存在但摘要不同（opKey 应已不同）");
        }
        nodeFs.writeFileSync(file, artifactBody, "utf8");
        return { skipped: false, receiptRef: artifactDigest };
      }),
    );

    // Step 4 export_receipt：回执同事务落账（EXECUTED）＋清发件箱
    const receipt = yield* step(
      "export_receipt",
      { returns: Schema.String },
      Effect.sync((): string => {
        const db: SqlDb = new DatabaseSync(payload.storePath);
        try {
          const receiptRef = artifact.skipped && artifact.receiptRef === "already-executed"
            ? "already-executed"
            : artifact.receiptRef;
          const now = new Date().toISOString();
          db.exec("BEGIN IMMEDIATE");
          db.prepare("UPDATE wf_effects SET state = 'EXECUTED', receipt_ref = ?, attempts = attempts + 1, updated_utc = ? WHERE op_key = ?").run(receiptRef, now, opKey);
          db.prepare("DELETE FROM wf_outbox WHERE op_key = ?").run(opKey);
          db.exec("COMMIT");
          return receiptRef;
        } finally {
          db.close();
        }
      }),
    );

    // Step 5 evidence
    yield* step(
      "evidence",
      { returns: Schema.Boolean },
      Effect.sync(() => receipt.length > 0),
    );

    return {
      ok: true,
      opKey,
      receiptRef: receipt,
      resumed: intent.resumableIntent || (artifact.skipped && artifact.receiptRef !== "already-executed") || artifact.skipped,
      exportDigest: artifact.receiptRef,
    };
  }),
);
