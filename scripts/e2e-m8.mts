// M8-06 E2E：同一 Run 双案例验证（登录案例＋仅 PRD 全新任务）。
// 统筹对话编排（M4-05/M6-02 先例）；DEV-023 预授权：T3-Test 仅开 PR＋GitHub Issues 工单回写。
// 阶段：S1 双案例接入（M8-02 规范化＋游标＋重投幂等）→ S2 起草＋跨 Harness 冻结（真实双腿）
// → S3 计划＋测试生成（M8-04/M8-05）→ S4 同 Run 流水线＋崩溃续跑（M8-01，T3 工作流）
// → S5 外部写入（DEV-023：GitHub Issues 回写＋T3-Test 仅开 PR）→ S6 全链事件索引＋离线包。
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { createIntake } from "../packages/intake/src/intake";
import { mergeSignals } from "../packages/intake/src/merge";
import { normalizeSignal } from "../packages/intake/src/normalize";
import { openCursorStore } from "../packages/intake/src/cursor";
import { extractDraft } from "../packages/drafting/src/draft";
import { reviewDraft, computeReviewDigest } from "../packages/drafting/src/review";
import { freezeDraft } from "../packages/drafting/src/freeze";
import { buildImplementationPlan } from "../packages/planning/src/plan";
import { snapshotBaseline } from "../packages/planning/src/baseline";
import { buildTestPlan, verifyProtection } from "../packages/testgen/src/testgen";

const AT = "2026-12-23T01:00:00Z";
const digestOf = (s: string) => "sha256:" + createHashHex(s);
import { createHash } from "node:crypto";
function createHashHex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

interface StageResult {
  stage: string;
  ok: boolean;
  detail: Record<string, unknown>;
}

const results: StageResult[] = [];

// ───────────────────────── S1：双案例接入 ─────────────────────────
// 案例 A：登录（六源形态，信封字段 snake_case——M8-02 规范化链路）
// 案例 B：仅 PRD 全新任务（最小两源：PRD＋无其他渠道）
function loginEnvelopes(): Record<string, unknown>[] {
  const base = {
    schema_version: "asef.signal/v2",
    project_id: "t3-asef-m86",
    source_instance: "docs",
    operation: "UPSERT",
    occurred_at: AT,
    received_at: AT,
    actor_ref: "coordinator",
    classification: "internal",
  };
  return [
    {
      ...base, signal_id: "m86-a-prd", source: "REQUIREMENT_DOC", source_object_id: "login-req",
      source_revision: "2", delivery_id: "m86-a-prd-d1", content_hash: digestOf("login-prd-v2"),
      links: ["github:T3-Test#2"],
      document: { title: "登录", status: "APPROVED", approval_ref: "approval-2", snapshot_ref: "snap-2",
        snapshot_sha256: digestOf("login-prd-v2"), locator: "§1", clause_id: "LOGIN-REQ-1",
        excerpt: "单击登录 3 秒内成功页且仅一次请求" },
    },
    {
      ...base, signal_id: "m86-a-min", source: "MINUTES", source_instance: "meeting", source_object_id: "min-86",
      source_revision: "1", delivery_id: "m86-a-min-d1", content_hash: digestOf("login-min"),
      excerpt: "决议：防连点必须保留（MIN-86-1 §2）",
    },
    {
      ...base, signal_id: "m86-a-bug", source: "BUG", source_instance: "tracker", source_object_id: "bug-86",
      source_revision: "1", delivery_id: "m86-a-bug-d1", content_hash: digestOf("login-bug"),
      excerpt: "双击登录重复提交（复现：repro-86）",
    },
    {
      ...base, signal_id: "m86-a-log", source: "LOG", source_instance: "svc", source_object_id: "log-86",
      source_revision: "1", delivery_id: "m86-a-log-d1", content_hash: digestOf("login-log"),
      excerpt: "400 clicks vs 18 submits（指纹 fp-login-86）",
    },
  ];
}

