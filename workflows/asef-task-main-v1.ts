// asef-task-main v1 —— R4 共享任务主流程（DEV-033，ADR-DEV-03：T3 主干唯一推进权）。
// 自包含工作流脚本（T3 按单文件加载，不跨目录 import 业务模块；程序确定性计算通过 T3 step 调 r4-pipeline-program.mts 执行）。
//
// 边界与纪律：
//   - 输入只收持久化事件引用（inboxDbPath + outboxId + deliveryId），绝不直接信任外部裸业务正文；
//   - 前两步与 asef-intake 相同（原子认领 businessKey / 跨源链接 / 补证追加 / 修订撤销许可转 AWAITING_DECISION）：
//     非新业务键（已有活动任务）只追加证据并结束本 Run，绝不重复派工；
//   - 业务推进、分支、循环、H1/H2/H3 正式决定（ask）、Agent 调用（agent.try，支持配置回退链）全部在 T3 Run 内；
//     步骤名按 round/attempt 索引唯一化，全部返回值 JSON 可序列化，保证 T3 重放确定性；
//   - runtimeMode 严禁 full-access（即便配置写了也强制替换为 auto-accept-edits）；
//   - 测试与实现分开授权（test 角色独立编写 test-intents.json，保护套件在实现者写域之外，每次运行由原件复制覆盖）；
//   - 交付上限 EXPORT_ONLY：只产出本地 bundle/patch/manifest，不推送远端、不合并、不部署；H3 未 approve 绝不标 ACCEPTED。

import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string) => SqlDb };

declare const T3: any;
declare const Schema: any;
declare const Effect: any;
declare const Option: any;

const { workflow, step, agent, ask, title } = T3;

export const workflowName = "asef-task-main";
export const workflowVersion = "v1";

interface SqlStmt { run(...p: unknown[]): { changes?: number | bigint }; get(...p: unknown[]): unknown; all(...p: unknown[]): unknown[]; }
interface SqlDb { exec(sql: string): void; prepare(sql: string): SqlStmt; close(): void; }

function sha256Hex(s: string): string {
  return crypto.createHash("sha256").update(s, "utf8").digest("hex");
}

function safeJson<T = any>(v: T): T {
  return JSON.parse(JSON.stringify(v === undefined ? null : v));
}

function safeRuntimeMode(mode: unknown, providerInstance?: string): string {
  if (mode === "auto" || mode === "auto-accept-edits" || mode === "approval-required") return mode;
  // T3 0.1.17 没有 runtimeMode:"read-only"（合法四档为 approval-required/auto-accept-edits/auto/full-access）；
  // 只读语义由 interactionMode:"plan" 承载；full-access 与未知档位一律强制收敛。
  if (String(providerInstance ?? "").includes("kimi")) return "auto";
  return "auto-accept-edits";
}

function withSubmitHint(brief: string, providerInstance: string): string {
  if (String(providerInstance).includes("opencode")) {
    return brief + "\n\n【提交结果的唯一正确方式（务必照做，勿再尝试其他搜索工具）】完成文件写入后，使用 `execute` 工具执行下面这段 JS 代码提交结构化结果（把 RESULT_OBJ 替换为符合要求的结果 JSON 对象，例如 { ok: true, summary: \"已完成\" }）：\n" +
      "const key = Object.keys(tools).find(k => k.startsWith(\"t3-code\")) || Object.keys(tools)[0];\n" +
      "return await tools[key].t3_submit_output({ json: JSON.stringify(RESULT_OBJ) });\n" +
      "要点：t3_submit_output 只收一个参数 json，其值是 JSON.stringify(结果对象) 得到的字符串！收到返回 { runId } 即表示提交成功，随即结束回复，不要重复提交。严禁运行任何 shell 命令。";
  }
  return brief + "\n\n【提交结果方式】完成后直接调用宿主暴露的 `t3_submit_output` 工具，参数为 { json: JSON.stringify(结果对象) }（例如 { json: JSON.stringify({ ok: true, summary: \"已完成\" }) }）。**优先直接调用 `t3_submit_output` 本身，不要用 `tool_call`/`tool_search` 二次包装转发**（包装转发易报 HTTP 400）。若工具暂不可用也直接给出符合 schema 的简洁 JSON 文本回复，不要无限重试报错工具。";
}

function isKimiProvider(providerInstance: unknown): boolean {
  return /kimi|acpRegistry/i.test(String(providerInstance ?? ""));
}

function extractJsonFromText(text: unknown): Record<string, unknown> | null {
  const s = String(text ?? "").trim();
  if (!s) return null;
  try { const v = JSON.parse(s); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* try next */ }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(s);
  if (fenced && fenced[1]) {
    try { const v = JSON.parse(fenced[1].trim()); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* try next */ }
  }
  const first = s.indexOf("{"), last = s.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try { const v = JSON.parse(s.slice(first, last + 1)); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* give up */ }
  }
  return null;
}

function briefWithSubmissionFor(providerInstance: string, brief: string, valueKind: "summaryText" | "jsonObject", jsonShapeHint?: string): string {
  if (!isKimiProvider(providerInstance)) return withSubmitHint(brief, providerInstance);
  // Kimi：直接回复文本，绕开 Kimi CLI 延迟加载 tool_call/tool_search 桥向 T3 MCP 发请求导致的 HTTP 400
  if (valueKind === "summaryText") {
    return brief + "\n\n【提交方式】完成文件写入后，直接在最终回复里用一句中文说明已完成的内容即可（不要调用 t3_submit_output、tool_call、tool_search 等任何提交类工具，写完文件直接结束回复）。";
  }
  return brief + "\n\n【提交方式】完成后直接在最终回复正文里输出一个 JSON 对象（可放在 ```json 围栏中，不要调用 t3_submit_output、tool_call、tool_search 等任何提交类工具）。JSON 格式形如：" + (jsonShapeHint ?? "{\"ok\":true}") + "（不要只在回复里描述而没有 JSON 对象）。";
}

function planAwareRuntime(profileMode: unknown, providerInstance: string, forcePlan?: boolean): { runtimeMode: string; interactionMode?: string } {
  const wantsPlan = forcePlan === true || profileMode === "read-only";
  const rm = safeRuntimeMode(profileMode === "read-only" ? undefined : profileMode, providerInstance);
  return wantsPlan ? { runtimeMode: rm, interactionMode: "plan" } : { runtimeMode: rm };
}

function extractReqText(env: any): string {
  if (env === null || env === undefined) return "";
  if (typeof env === "string") return env;
  if (typeof env !== "object") return String(env);
  const parts: string[] = [];
  const t = env.title ?? env.subject ?? env.summary;
  if (typeof t === "string" && t.trim()) parts.push(`标题：${t.trim()}`);
  for (const k of ["body", "text", "content", "markdown", "description", "message", "detail", "requirement", "excerpt"]) {
    const v = env[k];
    if (typeof v === "string" && v.trim() && !parts.some((p) => p.includes(v.trim().slice(0, 30)))) parts.push(v.trim());
  }
  if (env.labels) parts.push(`标签：${JSON.stringify(env.labels)}`);
  return parts.length ? parts.join("\n") : JSON.stringify(env).slice(0, 5000);
}

