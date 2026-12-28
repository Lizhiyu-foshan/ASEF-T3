// R4 共享主流程的确定性程序操作集（由 r4-pipeline-program.mts 的 dispatchProgram 暴露给 T3 step）。
// 全部幂等/可恢复：SQLite 同事务或原子文件写；业务回执阶段单调推进且保留首张回执时间；每个动作回执写入 action_journal。
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, createReadStream, readdirSync, statSync } from "node:fs";
import path, { join } from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { grantPermit, revokeActivePermits, validateCandidatePermit, ensurePermitSchema } from "./r4-permit-ledger.mts";
import { openActionJournal, evaluateUnresolvedOperations } from "../../packages/ledger/src/action-journal.ts";
import { resolveRoleRoute, resolveFallbackProfileChain, resolveParallelExecutionMode, assignParallelWorkerRoles } from "../../packages/runtime/src/flow/config-router.ts";
import { writeSpecWiki, formatWikiLinkForDecisionCard } from "../../packages/drafting/src/spec-wiki.ts";
import type { SpecPackageInput, SpecRequirement, SpecAc, SpecWorkItem, SpecSource, SpecClaim } from "../../packages/drafting/src/spec-package.ts";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string) => SqlDb };
interface SqlStmt { run(...p: unknown[]): { changes?: number | bigint }; get(...p: unknown[]): unknown; all(...p: unknown[]): unknown[]; }
interface SqlDb { exec(sql: string): void; prepare(sql: string): SqlStmt; close(): void; }

const STAGES = ["QUEUED", "DISPATCHED", "BUSINESS_CONSUMED", "AWAITING_DECISION", "DELIVERED", "ACCEPTED"];

/** 规范化模型输出的 unified diff 文本：剥离 ```diff/``` 围栏与首行 --- 之前的解释文字，规范换行。 */
export function normalizePatchText(raw: unknown): string {
  let s = String(raw ?? "").replace(/\r\n/g, "\n").trim();
  if (!s) return "";
  // 提取 ```diff ... ``` 或 ``` ... ``` 代码块中的内容（若存在）
  const fence = /```(?:diff|patch)?\s*\n([\s\S]*?)```/.exec(s);
  if (fence && fence[1] && fence[1].includes("---")) s = fence[1].trim();
  // 去掉首个 diff --git 或 --- 之前的自然语言说明
  const lines = s.split("\n");
  const startIdx = lines.findIndex((l) => l.startsWith("diff --git ") || l.startsWith("--- "));
  if (startIdx > 0) s = lines.slice(startIdx).join("\n");
  return s.trimEnd() + "\n";
}

export function sha256Hex(s: string | Buffer): string {
  return createHash("sha256").update(s).digest("hex");
}

export function atomicWriteJson(fp: string, data: unknown): void {
  mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.${process.pid}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  renameSync(tmp, fp);
}

/** 从持久信封提取人类可读需求正文（通用字段识别，不绑定业务场景）。 */
export function extractRequirementTextFromEnvelope(env: unknown): string {
  if (env === null || env === undefined) return "";
  if (typeof env === "string") return env.trim();
  if (typeof env !== "object") return String(env);
  const o = env as Record<string, unknown>;
  const parts: string[] = [];
  const title = o.title ?? o.subject ?? o.summary;
  if (typeof title === "string" && title.trim()) parts.push(`标题：${title.trim()}`);
  for (const k of ["body", "text", "content", "markdown", "description", "message", "detail", "requirement"]) {
    const v = o[k];
    if (typeof v === "string" && v.trim() && !parts.some((p) => p.includes(v.trim().slice(0, 30)))) {
      parts.push(v.trim());
    }
  }
  if (o.labels) parts.push(`标签：${JSON.stringify(o.labels)}`);
  if (o.intake && typeof o.intake === "object") {
    const it = o.intake as Record<string, unknown>;
    if (it.businessKey) parts.push(`业务键：${String(it.businessKey)}`);
  }
  if (parts.length > 0) return parts.join("\n");
  return JSON.stringify(o).slice(0, 4000);
}

