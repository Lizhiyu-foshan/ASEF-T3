// B 正式设计 Agent（Codex 额度已恢复，DEV-031 停用 Kimi 替代）：经 design-router.ts 主用 Codex 通道产出 → S01 规则门＋来源白名单＋2 互斥写域机械门 → 正式 Spec-Package。
// 按 DEV-031 本轮指令「不用 kimi 做 fallback」：若 router 返回 fallbackTriggered=true，立即拒绝该 fallback 文本并挂 PENDING_CODEX_QUOTA 退出（不拿 Kimi 冒充 Codex 送审）。
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateSpecPackageInput, writeSpecPackage, verifyWrittenSpecPackage } from "../packages/drafting/src/spec-package.ts";
import type { SpecPackageInput } from "../packages/drafting/src/spec-package.ts";
import { routeDesignGeneration, type DesignRouteOutcome } from "../packages/drafting/src/design-router.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const B_OUT = join(ROOT, "reports/Swarm/B-run");
const FINAL_OUT = join(B_OUT, "spec-package-codex-final");
const MODEL_RO_DIR = "D:/ASEF-drill/b-model-ro";
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const CODEX_MODEL = process.env.B_CODEX_MODEL ?? "gpt-6.3-astra";

const allThreads: Array<{ agent: string; threadId: string; status: string }> = [];

function t3Chat(cwd: string, provider: string, model: string, prompt: string, label: string): { threadId: string; text: string } {
  const r = spawnSync(process.execPath, [T3, "thread", "start", cwd, "-", "--provider", provider, "--model", model, "--wait", "--json"], {
    cwd: ROOT, input: prompt, encoding: "utf8", timeout: 420000, maxBuffer: 32 * 1024 * 1024,
  });
  let threadId = "";
  try { threadId = JSON.parse(r.stdout || "{}").threadId ?? ""; } catch { /* ignore */ }
  if (!threadId) throw new Error(`${label} thread start failed (exit=${r.status}): ${(r.stderr || r.stdout).slice(0, 400)}`);

  const sh = spawnSync(process.execPath, [T3, "thread", "show", threadId, "--messages", "20", "--json"], { encoding: "utf8", timeout: 30000 });
  const j = JSON.parse(sh.stdout || "{}") as { thread?: { status?: string }; error?: string | null; messages?: Array<{ role: string; text: string }> };
  const st = String(j.thread?.status ?? "unknown");
  allThreads.push({ agent: label, threadId, status: st });
  const lastAssistant = [...(j.messages || [])].reverse().find((m) => m.role === "assistant")?.text ?? "";

  if (st !== "completed") {
    const errText = String(j.error ?? lastAssistant ?? "").trim();
    // 抛出带原始 error 文本的错误（usage limit / quota 等关键词交给 design-router 精确分类）
    throw new Error(`${label} thread status=${st}; error=${errText || "(empty)"}`);
  }
  if (!lastAssistant.trim()) throw new Error(`${label} thread completed but empty assistant reply`);
  return { threadId, text: lastAssistant };
}