function prdOnlyEnvelopes(): Record<string, unknown>[] {
  const base = {
    schema_version: "asef.signal/v2",
    project_id: "t3-asef-m86",
    source: "REQUIREMENT_DOC",
    source_instance: "docs",
    source_object_id: "reset-pwd-req",
    operation: "UPSERT",
    occurred_at: AT,
    received_at: AT,
    actor_ref: "coordinator",
    classification: "internal",
  };
  return [
    {
      ...base, signal_id: "m86-b-prd", source_revision: "1", delivery_id: "m86-b-prd-d1",
      content_hash: digestOf("reset-pwd-prd-v1"), links: [],
      document: { title: "重置密码", status: "APPROVED", approval_ref: "approval-r1", snapshot_ref: "snap-r1",
        snapshot_sha256: digestOf("reset-pwd-prd-v1"), locator: "§1", clause_id: "PWD-REQ-1",
        excerpt: "重置链接 15 分钟内有效且仅能使用一次" },
    },
  ];
}

async function stage1(): Promise<boolean> {
  const intake = createIntake(() => AT);
  const cursorDir = "reports/M8/M8-06/evidence/cursors";
  const cursor = openCursorStore(path.join(cursorDir, "cursor.db"));

  const all = [...loginEnvelopes(), ...prdOnlyEnvelopes()];
  const statuses: Array<{ deliveryId: string; status: string }> = [];
  for (const env of all) {
    const r = intake.ingest(env) as { status: string; delivery_id?: string };
    statuses.push({ deliveryId: r.delivery_id ?? String((env as { delivery_id: string }).delivery_id), status: r.status });
  }

  // 重投幂等：案例 A PRD 信封原样重投 3 次 → DUPLICATE×3（R04/AC-34 语义在 M8 链路保持）
  const replayStatuses = [1, 2, 3].map(() => (intake.ingest(loginEnvelopes()[0]!) as { status: string }).status);
  const replayAllDuplicate = replayStatuses.every((s) => s === "DUPLICATE");

  // 游标推进（六源游标形态演示：github/docs/svc/tracker/meeting）
  cursor.advance("docs", "docs", "rev-2", AT);
  cursor.advance("github", "T3-Test", "issue-2", AT);

  const currentA = intake.getCurrent("t3-asef-m86", "docs", "login-req");
  const currentB = intake.getCurrent("t3-asef-m86", "docs", "reset-pwd-req");
  const mergedA = currentA ? mergeSignals([currentA]) : [];
  const mergedB = currentB ? mergeSignals([currentB]) : [];
  const clauseA = mergedA[0]?.requirementClauses?.[0]?.clauseId;
  const clauseB = mergedB[0]?.requirementClauses?.[0]?.clauseId;

  const ok =
    statuses.every((s) => s.status === "ACCEPTED") &&
    replayAllDuplicate &&
    clauseA === "LOGIN-REQ-1" &&
    clauseB === "PWD-REQ-1" &&
    cursor.get("github", "T3-Test") === "issue-2";

  results.push({
    stage: "S1-intake",
    ok,
    detail: {
      ingested: statuses,
      replayAllDuplicate,
      clauseA,
      clauseB,
      cursorGithub: cursor.get("github", "T3-Test"),
      normalizedSample: normalizeSignal(all[0]!).ok ? "ok" : "invalid",
    },
  });
  cursor.close();
  return ok;
}

// ───────────────────────── 编排 ─────────────────────────
async function main(): Promise<void> {
  await mkdir("reports/M8/M8-06/evidence", { recursive: true });
  await mkdir("reports/M8/M8-06/evidence/cursors", { recursive: true });
  const s1 = await stage1();
  await writeFile(
    "reports/M8/M8-06/evidence/stage-results.json",
    JSON.stringify({ at: new Date().toISOString(), results, stagesCompleted: results.filter((r) => r.ok).map((r) => r.stage) }, null, 2),
    "utf8",
  );
  console.log(`E2E-M8 PROGRESS: ${results.map((r) => `${r.stage}=${r.ok ? "OK" : "FAIL"}`).join(" ")}`);
  if (!s1) process.exit(1);
  console.log("S1 done - stages 2-6 continue in next build iteration");
}

const runningDirectly = existsSync("scripts/e2e-m8.mts") && process.argv[1] !== undefined;
main().catch((err) => {
  console.error("E2E-M8 FATAL:", err);
  process.exit(1);
});
void runningDirectly;