export { filterClarifyQuestionsForUser } from "../../packages/drafting/src/clarify-policy.ts";

export function readBaselineCodeExcerpt(input: { dir: string; maxChars?: number }) {
  const rootDir = String(input.dir ?? "");
  const maxChars = Math.max(100, Number(input.maxChars) || 16000);
  const files: string[] = [];
  const walk = (rel: string) => {
    const abs = join(rootDir, rel);
    if (!existsSync(abs)) return;
    let entries: string[] = [];
    try { entries = readdirSync(abs).sort(); } catch { return; }
    for (const e of entries) {
      if (e === "node_modules" || e === ".git" || e === "data" || e === "dist") continue;
      const childRel = rel ? rel + "/" + e : e;
      const childAbs = join(rootDir, childRel);
      let st; try { st = statSync(childAbs); } catch { continue; }
      if (st.isDirectory()) walk(childRel);
      else if (/\.(js|mjs|cjs|ts)$/.test(e) && !/\.test\.[cm]?[jt]s$/.test(e) && !childRel.startsWith("test")) files.push(childRel);
    }
  };
  for (const top of ["src", "lib"]) walk(top);
  let text = "", truncated = false;
  const filesIncluded: string[] = [];
  for (const rel of files) {
    const fp = join(rootDir, rel.replace(/\//g, path.sep));
    let content = "";
    try { content = readFileSync(fp, "utf8"); } catch { continue; }
    const chunk = `--- ${rel} ---\n${content}\n\n`;
    if (text.length + chunk.length > maxChars) {
      const remain = maxChars - text.length;
      if (remain > 0) text += chunk.slice(0, remain);
      truncated = true;
      break;
    }
    text += chunk;
    filesIncluded.push(rel);
  }
  return { ok: true, text: text.slice(0, maxChars), truncated, filesIncluded };
}

export function collectTaskEvidenceTexts(inboxDbPath: string, taskId: string, excludeOutboxId?: string): Array<{ outboxId: string; sourceInstance: string; revision: string; text: string }> {
  const db = new DatabaseSync(inboxDbPath);
  try {
    const rows = db.prepare(
      "SELECT e.outbox_id, e.inbox_event_id, i.source_instance, i.revision, i.payload_json FROM task_evidence e LEFT JOIN inbox_event i ON i.id = e.inbox_event_id WHERE e.task_id = ? ORDER BY e.created_at ASC",
    ).all(taskId) as Array<Record<string, unknown>>;
    return rows
      .filter((r) => String(r.outbox_id) !== excludeOutboxId)
      .map((r) => ({
        outboxId: String(r.outbox_id),
        sourceInstance: String(r.source_instance ?? ""),
        revision: String(r.revision ?? ""),
        text: extractRequirementTextFromEnvelope(r.payload_json ? JSON.parse(String(r.payload_json)) : null),
      }))
      .filter((r) => r.text.length > 0);
  } finally {
    db.close();
  }
}

/** 源仓或 bundle 的快照（用于证明全过程未改动源仓/源包）。 */
export function snapshotSourceRef(sourceRef: string): { head: string; porcelain: string } {
  if (sourceRef.endsWith(".bundle") && existsSync(sourceRef)) {
    return { head: "bundle-sha256:" + sha256Hex(readFileSync(sourceRef)), porcelain: "" };
  }
  const r1 = spawnSync("git", ["rev-parse", "HEAD"], { cwd: sourceRef, encoding: "utf8", timeout: 20000 });
  const r2 = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: sourceRef, encoding: "utf8", timeout: 20000 });
  return { head: (r1.stdout || "").trim(), porcelain: r2.stdout || "" };
}