function parseJson(text: string): Record<string, unknown> | null {
  try { const v = JSON.parse(text.trim()); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { /* next */ }
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (m && m[1]) { try { const v = JSON.parse(m[1].trim()); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { /* next */ } }
  const i = text.indexOf("{"), j = text.lastIndexOf("}");
  if (i >= 0 && j > i) { try { const v = JSON.parse(text.slice(i, j + 1)); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch { /* ignore */ } }
  return null;
}

function normScope(s: string): string { return s.replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""); }
function isSrcWebTwoTasks(w: Array<{ writeScope: string[] }> | undefined): boolean {
  if (!Array.isArray(w) || w.length !== 2) return false;
  const a = w[0]!.writeScope.map(normScope).filter(Boolean).sort().join(",");
  const b = w[1]!.writeScope.map(normScope).filter(Boolean).sort().join(",");
  return (a === "src" && b === "web") || (a === "web" && b === "src");
}

function writeQuotaBlockedAndExit(route: DesignRouteOutcome | null, phase: string): never {
  const block = {
    status: "PENDING_CODEX_QUOTA",
    at: new Date().toISOString(),
    phase,
    reason: "Codex 主用调用失败/触发回退，且按 DEV-031 本轮指令禁用 Kimi fallback 替代送审，立即挂起如实报告，不拿 Kimi 冒充 Codex",
    routeSummary: route ? { ok: route.ok, usedAgent: route.usedAgent, fallbackTriggered: route.fallbackTriggered, fallbackReason: route.fallbackReason, primaryUsedAttempts: route.primaryUsedAttempts, exhaustedReason: route.exhaustedReason, attemptsLog: route.attemptsLog } : null,
    allThreads,
  };
  mkdirSync(FINAL_OUT, { recursive: true });
  writeFileSync(join(FINAL_OUT, "codex-quota-blocked.json"), JSON.stringify(block, null, 2), "utf8");
  console.log(JSON.stringify(block, null, 2));
  process.exit(21);
}

async function main() {
  mkdirSync(FINAL_OUT, { recursive: true });
  const listenerEnv = JSON.parse(readFileSync(join(B_OUT, "listener-first-envelope.json"), "utf8"));
  const provenance = JSON.parse(readFileSync(join(B_OUT, "provenance-and-listener.json"), "utf8"));
  const triage = JSON.parse(readFileSync(join(B_OUT, "triage-agent-output.json"), "utf8"));

  const listenerSignalId = String(provenance.t3TransportEvidence.listenerEnvelopeSignalId ?? listenerEnv.signal_id ?? "t3chat-signal-1");
  const botThreadId = String(provenance.t3TransportEvidence.botThreadId);
  const allowedSourceIds = new Set([listenerSignalId, "clarif-operator-confirmed", "proposal-b-fixed-acceptance"]);

  const businessRulesConfirmed = {
    creator: "单团队模拟成员可登记（如模拟成员甲、乙，无真实登录）",
    claim: "每单最多 1 位处理人；并发认领仅 1 人成功，另一人收到冲突提示（B-03）；仅认领人可把处理中工单标为已完成",
    persist: "使用 Node 24 内置 node:sqlite 持久化到本地文件数据库，重启后记录与处理人保留",
    statusFlow: ["待处理", "处理中", "已完成"],
    pages: "单页工作台（登记表单＋工单列表显示单号/标题/状态/处理人＋认领/完成操作＋冲突或错误原因提示区）",
  };
  const proposalFixedRules = [
    "提案 §8.1 B 固定判据：单团队、模拟成员、状态流待处理→处理中→已完成，不做真实单点登录、外部通知、多租户。",
    "B-03：一条待处理工单，甲乙同时打开 → 甲乙分别提交认领 → 仅一人成功，另一人收到冲突提示，刷新后双方看到同一处理人。",
    "打开应用从空列表开始，空标题被拒，正常登记生成唯一工单号；可查处理人和状态，完成后重启仍保留。",
    "两个退化必须被测试检出：故意移除并发保护 → 并发认领测试失败；改用内存存储 → 重启保留测试失败。",
    "干净目录可复验：提供 npm ci / npm start / npm test / npm run test:e2e、运行时版本与锁文件、示例配置、初始化或重置数据说明、启动地址与停止方法。",
  ];
  const sourcesForModel = [
    { id: listenerSignalId, desc: `原话（群成员需求提出者经入口机器人带入）：${provenance.inputSentenceExact}` },
    { id: "clarif-operator-confirmed", desc: `主控操作人卡片确认的业务规则：${JSON.stringify(businessRulesConfirmed)}` },
    { id: "proposal-b-fixed-acceptance", desc: `提案固定判据：${proposalFixedRules.join("；")}` },
  ];

  const basePrompt = [
    "【角色】你是设计 Agent（由 Codex 担任），上游调度 Agent（OpenCode）已完成意图甄别并转交给你。请把已澄清需求转化为规格草稿。",
    "严格只输出一个 JSON 对象（可用 ```json 围栏），不要多余解释，不要创建或修改任何文件。",
    "JSON 结构（严格遵守字段名与类型）：",
    '{"claims":[{"id":"string","kind":"FACT|REQUIREMENT|ASSUMPTION","text":"string","sourceRefs":["string"]}],"nonGoals":["string"],"requirements":[{"id":"string","user":"string","scenario":"string","text":"string","priority":"MUST|SHOULD|MAY","rationale":"string","claimRefs":["string"]}],"acs":[{"id":"string","requirementIds":["string"],"given":"string","when":"string","then":"string","stage":"CANDIDATE","judge":"RULE","command":"npm test","mandatory":true}],"workItems":[{"id":"string","title":"string","dependsOn":[],"readScope":["string"],"writeScope":["string"],"acIds":["string"]}],"constraints":["string"]}',
    "硬规则：①claims 5~9 条，sourceRefs 只能取下面三个来源 id（无 COUNTER）；②acs 6~8 条，stage='CANDIDATE'，judge='RULE'，mandatory=true，command 填 'npm test' 或 'npm run test:e2e'（protectedDigest 由程序注入无需写）；③workItems 必须恰好 2 个：一个 writeScope 严格 [\"src\"]，另一个严格 [\"web\"]，dependsOn 都为 []，两者 acIds 合起来覆盖全部 mandatory AC；④AC 覆盖空列表起步、空标题拒绝、登记唯一 ID、B-03 并发认领 1 胜 1 冲突且刷新一致、仅认领人可完成、node:sqlite 重启保留、单页工作台可辨入口/负责人/失败原因、干净目录 npm 命令复验；⑤AC 内容精炼（每条 given/when/then 各 1 句话，避免冗长导致截断）。",
    `\n【给定来源 id】\n${JSON.stringify(sourcesForModel, null, 2)}`,
    `\n【上游 OpenCode 调度 Agent 摘要】\n${triage.result?.businessSummary ?? ""}`,
    `\n【固定 HTTP 接口契约（写进 constraints 并供 AC 引用）】GET /api/tickets → 200 {ok:true,tickets:[...]}；POST /api/tickets {title,creator} 空标题(trim 空) → 400，否则 200 {ok:true,ticket:{id,title,status:'待处理',creator,assignee:null}}；POST /api/tickets/:id/claim {member} 未认领 → 200 {ok:true,ticket:{assignee:member,status:'处理中'}}、已认领 → 409 {ok:false,code:'CLAIM_CONFLICT',ticket}；POST /api/tickets/:id/complete {member} 仅状态'处理中'且 assignee===member → 200 status='已完成'，非认领人 403，状态不符 409。环境变量 PORT（默认 4173）与 TICKET_DB_PATH（默认 data/tickets.db，内置 node:sqlite）。package.json 初始化器预置（start=node src/server.js、test=node --test test/b-protected.test.js、test:e2e=node test/e2e-browser.mjs），实现方禁改 package.json 和 test/。`,
  ].join("\n");

  const apiTestSha = "sha256:" + createHash("sha256").update(readFileSync(join(B_OUT, "protected-tests/b-protected.test.js"))).digest("hex");
  const e2eTestSha = "sha256:" + createHash("sha256").update(readFileSync(join(B_OUT, "protected-tests/e2e-browser.mjs"))).digest("hex");

  const attemptsLog: Array<{ outerAttempt: number; issues: string[]; route: { usedAgent: string; fallbackTriggered: boolean; primaryUsedAttempts: number; fallbackUsedAttempts: number } }> = [];
  let finalInput: SpecPackageInput | null = null;
  let finalRoute: DesignRouteOutcome | null = null;
  let feedback = "";

  for (let outerAttempt = 1; outerAttempt <= 3; outerAttempt++) {
    const route = await routeDesignGeneration(
      "你是设计 Agent（Codex），只输出一个 JSON 规格草稿对象，不要写文件。\n\n" + basePrompt + feedback,
      {
        primary: {
          name: "codex", role: "design-agent",
          invoke: async (p) => t3Chat(MODEL_RO_DIR, "codex", CODEX_MODEL, p, "codex").text,
        },
        fallback: {
          name: "kimi-code", role: "dev-fallback",
          invoke: async (p) => t3Chat(MODEL_RO_DIR, "acpRegistry_kimicode", "kimi-code/k3.1-pro,thinking", p, "kimi-fallback").text,
        },
        maxAttempts: 2, // 普通错误最多 2 次主用修正；额度/空响应路由会立即处理
      },
    );
    finalRoute = route;

    // DEV-031 本轮指令：不用 kimi 做 fallback——若触发回退或产出者非 codex，立即挂起不采用！
    if (route.fallbackTriggered || route.usedAgent !== "codex") {
      writeQuotaBlockedAndExit(route, `OUTER_ATTEMPT_${outerAttempt}`);
    }
    if (!route.ok || !route.text) {
      feedback = "\n\n[主用返回空或失败，请重新输出完整精简 JSON]";
      attemptsLog.push({ outerAttempt, issues: [route.exhaustedReason ?? "EMPTY_OR_FAILED"], route: { usedAgent: route.usedAgent, fallbackTriggered: route.fallbackTriggered, primaryUsedAttempts: route.primaryUsedAttempts, fallbackUsedAttempts: route.fallbackUsedAttempts } });
      continue;
    }

    const obj = parseJson(route.text);
    const issues: string[] = [];
    let candidate: SpecPackageInput | null = null;
    if (!obj) {
      issues.push("INVALID_JSON: 非 JSON 对象");
    } else {
      const rawClaims = Array.isArray(obj["claims"]) ? obj["claims"] as Array<Record<string, unknown>> : [];
      for (const c of rawClaims) {
        const refs = Array.isArray(c?.["sourceRefs"]) ? c["sourceRefs"] as unknown[] : [];
        if (refs.length === 0 || !refs.every((x) => typeof x === "string" && allowedSourceIds.has(x))) {
          issues.push(`SOURCE_REF_VIOLATION: claim ${String(c?.["id"])} sourceRefs=${JSON.stringify(refs)} 不在白名单`);
        }
      }
      const specSources = [
        { id: listenerSignalId, sourceType: "T3_CHAT_BOT_RELAY", objectRef: `t3chat:${botThreadId}`, revision: String(listenerEnv.source_revision ?? "1"), excerpt: provenance.inputSentenceExact },
        { id: "clarif-operator-confirmed", sourceType: "OPERATOR_CARD_CLARIFICATION", objectRef: "clarification-rounds-verbatim.json", revision: "1", excerpt: JSON.stringify(businessRulesConfirmed).slice(0, 400) },
        { id: "proposal-b-fixed-acceptance", sourceType: "PROPOSAL_SECTION_8_1_B", objectRef: "docs/11#8.1", revision: "2026-12-25", excerpt: proposalFixedRules.join(" ").slice(0, 400) },
      ];
      candidate = {
        projectId: "b-ticket-mvp", proposalSlug: "ticket-progress-mvp", revision: 1,
        goal: "故障处理进度查看小工具 MVP（Codex 正式设计 Agent 生成）",
        nonGoals: Array.isArray(obj["nonGoals"]) ? obj["nonGoals"] as string[] : [],
        sources: specSources, claims: rawClaims as never,
        requirements: Array.isArray(obj["requirements"]) ? obj["requirements"] as never : [],
        acs: Array.isArray(obj["acs"]) ? obj["acs"] as never : [],
        workItems: Array.isArray(obj["workItems"]) ? obj["workItems"] as never : [],
        ...(Array.isArray(obj["constraints"]) ? { constraints: obj["constraints"] as string[] } : {}),
      };
      for (const ac of candidate.acs as unknown as Array<Record<string, unknown>>) {
        const cmd = typeof ac["command"] === "string" ? ac["command"] : "npm test";
        ac["protectedDigest"] = cmd.includes("test:e2e") ? e2eTestSha : apiTestSha;
      }
      for (const iss of validateSpecPackageInput(candidate)) issues.push(`${iss.code} (${iss.path}): ${iss.message}`);
      if (!isSrcWebTwoTasks(candidate.workItems)) issues.push("WORKITEM_SCOPE_SPLIT: 必须恰好 2 个且 writeScope 为 [\"src\"] 与 [\"web\"]");
    }

    attemptsLog.push({ outerAttempt, issues, route: { usedAgent: route.usedAgent, fallbackTriggered: route.fallbackTriggered, primaryUsedAttempts: route.primaryUsedAttempts, fallbackUsedAttempts: route.fallbackUsedAttempts } });
    if (issues.length === 0 && candidate) { finalInput = candidate; break; }
    feedback = `\n\n[上次 JSON 未通过机械规则校验，请修正后重新只输出完整 JSON。问题：\n- ${issues.join("\n- ")}]`;
  }

  writeFileSync(join(FINAL_OUT, "attempts-log.json"), JSON.stringify({ attemptsLog, allThreads }, null, 2), "utf8");
  if (!finalInput) {
    console.log(JSON.stringify({ outcome: "CODEX_FORMAL_SPEC_FAILED_GATE", attemptsLog }, null, 2));
    process.exit(4);
  }

  const sp = writeSpecPackage(join(FINAL_OUT, "spec-packages"), finalInput);
  const vp = verifyWrittenSpecPackage(sp.dir);
  if (!vp.ok) throw new Error("spec package verify failed");
  const summaryMd = readFileSync(join(sp.dir, "summary.md"), "utf8");

  const meta = {
    designAgent: {
      role: "设计 Agent（Codex 正式设计）",
      actual: `codex (${CODEX_MODEL} via T3 codex provider)`,
      usedAgentFromRouter: finalRoute?.usedAgent,
      fallbackTriggered: finalRoute?.fallbackTriggered ?? false,
      primaryUsedAttemptsTotal: attemptsLog.reduce((s, a) => s + a.route.primaryUsedAttempts, 0),
      threads: allThreads.filter((t) => t.agent === "codex"),
    },
    packageDir: sp.dir, packageHash: sp.packageHash,
    workItems: finalInput.workItems, acs: finalInput.acs, requirements: finalInput.requirements, claims: finalInput.claims,
    summaryMarkdown: summaryMd, attemptsUsed: attemptsLog.length,
    triageUpstream: { provider: "opencode", model: "opencode/glm-5.3-flash", threadIds: triage.threadIds, businessSummary: triage.result?.businessSummary },
    listenerSignalId, botThreadId,
    supersedesKimiSubstitutePackageHash: "sha256:29be54e670c86a8225797a98e82cb385f12ff115a435fbff7daf9b76421a9173",
  };
  writeFileSync(join(FINAL_OUT, "design-meta.json"), JSON.stringify(meta, null, 2), "utf8");
  // 正式 H1 元数据切换为 Codex 版（保留 Kimi 过程稿不删，记录在 codex-formal 替代说明）
  writeFileSync(join(B_OUT, "b-meta-formal.json"), JSON.stringify(meta, null, 2), "utf8");
  writeFileSync(join(B_OUT, "design-source-switch-record.json"), JSON.stringify({
    at: new Date().toISOString(),
    from: "Kimi substitute per DEV-029 (packageHash 29be54e6…)",
    to: "Codex formal design per DEV-031 (Codex quota reset confirmed by user)",
    formalPackageHash: sp.packageHash, usedAgent: finalRoute?.usedAgent, fallbackTriggered: finalRoute?.fallbackTriggered,
  }, null, 2), "utf8");

  console.log(JSON.stringify({
    outcome: "CODEX_FORMAL_SPEC_OK", usedAgent: meta.designAgent.usedAgentFromRouter, fallbackTriggered: meta.designAgent.fallbackTriggered,
    packageHash: sp.packageHash, packageDir: sp.dir, summaryPath: join(sp.dir, "summary.md"),
    attemptsUsed: attemptsLog.length, acCount: meta.acs.length, workItems: meta.workItems.map((w) => ({ id: w.id, writeScope: w.writeScope, acCount: w.acIds.length })),
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