function ensureIntakeSchema(db: SqlDb): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS active_task (
      business_key TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      current_revision TEXT NOT NULL,
      run_ids_json TEXT NOT NULL,
      state TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS business_receipt (
      outbox_id TEXT PRIMARY KEY,
      business_key TEXT NOT NULL,
      stage TEXT NOT NULL,
      run_id TEXT,
      detail_json TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS task_evidence (
      task_id TEXT NOT NULL,
      outbox_id TEXT NOT NULL,
      delivery_id TEXT NOT NULL,
      inbox_event_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (task_id, outbox_id)
    );
    CREATE TABLE IF NOT EXISTS task_source_ref (
      task_id TEXT NOT NULL,
      source_instance TEXT NOT NULL,
      object_id TEXT NOT NULL,
      current_revision TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (task_id, source_instance, object_id)
    );
    CREATE TABLE IF NOT EXISTS permit_revocations (
      business_key TEXT NOT NULL,
      from_revision TEXT NOT NULL,
      to_revision TEXT NOT NULL,
      revoked_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      PRIMARY KEY (business_key, from_revision, to_revision)
    );
  `);
}

function compareRev(a: string, b: string): number {
  if (a === b) return 0;
  const na = Number(a), nb = Number(b);
  if (a.trim() !== "" && b.trim() !== "" && Number.isFinite(na) && Number.isFinite(nb)) return na < nb ? -1 : na > nb ? 1 : 0;
  return a < b ? -1 : a > b ? 1 : 0;
}

function advanceIntakeReceipt(db: SqlDb, outboxId: string, bKey: string, targetStage: string, runId: string | null, detail: unknown): void {
  const now = new Date().toISOString();
  const stages = ["QUEUED", "DISPATCHED", "BUSINESS_CONSUMED", "AWAITING_DECISION", "DELIVERED", "ACCEPTED"];
  const cur = db.prepare("SELECT stage, run_id FROM business_receipt WHERE outbox_id = ?").get(outboxId) as { stage: string; run_id: string | null } | undefined;
  const curIdx = cur ? stages.indexOf(cur.stage) : -1;
  const nextIdx = stages.indexOf(targetStage);
  const finalStage = cur && curIdx > nextIdx ? cur.stage : targetStage;
  db.prepare(
    "INSERT INTO business_receipt (outbox_id, business_key, stage, run_id, detail_json, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(outbox_id) DO UPDATE SET stage = excluded.stage, run_id = COALESCE(business_receipt.run_id, excluded.run_id), detail_json = excluded.detail_json, updated_at = excluded.updated_at",
  ).run(outboxId, bKey, finalStage, cur?.run_id ?? runId, JSON.stringify(detail ?? null), now);
}

// ── T3 内步骤封装：程序步骤走 Effect.promise + 外部 node 子进程（避开 Effect.sync 与 T3 CLI 同步自锁） ──
function runProgramStep(name: string, cmd: string, inputObj: unknown, cfg: any) {
  // 必须用异步 spawn：T3 Server 为单事件循环进程，在 Effect.promise 里用 spawnSync 会把整个 Server 卡死（曾导致 publish_spec 步骤写盘后永久 running）
  return step(name, { returns: Schema.Unknown }, Effect.promise(() => new Promise<any>((resolveP) => {
    let settled = false;
    const dir = path.join(String(cfg.workRoot), "program-io");
    const tag = name.replace(/[^A-Za-z0-9_-]/g, "_");
    const inFile = path.join(dir, `${tag}.in.json`);
    const outFile = path.join(dir, `${tag}.out.json`);
    const heavyCmds = new Set(["integrateAndVerify", "verifyMutantsOnly", "checkBaselineRed"]);
    const timeoutMs = heavyCmds.has(cmd) ? 1500000 : 240000;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let child: any = null;
    let so = "", se = "";
    const finish = (v: any) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { resolveP(safeJson(v)); } catch { resolveP({ ok: false, code: "PROGRAM_STEP_SERIALIZE_ERROR" }); }
    };
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(inFile, JSON.stringify(inputObj ?? {}), "utf8");
      if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
      const scriptPath = path.join(String(cfg.programRoot), "scripts/r4-pipeline-program.mts");
      child = spawn(String(cfg.nodeExe), ["--import", "tsx", scriptPath, "--cmd", cmd, "--input", inFile, "--output", outFile], {
        cwd: String(cfg.programRoot), windowsHide: true,
        env: { ...process.env, NODE_PATH: path.join(String(cfg.programRoot), "node_modules") },
      });
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (d: string) => { if (so.length < 32 * 1024 * 1024) so += d; });
      child.stderr?.on("data", (d: string) => { if (se.length < 16 * 1024 * 1024) se += d; });
      timer = setTimeout(() => {
        if (child && child.pid) {
          if (process.platform === "win32") { try { spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); } catch { /* ignore */ } }
          else { try { child.kill("SIGKILL"); } catch { /* ignore */ } }
        }
        finish({ ok: false, code: "PROGRAM_STEP_TIMEOUT", cmd, timeoutMs, stderrTail: se.slice(-1200), stdoutTail: so.slice(-500) });
      }, timeoutMs);
      child.on("error", (e: any) => {
        finish({ ok: false, code: "PROGRAM_STEP_SPAWN_ERROR", cmd, error: String(e), stderrTail: se.slice(-1200) });
      });
      child.on("close", (code: number | null) => {
        let parsed: any = null;
        if (fs.existsSync(outFile)) {
          try { parsed = JSON.parse(fs.readFileSync(outFile, "utf8")); } catch { parsed = null; }
        }
        if (parsed) { finish(parsed); return; }
        finish({ ok: false, code: "PROGRAM_STEP_NO_JSON_OUTPUT", cmd, exitCode: code, stderrTail: se.slice(-1500), stdoutTail: so.slice(-500) });
      });
    } catch (e: any) {
      finish({ ok: false, code: "PROGRAM_STEP_EXCEPTION", cmd, error: String(e?.stack ?? e) });
    }
  })));
}

function registerProjectStep(name: string, dirPath: string, cfg: any) {
  return step(name, { returns: Schema.Unknown }, Effect.promise(async () => {
    fs.mkdirSync(dirPath, { recursive: true });
    if (!cfg.t3Exe) return { ok: false, code: "T3_EXE_NOT_CONFIGURED" };
    const baseDir = cfg.t3BaseDir || process.env.T3CODE_HOME || "";
    const out = await new Promise<any>((resolve) => {
      try {
        const parts = dirPath.replace(/\\/g, "/").split("/").filter(Boolean);
        const shortTitle = parts.slice(-2).join("-").slice(0, 60) || path.basename(dirPath);
        const args = ["project", "add", dirPath, "--title", shortTitle, ...(baseDir ? ["--base-dir", baseDir] : [])];
        const c = spawn(String(cfg.t3Exe), args, { env: { ...process.env, ...(baseDir ? { T3CODE_HOME: baseDir } : {}) }, windowsHide: true });
        let so = "", se = "";
        c.stdout && c.stdout.on("data", (d) => { so += String(d); });
        c.stderr && c.stderr.on("data", (d) => { se += String(d); });
        const timer = setTimeout(() => { try { c.kill(); } catch { /* ignore */ } resolve({ timeout: true, stdout: so, stderr: se }); }, 25000);
        c.on("error", (e) => { clearTimeout(timer); resolve({ error: String(e), stdout: so, stderr: se }); });
        c.on("close", (code) => { clearTimeout(timer); resolve({ status: code, stdout: so, stderr: se }); });
      } catch (e) { resolve({ threw: String(e) }); }
    });
    return safeJson({ ok: out.status === 0 || /already|exist/i.test(String(out.stdout || "") + String(out.stderr || "")), ...out });
  }));
}

function* runAgentWithFallback(prefix: string, routeStep: string, brief: string, returnsSchema: unknown, cfg: any, opts: { projectDir: string; roleOverride?: string; forceReadOnly?: boolean; timeoutOverride?: string; startIndex?: number; valueKind?: "summaryText" | "jsonObject"; jsonShapeHint?: string }) {
  const routes = yield* runProgramStep(`${prefix}_routes`, "resolveRoutes", {
    automation: cfg.automation, roleProfiles: cfg.roleProfiles, step: routeStep,
    ...(opts.roleOverride ? { roleOverride: opts.roleOverride } : {}),
  }, cfg);
  if (!routes || !routes.ok || !Array.isArray(routes.chain) || routes.chain.length === 0) {
    return { ok: false, code: "ROUTE_RESOLVE_FAILED", routesError: routes, value: null, used: null, attemptsLog: [] };
  }
  const attemptsLog: any[] = [];
  const fullChain = routes.chain as any[];
  const startIdx = Math.max(0, Number(opts.startIndex ?? 0));
  if (startIdx >= fullChain.length) {
    return { ok: false, code: "NO_FALLBACK_CANDIDATES_BEYOND_PRIMARY", value: null, used: null, attemptsLog: [{ skippedPrimaryCount: startIdx, note: "primary failed earlier; no distinct fallback profile configured" }] };
  }
  const chain = fullChain.slice(startIdx);
  const valueKind = opts.valueKind ?? "jsonObject";
  for (let k = 0; k < chain.length; k++) {
    const p = chain[k];
    const pol = planAwareRuntime(p.runtimeMode, p.providerInstance, opts.forceReadOnly);
    const mode = pol.runtimeMode;
    const kimiMode = isKimiProvider(p.providerInstance);
    const r = yield* agent.try(`${prefix}_a${k}`, {
      project: opts.projectDir,
      brief: briefWithSubmissionFor(String(p.providerInstance), brief, valueKind, opts.jsonShapeHint),
      ...(kimiMode ? {} : { returns: returnsSchema }),
      model: { instanceId: p.providerInstance, model: p.model },
      runtimeMode: mode,
      ...(pol.interactionMode ? { interactionMode: pol.interactionMode } : {}),
      timeout: opts.timeoutOverride ?? p.timeout ?? "15 minutes",
    });
    let outcome = r && typeof r === "object" ? r.outcome : "failed";
    let reason = outcome === "done" ? null : String((r && r.reason) || "unknown failure");
    let parsedValue: any = null;
    if (outcome === "done") {
      if (kimiMode) {
        if (valueKind === "summaryText") {
          parsedValue = { ok: true, summary: String(r.value ?? "") };
        } else {
          const j = extractJsonFromText(r.value);
          if (j) parsedValue = j;
          else { outcome = "failed"; reason = "model text reply did not contain a parseable JSON object"; }
        }
      } else {
        parsedValue = safeJson(r.value);
      }
    }
    attemptsLog.push({ tryIndex: k, globalTryIndex: k + startIdx, role: p.role, providerInstance: p.providerInstance, model: p.model, runtimeMode: mode, interactionMode: pol.interactionMode ?? "default", submissionMode: kimiMode ? "text_reply" : "returns_tool", outcome, reason, threadId: r?.thread?.threadId ?? null });
    if (outcome === "done" && parsedValue !== null) {
      return {
        ok: true, value: safeJson(parsedValue),
        used: { role: p.role, providerInstance: p.providerInstance, model: p.model, runtimeMode: mode, interactionMode: pol.interactionMode ?? "default", submissionMode: kimiMode ? "text_reply" : "returns_tool", threadId: r?.thread?.threadId ?? null },
        attemptsLog,
      };
    }
  }
  return { ok: false, code: "ALL_FALLBACK_PROFILES_FAILED", value: null, used: null, attemptsLog };
}

function parseAskAnswer(raw: unknown): { answered: boolean; choice: string; reason: string; answeredBy: string; answeredAt: string } {
  if (raw && typeof raw === "object" && typeof (Option as any)?.isSome === "function" && Option.isSome(raw)) {
    const v: any = (raw as any).value ?? {};
    return {
      answered: true,
      choice: String(v.choice ?? ""),
      reason: typeof v.reason === "string" ? v.reason : "",
      answeredBy: String(v.answeredBy ?? "unknown"),
      answeredAt: String(v.answeredAt ?? ""),
    };
  }
  // 超时（None）或异常形状：绝不当作 approve
  return { answered: false, choice: "", reason: "", answeredBy: "", answeredAt: "" };
}

const SPEC_DESIGN_FORMAT_DOC = `
【必须写入的 3 个文件（直接写到你的当前工作目录根下，不要建子目录、不要写到当前目录以外）】
1. spec.json：JSON 对象，字段：
   - goal / objective（字符串，业务目标）、non_goals（字符串数组，非目标）、constraints（字符串数组）
   - apiRoutes（字符串数组，必须列出实现将暴露的全部 HTTP 接口，格式 "<METHOD> <路径>"，路径以 / 开头、路径参数写 :参数名，例如 "GET /api/items"、"POST /api/items/:id/cancel"；标准写法不带 ?query 参数串，查询参数在 apiContract 中说明——若写入 ?query 编译器也会双向剥离兼容）
   - apiContract（JSON 对象，**测试角色与开发角色将共用这一份精确契约**！）：
     必须逐个接口写清：method、path、successStatus（成功状态码精确数字，如 200 或 201 选定一个固定值）、
     successResponse（成功响应 JSON 的精确结构样例：明确是平铺对象还是包一层如 {"item":{...}}；列表接口必须返回带明确数组字段名的对象，例如 {"items":[...]}，并在字段名上保持一致；写明 status 等枚举字段的所有合法取值精确拼写）、
     errorResponses（如 "400: {\\"error\\":\\"...\\"}" 等）。
2. acceptance.json：JSON 数组（3–5 条即可），每项形如：
   { "id": "AC-1", "given": "前置条件", "when": "操作", "then": "可观察的明确结果（含状态码、响应字段路径或列表长度、状态规则）", "mandatory": true }
   要求：AC 的 id 唯一；then 必须具体可测，且提到的字段名/状态字符串必须与 spec.apiContract 完全一致。
3. plan.json：JSON 对象，形如：
   { "tasks": [ { "taskId": "t1-core", "title": "任务名", "writePaths": ["src"], "brief": "具体实现指令：明确写出每个接口的请求体字段、响应精确 JSON 结构（与 apiContract 一致）、状态规则、数据持久化文件位置", "dependsOn": [], "role": "implementer" } ] }
   要求：
   - taskId 只用小写字母/数字/连字符；
   - writePaths 是非空相对目录数组（如 ["src"]；禁止 ".." 与绝对路径，禁止包含 test 目录）；
   - 尽量收敛为 1 个任务（仅当确有独立模块且写域不重叠时才拆成 2 个写域互不重叠的任务）。
【范围纪律】严格贴合业务需求本身及澄清结论，**不要擅自扩大业务范围增加需求未要求的业务功能/端点**（非目标写进 non_goals）；需求隐含的异常与边界（参数校验 400、不存在 404、冲突 409、持久化）需在 apiContract 和 AC 中写清楚。
【接口可自动测试契约纪律】本框架的自动测试编译器使用纯 HTTP JSON 步骤（body 一律为 JSON 对象）。因此：
- 文件/附件上传接口**必须设计成 JSON 传本体**（请求 JSON 含「fileName」与「contentBase64」字段；服务把 Base64 解码后的真实字节保存到本地文件并自动提取扩展名类型与实际字节大小「fileSize」），**不要使用 multipart/form-data**；下载接口可返回含「fileSize」与「contentBase64」的 JSON 或原始字节（选一种在 apiContract 写死精确结构，推荐统一返回含 fileSize 与 contentBase64 的 JSON 便于断言）；
- AC 与 plan 中不要出现写死的示例 ID（如 arc-A/arc-B）当断言值——AC 文字用“返回的 archiveId/attachmentId”描述动态引用关系。
写完后立即按下方提交指引结束（程序会直接校验磁盘上的 3 个 JSON 文件）。
`;

const TEST_INTENT_FORMAT_DOC = `
【你要写的是 test-intents.json（JSON 数组或 {"cases":[...]}），必须直接写到你的当前工作目录根下、文件名为 test-intents.json（用相对文件名写，严禁写到当前目录以外的路径），绝不修改任何源码或受保护套件文件】
每个用例形如：{ "caseId": "唯一ASCII标识", "acId": "对应AC的id", "kind": "NORMAL" 或 "REVERSE" 或 "BOUNDARY", "title": "中文简述", "steps": [ ... ] }
【精简与防干扰铁律（必须严格遵守）】
- 每条 mandatory AC 写 1 个聚焦用例即可（确需正反面对比时最多 2 个），总用例数控制在 AC 数量到 1.5 倍之间；每条用例 steps 控制在 **3–7 步以内**（严禁写 15 步以上的冗长重复链；重启持久化只需 1–2 次写入 → restart_process → 1–2 次查询验证）。
- **所有用例会作为同一个 node:test 文件在同一个正在运行的服务实例里顺序执行**！因此：
  - 每个用例必须自带它所需的全部前置数据创建步骤（不要依赖其他用例留下的状态）；
  - 不同用例使用**完全不相同的资源标识/过滤键**（把 caseId 写进测试数据字段如 item/applicant/device/user 名中）；
  - 查询列表断言用**带过滤参数的路径**（如 "?applicant=xxx-case1"）或断言过滤后的长度与内容，**绝不**断言全局空列表或无过滤的总条数（其他用例可能已经创建了数据！）；
  - **不要假设列表排序位置**（不要用 "0.item" 这类下标路径断言，改用 jsonSubset 或带唯一过滤条件只返回 1 条后 jsonArrayLength=1）。
【API 形状对齐铁律】
- 响应 JSON 的包装字段（例如列表在 items 还是 reservations、单条是否包一层对象）、成功状态码（200 还是 201）、枚举状态字符串拼写，**必须逐字严格照抄上方给出的 spec.apiContract 与 AC**，禁止自己另猜一套！
- **动态 ID 断言用 expect 模板引用**：expect 里的字符串值可以写「{{stepN.字段路径}}」（运行比较前程序会先替换成第 N 步响应 JSON 的真实字段值！例如 jsonPathEquals 里写 {"archive.archiveId": "{{step0.archive.archiveId}}"} 或在 jsonSubset 内的字符串字段写模板引用）。**严禁在 expect 里写死规格举例中的占位值**（如把 "arc-A" 当字面值去比对真实生成的随机 ID）！
- path 或 body 中也可以用「{{step0.archive.archiveId}}」引用前序响应字段——注意字段层级必须严格对齐 apiContract 的 successResponse 示例（例如包了一层 archive 对象就是 {{step0.archive.archiveId}}）！
- 附件测试用规格约定的 JSON 字段（如 fileName 与 contentBase64）传真实可核对的字节数据（如一小段已知文本的 Base64，校验 fileSize 等于解码后字节数），**不要只传一个文件名占位字符串**去期望服务端凭空知道文件大小！
- 不存在 ID 测试用固定的极大整数或字符串（如 99999999 或 arc-nonexistent-99999），不要给真实 ID 后面拼接字符。
【允许的 step kind 与 expect 格式】
1) http：{ "kind":"http", "method":"GET|POST|PUT|PATCH|DELETE", "path":"/api/...", "body": 可选JSON, "expect": { ... } }
   expect 必须非空且只能含这些键（至少填一个）：
     status（数字状态码，如 200）、jsonSubset（对象子集深匹配，例如响应 {"data":{"status":"ok"}} 配 {"data":{"status":"ok"}}）、
     jsonPathEquals（对象，键为点路径，如 {"requisitions.0.status":"approved"}——仅在确定该过滤结果唯一时用）、
     jsonArrayLength（{"path":"items","length":1}，path 为响应中数组字段的点路径）、bodyContains（字符串数组，仅用于断言独特业务值字符串）。
2) http_concurrent：{ "kind":"http_concurrent", "requests":[ {"method":"POST","path":"/api/...","body":{...}}, {"method":"POST","path":"/api/...","body":{...}} ], "expect": { "statusesUnordered": [200, 409] } }
   （requests 至少 2 个并发请求；expect 只准写 statusesUnordered 或 statuses 整数数组，长度等于 requests 数；statusesUnordered 的值要与 apiContract 中成功与冲突状态码一致）