/** 更新业务回执（阶段按 STAGES 单调不倒退，保留首张回执 run_id 与原 detail 字段合并）与 active_task.state。 */
export function updateBusinessStateOp(input: {
  inboxDbPath: string;
  outboxId?: string;
  businessKey: string;
  taskId: string;
  activeTaskState?: string;
  businessStage?: string;
  advanceAllForBusinessKey?: boolean;
  stateDir?: string;
  detail?: Record<string, unknown>;
}) {
  ensurePermitSchemaSafe(input.inboxDbPath);
  const now = new Date().toISOString();
  const db = new DatabaseSync(input.inboxDbPath);
  try {
    db.exec("BEGIN IMMEDIATE");
    const upsertOne = (obId: string) => {
      const stage = input.businessStage ?? "BUSINESS_CONSUMED";
      const cur = db.prepare("SELECT stage, run_id, detail_json FROM business_receipt WHERE outbox_id = ?").get(obId) as { stage: string; run_id: string | null; detail_json: string | null } | undefined;
      const curIdx = cur ? STAGES.indexOf(cur.stage) : -1;
      const nextIdx = STAGES.indexOf(stage);
      const finalStage = cur && curIdx > nextIdx ? cur.stage : stage;
      const prevDetail = cur?.detail_json ? JSON.parse(cur.detail_json) : {};
      const mergedDetail = { ...(prevDetail && typeof prevDetail === "object" ? prevDetail : {}), ...(input.detail ?? {}), lastStateUpdateUtc: now };
      db.prepare(
        "INSERT INTO business_receipt (outbox_id, business_key, stage, run_id, detail_json, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(outbox_id) DO UPDATE SET stage = excluded.stage, run_id = COALESCE(business_receipt.run_id, excluded.run_id), detail_json = excluded.detail_json, updated_at = excluded.updated_at",
      ).run(obId, input.businessKey, finalStage, cur?.run_id ?? null, JSON.stringify(mergedDetail), now);
    };
    if (input.advanceAllForBusinessKey) {
      const rows = db.prepare("SELECT outbox_id FROM business_receipt WHERE business_key = ?").all(input.businessKey) as Array<{ outbox_id: string }>;
      for (const r of rows) upsertOne(String(r.outbox_id));
      if (input.outboxId && !rows.some((r) => String(r.outbox_id) === input.outboxId)) upsertOne(input.outboxId);
    } else if (input.businessStage || input.outboxId) {
      upsertOne(input.outboxId ?? "");
    }
    if (input.activeTaskState) {
      db.prepare("UPDATE active_task SET state = ?, updated_at = ? WHERE business_key = ?").run(input.activeTaskState, now, input.businessKey);
    }
    db.exec("COMMIT");
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch { /* ignore */ }
    throw e;
  } finally {
    db.close();
  }

  if (input.stateDir) {
    const fp = join(input.stateDir, "tasks", `${input.taskId}.json`);
    let prev: Record<string, unknown> = {};
    if (existsSync(fp)) { try { prev = JSON.parse(readFileSync(fp, "utf8")); } catch { prev = {}; } }
    const history = Array.isArray(prev.stageHistory) ? [...prev.stageHistory] : [];
    history.push({ at: now, stage: input.businessStage ?? input.activeTaskState ?? prev.state, note: input.detail?.note ?? input.detail?.code ?? "" });
    atomicWriteJson(fp, {
      ...prev,
      ...(input.detail ?? {}),
      taskId: input.taskId,
      businessKey: input.businessKey,
      ...(input.activeTaskState ? { state: input.activeTaskState } : {}),
      ...(input.businessStage ? { businessStage: input.businessStage } : {}),
      stageHistory: history,
      updatedAt: now,
    });
  }
  return { ok: true, updatedAt: now };
}

function ensurePermitSchemaSafe(inboxDbPath: string): void {
  const db = new DatabaseSync(inboxDbPath);
  try { ensurePermitSchema(db); } finally { db.close(); }
}

/** 带完整 intent + 非空回执 + 授权引用的动作入账（保证 action_journal 可复算且无未决遗留）。 */
export function recordActionWithReceiptOp(input: {
  journalDbPath: string;
  actionId: string;
  triggerSource: string;
  initiator: string;
  actorKind: string;
  action: string;
  authorizationRef: string;
  objectRef: string;
  idempotencyKey: string;
  receiptRef: string;
  detail?: unknown;
  receiptJson?: unknown;
}) {
  const tsUtc = new Date().toISOString();
  const j = openActionJournal(input.journalDbPath);
  try {
    j.recordIntent({
      actionId: input.actionId, tsUtc, triggerSource: input.triggerSource, initiator: input.initiator,
      actorKind: input.actorKind, action: input.action, authorizationRef: input.authorizationRef,
      objectRef: input.objectRef, idempotencyKey: input.idempotencyKey, detail: input.detail ?? null,
    });
    j.recordReceipt(input.actionId, {
      status: "CONFIRMED", receiptRef: input.receiptRef, tsUtc,
      receiptJson: input.receiptJson ?? { receiptRef: input.receiptRef },
    });
  } finally {
    j.close();
  }
  return { ok: true, actionId: input.actionId, tsUtc };
}

/** 写人类门决策落盘回执 + 入 action_journal（actorKind=human，action 含 DECISION，供 evaluateUnresolvedOperations 单列展示）。 */
export function recordHumanDecisionOp(input: {
  workRoot: string;
  journalDbPath: string;
  askName: string;
  gate: string; // H1 | H2 | H3 | CLARIFY
  taskId: string;
  businessKey: string;
  choice: string;
  reason?: string | null;
  answeredBy?: string | null;
  answeredAt?: string | null;
  authRef: string;
  binding: Record<string, unknown>; // packageHash / contractHash / candidateSha / protectedDigest 等绑定摘要
}) {
  const receiptPath = join(input.workRoot, "receipts", `decision-${input.askName}.json`);
  const receipt = {
    kind: "HUMAN_GATE_DECISION_RECEIPT",
    gate: input.gate,
    askName: input.askName,
    taskId: input.taskId,
    businessKey: input.businessKey,
    choice: input.choice,
    reason: input.reason ?? "",
    answeredBy: input.answeredBy ?? "t3-workflow-signal",
    answeredAt: input.answeredAt ?? new Date().toISOString(),
    recordedAtUtc: new Date().toISOString(),
    binding: input.binding,
    authRef: input.authRef,
  };
  atomicWriteJson(receiptPath, receipt);
  const isClarify = input.gate === "CLARIFY";
  recordActionWithReceiptOp({
    journalDbPath: input.journalDbPath,
    actionId: `act-${sha256Hex(`${input.taskId}|${input.askName}`).slice(0, 20)}`,
    triggerSource: "t3-workflow-ask",
    initiator: input.answeredBy ?? "human-user",
    actorKind: "human",
    action: isClarify ? "CLARIFY_ANSWER" : `${input.gate}_DECISION`,
    authorizationRef: input.authRef,
    objectRef: `${input.taskId}:${input.askName}`,
    idempotencyKey: `idem-${input.taskId}-${input.askName}`,
    receiptRef: receiptPath,
    detail: { choice: input.choice, reason: input.reason ?? "", binding: input.binding },
    receiptJson: { choice: input.choice, reason: input.reason ?? "", receiptPath },
  });
  return { ok: true, receiptPath, receipt };
}

export function auditJournalOp(input: { journalDbPath: string; t3OpenQuestions?: unknown[] }) {
  const j = openActionJournal(input.journalDbPath);
  try {
    const entries = j.listEntries();
    const evalRes = evaluateUnresolvedOperations({
      journal: entries,
      unacknowledgedOutbox: [],
      t3OpenQuestions: input.t3OpenQuestions ?? [],
    });
    return { ok: evalRes.pass, ...evalRes, totalEntries: entries.length };
  } finally {
    j.close();
  }
}