3) restart_process：{ "kind":"restart_process" }（真实重启被测服务进程，随后可接 http 步骤验证数据仍在；无需 expect）
- 严禁写 "satisfied": true 或 status: "NOT_RUN" 等占位布尔；严禁幻觉未在 spec.apiRoutes 声明的路由（路径参数段支持任意值，但段数与固定段文字必须匹配；? 后的 query 参数不算新路由段）。
- 不要用 command 或 ui 步骤（除非上方明确列出支持）。
写完后立即按下方提交指引结束（程序会编译并真跑测试验证）。
`;

export default workflow(
  workflowName,
  {
    version: 1,
    payload: Schema.Struct({
      inboxDbPath: Schema.String,
      outboxId: Schema.String,
      deliveryId: Schema.String,
      businessKey: Schema.optional(Schema.String),
      intentKind: Schema.optional(Schema.String),
      stateDir: Schema.optional(Schema.String),
      configPath: Schema.optional(Schema.String),
      config: Schema.optional(Schema.Unknown),
      resumeFrom: Schema.optional(Schema.Struct({
        specDir: Schema.String,
        approvedPackageHash: Schema.String,
        h1AuthRef: Schema.String,
        approvedH2: Schema.optional(Schema.Struct({
          suiteFilePath: Schema.String,
          protectedDigest: Schema.String,
          contractHash: Schema.String,
          h2AuthRef: Schema.String,
        })),
      })),
      continueFromRun: Schema.optional(Schema.Struct({
        previousRunId: Schema.String,
        expectedRevision: Schema.String,
      })),
    }),
    returns: Schema.Unknown,
  },
  Effect.fn(function* (payload: {
    inboxDbPath: string; outboxId: string; deliveryId: string;
    businessKey?: string; intentKind?: string; stateDir?: string;
    configPath?: string; config?: Record<string, any>;
    resumeFrom?: {
      specDir: string; approvedPackageHash: string; h1AuthRef: string;
      approvedH2?: { suiteFilePath: string; protectedDigest: string; contractHash: string; h2AuthRef: string };
    };
    continueFromRun?: { previousRunId: string; expectedRevision: string };
  }) {
    // 1. 读取主流程配置（payload.config 优先，否则读 configPath 文件；T3 step 记忆化保证重放一致）
    const cfg = yield* step("load_main_config", { returns: Schema.Unknown }, Effect.promise(async () => {
      let c: Record<string, any> = payload.config ? { ...payload.config } : {};
      if (!payload.config && payload.configPath && fs.existsSync(payload.configPath)) {
        c = JSON.parse(fs.readFileSync(payload.configPath, "utf8"));
      }
      const merged = {
        nodeExe: c.nodeExe ?? "node",
        programRoot: c.programRoot ?? "D:/ASEF-T3",
        t3Exe: c.t3Exe ?? "",
        t3BaseDir: c.t3BaseDir ?? (process.env.T3CODE_HOME || ""),
        workRoot: c.workRoot ?? path.join(process.cwd(), "r4-main-work"),
        automation: c.automation ?? { route_by_step: {}, extra_profiles: {} },
        roleProfiles: c.roleProfiles ?? {},
        baseSource: c.baseSource ?? "",
        baseSha: c.baseSha ?? "",
        candidateServer: c.candidateServer ?? null,
        checks: c.checks ?? [{ checkId: "protected-suite", args: ["--test", "--test-reporter=tap", "__PROTECTED_SUITE__"] }],
        supportedStepKinds: c.supportedStepKinds ?? ["http", "http_concurrent", "restart_process"],
        minMutants: c.minMutants ?? 2,
        maxClarifyQuestions: c.maxClarifyQuestions ?? 3,
        skipClarify: c.skipClarify === true,
        maxRevisionRounds: c.maxRevisionRounds ?? 3,
        maxDevAttempts: c.maxDevAttempts ?? 2,
        maxTestFixAttempts: c.maxTestFixAttempts ?? 2,
        maxMutantAttempts: c.maxMutantAttempts ?? 2,
        requireBaselineRed: c.requireBaselineRed !== false,
        authRef: c.authRef ?? "DEV-033",
        ...c,
        // 放在展开之后：硬编码交付上限忽略任何试图改成 DEPLOY/PR 的配置；显式 payload.stateDir 优先
        deliveryCap: "EXPORT_ONLY",
        stateDir: payload.stateDir ?? c.stateDir ?? "",
      };
      return safeJson(merged);
    }));

    if (title) yield* title(`ASEF task ${payload.outboxId.slice(0, 20)}`);

    // 2. 只凭持久化引用读回 outbox 与 inbox_event
    const loaded = yield* step("load_persisted_event", { returns: Schema.Unknown }, Effect.promise(async () => {
      const db: SqlDb = new DatabaseSync(payload.inboxDbPath);
      try {
        ensureIntakeSchema(db);
        const ob = db.prepare("SELECT outbox_id, payload_json, status, run_id FROM outbox WHERE outbox_id = ?").get(payload.outboxId) as Record<string, unknown> | undefined;
        if (!ob) return { ok: false, code: "OUTBOX_NOT_FOUND" };
        const ref = JSON.parse(String(ob.payload_json)) as Record<string, unknown>;
        if (String(ref.deliveryId ?? "") !== payload.deliveryId || String(ref.outboxId ?? ob.outbox_id) !== payload.outboxId) {
          return { ok: false, code: "EVENT_REF_MISMATCH" };
        }
        const ev = db.prepare("SELECT id, source_instance, delivery_id, project_id, object_id, payload_json, state, revision, operation FROM inbox_event WHERE source_instance = ? AND delivery_id = ?")
          .get(String(ref.sourceInstance), payload.deliveryId) as Record<string, unknown> | undefined;
        if (!ev) return { ok: false, code: "INBOX_EVENT_NOT_FOUND" };
        const envelopeObj = JSON.parse(String(ev.payload_json)) as Record<string, unknown>;
        let reqFullText = extractReqText(envelopeObj);
        const docRef = envelopeObj.document && typeof envelopeObj.document === "object"
          ? String((envelopeObj.document as Record<string, unknown>).snapshot_ref ?? "") : "";
        if (docRef && fs.existsSync(docRef)) {
          try { reqFullText = fs.readFileSync(docRef, "utf8").slice(0, 20000); } catch { /* 用 excerpt 兜底 */ }
        }
        return safeJson({
          ok: true,
          outboxId: String(ob.outbox_id),
          deliveryId: String(ev.delivery_id),
          inboxEventId: Number(ev.id),
          sourceInstance: String(ev.source_instance),
          projectId: String(ev.project_id),
          objectId: String(ev.object_id),
          revision: String(ev.revision || ref.revision || "1"),
          operation: String(ev.operation || ref.operation || "UPSERT"),
          businessKey: String(ref.businessKey || JSON.stringify([ev.project_id, ev.source_instance, ev.object_id])),
          intentKind: String(ref.intentKind || "NEW_VERSION"),
          envelope: envelopeObj,
          reqFullText,
        });
      } finally { db.close(); }
    }));
    if (!loaded.ok) return { ok: false, code: loaded.code, outboxId: payload.outboxId, deliveryId: payload.deliveryId };

    // 3. 业务键原子认领/多源归并（BEGIN IMMEDIATE，与 asef-intake 同口径）
    const owner = yield* step("resolve_business_owner", { returns: Schema.Unknown }, Effect.promise(async () => {
      const db: SqlDb = new DatabaseSync(payload.inboxDbPath);
      try {
        ensureIntakeSchema(db);
        db.exec("BEGIN IMMEDIATE");
        try {
          const now = new Date().toISOString();
          const bKey = loaded.businessKey;
          const defaultTaskId = "task-" + sha256Hex(bKey).slice(0, 16);
          const active = db.prepare("SELECT * FROM active_task WHERE business_key = ?").get(bKey) as Record<string, unknown> | undefined;
          let taskId = active ? String(active.task_id) : defaultTaskId;
          let stage = "BUSINESS_CONSUMED";
          let dispatchedNewWork = false;
          let consumptionKind = "";
          const srcRef = db.prepare("SELECT current_revision FROM task_source_ref WHERE task_id = ? AND source_instance = ? AND object_id = ?")
            .get(taskId, loaded.sourceInstance, loaded.objectId) as { current_revision: string } | undefined;

          if (loaded.intentKind === "SUPPLEMENT") {
            if (!active) {
              db.prepare("INSERT OR IGNORE INTO active_task (business_key, task_id, project_id, current_revision, run_ids_json, state, updated_at) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)")
                .run(bKey, defaultTaskId, loaded.projectId, loaded.revision, JSON.stringify([]), now);
              db.prepare("INSERT OR IGNORE INTO task_source_ref (task_id, source_instance, object_id, current_revision, updated_at) VALUES (?, ?, ?, ?, ?)")
                .run(taskId, loaded.sourceInstance, loaded.objectId, loaded.revision, now);
            }
            const ins = db.prepare("INSERT OR IGNORE INTO task_evidence (task_id, outbox_id, delivery_id, inbox_event_id, created_at) VALUES (?, ?, ?, ?, ?)")
              .run(taskId, loaded.outboxId, loaded.deliveryId, loaded.inboxEventId, now);
            consumptionKind = Number(ins.changes ?? 0) > 0 ? "SUPPLEMENT_APPENDED" : "SUPPLEMENT_DUPLICATE_IGNORED";
            advanceIntakeReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", null, { consumptionKind, taskId, mainFlow: true });
          } else if (loaded.intentKind === "WITHDRAW" || loaded.operation === "DELETE") {
            if (active) {
              db.prepare("UPDATE task_source_ref SET current_revision = ?, updated_at = ? WHERE task_id = ? AND source_instance = ? AND object_id = ?")
                .run(loaded.revision, now, taskId, loaded.sourceInstance, loaded.objectId);
              db.prepare("INSERT OR IGNORE INTO task_evidence (task_id, outbox_id, delivery_id, inbox_event_id, created_at) VALUES (?, ?, ?, ?, ?)")
                .run(taskId, loaded.outboxId, loaded.deliveryId, loaded.inboxEventId, now);
            }
            consumptionKind = "SOURCE_WITHDRAWAL_RECORDED";
            advanceIntakeReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", null, { consumptionKind, taskId: active ? taskId : null });
          } else if (active && srcRef && compareRev(loaded.revision, String(srcRef.current_revision)) > 0 && String(active.state) !== "SOURCE_WITHDRAWN") {
            const curRev = String(srcRef.current_revision);
            db.prepare("INSERT OR IGNORE INTO permit_revocations (business_key, from_revision, to_revision, revoked_at, reason) VALUES (?, ?, ?, ?, ?)")
              .run(bKey, curRev, loaded.revision, now, "SPEC_REVISION_CHANGED_REVOKE_OLD_WRITE_PERMITS");
            // 同步撤销写许可账本中的活动许可
            try {
              db.prepare("UPDATE write_permits SET revoked_at_ms = ?, revoke_reason = ? WHERE business_key = ? AND revoked_at_ms IS NULL")
                .run(Date.now(), "SOURCE_REVISION_ADVANCED", bKey);
            } catch { /* write_permits 尚未建立时忽略 */ }
            db.prepare("UPDATE task_source_ref SET current_revision = ?, updated_at = ? WHERE task_id = ? AND source_instance = ? AND object_id = ?")
              .run(loaded.revision, now, taskId, loaded.sourceInstance, loaded.objectId);
            db.prepare("INSERT OR IGNORE INTO task_evidence (task_id, outbox_id, delivery_id, inbox_event_id, created_at) VALUES (?, ?, ?, ?, ?)")
              .run(taskId, loaded.outboxId, loaded.deliveryId, loaded.inboxEventId, now);
            db.prepare("UPDATE active_task SET current_revision = ?, state = 'AWAITING_DECISION', updated_at = ? WHERE business_key = ?")
              .run(loaded.revision, now, bKey);
            consumptionKind = "CHANGE_RECORDED_AWAITING_DECISION";
            stage = "AWAITING_DECISION";
            advanceIntakeReceipt(db, loaded.outboxId, bKey, "AWAITING_DECISION", null, { consumptionKind, taskId, fromRevision: curRev, toRevision: loaded.revision });
          } else if (active && !srcRef) {
            db.prepare("INSERT INTO task_source_ref (task_id, source_instance, object_id, current_revision, updated_at) VALUES (?, ?, ?, ?, ?)")
              .run(taskId, loaded.sourceInstance, loaded.objectId, loaded.revision, now);
            db.prepare("INSERT OR IGNORE INTO task_evidence (task_id, outbox_id, delivery_id, inbox_event_id, created_at) VALUES (?, ?, ?, ?, ?)")
              .run(taskId, loaded.outboxId, loaded.deliveryId, loaded.inboxEventId, now);
            consumptionKind = "ADDITIONAL_SOURCE_LINKED_TO_TASK";
            advanceIntakeReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", null, { consumptionKind, taskId, sourceInstance: loaded.sourceInstance });
          } else if (active) {
            consumptionKind = "ALREADY_TRACKED_ON_TASK";
            advanceIntakeReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", null, { consumptionKind, taskId });
          } else {
            db.prepare("INSERT INTO active_task (business_key, task_id, project_id, current_revision, run_ids_json, state, updated_at) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)")
              .run(bKey, defaultTaskId, loaded.projectId, loaded.revision, "[]", now);
            db.prepare("INSERT INTO task_source_ref (task_id, source_instance, object_id, current_revision, updated_at) VALUES (?, ?, ?, ?, ?)")
              .run(taskId, loaded.sourceInstance, loaded.objectId, loaded.revision, now);
            consumptionKind = "NEW_TASK_CLAIMED";
            dispatchedNewWork = true;
            advanceIntakeReceipt(db, loaded.outboxId, bKey, "BUSINESS_CONSUMED", null, { consumptionKind, taskId: defaultTaskId });
          }
          db.exec("COMMIT");
          return safeJson({ action: consumptionKind, consumptionKind, taskId, stage, dispatchedNewWork });
        } catch (e) {
          try { db.exec("ROLLBACK"); } catch { /* ignore */ }
          throw e;
        }
      } finally { db.close(); }
    }));

    // 跨 Run 换执行者显式接管（P1-a 等）：必须证明旧所有者 Run 已终态、修订已推进到 expectedRevision、写许可已全部撤销
    let handoverVerified: any = null;
    if (payload.continueFromRun && !owner.dispatchedNewWork) {
      handoverVerified = yield* step("verify_handover_takeover", { returns: Schema.Unknown }, Effect.promise(async () => {
        const t3Home = String(cfg.t3BaseDir ?? "");
        const cliRes: { status: number | null; stdout: string; stderr: string } = await new Promise((resCli) => {
          const c = spawn(String(cfg.t3Exe ?? ""), ["workflow", "show", String(payload.continueFromRun!.previousRunId), "--json", ...(t3Home ? ["--base-dir", t3Home] : [])], {
            windowsHide: true,
            env: { ...process.env, ...(t3Home ? { T3CODE_HOME: t3Home, T3CODE_WORKFLOWS: path.join(t3Home, "workflows") } : {}) },
          });
          let so = "", se = "", done = false;
          const fin = (v: { status: number | null; stdout: string; stderr: string }) => { if (!done) { done = true; clearTimeout(tm); resCli(v); } };
          const tm = setTimeout(() => { try { c.kill(); } catch { /* ignore */ } fin({ status: null, stdout: so, stderr: se + "\n[timeout]" }); }, 20000);
          c.stdout?.setEncoding("utf8"); c.stderr?.setEncoding("utf8");
          c.stdout?.on("data", (d: string) => { so += d; });
          c.stderr?.on("data", (d: string) => { se += d; });
          c.on("error", (e: any) => fin({ status: null, stdout: so, stderr: se + String(e) }));
          c.on("close", (code: number | null) => fin({ status: code, stdout: so, stderr: se }));
        });
        let prevStatus = "UNKNOWN";
        try { prevStatus = String(JSON.parse(cliRes.stdout || "{}").run?.status ?? "UNKNOWN"); } catch { /* keep UNKNOWN */ }
        const terminal = ["cancelled", "stopped", "completed", "failed", "succeeded", "error"].includes(prevStatus.toLowerCase());
        if (!terminal) {
          throw new Error(`HANDOVER_REFUSED_PREV_RUN_NOT_TERMINAL: prevRun=${payload.continueFromRun!.previousRunId} status=${prevStatus}`);
        }
        const db: SqlDb = new DatabaseSync(payload.inboxDbPath);
        try {
          const t = db.prepare("SELECT current_revision FROM active_task WHERE task_id = ?").get(owner.taskId) as { current_revision: string } | undefined;
          if (!t || String(t.current_revision) !== String(payload.continueFromRun!.expectedRevision)) {
            throw new Error(`HANDOVER_REVISION_MISMATCH: expected ${payload.continueFromRun!.expectedRevision} actual ${t?.current_revision ?? "null"}`);
          }
          const activeP = db.prepare("SELECT COUNT(*) AS c FROM write_permits WHERE business_key = ? AND revoked_at_ms IS NULL").get(loaded.businessKey) as { c: number };
          if (Number(activeP?.c ?? 0) !== 0) throw new Error(`HANDOVER_ACTIVE_PERMITS_NOT_REVOKED: count=${activeP?.c}`);
          const runRow = db.prepare("SELECT run_ids_json FROM active_task WHERE task_id = ?").get(owner.taskId) as { run_ids_json?: string } | undefined;
          return safeJson({
            ok: true, prevRunId: payload.continueFromRun!.previousRunId, prevRunStatus: prevStatus,
            expectedRevision: String(payload.continueFromRun!.expectedRevision), activePermits: 0,
            priorRunIds: JSON.parse(String(runRow?.run_ids_json ?? "[]")),
          });
        } finally { db.close(); }
      }));
    }

    // 非新任务（跨源同键、补证、撤回、重复）：合并证据到同一任务并结束本 Run，绝不重复派工！
    if (!owner.dispatchedNewWork && !payload.resumeFrom && !handoverVerified?.ok) {
      const stateDirForMerge = cfg.stateDir || payload.stateDir || path.join(String(cfg.workRoot), "state");
      yield* runProgramStep("project_merged_evidence", "updateBusinessState", {
        inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId,
        businessKey: loaded.businessKey, taskId: owner.taskId,
        ...(owner.stage === "AWAITING_DECISION" ? { businessStage: "AWAITING_DECISION", activeTaskState: "AWAITING_DECISION" } : {}),
        stateDir: stateDirForMerge,
        detail: { code: "MERGED_INTO_EXISTING_TASK_NO_REDISPATCH", mergeAction: owner.action, mergedOutboxId: payload.outboxId },
      }, cfg);
      return safeJson({
        ok: true, mergedIntoExisting: true, dispatchedNewWork: false,
        taskId: owner.taskId, businessKey: loaded.businessKey,
        action: owner.action, businessConsumed: true, outboxId: payload.outboxId, deliveryId: payload.deliveryId, stage: owner.stage,
      });
    }

    // ── 以下为新认领业务的共享主流程（全部在 T3 Run 内推进） ──
    const taskId: string = owner.taskId;
    const businessKey: string = loaded.businessKey;
    const runTag = sha256Hex(String(payload.outboxId) + (payload.resumeFrom ? ":resume" : "") + (payload.continueFromRun ? ":handover:" + String(payload.continueFromRun.previousRunId) : "")).slice(0, 8);
    const runWorkRoot = path.join(String(cfg.workRoot), "runs", `${taskId}-${runTag}`);
    const cfgRun = { ...cfg, workRoot: runWorkRoot };
    const journalDbPath = path.join(runWorkRoot, "action-journal.db");
    const stateDir = cfgRun.stateDir || path.join(runWorkRoot, "state");
    const roleWorkDir = path.join(runWorkRoot, "role-workspace"); // 澄清/设计/测试/变异专用隔离草稿区（不是源仓也不是实现工作区）
    const h1GateNames: string[] = [];
    const routeAuditLog: any[] = [];
    const agentAttemptsAudit: any[] = [];

    yield* step("init_run_dirs", { returns: Schema.Boolean }, Effect.promise(async () => {
      for (const d of [runWorkRoot, roleWorkDir, journalDbPath ? path.dirname(journalDbPath) : runWorkRoot]) fs.mkdirSync(d, { recursive: true });
      return true;
    }));
    yield* registerProjectStep("register_role_workspace", roleWorkDir, cfgRun);
    yield* runProgramStep("initial_business_state", "updateBusinessState", {
      inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
      activeTaskState: "ACTIVE", businessStage: "BUSINESS_CONSUMED", stateDir,
      detail: { code: handoverVerified?.ok ? "HANDOVER_NEW_OWNER_RUN_ACTIVE" : "TASK_MAIN_RUN_ACTIVE", runWorkRoot, deliveryTarget: "EXPORT_ONLY", ...(handoverVerified ? { handover: handoverVerified } : {}) },
    }, cfgRun);
    const sourceSnapBefore = yield* runProgramStep("snapshot_source_before", "snapshotRepo", { dir: cfg.baseSource }, cfgRun);

    // 准备基线只读参考副本（供设计/变异角色参考存量代码，不污染源仓；源仓或 bundle 均可克隆）
    const baselineRefDir = path.join(runWorkRoot, "baseline-ref");
    yield* step("prepare_baseline_ref", { returns: Schema.Unknown }, Effect.promise(async () => {
      const r = spawnSync("git", ["-c", "core.autocrlf=false", "clone", "--quiet", "--no-checkout", String(cfg.baseSource), baselineRefDir], { encoding: "utf8", timeout: 60000 });
      if (r.status !== 0) return { ok: false, error: r.stderr };
      const r2 = spawnSync("git", ["-c", "core.autocrlf=false", "checkout", "--quiet", "--detach", String(cfg.baseSha)], { cwd: baselineRefDir, encoding: "utf8", timeout: 60000 });
      spawnSync("git", ["remote", "remove", "origin"], { cwd: baselineRefDir, encoding: "utf8", timeout: 30000 });
      return { ok: r2.status === 0, dir: baselineRefDir };
    }, cfgRun));
    // 由程序从基线克隆只读提取 src/ 源码摘要内联给设计与测试角色（角色 cwd 被限制不能读 cwd 外文件，否则看不到基线既有响应契约）
    const baseExRes = yield* runProgramStep("baseline_code_excerpt", "readBaselineCodeExcerpt", { dir: baselineRefDir, maxChars: 16000 }, cfgRun);
    const baselineCodeText: string = baseExRes && typeof baseExRes.text === "string" ? String(baseExRes.text) : "";
    const baselineCodeBlock = baselineCodeText ? [
      "【存量项目基线真实源码（由程序从 baseSha 只读提取内联）】",
      baselineCodeText,
      "【存量契约保持硬规则（必须遵守）】上方是基线真实源码。对需求未明确要求改变的既有 HTTP 接口，其成功状态码、成功响应的每一个字段（例如原有的 page、message 等字段一个都不能少）与错误 reason/错误文案字符串必须与基线源码逐字保持一致，严禁删减字段或改写枚举拼写；只允许在不改动既有字段的前提下新增本需求要求的字段或端点。对需求明确变更的规则（例如时限数值调整），必须同时修改真实判定逻辑（含真实过期/业务判断）与对应响应字段（不得只在响应里改数字而不改真实判断逻辑）。",
    ].join("\n\n") : "";

    // 4. 澄清阶段：模型按需求产出澄清问题（read-only 模式经 returns 返回），真人通过 T3 ask 回答
    const clarifyAnswers: Array<{ question: string; choice: string; reason: string }> = [];
    if (!cfg.skipClarify && !payload.resumeFrom) {
      const clar = yield* runAgentWithFallback("clarify_r0", "clarify", [
        "你是业务需求澄清助手。根据下面业务需求，提出最多 " + String(cfg.maxClarifyQuestions) + " 个最关键、会影响验收边界的澄清问题。",
        "每个问题给出 2–4 个具体、互斥的可选方案 options（不要问空泛的“还有什么要求”）。",
        "【提问范围硬约束】只问影响业务目标、使用角色与权限、业务范围与核心业务规则取舍的问题；HTTP 状态码（如 200/201）、字段命名（如 id 与 loanId）、JSON 包装结构、写盘函数选型等技术实现细节严禁提问，一律由设计角色按合理默认自行决定并写进 apiContract。",
        "只通过 t3_submit_output 返回，不要写任何文件，也不要读取当前工作目录以外的文件（需求原文已在下方内联）。**严禁执行任何 shell/命令行命令**。",
        "【业务需求】\n" + loaded.reqFullText,
      ].join("\n"), Schema.Struct({
        questions: Schema.Array(Schema.Struct({ id: Schema.String, question: Schema.String, options: Schema.Array(Schema.String) })),
      }), cfgRun, { projectDir: roleWorkDir, forceReadOnly: true, timeoutOverride: "5 minutes", valueKind: "jsonObject", jsonShapeHint: '{"questions":[{"id":"q1","question":"问题文本","options":["选项1","选项2"]}]}' });
      agentAttemptsAudit.push({ phase: "clarify", ok: clar.ok, attemptsLog: clar.attemptsLog, used: clar.used });
      routeAuditLog.push({ phase: "clarify", used: clar.used });

      if (clar.ok && Array.isArray(clar.value?.questions)) {
        const rawQs = clar.value.questions.slice(0, Math.max(0, Number(cfg.maxClarifyQuestions) || 3));
        // DEV-035：程序级硬过滤（step 记忆化保证重放一致）——纯技术细节不弹给用户，直接登记为由设计按惯例默认决定
        const filt = yield* runProgramStep("filter_clarify_for_user", "filterClarifyForUser", { questions: rawQs }, cfgRun);
        for (const ad of (filt?.autoDecided ?? [])) {
          clarifyAnswers.push({ question: String(ad.question), choice: "系统按技术惯例自行决定（DEV-035：技术细节不询问决策者）", reason: String(ad.defaultHint ?? "") });
        }
        const qs: Array<{ id: string; question: string; options: string[] }> = Array.isArray(filt?.toAsk) ? filt.toAsk : [];
        for (let qi = 0; qi < qs.length; qi++) {
          const q = qs[qi];
          const optsRaw = Array.isArray(q.options) ? q.options.map(String).filter((s) => s.trim()).slice(0, 4) : [];
          const defaultOpt = "按你推荐的合理默认处理并写入规格";
          const choices = optsRaw.includes(defaultOpt) ? optsRaw : [...optsRaw, defaultOpt];
          const askName = `clarify_${qi}_r0`;
          yield* runProgramStep(`pre_${askName}_state`, "updateBusinessState", {
            inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
            activeTaskState: "AWAITING_DECISION", stateDir,
            detail: { code: "AWAITING_CLARIFICATION", askName, question: String(q.question).slice(0, 200) },
          }, cfgRun);
          const raw = yield* ask(askName, {
            title: String(q.question).slice(0, 240),
            choices,
            timeout: "72 hours",
            data: { gate: "CLARIFY", questionId: String(q.id), taskId, businessKey },
          });
          const a = parseAskAnswer(raw);
          const choice = a.answered && a.choice ? a.choice : defaultOpt;
          const reason = a.reason;
          clarifyAnswers.push({ question: String(q.question), choice, reason });
          yield* runProgramStep(`rec_${askName}`, "recordHumanDecision", {
            workRoot: runWorkRoot, journalDbPath, askName, gate: "CLARIFY", taskId, businessKey,
            choice, reason, answeredBy: a.answeredBy || "t3-ask", answeredAt: a.answeredAt || null,
            authRef: cfg.authRef, binding: { questionId: String(q.id) },
          }, cfgRun);
        }
      }
      yield* runProgramStep("after_clarify_state", "updateBusinessState", {
        inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
        activeTaskState: "ACTIVE", stateDir,
        detail: { code: "CLARIFY_DONE", clarifyCount: clarifyAnswers.length },
      }, cfgRun);
    }

    const clarifyText = clarifyAnswers.length
      ? clarifyAnswers.map((c, i) => `${i + 1}. 问：${c.question}\n   答：${c.choice}${c.reason ? "（补充：" + c.reason + "）" : ""}`).join("\n")
      : "（本次未产生额外澄清问答，按需求原文合理设计并在规格中写明假设）";

    // 5. 规格/决定修订轮次循环（H1/H2/H3 reject 有意见 → 回设计角色修订 Spec-Package 重审；reject 无意见 → 挂起）
    let revisionNotes = "";
    let currentBaseRevision = loaded.revision;
    let lastRoundSummary: any = null;
    const maxRounds = Math.max(1, Number(cfg.maxRevisionRounds) || 3);

    for (let round = 1; round <= maxRounds; round++) {
      const specDir = path.join(runWorkRoot, "spec", `r${round}`);
      const prevSpecDir = round > 1 ? path.join(runWorkRoot, "spec", `r${round - 1}`) : "";

      // 每轮开始同步当前来源最新修订号：若第 1 轮开发期间来源已从 r1 前进到 r2，本轮 H1/候选按新修订基线核验，避免拿旧 revision 无限打回
      const revSync = yield* runProgramStep(`sync_base_rev_r${round}`, "checkRevisionState", {
        inboxDbPath: payload.inboxDbPath, taskId, baseRevision: "0",
      }, cfgRun);
      const revStrs: string[] = ((revSync?.sourceRevisions ?? []) as any[]).map((s) => String(s.current_revision ?? "")).filter(Boolean);
      if (revStrs.length > 0) {
        revStrs.sort((a, b) => {
          const na = Number(a), nb = Number(b);
          if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
          return a < b ? -1 : a > b ? 1 : 0;
        });
        currentBaseRevision = revStrs[revStrs.length - 1]!;
      }

      yield* step(`prep_design_dirs_r${round}`, { returns: Schema.Boolean }, Effect.promise(async () => {
        fs.mkdirSync(specDir, { recursive: true });
        return true;
      }));
      yield* registerProjectStep(`reg_design_dir_r${round}`, specDir, cfgRun);
      // 上一轮规格以内联文本放进提示词（避免 Agent 读取 cwd 外文件触发权限审批）
      const prevSpecBlock = yield* step(`read_prev_spec_r${round}`, { returns: Schema.String }, Effect.promise(async () => {
        if (!prevSpecDir) return "";
        try {
          const out: string[] = [];
          for (const f of ["spec.json", "acceptance.json", "plan.json"]) {
            const fp = path.join(prevSpecDir, f);
            if (fs.existsSync(fp)) out.push(`--- ${f} ---\n` + fs.readFileSync(fp, "utf8").slice(0, 12000));
          }
          return out.length ? "【上一轮规格内容（请在它的基础上按修改意见修订，但写入本轮新目录）】\n" + out.join("\n\n") : "";
        } catch { return ""; }
      }));

      let insp: any = null;
      let designUsed: any = null;
      const designTriesLog: any[] = [];
      const resumeApprovedSpec = Boolean(payload.resumeFrom && round === 1);

      if (resumeApprovedSpec) {
        // 从已获用户 H1 亲签的规格检查点恢复：只复制字节完全不变的规格文件，并严格校验 packageHash 与用户 H1 批准时一致
        yield* step(`copy_resume_spec_r${round}`, { returns: Schema.Boolean }, Effect.promise(async () => {
          fs.mkdirSync(specDir, { recursive: true });
          for (const f of ["spec.json", "acceptance.json", "plan.json"]) {
            fs.copyFileSync(path.join(String(payload.resumeFrom!.specDir), f), path.join(specDir, f));
          }
          return true;
        }));
        insp = yield* runProgramStep(`inspect_resume_spec_r${round}`, "inspectSpecPackage", { specDir }, cfgRun);
        if (insp && insp.ok && insp.packageHash !== payload.resumeFrom!.approvedPackageHash) {
          insp = { ok: false, code: "RESUME_PACKAGE_HASH_MISMATCH", errors: [`spec packageHash ${insp.packageHash} != approved H1 packageHash ${payload.resumeFrom!.approvedPackageHash}`] };
        }
        designUsed = { role: "checkpoint-verified-spec (prior H1 approved receipt verified)", providerInstance: "spec-checkpoint-reuse", model: "n/a (no model called for spec)", runtimeMode: "n/a", threadId: null, h1AuthRef: payload.resumeFrom!.h1AuthRef };
        designTriesLog.push({ mode: "RESUMED_FROM_APPROVED_H1_SPEC", packageHash: insp?.packageHash, h1AuthRef: payload.resumeFrom!.h1AuthRef, specCheckOk: Boolean(insp?.ok) });
      } else {
      const designChainRes = yield* runProgramStep(`design_routes_r${round}`, "resolveRoutes", {
        automation: cfg.automation, roleProfiles: cfg.roleProfiles, step: "design",
      }, cfgRun);
      const designProfiles: any[] = designChainRes && Array.isArray(designChainRes.chain) ? designChainRes.chain : [];

      // 读取跨源归并/补证追加到 task_evidence 的其他来源证据正文，让主 Run 设计时真实吸收（不重复派工但证据不丢）
      const supEv = yield* runProgramStep(`collect_evidence_r${round}`, "collectTaskEvidence", {
        inboxDbPath: payload.inboxDbPath, taskId, excludeOutboxId: payload.outboxId,
      }, cfgRun);
      const extraEvidenceText = supEv && Array.isArray(supEv.items) && supEv.items.length > 0
        ? supEv.items.map((e: any) => `- 来源 ${e.sourceInstance}（修订 ${e.revision}）：${String(e.text).slice(0, 3000)}`).join("\n")
        : "";

      for (let k = 0; k < designProfiles.length; k++) {
        const p = designProfiles[k];
        const mode = safeRuntimeMode(p.runtimeMode, p.providerInstance);
        const brief = [
          "你是本任务的方案与规格设计角色。请基于下方内联的业务需求与澄清结论，产出高质量 Spec-Package（只写规格 JSON，不写实现代码）。",
          "【工作目录与执行规则】你的当前工作目录（cwd）就是你的规格输出目录（" + specDir + "）。必须把 spec.json、acceptance.json、plan.json 直接写到当前工作目录根下（相对文件名即可）！严禁在当前目录之外创建/写入任何文件或子目录（不要写系统 Temp），不要读取当前目录以外的文件，所需信息已全部内联在下方。**只用文件编辑工具写这 3 个 JSON 文件，严禁执行任何 shell/命令行命令**（不要运行 node/npm/python/git 等——规格校验由后台程序执行，不需要你跑命令），写完 3 个文件后立即按下方提交指引结束！",
          "【业务需求】\n" + loaded.reqFullText,
          baselineCodeBlock,
          extraEvidenceText ? "【已归并的其他来源/补充证据（作为同一业务键的补充输入一并考虑）】\n" + extraEvidenceText : "",
          "【澄清问答】\n" + clarifyText,
          prevSpecBlock,
          revisionNotes ? "【必须逐条落实的上次拒绝修改意见】\n" + revisionNotes : "",
          SPEC_DESIGN_FORMAT_DOC,
        ].filter(Boolean).join("\n\n");

        const r = yield* agent.try(`design_r${round}_try${k}`, {
          project: specDir,
          brief: briefWithSubmissionFor(String(p.providerInstance), brief, "summaryText"),
          ...(isKimiProvider(p.providerInstance) ? {} : { returns: Schema.Struct({ ok: Schema.Boolean, summary: Schema.String }) }),
          model: { instanceId: p.providerInstance, model: p.model },
          runtimeMode: mode,
          interactionMode: "default",
          timeout: p.timeout ?? "15 minutes",
        });
        const outcome = r && r.outcome === "done" ? "done" : "failed";
        let check: any = { ok: false, errors: [r?.reason ?? "agent failed"] };
        if (outcome === "done") {
          check = yield* runProgramStep(`inspect_spec_r${round}_k${k}`, "inspectSpecPackage", { specDir }, cfgRun);
        }
        designTriesLog.push({ tryIndex: k, role: p.role, providerInstance: p.providerInstance, model: p.model, runtimeMode: mode, outcome, threadId: r?.thread?.threadId ?? null, specCheckOk: Boolean(check?.ok), specErrors: check?.errors ?? [] });
        if (outcome === "done" && check?.ok) {
          insp = check;
          designUsed = { role: p.role, providerInstance: p.providerInstance, model: p.model, runtimeMode: mode, threadId: r?.thread?.threadId ?? null };
          break;
        }
      }
      }
      routeAuditLog.push({ phase: "design", round, used: designUsed });
      agentAttemptsAudit.push({ phase: "design", round, tries: designTriesLog });

      if (!insp || !insp.ok) {
        yield* runProgramStep(`suspend_design_invalid_r${round}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "AWAITING_DECISION", businessStage: "AWAITING_DECISION", stateDir,
          detail: { code: "DESIGN_SPEC_INVALID_OR_FALLBACKS_EXHAUSTED", round },
        }, cfgRun);
        return safeJson({
          ok: false, outcome: "DESIGN_SPEC_INVALID", stage: "AWAITING_DECISION", taskId, businessKey, round,
          tries: designTriesLog, lastErrors: insp?.errors ?? [],
        });
      }

      // DEV-031/DEV-032：发布到扁平短目录并生成互链 Wiki（决策者看 MD Wiki 而非深嵌套 JSON）
      const pub = yield* runProgramStep(`publish_spec_r${round}`, "publishSpecForReview", {
        specDir, publishRoot: cfg.specPublishRoot ?? path.join(String(cfg.workRoot), "specs"),
        slug: `${taskId.slice(0, 14)}-${runTag}`, round, taskId, businessKey, projectId: loaded.projectId,
        sourceText: String(loaded.reqFullText || ""), clarifyText,
      }, cfgRun);
      const reviewDirPath = pub.ok ? String(pub.publishDir) : specDir;
      const reviewIndexPath = pub.ok ? String(pub.indexPath) : String(insp.summaryMdPath);
      const reviewWikiLink = pub.ok ? String(pub.wikiLink) : "";
      const reviewSummaryPath = pub.ok ? String(pub.summaryMdPath) : String(insp.summaryMdPath);

      yield* runProgramStep(`rec_design_r${round}`, "recordActionWithReceipt", {
        journalDbPath, actionId: `act-design-${taskId}-${runTag}-r${round}`,
        triggerSource: "t3-workflow", initiator: String(designUsed.providerInstance), actorKind: resumeApprovedSpec ? "script" : "agent",
        action: resumeApprovedSpec ? "REUSE_H1_APPROVED_SPEC_PACKAGE" : "DESIGN_SPEC_PACKAGE", authorizationRef: resumeApprovedSpec ? String(payload.resumeFrom!.h1AuthRef) : cfg.authRef, objectRef: `${taskId}:spec-r${round}`,
        idempotencyKey: `idem-design-${taskId}-${runTag}-r${round}`, receiptRef: insp.summaryMdPath,
        detail: { packageHash: insp.packageHash, providerInstance: designUsed.providerInstance, model: designUsed.model },
        receiptJson: { packageHash: insp.packageHash, summaryMdPath: insp.summaryMdPath, specDir },
      }, cfgRun);

      // H1 正式决定门（从已签 H1 检查点恢复且 packageHash 完全一致时，引用原 H1 回执不重复假签）
      const h1Name = `h1_gate_r${round}`;
      h1GateNames.push(h1Name);
      let h1ApprovalRef = "";
      let h1ReceiptPath = path.join(runWorkRoot, "receipts", `decision-${h1Name}.json`);
      if (payload.resumeFrom && round === 1) {
        const h1Check = yield* step(`verify_prior_h1_receipt_r${round}`, { returns: Schema.Boolean }, Effect.promise(async () => {
          const r = JSON.parse(fs.readFileSync(String(payload.resumeFrom!.h1AuthRef), "utf8"));
          if (r.choice !== "approve" || r.binding?.packageHash !== insp.packageHash) {
            throw new Error(`Prior H1 receipt verification failed: choice=${r.choice}, bindingHash=${r.binding?.packageHash}, current=${insp.packageHash}`);
          }
          return true;
        }, cfgRun));
        void h1Check;
        h1ReceiptPath = payload.resumeFrom.h1AuthRef;
        yield* runProgramStep(`rec_resume_h1_ref_r${round}`, "recordActionWithReceipt", {
          journalDbPath, actionId: `act-resume-h1-${taskId}-${runTag}-r${round}`,
          triggerSource: "t3-workflow", initiator: "asef-task-main(resume-verified-checkpoint)", actorKind: "script",
          action: "RESUME_VERIFIED_PRIOR_H1_APPROVAL", authorizationRef: payload.resumeFrom.h1AuthRef, objectRef: `${taskId}:spec-r${round}`,
          idempotencyKey: `idem-resume-h1-${taskId}-${runTag}-r${round}`, receiptRef: payload.resumeFrom.h1AuthRef,
          detail: { packageHash: insp.packageHash, approvedPackageHash: payload.resumeFrom.approvedPackageHash, priorH1ReceiptPath: payload.resumeFrom.h1AuthRef, note: "复用已核验 H1 批准回执的原规格（packageHash 与磁盘原回执 choice=approve 均已核验一致；原批准是否为用户亲签以原回执及外部签署审计为准，本步未新发 H1 票）" },
          receiptJson: { packageHash: insp.packageHash, priorH1ReceiptPath: payload.resumeFrom.h1AuthRef },
        }, cfgRun);
        yield* runProgramStep(`post_h1_resume_state_r${round}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "ACTIVE", stateDir,
          detail: { code: "RESUMED_FROM_USER_H1_CHECKPOINT", packageHash: insp.packageHash, h1ApprovalRef: payload.resumeFrom.h1AuthRef },
        }, cfgRun);
        h1ApprovalRef = payload.resumeFrom.h1AuthRef;
      } else {
      yield* runProgramStep(`pre_h1_state_r${round}`, "updateBusinessState", {
        inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
        activeTaskState: "AWAITING_DECISION", stateDir,
        detail: { code: "AWAITING_H1", packageHash: insp.packageHash, summaryMdPath: insp.summaryMdPath },
      }, cfgRun);
      const h1Raw = yield* ask(h1Name, {
        title: `H1 规格审批：是否批准本需求规格基线进入测试设计？\nSpec-Package 目录：${reviewDirPath}\n${reviewWikiLink}\n评审摘要 MD：${reviewSummaryPath}`,
        choices: ["approve", "reject"],
        timeout: "72 hours",
        data: { gate: "H1", taskId, businessKey, packageHash: insp.packageHash, summaryMdPath: reviewSummaryPath, wikiPath: reviewIndexPath, specDir: reviewDirPath, wikiLink: reviewWikiLink },
      });
      const h1Ans = parseAskAnswer(h1Raw);
      yield* runProgramStep(`rec_h1_r${round}`, "recordHumanDecision", {
        workRoot: runWorkRoot, journalDbPath, askName: h1Name, gate: "H1", taskId, businessKey,
        choice: h1Ans.choice || "reject", reason: h1Ans.reason, answeredBy: h1Ans.answeredBy || "t3-ask-timeout",
        answeredAt: h1Ans.answeredAt || null, authRef: cfg.authRef,
        binding: { packageHash: insp.packageHash, specDir, summaryMdPath: insp.summaryMdPath },
      }, cfgRun);

      if (!h1Ans.answered || h1Ans.choice !== "approve") {
        yield* runProgramStep(`revoke_on_h1_reject_r${round}`, "revokePermits", { inboxDbPath: payload.inboxDbPath, businessKey, reason: "H1_REJECTED_OR_TIMEOUT" }, cfgRun);
        if (h1Ans.choice === "reject" && h1Ans.reason.trim()) {
          revisionNotes = h1Ans.reason.trim();
          continue; // 有修改意见 → 回设计修订并重新发起 H1
        }
        yield* runProgramStep(`susp_h1_r${round}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "AWAITING_DECISION", businessStage: "AWAITING_DECISION", stateDir,
          detail: { code: "SUSPENDED_AWAITING_REVISION_NOTES", gate: "H1", round },
        }, cfgRun);
        return safeJson({ ok: true, outcome: "SUSPENDED_AWAITING_REVISION_NOTES", stage: "AWAITING_DECISION", suspendedAtGate: "H1", taskId, businessKey, round, packageHash: insp.packageHash });
      }

      // 检查 H1 批准后是否有新来源版本前进
      const revAfterH1 = yield* runProgramStep(`check_rev_after_h1_r${round}`, "checkRevisionState", {
        inboxDbPath: payload.inboxDbPath, taskId, baseRevision: currentBaseRevision,
      }, cfgRun);
      if (revAfterH1.hasAdvancedRevision) {
        yield* runProgramStep(`revoke_rev_adv_h1_r${round}`, "revokePermits", { inboxDbPath: payload.inboxDbPath, businessKey, reason: "SOURCE_REVISION_ADVANCED_AFTER_H1" }, cfgRun);
        revisionNotes = "来源需求在你审批后发生了新版本推进，请吸收最新版本变化并重新整理规格：\n" + JSON.stringify(revAfterH1.advancedSources);
        continue;
      }

      h1ApprovalRef = `t3-ask:${h1Name}:${insp.packageHash.slice(0, 24)}`;
      yield* runProgramStep(`post_h1_state_r${round}`, "updateBusinessState", {
        inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
        activeTaskState: "ACTIVE", stateDir,
        detail: { code: "H1_APPROVED", packageHash: insp.packageHash, h1ApprovalRef },
      }, cfgRun);
      }

      // 6. 测试角色独立编写结构化测试意图（测试目录独立于实现写域），编译 R5 套件并绑定真实摘要冻结
      const testDir = path.join(runWorkRoot, "test-authoring", `r${round}`);
      const testSuiteOutDir = path.join(runWorkRoot, "protected-suite", `r${round}`);
      yield* step(`prep_test_dirs_r${round}`, { returns: Schema.Boolean }, Effect.promise(async () => {
        fs.mkdirSync(testDir, { recursive: true });
        fs.mkdirSync(testSuiteOutDir, { recursive: true });
        return true;
      }));

      const acJsonText = JSON.stringify(insp.acceptance);
      const specJsonText = JSON.stringify({ goal: insp.goal, apiRoutes: insp.apiRoutes, nonGoals: insp.nonGoals });
      yield* registerProjectStep(`reg_test_dir_r${round}`, testDir, cfgRun);
      const maxTestFixes = Math.max(1, Number(cfg.maxTestFixAttempts) || 2);
      let suite: any = null;
      let testUsed: any = null;
      const testTriesLog: any[] = [];
      let testFailFeedback = "";
      const resumeApprovedH2 = payload.resumeFrom?.approvedH2 && round === 1 ? payload.resumeFrom.approvedH2 : null;
      if (resumeApprovedH2) {
        const targetSuiteFile = path.join(testSuiteOutDir, "r5-protected-suite.test.mjs");
        yield* step(`copy_resume_h2_suite_r${round}`, { returns: Schema.Boolean }, Effect.promise(async () => {
          fs.copyFileSync(String(resumeApprovedH2.suiteFilePath), targetSuiteFile);
          return true;
        }, cfgRun));
        testTriesLog.push({ mode: "RESUMED_FROM_USER_H2_SUITE", protectedDigest: resumeApprovedH2.protectedDigest });
        if (cfg.requireBaselineRed) {
          const br = yield* runProgramStep(`baseline_red_resume_h2_r${round}`, "checkBaselineRed", {
            baseSource: cfg.baseSource, baseSha: cfg.baseSha,
            protectedSuiteFilePath: targetSuiteFile,
            checks: cfg.checks, ...(cfg.candidateServer ? { candidateServer: cfg.candidateServer } : {}),
            workDir: path.join(runWorkRoot, `baseline-red-resume-h2-r${round}`),
            logsDir: path.join(runWorkRoot, "verify-logs"),
          }, cfgRun);
          testTriesLog.push({ resumeH2BaselineRed: br.baselineFailedAsExpected });
        }
        suite = { ok: true, code: "REUSED_H2_APPROVED_SUITE_BYTES", suiteFilePath: targetSuiteFile, summaryMdPath: targetSuiteFile, caseCount: null, notRunCount: 0 };
      }

      for (let ta = 0; ta < maxTestFixes && !suite; ta++) {
        const tBrief = [
          "你是独立测试设计角色。测试套件由你单独维护，开发者不能修改它。请为已批准规格编写结构化测试意图。**只用文件编辑工具写 test-intents.json 这一个文件，严禁执行任何 shell/命令行命令**（编译和测试由后台程序运行，不要自己跑命令），写完后立即按下方提交指引结束！",
          "你的当前工作目录（cwd）就是你的专属测试目录（" + testDir + "）：直接把 test-intents.json 写到当前目录下（相对文件名 test-intents.json），严禁写到当前目录以外！",
          "【已批准规格摘要】\n" + specJsonText,
          baselineCodeText ? "【基线真实源码（核对未变更接口的精确响应字段与错误枚举拼写）】\n" + baselineCodeText.slice(0, 12000) : "",
          "【已批准 AC 列表】\n" + acJsonText,
          "【已批准的精确 API 响应契约 apiContract（响应字段/包装/状态码/枚举拼写必须逐字照抄）】\n" + JSON.stringify(insp.apiContract ?? null),
          "【声明的 API 路由白名单】\n" + JSON.stringify(insp.apiRoutes ?? []),
          "【支持步骤类型】\n" + JSON.stringify(cfg.supportedStepKinds),
          testFailFeedback ? "【上次测试意图未通过程序编译/基线判红检查，请修正以下问题】\n" + testFailFeedback : "",
          TEST_INTENT_FORMAT_DOC,
        ].filter(Boolean).join("\n\n");

        const tRes = yield* runAgentWithFallback(`test_r${round}_try${ta}`, "test", tBrief, Schema.Struct({ ok: Schema.Boolean, summary: Schema.String }), cfgRun, { projectDir: testDir, valueKind: "summaryText" });
        agentAttemptsAudit.push({ phase: "test", round, tryAttempt: ta, ok: tRes.ok, attemptsLog: tRes.attemptsLog, used: tRes.used });
        if (!tRes.ok) {
          testFailFeedback = "测试角色模型调用失败：" + JSON.stringify(tRes.attemptsLog).slice(0, 600);
          continue;
        }
        testUsed = tRes.used;
        routeAuditLog.push({ phase: "test", round, tryAttempt: ta, used: testUsed });

        const sBuild = yield* runProgramStep(`build_suite_r${round}_t${ta}`, "buildProtectedTestSuite", {
          specDir, outDir: testSuiteOutDir, testIntentsPath: path.join(testDir, "test-intents.json"), testDir,
          ...(Array.isArray(insp.apiRoutes) ? { apiRoutes: insp.apiRoutes } : {}),
          capabilities: { supportedStepKinds: cfg.supportedStepKinds, ...(Array.isArray(insp.apiRoutes) ? { apiRoutes: insp.apiRoutes } : {}) },
        }, cfgRun);
        testTriesLog.push({ tryAttempt: ta, ok: sBuild.ok, code: sBuild.code, caseCount: sBuild.caseCount ?? null, notRunCount: sBuild.notRunCount ?? null, uncoveredMandatoryAcIds: sBuild.uncoveredMandatoryAcIds ?? [] });

        if (!sBuild.ok) {
          // 未知/不支持操作落 humanRubric 待补证文件，绝不伪造通过
          const rubricMd = path.join(testDir, `human-rubric-t${ta}.md`);
          yield* step(`write_human_rubric_r${round}_t${ta}`, { returns: Schema.String }, Effect.promise(async () => {
            const lines = [
              `# 待补证 / 人工量表（R5 NOT_RUN 项，round ${round}）`,
              "",
              `- 程序编译返回：${sBuild.code}`,
              `- 未覆盖必签 AC：${JSON.stringify(sBuild.uncoveredMandatoryAcIds ?? [])}`,
              "",
              ...((sBuild.humanRubric ?? []) as any[]).flatMap((h) => [
                `## 用例 ${h.caseId}（AC ${h.acId}）`,
                `- 问题：${(h.issues ?? []).join("；")}`,
                ...(h.rubric ?? []).map((r: string) => `- ${r}`),
                "",
              ]),
            ];
            fs.mkdirSync(path.dirname(rubricMd), { recursive: true });
            fs.writeFileSync(rubricMd, lines.join("\n"), "utf8");
            return rubricMd;
          }, cfgRun));
          void rubricMd;
          testFailFeedback = `编译未通过 code=${sBuild.code}，未覆盖 AC=${JSON.stringify(sBuild.uncoveredMandatoryAcIds ?? [])}，未通过详情=${JSON.stringify((sBuild.humanRubric ?? []).map((h: any) => ({ acId: h.acId, issues: h.issues }))).slice(0, 1200)}`;
          continue;
        }

        // 基线 RED 验证：保护套件必须在未实现的基线上失败（防止空套件/恒真测试）
        if (cfg.requireBaselineRed) {
          const br = yield* runProgramStep(`baseline_red_r${round}_t${ta}`, "checkBaselineRed", {
            baseSource: cfg.baseSource, baseSha: cfg.baseSha,
            protectedSuiteFilePath: sBuild.suiteFilePath,
            checks: cfg.checks, ...(cfg.candidateServer ? { candidateServer: cfg.candidateServer } : {}),
            workDir: path.join(runWorkRoot, `baseline-red-work-r${round}-t${ta}`),
            logsDir: path.join(runWorkRoot, "verify-logs"),
          }, cfgRun);
          if (!br.baselineFailedAsExpected) {
            testFailFeedback = "保护套件在未实现的基线代码上竟然全部通过（或未能真实执行失败），说明测试没有真正测到需求的新行为！请加强断言与操作覆盖。";
            testTriesLog.push({ tryAttempt: ta, baselineRedPassed: false, br });
            continue;
          }
        }
        suite = sBuild;
      }

      agentAttemptsAudit.push({ phase: "test_summary", round, tries: testTriesLog });
      if (!suite) {
        yield* runProgramStep(`susp_test_not_run_r${round}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "AWAITING_DECISION", businessStage: "AWAITING_DECISION", stateDir,
          detail: { code: "TEST_SUITE_NOT_RUN_OR_UNCOVERED_AC", round },
        }, cfgRun);
        return safeJson({
          ok: false, outcome: "TEST_SUITE_NOT_RUN_OR_UNCOVERED_AC", stage: "AWAITING_DECISION",
          taskId, businessKey, round, testTriesLog,
          humanRubricDir: testDir,
          note: "存在未编译成可执行观测的测试项/AC，已输出 human-rubric Markdown 供人工补证，未用通用布尔替代。",
        });
      }

      const frz = yield* runProgramStep(`freeze_contract_r${round}`, "bindAndFreezeContract", {
        specDir, suiteFilePath: suite.suiteFilePath, baseSha: cfg.baseSha,
        ...(cfg.repositoryId ? { repositoryId: cfg.repositoryId } : {}),
        deliveryCap: "EXPORT_ONLY", budgetAttempts: Number(cfg.maxDevAttempts) || 3,
      }, cfgRun);
      if (!frz.ok) {
        return safeJson({ ok: false, outcome: "CONTRACT_FREEZE_FAILED", code: frz.code, errors: frz.errors ?? [], taskId, businessKey });
      }

      // H2 开发授权门（复用已签套件时严格核验 protectedDigest 与磁盘原 H2 回执，不重复假签）
      const h2Name = `h2_gate_r${round}`;
      let h2ReceiptPath = path.join(runWorkRoot, "receipts", `decision-${h2Name}.json`);
      if (resumeApprovedH2) {
        if (frz.protectedDigest !== resumeApprovedH2.protectedDigest) {
          yield* runProgramStep(`susp_resume_h2_mismatch_r${round}`, "updateBusinessState", {
            inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
            activeTaskState: "AWAITING_DECISION", businessStage: "AWAITING_DECISION", stateDir,
            detail: { code: "RESUME_H2_PROTECTED_DIGEST_MISMATCH", expected: resumeApprovedH2.protectedDigest, actual: frz.protectedDigest },
          }, cfgRun);
          return safeJson({ ok: false, outcome: "RESUME_H2_PROTECTED_DIGEST_MISMATCH", taskId, businessKey });
        }
        const h2Receipt = yield* step(`verify_prior_h2_receipt_r${round}`, { returns: Schema.Unknown }, Effect.promise(async () => {
          const r = JSON.parse(fs.readFileSync(String(resumeApprovedH2.h2AuthRef), "utf8"));
          if (r.choice !== "approve" || r.binding?.protectedDigest !== frz.protectedDigest || r.binding?.packageHash !== insp.packageHash) {
            throw new Error(`Prior H2 receipt verification failed: ${JSON.stringify({ choice: r.choice, binding: r.binding })}`);
          }
          return r;
        }, cfgRun));
        void h2Receipt;
        h2ReceiptPath = resumeApprovedH2.h2AuthRef;
        yield* runProgramStep(`rec_resume_h2_ref_r${round}`, "recordActionWithReceipt", {
          journalDbPath, actionId: `act-resume-h2-${taskId}-${runTag}-r${round}`,
          triggerSource: "t3-workflow", initiator: "asef-task-main(resume-verified-h2-checkpoint)", actorKind: "script",
          action: "RESUME_VERIFIED_PRIOR_H2_APPROVAL", authorizationRef: resumeApprovedH2.h2AuthRef, objectRef: `${taskId}:h2-r${round}`,
          idempotencyKey: `idem-resume-h2-${taskId}-${runTag}-r${round}`, receiptRef: resumeApprovedH2.h2AuthRef,
          detail: {
            protectedDigest: frz.protectedDigest, approvedProtectedDigest: resumeApprovedH2.protectedDigest,
            priorContractHash: resumeApprovedH2.contractHash, currentContractHash: frz.contractHash,
            priorH2ReceiptPath: resumeApprovedH2.h2AuthRef,
            note: "测试套件字节 sha256(protectedDigest) 与用户亲签 H2 完全一致；contractHash 差异仅因 contract_id 含 specDir 目录字符串哈希，合同规则与 protected_digest/package_hash 完全一致。非新代签。",
          },
          receiptJson: { protectedDigest: frz.protectedDigest, priorH2ReceiptPath: resumeApprovedH2.h2AuthRef },
        }, cfgRun);
        yield* runProgramStep(`post_h2_resume_state_r${round}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "ACTIVE", stateDir,
          detail: { code: "RESUMED_FROM_USER_H2_CHECKPOINT", contractHash: frz.contractHash, priorContractHash: resumeApprovedH2.contractHash, protectedDigest: frz.protectedDigest },
        }, cfgRun);
      } else {
      yield* runProgramStep(`pre_h2_state_r${round}`, "updateBusinessState", {
        inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
        activeTaskState: "AWAITING_DECISION", stateDir,
        detail: { code: "AWAITING_H2", contractHash: frz.contractHash, protectedDigest: frz.protectedDigest },
      }, cfgRun);
      const h2Raw = yield* ask(h2Name, {
        title: `H2 开发授权：保护测试已编译冻结并通过基线判红，是否授权开始隔离开发？\nSpec-Package 目录：${reviewDirPath}\n${reviewWikiLink}\n测试套件摘要：${suite.summaryMdPath ?? path.join(testSuiteOutDir, "r5-protected-suite.test.mjs")}`,
        choices: ["approve", "reject"],
        timeout: "72 hours",
        data: { gate: "H2", taskId, businessKey, contractHash: frz.contractHash, protectedDigest: frz.protectedDigest, summaryMdPath: reviewSummaryPath, specDir: reviewDirPath, wikiLink: reviewWikiLink },
      });
      const h2Ans = parseAskAnswer(h2Raw);
      yield* runProgramStep(`rec_h2_r${round}`, "recordHumanDecision", {
        workRoot: runWorkRoot, journalDbPath, askName: h2Name, gate: "H2", taskId, businessKey,
        choice: h2Ans.choice || "reject", reason: h2Ans.reason, answeredBy: h2Ans.answeredBy || "t3-ask-timeout",
        answeredAt: h2Ans.answeredAt || null, authRef: cfg.authRef,
        binding: { contractHash: frz.contractHash, protectedDigest: frz.protectedDigest, packageHash: insp.packageHash },
      }, cfgRun);

      if (!h2Ans.answered || h2Ans.choice !== "approve") {
        yield* runProgramStep(`revoke_on_h2_reject_r${round}`, "revokePermits", { inboxDbPath: payload.inboxDbPath, businessKey, reason: "H2_REJECTED_OR_TIMEOUT" }, cfgRun);
        if (h2Ans.choice === "reject" && h2Ans.reason.trim()) {
          revisionNotes = h2Ans.reason.trim();
          continue; // DEV-032：送设计角色修订 Spec-Package 并重新发起决定
        }
        yield* runProgramStep(`susp_h2_r${round}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "AWAITING_DECISION", businessStage: "AWAITING_DECISION", stateDir,
          detail: { code: "SUSPENDED_AWAITING_REVISION_NOTES", gate: "H2", round },
        }, cfgRun);
        return safeJson({ ok: true, outcome: "SUSPENDED_AWAITING_REVISION_NOTES", stage: "AWAITING_DECISION", suspendedAtGate: "H2", taskId, businessKey, round });
      }

      yield* runProgramStep(`post_h2_state_r${round}`, "updateBusinessState", {
        inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
        activeTaskState: "ACTIVE", stateDir,
        detail: { code: "H2_APPROVED_CONTRACT_FROZEN", contractHash: frz.contractHash, protectedDigest: frz.protectedDigest },
      }, cfgRun);
      }

      // 7. 隔离开发 + 单点集成验证 + 变异抓红 + 独立评审（受预算 maxDevAttempts 约束的修复循环）
      revisionNotes = ""; // 本轮规格/测试已获 H1+H2 批准，清空设计修订意见；仅新修订事件再写入
      const devRoot = path.join(runWorkRoot, "dev", `r${round}`);
      const tasksForPlan: any[] = insp.tasks.map((t: any) => ({ ...t, step: "develop" }));
      const parPlan = yield* runProgramStep(`parallel_plan_r${round}`, "resolveParallelPlan", {
        tasks: tasksForPlan.map((t) => ({ taskId: t.taskId, writePaths: t.writePaths })),
        parallelCfg: { ...(cfg.automation?.parallel ?? {}), h1_baseline_approval_ref: cfg.automation?.parallel?.h1_baseline_approval_ref || h1ApprovalRef },
      }, cfgRun);

      let workspaces: Record<string, string> | null = null;
      let integrationDir = "";
      const maxDevAttempts = Math.max(1, Number(cfg.maxDevAttempts) || 2);
      let lastVer: any = null;
      let lastReviewer: any = null;
      let lastMutantRes: any = null;
      let acceptedCandidateSha: string | null = null;
      let devPermitId = "";
      let devPermitRevision = loaded.revision;
      let lastDevAttemptId = "";
      let implementerRoutesLog: any[] = [];
      const maxMutantTries = Math.max(1, Number(cfg.maxMutantAttempts) || 2);

      for (let attempt = 1; attempt <= maxDevAttempts; attempt++) {
        if (!workspaces) {
          const prep = yield* runProgramStep(`prep_workspaces_r${round}_a${attempt}`, "prepareIsolatedWorkspaces", {
            baseSource: cfg.baseSource, baseSha: cfg.baseSha,
            workRoot: devRoot, tasks: tasksForPlan.map((t) => ({ taskId: t.taskId, writePaths: t.writePaths })),
          }, cfgRun);
          workspaces = prep.workspaces;
          integrationDir = prep.integrationDir;
          let pi = 0;
          for (const t of tasksForPlan) {
            pi++;
            yield* registerProjectStep(`reg_task_proj_r${round}_a${attempt}_${pi}`, workspaces![t.taskId]!, cfgRun);
          }
        }

        // 发放本轮开发写许可（绑定当前 active_task 修订；自动撤销该业务键旧许可并更新活动 attempt）
        devPermitId = `permit-${sha256Hex(`${taskId}|${frz.contractHash}|r${round}|a${attempt}`).slice(0, 16)}`;
        lastDevAttemptId = `attempt-r${round}-a${attempt}-${sha256Hex(runTag + String(attempt)).slice(0, 8)}`;
        const gp = yield* runProgramStep(`grant_permit_r${round}_a${attempt}`, "grantPermit", {
          inboxDbPath: payload.inboxDbPath, businessKey, taskId,
          permitId: devPermitId, revision: "", packageHash: insp.packageHash, contractHash: frz.contractHash, attemptId: lastDevAttemptId,
        }, cfgRun);
        devPermitRevision = String(gp.revision ?? loaded.revision);

        const devRole = String(cfg.automation?.route_by_step?.develop ?? "implementer");
        const devProfile = cfg.automation?.extra_profiles?.[devRole] ?? cfg.roleProfiles?.[devRole] ?? {};
        yield* runProgramStep(`dev_start_state_r${round}_a${attempt}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "ACTIVE", stateDir,
          detail: { code: "DEV_RUNNING", round, attempt, permitId: devPermitId, parallelMode: parPlan.effectiveMode, parallelFallbackReason: parPlan.fallbackReason, harness: String(devProfile.providerInstance ?? devProfile.provider ?? ""), model: String(devProfile.model ?? ""), writePaths: tasksForPlan.map((t: any) => t.writePaths).flat() },
        }, cfgRun);

        const failureFeedback = attempt === 1 ? "" : JSON.stringify({
          prevCandidateSha: lastVer?.candidateSha ?? null,
          prevErrors: lastVer?.errors ?? [],
          prevLogTails: (lastVer?.logTails ?? []).slice(0, 5),
          prevFailedAcRows: (lastVer?.acChain?.rows ?? []).filter((r: any) => !r.full),
          reviewerFindings: lastReviewer?.findings ?? [],
          note: "上次候选未通过受保护测试/证据链/评审。请根据上方 prevLogTails 里提取出的具体 error/expected/actual（例如状态码不符、got 404、字段缺失），打开并仔细阅读你工作区里现有的 src/ 源码，核对函数实参/形参（例如把 archive 对象误传给期望 archiveId 字符串的函数）、路由匹配、字段名与返回值结构，做出真实代码修改来消除根因。严禁不改代码直接返回 ok（若代码完全不变 candidateSha 不会变，测试仍会同样失败），绝不修改或新建任何测试文件。",
        });

        // 按 dependsOn 分层（拓扑波次），层内按 DEV-024 并行门决定 isolated 并行或 serial 串行
        const remaining = new Map<string, any>(tasksForPlan.map((t) => [t.taskId, t]));
        const doneIds = new Set<string>();
        const waves: any[][] = [];
        while (remaining.size > 0) {
          const wave: any[] = [];
          for (const t of remaining.values()) {
            const deps: string[] = Array.isArray(t.dependsOn) ? t.dependsOn : [];
            if (deps.every((d) => doneIds.has(d) || !remaining.has(d))) wave.push(t);
          }
          if (wave.length === 0) { wave.push(remaining.values().next().value); } // 环依赖保护：兜底放行剩余首个，避免死循环
          for (const t of wave) { remaining.delete(t.taskId); doneIds.add(t.taskId); }
          waves.push(wave);
        }

        for (let wi = 0; wi < waves.length; wi++) {
          const wave = waves[wi]!;
          const runSingle = (t: any, k: number) => {
            const slotRole = parPlan && parPlan.slotRoleByTask ? parPlan.slotRoleByTask[t.taskId] : undefined;
            const effRole = slotRole ?? t.role;
            const pRoute = effRole && cfg.automation?.extra_profiles?.[effRole] ? String(effRole) : undefined;
            const profileKey = pRoute ?? String(cfg.automation?.route_by_step?.develop ?? "implementer");
            const modelCfg = (() => {
              if (pRoute && cfg.automation.extra_profiles[pRoute]) return cfg.automation.extra_profiles[pRoute];
              const rp = cfg.automation?.route_by_step?.develop ?? "implementer";
              return cfg.automation?.extra_profiles?.[rp] ?? cfg.roleProfiles?.[rp] ?? { providerInstance: "opencode", model: "opencode/glm-5.3-flash" };
            })();
            const mode = safeRuntimeMode(modelCfg.runtimeMode, modelCfg.providerInstance);
            const baseBrief = [
              "你是隔离工作区中的实现开发者。只在你的当前工作目录中工作，并严格遵守写域边界。",
              "【你的写域白名单（相对当前工作目录）】\n" + t.writePaths.map((w: string) => `- ${w}/`).join("\n"),
              "【硬性禁令】严禁改动写域白名单之外的任何文件；严禁创建或修改 test/、tests/、specs/、package.json（除非 package.json 明确在你的 writePaths 内）或任何受保护测试文件；严禁 git commit / git push / git remote 操作；严禁访问或修改参考目录与其他任务目录。【严禁工作区外写文件】严禁在你的当前工作目录（cwd）之外创建/写入任何临时脚本、测试文件或目录（尤其严禁写系统 Temp 目录——工作区外写入会触发 external_directory 权限审批把流程卡死！）。",
              "【任务要求】\n" + t.brief,
              "【规格目标】\n" + insp.goal,
              "【必须全部满足的验收标准 AC】\n" + JSON.stringify(insp.acceptance),
              "【声明的 API 路由】\n" + JSON.stringify(insp.apiRoutes ?? []),
              "【已批准的精确 API 响应契约 apiContract（你的响应结构、包装字段名、状态码、枚举字符串必须与它逐字一致）】\n" + JSON.stringify(insp.apiContract ?? null),
              cfg.candidateServer ? "【服务启动与持久化运行约束】验证器将按以下方式启动你的服务（cwd 为项目根目录）：appCommand=" + String(cfg.candidateServer.appCommand) + " appArgs=" + JSON.stringify(cfg.candidateServer.appArgs) + "，并通过环境变量 PORT 指定监听端口（你的 HTTP 服务必须监听 Number(process.env.PORT) 并绑定 127.0.0.1 或 0.0.0.0，入口文件路径需与 appArgs 对应）。持久化数据文件必须写入当前工作目录（cwd）下的稳定文件路径（不依赖端口号的固定文件名，保证重启后数据仍在）。" : "",
              failureFeedback ? "【上一轮失败诊断（请针对性修复）】\n" + failureFeedback : "",
            ].filter(Boolean).join("\n\n");
            const providerRule = String(modelCfg.providerInstance ?? "").includes("opencode")
              ? "【本 Harness 执行硬限制】当前为 OpenCode 执行档，shell 命令会触发人工审批卡死——**严禁调用任何 shell/命令执行工具**（不要运行 node --check、npm、dir、git 等任何命令）！只用文件编辑工具编写完整自洽的代码，仔细自查语法与逻辑后按下方提交指引返回结果。真实测试由独立验证器运行。"
              : "【提交前自测硬要求（务必执行，严禁跳过直接交代码）】你当前档位允许运行 shell。盲写代码极易出现函数实参/形参传错（例如把对象当 ID 字符串传）、路由拼错、字段名不一致导致 404/400。请严格按这三步自测后再结束：\n1）用你的文件写入工具，把自测脚本写到 " + "src/_smoke.cjs" + "（纯 Node 内置 http/assert/child_process，用 child_process.spawn(process.execPath, ['src/server.js'], { env: {...process.env, PORT: '41987'}, stdio: 'ignore' }) 在后台起服务，等待约 800ms 后用 fetch('http://127.0.0.1:41987/...') 按上方【已批准 AC】逐条调用主要接口断言状态码和关键字段——特别注意覆盖：建档幂等、上下文消息追加与去重、详情按序返回 messages/attachments、附件上传下载 fileSize 等于真实字节数、合并与拆分后查询新/旧档案详情（合并与拆分后也要验证 GET 详情与追加消息返回 200 而非 404！）、错误码 400/404）；脚本 finally 里 child.kill() 并用 process.exit(0/1) 退出。\n2）用 shell 工具运行 `node src/_smoke.cjs`；只要报错非 0，立即读源码找出原因修改业务代码，再重跑该命令，直到 exit 0 全过。\n3）用 shell 工具执行 `node -e \"require('fs').unlinkSync('src/_smoke.cjs')\"` 删除自测脚本，并确认你启动的后台 node 子进程都已退出、自测产生的本地持久化数据文件已清理（只保留 writePaths 内的正式业务源码），再按下方指引结束回复。";
            const primaryBrief = briefWithSubmissionFor(String(modelCfg.providerInstance), baseBrief + "\n\n" + providerRule, "summaryText");
            const primaryEffect = agent.try(`dev_t_${t.taskId}_r${round}_a${attempt}_w${wi}_p${k}`, {
              project: workspaces![t.taskId]!,
              brief: primaryBrief,
              ...(isKimiProvider(modelCfg.providerInstance) ? {} : { returns: Schema.Struct({ ok: Schema.Boolean, summary: Schema.String }) }),
              model: { instanceId: modelCfg.providerInstance, model: modelCfg.model },
              runtimeMode: mode,
              interactionMode: "default",
              timeout: modelCfg.timeout ?? "10 minutes",
            });
            return { effect: primaryEffect, meta: { taskId: t.taskId, role: pRoute ?? cfg.automation?.route_by_step?.develop ?? "implementer", profileKey, providerInstance: modelCfg.providerInstance, model: modelCfg.model, runtimeMode: mode, writePaths: t.writePaths, brief: baseBrief } };
          };

          if (parPlan.effectiveMode === "isolated" && wave.length > 1) {
            const calls = wave.map((t, idx) => runSingle(t, idx));
            const results = yield* Effect.all(calls.map((c) => c.effect), { concurrency: Math.max(2, Number(parPlan.maxParallel) || 2) });
            for (let ci = 0; ci < calls.length; ci++) {
              const r: any = results[ci];
              const meta = calls[ci]!.meta;
              if (r && r.outcome === "done") {
                implementerRoutesLog.push({ taskId: meta.taskId, wave: wi, parallel: true, providerInstance: meta.providerInstance, model: meta.model, role: meta.role, threadId: r.thread?.threadId ?? null });
              } else {
                // 并行分支失败：按配置回退链串行补做（唯一 step 名）
                agentAttemptsAudit.push({ phase: "develop_parallel_branch_failed", taskId: meta.taskId, reason: r?.reason });
                const fb = yield* runAgentWithFallback(`dev_fb_${meta.taskId}_r${round}_a${attempt}_w${wi}`, "develop", meta.brief, Schema.Struct({ ok: Schema.Boolean, summary: Schema.String }), cfgRun, { projectDir: workspaces![meta.taskId]!, roleOverride: meta.profileKey, startIndex: 1, valueKind: "summaryText" });
                if (fb.ok) {
                  implementerRoutesLog.push({ taskId: meta.taskId, wave: wi, parallelFallback: true, providerInstance: fb.used.providerInstance, model: fb.used.model, role: fb.used.role, threadId: fb.used.threadId });
                }
              }
            }
          } else {
            for (let ti = 0; ti < wave.length; ti++) {
              const t = wave[ti]!;
              const single = runSingle(t, ti);
              const meta = single.meta;
              // 串行也支持回退链：先用主路由 agent.try，失败再 runAgentWithFallback
              const r = yield* single.effect;
              if (r && r.outcome === "done") {
                implementerRoutesLog.push({ taskId: t.taskId, wave: wi, parallel: false, providerInstance: meta.providerInstance, model: meta.model, role: meta.role, threadId: r.thread?.threadId ?? null });
              } else {
                agentAttemptsAudit.push({ phase: "develop_serial_failed_try_fallback", taskId: t.taskId, reason: r?.reason });
                const fb = yield* runAgentWithFallback(`dev_sfb_${t.taskId}_r${round}_a${attempt}_w${wi}_t${ti}`, "develop", meta.brief, Schema.Struct({ ok: Schema.Boolean, summary: Schema.String }), cfgRun, { projectDir: workspaces![t.taskId]!, roleOverride: meta.profileKey, startIndex: 1, valueKind: "summaryText" });
                if (fb.ok) implementerRoutesLog.push({ taskId: t.taskId, wave: wi, parallel: false, fallback: true, providerInstance: fb.used.providerInstance, model: fb.used.model, role: fb.used.role, threadId: fb.used.threadId });
              }
            }
          }
        }

        // 许可/修订/attempt 核验（外部程序子进程取真实时钟判定旧修订、撤权后迟到、旧 attempt，一律拒收，不进入集成）
        const permitChk = yield* runProgramStep(`permit_chk_r${round}_a${attempt}`, "checkCandidatePermit", {
          inboxDbPath: payload.inboxDbPath, businessKey, permitId: devPermitId, attemptId: lastDevAttemptId,
          candidateRevision: devPermitRevision,
        }, cfgRun);

        // 源仓只读包容核验
        const snapAfterDev = yield* runProgramStep(`snap_after_dev_r${round}_a${attempt}`, "snapshotRepo", { dir: cfg.baseSource }, cfgRun);
        const containment = yield* runProgramStep(`containment_r${round}_a${attempt}`, "checkSourceContainment", { before: sourceSnapBefore, after: snapAfterDev }, cfgRun);

        if (!permitChk.accepted || !containment.unchanged) {
          yield* runProgramStep(`revoke_stale_r${round}_a${attempt}`, "revokePermits", { inboxDbPath: payload.inboxDbPath, businessKey, reason: "STALE_OR_REVOKED_CANDIDATE_REJECTED" }, cfgRun);
          // 若是来源版本前进，回到 H1 重新批准新规格；否则停止并报拒收
          const revNow = yield* runProgramStep(`check_rev_reject_r${round}_a${attempt}`, "checkRevisionState", { inboxDbPath: payload.inboxDbPath, taskId, baseRevision: currentBaseRevision }, cfgRun);
          if (revNow.hasAdvancedRevision) {
            revisionNotes = "开发期间收到新修订/变更信号，旧候选补丁已被拒收（未集成），请基于新需求重新设计并重新审批：\n" + JSON.stringify(revNow.advancedSources);
            break; // 跳出 attempt 循环（下方根据 revisionNotes 判断是否 continue round 或返回）
          }
          yield* runProgramStep(`susp_permit_reject_r${round}_a${attempt}`, "updateBusinessState", {
            inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
            activeTaskState: "AWAITING_DECISION", businessStage: "AWAITING_DECISION", stateDir,
            detail: { code: "CANDIDATE_REJECTED_BY_PERMIT_GUARD", permitCheck: permitChk },
          }, cfgRun);
          return safeJson({ ok: false, outcome: "CANDIDATE_REJECTED_BY_PERMIT_GUARD", stage: "AWAITING_DECISION", taskId, businessKey, permitCheck: permitChk, containment });
        }

        yield* runProgramStep(`verifying_state_r${round}_a${attempt}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "ACTIVE", stateDir,
          detail: { code: "VERIFYING_CANDIDATE", round, attempt },
        }, cfgRun);

        // 单点集成 + 写域守卫 + 真实测试 + 逐 AC 证据链（先不带变异跑，拿到 candidateSha 供变异角色基于真实代码写 diff）
        const ver = yield* runProgramStep(`integrate_verify_r${round}_a${attempt}`, "integrateAndVerify", {
          baseSource: cfg.baseSource, baseSha: cfg.baseSha,
          integrationDir, checkWorkRoot: path.join(runWorkRoot, "verify-work", `r${round}-a${attempt}`),
          workspaces, tasks: tasksForPlan.map((t) => ({ taskId: t.taskId, writePaths: t.writePaths })),
          protectedSuiteFilePath: suite.suiteFilePath,
          checks: cfg.checks, ...(cfg.candidateServer ? { candidateServer: cfg.candidateServer } : {}),
          frozenAcceptance: frz.acceptance,
          mutants: [], minMutants: 0,
          logsDir: path.join(runWorkRoot, "verify-logs"),
        }, cfgRun);
        lastVer = ver;

        if (!ver.ok || !ver.candidateSha || !ver.checksAllPass || !ver.acChain?.ok) {
          continue; // 尝试下一轮修复 attempt
        }

        // 通用针对性变异验证：由 mutator 角色阅读当前候选源码产出 unified diff（不写文件，走 returns），程序 apply 到隔离副本并跑受保护套件
        const minMutants = Number(cfg.minMutants ?? 2);
        if (minMutants > 0) {
          const mutCandRoot = path.join(runWorkRoot, "mutant-source-ref", `r${round}-a${attempt}`);
          yield* step(`clone_for_mutator_r${round}_a${attempt}`, { returns: Schema.Boolean }, Effect.promise(async () => {
            spawnSync("git", ["-c", "core.autocrlf=false", "clone", "--quiet", "--no-checkout", integrationDir, mutCandRoot], { encoding: "utf8", timeout: 60000 });
            spawnSync("git", ["-c", "core.autocrlf=false", "checkout", "--quiet", "--detach", ver.candidateSha], { cwd: mutCandRoot, encoding: "utf8", timeout: 60000 });
            spawnSync("git", ["remote", "remove", "origin"], { cwd: mutCandRoot, encoding: "utf8", timeout: 30000 });
            return true;
          }, cfgRun));
          yield* registerProjectStep(`reg_mutator_proj_r${round}_a${attempt}`, mutCandRoot, cfgRun);

          let mutantsCaughtOk = false;
          let mutFeedback = "";
          for (let mt = 0; mt < maxMutantTries; mt++) {
            const mRes = yield* runAgentWithFallback(`mutator_r${round}_a${attempt}_m${mt}`, "mutate", [
              "你是测试变异审计角色。你的当前工作目录（cwd）就是已通过全部保护测试的候选实现目录（" + mutCandRoot + "）。只在当前目录内只读查看源码，严禁访问/修改当前目录以外的任何文件。",
              "请提出至少 " + String(minMutants) + " 个“针对关键业务规则的真实代码退化”（例如：去掉冲突检测、把状态判断写反、取消后不释放占用、不写持久化导致重启丢失等，具体按代码真实逻辑选择）。",
              "每个变异用标准 unified git diff 格式给出 patchText（必须能用 `git apply` 干净打在该候选目录上，diff 的 a/ b/ 路径相对候选根目录；格式含 `--- a/相对路径`、`+++ b/相对路径`、`@@ -旧起始,旧行数 +新起始,新行数 @@` 以及以空格/`-`/`+` 开头的行，务必带上从读取到的真实文件中复制的前后各 2 行上下文行）",
              "**严禁执行任何 shell/命令行命令**（不要运行 git/node/python/dir 等——只用文件读取/搜索工具查看当前目录代码文件，基于读到的精确行内容构造 patchText）！",
              "硬性规则：",
              "【合法 AC id 白名单（expectedAcIds 只能逐字从这里选，禁止自编 AC-xxx 描述名）】\n" + JSON.stringify(insp.acceptance.map((a: any) => a.id)) + "\n" + JSON.stringify(insp.acceptance.map((a: any) => ({ id: a.id, then: a.then }))),
              "1) patchText 只能修改产品实现源码文件，绝不能修改 test/、测试文件、package.json 或受保护套件；",
              "2) 每个变异指定它预期会被哪条 AC 的测试抓住（expectedAcIds 只能填上方白名单里的精确 id，如 \"AC-3\"，1–2 个最相关的 AC，不要填 \"AC-conflict-409\" 这类自造名字）；",
              "3) 变异必须是单一、局部、语义明确的小改动（几行以内），不要重写整个文件，只提 3 个最有把握能 apply 的即可；patchText 里的上下文行必须与文件读取工具读到的原文完全一致（含缩进空格）；",
              "4) 若上一轮反馈中有变异未抓住或 apply 失败，请换一个更有效且 patch 格式正确的退化。",
              mutFeedback ? "【上一轮变异验证反馈】\n" + mutFeedback : "",
              "只按下方提交指引返回结构化结果，不要写任何文件。",
            ].join("\n\n"), Schema.Struct({
              mutants: Schema.Array(Schema.Struct({
                name: Schema.String, expectedAcIds: Schema.Array(Schema.String), patchText: Schema.String, rationale: Schema.String,
              })),
            }), cfgRun, { projectDir: mutCandRoot, forceReadOnly: true, timeoutOverride: "6 minutes", valueKind: "jsonObject", jsonShapeHint: '{"mutants":[{"name":"m1","expectedAcIds":["AC-1"],"patchText":"--- a/相对路径\\n+++ b/相对路径\\n@@ -1,3 +1,3 @@\\n 上下文\\n-旧行\\n+新行","rationale":"退化原因"}]}' });
            routeAuditLog.push({ phase: "mutator", round, attempt, tryIndex: mt, used: mRes.used });
            agentAttemptsAudit.push({ phase: "mutator", round, attempt, tryIndex: mt, ok: mRes.ok, attemptsLog: mRes.attemptsLog });

            const proposed = mRes.ok && Array.isArray(mRes.value?.mutants) ? mRes.value.mutants : [];
            const mVer = yield* runProgramStep(`verify_mutants_r${round}_a${attempt}_m${mt}`, "verifyMutantsOnly", {
              candidateRepoDir: integrationDir, candidateSha: ver.candidateSha,
              protectedSuiteFilePath: suite.suiteFilePath,
              checks: cfg.checks, ...(cfg.candidateServer ? { candidateServer: cfg.candidateServer } : {}),
              mutants: proposed, validAcIds: insp.acceptance.map((a: any) => String(a.id)), minMutants, requireTargetAcHit: true,
              checkWorkRoot: path.join(runWorkRoot, "mutant-work", `r${round}-a${attempt}-m${mt}`),
              logsDir: path.join(runWorkRoot, "verify-logs"),
            }, cfgRun);
            lastMutantRes = mVer;
            if (mVer.ok) { mutantsCaughtOk = true; break; }
            mutFeedback = JSON.stringify((mVer.mutants ?? []).map((m: any) => ({ name: m.name, modOk: m.modOk, applyError: m.applyError, caught: m.caught, failedTitles: m.failedTestTitles }))).slice(0, 2000);
          }
          if (!mutantsCaughtOk) {
            continue; // 退化未被测试抓住 → 说明测试或候选不足，进入下一修复轮/耗尽后挂起（绝不谎报通过）
          }
        }

        // 独立只读评审（跨 Harness 评审角色，read-only 档位 + returns 返回裁决）
        const reviewCloneDir = path.join(runWorkRoot, "review-clone", `r${round}-a${attempt}`);
        yield* step(`clone_for_review_r${round}_a${attempt}`, { returns: Schema.Boolean }, Effect.promise(async () => {
          spawnSync("git", ["-c", "core.autocrlf=false", "clone", "--quiet", "--no-checkout", integrationDir, reviewCloneDir], { encoding: "utf8", timeout: 60000 });
          spawnSync("git", ["-c", "core.autocrlf=false", "checkout", "--quiet", "--detach", ver.candidateSha], { cwd: reviewCloneDir, encoding: "utf8", timeout: 60000 });
          spawnSync("git", ["remote", "remove", "origin"], { cwd: reviewCloneDir, encoding: "utf8", timeout: 30000 });
          return true;
        }, cfgRun));
        yield* registerProjectStep(`reg_review_proj_r${round}_a${attempt}`, reviewCloneDir, cfgRun);

        const suiteCodeForReview = yield* step(`read_suite_for_review_r${round}_a${attempt}`, { returns: Schema.String }, Effect.promise(async () => {
          try { return fs.readFileSync(suite.suiteFilePath, "utf8").slice(0, 20000); } catch { return "(读取套件内容失败)"; }
        }));
        const revRes = yield* runAgentWithFallback(`reviewer_r${round}_a${attempt}`, "review", [
          "你是独立验收评审角色（只读，不修改任何文件）。请审阅候选实现是否真实满足全部已批准 AC，且没有明显绕过逻辑、危险硬编码或越权。",
          "你的当前工作目录（cwd）就是待审候选代码目录（" + reviewCloneDir + "）：只在当前目录内只读查看源码，不要访问或修改当前目录以外的任何文件。**严禁执行任何 shell/命令行命令**（不要运行 git/node/npm/python/dir 等——只用文件读取/搜索工具看代码，实测测试结果已在下方内联给你），审完按下方提交指引返回裁决。",
          "【受保护测试套件源码（内联供核对测试覆盖，无需去外部打开文件）】\n```js\n" + suiteCodeForReview + "\n```",
          "【验收标准 AC】\n" + JSON.stringify(insp.acceptance),
          "【实测证据摘要】\n" + JSON.stringify({ checksAllPass: ver.checksAllPass, checkResults: ver.checkResults, traceabilityPercent: ver.acChain?.traceabilityPercent, mutantsCaught: lastMutantRes?.mutants?.map((m: any) => ({ name: m.name, caught: m.caught, failed: m.failedTestTitles })) ?? [] }),
          "裁决规则：只有确信所有强制 AC 都被实现且未被糊弄时 verdict 返回 \"APPROVE\"；否则返回 \"REJECT\" 并在 findings 列出具体问题。",
        ].join("\n\n"), Schema.Struct({ verdict: Schema.String, findings: Schema.Array(Schema.String), acSummary: Schema.String }), cfgRun, { projectDir: reviewCloneDir, forceReadOnly: true, valueKind: "jsonObject", jsonShapeHint: '{"verdict":"APPROVE 或 REJECT","findings":["具体问题"],"acSummary":"验收核对概述"}' });
        lastReviewer = {
          ok: revRes.ok,
          verdict: revRes.ok ? String(revRes.value?.verdict ?? "") : "AGENT_FAILED",
          findings: revRes.ok ? (revRes.value?.findings ?? []) : revRes.attemptsLog,
          acSummary: revRes.ok ? String(revRes.value?.acSummary ?? "") : "",
          used: revRes.used,
        };
        routeAuditLog.push({ phase: "reviewer", round, attempt, used: revRes.used });

        const reviewerVerdictOk = revRes.ok && /^(APPROVE|PASS)$/i.test(String(revRes.value?.verdict ?? "").trim());
        if (!reviewerVerdictOk) {
          continue; // 评审拒绝 → 带 findings 进入下一轮开发修复
        }

        // 写许可终验一次（评审通过后、导出前再确认许可未被撤销；外部程序子进程真实时钟）
        const preExportChk = yield* runProgramStep(`pre_export_permit_chk_r${round}_a${attempt}`, "checkCandidatePermit", {
          inboxDbPath: payload.inboxDbPath, businessKey, permitId: devPermitId, attemptId: lastDevAttemptId,
          candidateRevision: devPermitRevision,
        }, cfgRun);

        if (!preExportChk.accepted) continue;
        acceptedCandidateSha = ver.candidateSha;
        break; // 候选通过全部验证
      }

      // 若因来源修订前进退出 attempt 循环，则回到外层修订轮次
      if (!acceptedCandidateSha) {
        if (revisionNotes) continue;
        yield* runProgramStep(`susp_dev_exhausted_r${round}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "AWAITING_DECISION", businessStage: "AWAITING_DECISION", stateDir,
          detail: { code: "DEV_VERIFICATION_BUDGET_EXHAUSTED", round },
        }, cfgRun);
        return safeJson({
          ok: false, outcome: "DEV_VERIFICATION_BUDGET_EXHAUSTED", stage: "AWAITING_DECISION",
          taskId, businessKey, round, lastVerification: lastVer, lastReviewer, lastMutantResult: lastMutantRes,
        });
      }

      // 8. EXPORT_ONLY 本地导出（bundle + patch + manifest）并推进业务回执至 DELIVERED
      const exp = yield* runProgramStep(`export_artifact_r${round}`, "exportLocalArtifact", {
        candidateRepoDir: integrationDir, candidateSha: acceptedCandidateSha, baseSha: cfg.baseSha,
        exportDir: path.join(runWorkRoot, "export"), contractId: frz.contractId, taskId,
      }, cfgRun);

      const finalSnap = yield* runProgramStep(`snapshot_source_final_r${round}`, "snapshotRepo", { dir: cfg.baseSource }, cfgRun);
      const finalContainment = yield* runProgramStep(`containment_final_r${round}`, "checkSourceContainment", { before: sourceSnapBefore, after: finalSnap }, cfgRun);

      const summaryMdPath = path.join(runWorkRoot, `delivery-summary-r${round}.md`);
      const reviewerHarness = lastReviewer?.used?.providerInstance ?? "none";
      const implementerHarnesses = [...new Set(implementerRoutesLog.map((r) => r.providerInstance))];
      const crossHarnessVerified = implementerHarnesses.length > 0 && !implementerHarnesses.includes(String(reviewerHarness));

      yield* step(`write_delivery_summary_r${round}`, { returns: Schema.String }, Effect.promise(async () => {
        const md = [
          `# 交付验收摘要（round ${round}）`,
          "",
          `- 任务：${taskId}（业务键 ${businessKey}）`,
          `- 目标：${insp.goal}`,
          `- 交付上限：EXPORT_ONLY（远端写次数=${exp.remoteWrites}，未推送、未合并、未部署）`,
          `- 候选提交 candidateSha：\`${acceptedCandidateSha}\``,
          `- 规格包哈希 packageHash：\`${insp.packageHash}\``,
          `- 冻结合同哈希 contractHash：\`${frz.contractHash}\``,
          `- 受保护测试套件摘要 protectedDigest：\`${frz.protectedDigest}\``,
          `- 逐 AC 证据链追溯率：${lastVer?.acChain?.traceabilityPercent ?? 0}%（ok=${lastVer?.acChain?.ok}）`,
          `- 针对性退化抓红：${lastMutantRes ? `${lastMutantRes.caughtCount ?? 0}/${(lastMutantRes.mutants ?? []).length}` : "未配置"}（min=${cfg.minMutants}）`,
          `- 独立评审：verdict=${lastReviewer?.verdict}，评审 Harness=${reviewerHarness}，开发 Harness=${implementerHarnesses.join(",")}，跨 Harness=${crossHarnessVerified}`,
          `- 源仓未改动（containment unchanged）：${finalContainment.unchanged}`,
          "",
          "## 交付制品",
          `- git bundle：${exp.bundlePath}（sha256=${exp.bundleSha256}）`,
          `- patch：${exp.patchPath}（sha256=${exp.patchSha256}）`,
          `- 导出清单：${path.join(runWorkRoot, "export", `${taskId}.delivery-manifest.json`)}`,
          `- 导出时间 UTC（首次回执保留）：${exp.exportedAtUtc}`,
          "",
          "## 角色路由（配置驱动）",
          ...routeAuditLog.map((r) => `- ${r.phase}${r.round ? " r" + r.round : ""}：${r.used ? `${r.used.role} -> ${r.used.providerInstance} / ${r.used.model}（${r.used.runtimeMode}）` : "未产出"}`),
          "",
        ].join("\n");
        fs.writeFileSync(summaryMdPath, md, "utf8");
        return summaryMdPath;
      }, cfgRun));

      yield* runProgramStep(`delivered_state_r${round}`, "updateBusinessState", {
        inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
        activeTaskState: "DELIVERED", businessStage: "DELIVERED", stateDir, advanceAllForBusinessKey: true,
        detail: {
          code: "EXPORTED_AWAITING_H3", candidateSha: acceptedCandidateSha, contractHash: frz.contractHash,
          protectedDigest: frz.protectedDigest, manifestPath: path.join(runWorkRoot, "export", `${taskId}.delivery-manifest.json`),
          bundlePath: exp.bundlePath, exportedAtUtc: exp.exportedAtUtc, deliveryTarget: "EXPORT_ONLY", summaryMdPath,
        },
      }, cfgRun);
      yield* runProgramStep(`rec_export_r${round}`, "recordActionWithReceipt", {
        journalDbPath, actionId: `act-export-${taskId}-${runTag}-r${round}`,
        triggerSource: "t3-workflow", initiator: "asef-task-main", actorKind: "script",
        action: "EXPORT_ONLY_ARTIFACT", authorizationRef: `H2:${frz.contractHash.slice(0, 24)}`, objectRef: `${taskId}:${acceptedCandidateSha}`,
        idempotencyKey: `idem-export-${acceptedCandidateSha}`, receiptRef: exp.bundlePath,
        detail: { candidateSha: acceptedCandidateSha, target: "EXPORT_ONLY" },
        receiptJson: { bundlePath: exp.bundlePath, bundleSha256: exp.bundleSha256, patchPath: exp.patchPath, exportedAtUtc: exp.exportedAtUtc, remoteWrites: 0 },
      }, cfgRun);

      // H3 正式验收决定门
      const h3Name = `h3_gate_r${round}`;
      const h3Raw = yield* ask(h3Name, {
        title: `H3 交付验收（仅本地 EXPORT_ONLY，是否接受本次交付？）\n交付摘要 MD：${summaryMdPath}\nSpec-Package 目录：${reviewDirPath}\n${reviewWikiLink}`,
        choices: ["approve", "reject"],
        timeout: "72 hours",
        data: { gate: "H3", taskId, businessKey, candidateSha: acceptedCandidateSha, summaryMdPath, manifestPath: exp.bundlePath, specDir: reviewDirPath, wikiLink: reviewWikiLink },
      });
      const h3Ans = parseAskAnswer(h3Raw);
      yield* runProgramStep(`rec_h3_r${round}`, "recordHumanDecision", {
        workRoot: runWorkRoot, journalDbPath, askName: h3Name, gate: "H3", taskId, businessKey,
        choice: h3Ans.choice || "reject", reason: h3Ans.reason, answeredBy: h3Ans.answeredBy || "t3-ask-timeout",
        answeredAt: h3Ans.answeredAt || null, authRef: cfg.authRef,
        binding: { candidateSha: acceptedCandidateSha, packageHash: insp.packageHash, contractHash: frz.contractHash, protectedDigest: frz.protectedDigest, bundleSha256: exp.bundleSha256 },
      }, cfgRun);

      if (!h3Ans.answered || h3Ans.choice !== "approve") {
        yield* runProgramStep(`revoke_on_h3_reject_r${round}`, "revokePermits", { inboxDbPath: payload.inboxDbPath, businessKey, reason: "H3_REJECTED_OR_TIMEOUT" }, cfgRun);
        if (h3Ans.choice === "reject" && h3Ans.reason.trim()) {
          revisionNotes = h3Ans.reason.trim();
          continue; // 有意见 → 回设计修订重审
        }
        yield* runProgramStep(`susp_h3_r${round}`, "updateBusinessState", {
          inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
          activeTaskState: "AWAITING_DECISION", businessStage: "AWAITING_DECISION", stateDir,
          detail: { code: "SUSPENDED_AWAITING_REVISION_NOTES", gate: "H3", round },
        }, cfgRun);
        return safeJson({ ok: true, outcome: "SUSPENDED_AWAITING_REVISION_NOTES", stage: "AWAITING_DECISION", suspendedAtGate: "H3", taskId, businessKey, round, candidateSha: acceptedCandidateSha, summaryMdPath });
      }

      // 9. H3 approve → 关闭写许可 + ACCEPTED + 操作日志对账（0 未决） + 最终验收回执
      yield* runProgramStep(`close_permits_on_accept_r${round}`, "revokePermits", {
        inboxDbPath: payload.inboxDbPath, businessKey, reason: "TASK_ACCEPTED_CLOSE_ACTIVE_WRITE_PERMITS",
      }, cfgRun);
      yield* runProgramStep(`accepted_state_r${round}`, "updateBusinessState", {
        inboxDbPath: payload.inboxDbPath, outboxId: payload.outboxId, businessKey, taskId,
        activeTaskState: "ACCEPTED", businessStage: "ACCEPTED", stateDir, advanceAllForBusinessKey: true,
        detail: {
          code: "H3_APPROVED_ACCEPTED_LOCAL_ONLY", candidateSha: acceptedCandidateSha, contractHash: frz.contractHash,
          packageHash: insp.packageHash, protectedDigest: frz.protectedDigest, summaryMdPath,
          productionVerified: false, mvpDualGoalDoneSigned: false, deliveryTarget: "EXPORT_ONLY",
        },
      }, cfgRun);

      const journalAudit = yield* runProgramStep(`journal_audit_r${round}`, "auditJournal", { journalDbPath, t3OpenQuestions: [] }, cfgRun);

      const acceptanceRecord = yield* step(`write_acceptance_record_r${round}`, { returns: Schema.Unknown }, Effect.promise(async () => {
        const rec = {
          kind: "ASEF_R4_TASK_LOCAL_ACCEPTANCE",
          outcome: "ACCEPTED",
          stage: "ACCEPTED",
          taskId, businessKey,
          candidateSha: acceptedCandidateSha,
          baseSha: cfg.baseSha,
          packageHash: insp.packageHash,
          contractHash: frz.contractHash,
          contractId: frz.contractId,
          protectedDigest: frz.protectedDigest,
          deliveryTarget: "EXPORT_ONLY",
          remoteWrites: 0,
          crossHarnessVerified,
          implementerHarnesses,
          reviewerHarness,
          h1Receipt: h1ReceiptPath,
          h2Receipt: h2ReceiptPath,
          h3Receipt: path.join(runWorkRoot, "receipts", `decision-${h3Name}.json`),
          exportManifestPath: path.join(runWorkRoot, "export", `${taskId}.delivery-manifest.json`),
          summaryMdPath,
          runWorkRoot,
          journalAuditPass: journalAudit.ok,
          journalUnresolvedCount: journalAudit.unresolvedCount ?? null,
          PROD_VERIFIED: false,
          productionVerified: false,
          mvpDualGoalDoneSigned: false,
          recordedAtUtc: new Date().toISOString(),
        };
        const fp = path.join(runWorkRoot, "acceptance-record.json");
        fs.writeFileSync(fp, JSON.stringify(rec, null, 2), "utf8");
        return { path: fp, record: rec };
      }, cfgRun));

      return safeJson({
        ok: true,
        outcome: "ACCEPTED",
        stage: "ACCEPTED",
        dispatchedNewWork: true,
        businessConsumed: true,
        taskId,
        businessKey,
        round,
        outboxId: payload.outboxId,
        deliveryId: payload.deliveryId,
        candidateSha: acceptedCandidateSha,
        packageHash: insp.packageHash,
        contractHash: frz.contractHash,
        protectedDigest: frz.protectedDigest,
        crossHarnessVerified,
        implementerHarnesses,
        reviewerHarness,
        traceabilityPercent: lastVer?.acChain?.traceabilityPercent ?? 0,
        mutantsCaught: lastMutantRes ? lastMutantRes.caughtCount : 0,
        exportManifest: exp,
        summaryMdPath,
        acceptanceRecordPath: acceptanceRecord.path,
        journalAudit: { pass: journalAudit.pass, unresolvedCount: journalAudit.unresolvedCount, humanDecisionsCount: journalAudit.humanDecisions?.length ?? 0 },
        routeAuditLog,
        deliveryTarget: "EXPORT_ONLY",
        productionVerified: false,
      });
    }

    return safeJson({
      ok: true, outcome: "MAX_REVISION_ROUNDS_SUSPENDED", stage: "AWAITING_DECISION",
      taskId, businessKey, taskStateNote: "达到最大修订轮次仍未获批准，保持挂起不推进。",
    });
  }),
);