export function resolveRoutesOp(input: {
  automation: Record<string, unknown>;
  roleProfiles: Record<string, unknown>;
  step: string;
  roleOverride?: string;
}) {
  try {
    const automation = input.automation as never;
    const roleProfiles = { ...((input.roleProfiles ?? {}) as Record<string, unknown>), ...((input.automation?.extra_profiles ?? {}) as Record<string, unknown>) } as never;
    const primary = resolveRoleRoute(input.step, automation, roleProfiles, input.roleOverride ? { roleOverride: input.roleOverride } : {});
    const chain = resolveFallbackProfileChain(primary, automation, roleProfiles);
    return {
      ok: true,
      primary,
      chain: chain.map((r) => ({ ...r, routeReadable: `${r.role}: ${r.providerInstance}/${r.model} (${r.runtimeMode})` })),
      runtimeModeGuardNote: "full-access 一律被主流程禁用并替换为非 full-access 档位",
    };
  } catch (e: any) {
    return { ok: false, code: String(e?.code ?? "ROUTE_RESOLVE_ERROR"), error: String(e?.message ?? e), chain: [] };
  }
}

export function resolveParallelPlanOp(input: {
  tasks: Array<{ taskId: string; writePaths: string[] }>;
  parallelCfg: Record<string, unknown>;
}) {
  const par = resolveParallelExecutionMode(input.tasks, input.parallelCfg as never);
  const slotRoleByTask = assignParallelWorkerRoles(input.tasks, par.effectiveMode, (input.parallelCfg ?? {}).worker_roles);
  return { ok: true, ...par, slotRoleByTask };
}

export function grantPermitOp(input: Record<string, unknown>) {
  const db = new DatabaseSync(String(input.inboxDbPath));
  try {
    ensurePermitSchema(db);
    let rev = input.revision !== undefined && input.revision !== null ? String(input.revision) : "";
    if (!rev) {
      const t = db.prepare("SELECT current_revision FROM active_task WHERE business_key = ?").get(String(input.businessKey)) as { current_revision: string } | undefined;
      rev = t ? String(t.current_revision) : "1";
    }
    const r = grantPermit(db, {
      businessKey: String(input.businessKey), taskId: String(input.taskId),
      permitId: String(input.permitId), revision: rev,
      packageHash: String(input.packageHash), contractHash: String(input.contractHash),
      attemptId: String(input.attemptId),
    });
    return { ...r, revision: rev } as unknown as Record<string, unknown>;
  } finally { db.close(); }
}

/** 把通过程序校验的模型 Spec-Package 发布到扁平短目录并生成互链 Wiki（DEV-031/DEV-032：短路径、MD 查阅、卡片可点击 file:/// 链接）。 */
export function publishSpecForReviewOp(input: {
  specDir: string; publishRoot: string; slug: string; round: number;
  taskId: string; businessKey: string; projectId: string; sourceText: string; clarifyText: string;
}) {
  const safeSlug = String(input.slug || input.taskId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || input.taskId.slice(0, 12);
  const publishDir = join(input.publishRoot, safeSlug, `r${input.round}`);
  mkdirSync(publishDir, { recursive: true });
  for (const f of ["spec.json", "acceptance.json", "plan.json"]) {
    const src = join(input.specDir, f);
    if (existsSync(src)) writeFileSync(join(publishDir, f), readFileSync(src, "utf8"));
  }
  const spec = JSON.parse(readFileSync(join(publishDir, "spec.json"), "utf8")) as Record<string, unknown>;
  const accRaw = JSON.parse(readFileSync(join(publishDir, "acceptance.json"), "utf8"));
  const accArr: Array<Record<string, unknown>> = Array.isArray(accRaw) ? accRaw : (accRaw.acceptance_criteria ?? []);
  const plan = JSON.parse(readFileSync(join(publishDir, "plan.json"), "utf8")) as { tasks?: Array<Record<string, unknown>> };
  const nonGoals = Array.isArray(spec.non_goals) ? (spec.non_goals as unknown[]).map(String) : [];
  const constraints = Array.isArray(spec.constraints) ? (spec.constraints as unknown[]).map(String) : [];
  const apiRoutes = Array.isArray(spec.apiRoutes) ? (spec.apiRoutes as unknown[]).map(String) : [];

  const sources: SpecSource[] = [{ id: "src-main", sourceType: "INTAKE_EVENT", objectRef: input.businessKey, revision: "1", excerpt: input.sourceText.slice(0, 1500) }];
  const rawReqs = Array.isArray(spec.requirements) ? (spec.requirements as Array<Record<string, unknown>>) : [];
  const requirements: SpecRequirement[] = rawReqs.length
    ? rawReqs.map((r, i) => ({
      id: String(r.id ?? `REQ-${i + 1}`), user: String(r.user ?? "业务用户"), scenario: String(r.scenario ?? (input.clarifyText.slice(0, 300) || "见来源")),
      text: String(r.text ?? r.description ?? ""), priority: (r.priority === "SHOULD" || r.priority === "MAY" ? r.priority : "MUST") as "MUST" | "SHOULD" | "MAY",
      rationale: String(r.rationale ?? "来源需求与澄清结论"), claimRefs: ["cl-1"],
    }))
    : accArr.map((a, i) => ({
      id: `REQ-${i + 1}`, user: "业务用户", scenario: String(a.given ?? "见规格"), text: String(a.when ?? "") + " → " + String(a.then ?? ""),
      priority: "MUST" as const, rationale: "由已验收条款与澄清结论归纳", claimRefs: ["cl-1"],
    }));
  const claims: SpecClaim[] = [
    { id: "cl-1", kind: "REQUIREMENT", text: input.sourceText.slice(0, 800), sourceRefs: ["src-main"] },
    ...(input.clarifyText ? [{ id: "cl-clarify", kind: "ASSUMPTION" as const, text: "澄清问答：\n" + input.clarifyText, sourceRefs: ["src-main"] }] : []),
  ];
  const acs: SpecAc[] = accArr.map((a, i) => ({
    id: String(a.id ?? a.ac_id ?? `AC-${i + 1}`),
    requirementIds: requirements.length ? [requirements[i % requirements.length]!.id] : [],
    given: String(a.given ?? ""), when: String(a.when ?? ""), then: String(a.then ?? ""),
    stage: "M8", judge: "RULE", mandatory: a.mandatory !== false,
  }));
  const workItems: SpecWorkItem[] = (plan.tasks ?? []).map((t, i) => {
    const wp = Array.isArray(t.writePaths) ? (t.writePaths as unknown[]).map(String) : [];
    return {
      id: String(t.taskId ?? `t-${i + 1}`), title: String(t.title ?? t.taskId ?? `task-${i + 1}`),
      dependsOn: Array.isArray(t.dependsOn) ? (t.dependsOn as unknown[]).map(String) : [],
      readScope: wp, writeScope: wp, acIds: acs.map((a) => a.id),
    };
  });

  const pkgInput: SpecPackageInput = {
    projectId: input.projectId || "local-project", proposalSlug: safeSlug, revision: input.round,
    goal: String(spec.goal ?? spec.objective ?? "未命名目标"), nonGoals: nonGoals.length ? [...nonGoals, ...constraints] : [...nonGoals, ...constraints, ...(apiRoutes.length ? [`声明 API 路由：${apiRoutes.join("；")}`] : [])],
    sources, claims, requirements, acs, workItems,
    ...(constraints.length ? { constraints } : {}),
  };
  const wiki = writeSpecWiki(pkgInput, publishDir);
  const wikiLink = formatWikiLinkForDecisionCard(wiki.indexPath);
  // 覆盖写扁平发布目录内的 spec-review.md（含链接说明），绝不改模型草稿原件
  const summaryMdPath = join(publishDir, "spec-review.md");
  writeFileSync(summaryMdPath, [
    `# ${pkgInput.goal}`,
    "",
    `- 规格包 Wiki 首页：[index.md](./index.md)（互链页面：01-requirements / 02-acceptance / 03-work-items / 04-sources）`,
    `- 机器规格：\`spec.json\`、\`acceptance.json\`、\`plan.json\``,
    `- 非目标：${nonGoals.join("；") || "见 spec.json"}`,
    "",
    "## 验收标准（AC）",
    ...acs.map((a) => `- **${a.id}**：GIVEN ${a.given} / WHEN ${a.when} / THEN ${a.then}`),
    "",
    "## 开发任务与写域",
    ...workItems.map((w) => `- **${w.id}**（${w.title}）：写域 \`${w.writeScope.join(", ")}\`；依赖 ${w.dependsOn.join(", ") || "无"}`),
    "",
  ].join("\n"), "utf8");
  return { ok: true, publishDir, wikiDir: wiki.wikiDir, indexPath: wiki.indexPath, wikiLink, summaryMdPath, pages: wiki.pages };
}

export function checkRevisionStateOp(input: { inboxDbPath: string; taskId: string; baseRevision: string }) {
  const db = new DatabaseSync(String(input.inboxDbPath));
  try {
    ensurePermitSchema(db);
    const srcs = db.prepare("SELECT source_instance, object_id, current_revision FROM task_source_ref WHERE task_id = ?").all(String(input.taskId)) as Array<{ source_instance: string; object_id: string; current_revision: string }>;
    const cmpNum = (a: string, b: string) => {
      const na = Number(a), nb = Number(b);
      if (a.trim() !== "" && b.trim() !== "" && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a === b ? 0 : a < b ? -1 : 1;
    };
    const advanced = srcs.filter((s) => cmpNum(String(s.current_revision), String(input.baseRevision)) > 0);
    const revocations = db.prepare("SELECT from_revision, to_revision, reason, revoked_at FROM permit_revocations WHERE business_key = (SELECT business_key FROM active_task WHERE task_id = ?) ORDER BY revoked_at ASC").all(String(input.taskId)) as Array<Record<string, unknown>>;
    const activePermits = db.prepare("SELECT COUNT(*) AS c FROM write_permits WHERE task_id = ? AND revoked_at_ms IS NULL").get(String(input.taskId)) as { c: number };
    return {
      ok: true,
      baseRevision: String(input.baseRevision),
      sourceRevisions: srcs,
      hasAdvancedRevision: advanced.length > 0,
      advancedSources: advanced,
      revocationCount: revocations.length,
      activePermitCount: Number(activePermits?.c ?? 0),
    };
  } finally { db.close(); }
}

export function revokePermitsOp(input: Record<string, unknown>) {
  const db = new DatabaseSync(String(input.inboxDbPath));
  try {
    ensurePermitSchema(db);
    const r = revokeActivePermits(db, String(input.businessKey), String(input.reason ?? "PERMIT_REVOKED_BY_FLOW"));
    return r as unknown as Record<string, unknown>;
  } finally { db.close(); }
}

export function checkCandidatePermitOp(input: Record<string, unknown>) {
  const db = new DatabaseSync(String(input.inboxDbPath));
  try {
    ensurePermitSchema(db);
    // 时间基准必须取自沙箱外 Node 子进程的真实纪元时钟（T3 工作流 VM 内 Date.now 是虚拟时钟）
    const realNowMs = Date.now();
    const r = validateCandidatePermit(db, {
      businessKey: String(input.businessKey), permitId: String(input.permitId),
      attemptId: String(input.attemptId), candidateRevision: String(input.candidateRevision),
      candidateFinishedAtMs: realNowMs,
    });
    return { ...r, checkedAtMsRealClock: realNowMs, ok: r.accepted } as unknown as Record<string, unknown>;
  } finally { db.close(); }
}
