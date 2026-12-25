// B 正式设计 Agent（用户 DEV-028 指定 Codex chat）→ 框架 S01 规则门（extractClaimsWithModel / compileSpecDraftWithModel 机械校验，规则零放宽）→ 正式 Spec-Package。
// 额度保护：任何超额信号立即置 quotaExhausted 并阻断后续模型调用（不重试不偷换模型），挂 PENDING_CODEX_QUOTA 退出。
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractClaimsWithModel, compileSpecDraftWithModel } from "../packages/drafting/src/extract.ts";
import { writeSpecPackage, verifyWrittenSpecPackage } from "../packages/drafting/src/spec-package.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const B_OUT = join(ROOT, "reports/Swarm/B-run");
const DESIGN_OUT = join(B_OUT, "design-codex");
const MODEL_RO_DIR = "D:/ASEF-drill/b-model-ro";
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const CODEX_MODEL = process.env.B_CODEX_MODEL ?? "gpt-6.3-astra";

const QUOTA_PATTERNS = [
  /insufficient_quota/i, /quota.{0,20}(exceeded|exhaust|limit|run out)/i, /usage limit.{0,20}(reached|exceed|exhaust)/i,
  /exceeded your.{0,30}(limit|quota)/i, /\b429\b.{0,40}(rate|quota|too many)/i, /额度.{0,10}(不足|用尽|耗尽|超限|超额)/, /配额.{0,10}(不足|用尽|耗尽|超限|超额)/,
];
const looksQuota = (s: string) => QUOTA_PATTERNS.some((p) => p.test(s));

let quotaExhausted = false;
let quotaDetail = "";
const codexThreads: Array<{ threadId: string; attemptKind: string }> = [];

function runCodexOnce(prompt: string, kind: string): string {
  if (quotaExhausted) throw new Error("CODEX_QUOTA_EXHAUSTED_BLOCKING_RETRY"); // 阻断 extract.ts 后续 attempt 再打接口
  const r = spawnSync(process.execPath, [T3, "thread", "start", MODEL_RO_DIR, "-", "--provider", "codex", "--model", CODEX_MODEL, "--wait", "--json"], {
    cwd: ROOT, input: prompt, encoding: "utf8", timeout: 480000, maxBuffer: 32 * 1024 * 1024,
  });
  const stdout = r.stdout || "", stderr = r.stderr || "";
  if (looksQuota(stdout + "\n" + stderr) || looksQuota(stderr)) {
    quotaExhausted = true;
    quotaDetail = (stdout + "\n" + stderr).slice(0, 1200);
    throw new Error("CODEX_QUOTA_EXHAUSTED");
  }
  let threadId = "";
  try { threadId = JSON.parse(stdout).threadId ?? ""; } catch { /* ignore */ }
  if (!threadId) {
    if (r.error || r.signal) {
      quotaExhausted = false;
      throw new Error("codex spawn failed: " + (r.stderr || String(r.error)));
    }
    quotaDetail = `no threadId (exit=${r.status}): ` + (stderr || stdout).slice(0, 600);
    throw new Error("codex thread start failed: " + quotaDetail);
  }
  codexThreads.push({ threadId, attemptKind: kind });

  const sh = spawnSync(process.execPath, [T3, "thread", "show", threadId, "--messages", "20", "--json"], { cwd: ROOT, encoding: "utf8", timeout: 30000 });
  const j = JSON.parse(sh.stdout || "{}") as { messages?: Array<{ role: string; text: string }>; status?: string };
  const texts = (j.messages || []).filter((m) => m.role === "assistant").map((m) => m.text);
  const last = String(texts[texts.length - 1] ?? "");
  if (looksQuota(last)) {
    quotaExhausted = true;
    quotaDetail = last.slice(0, 1200);
    throw new Error("CODEX_QUOTA_EXHAUSTED_IN_REPLY");
  }
  return last;
}

async function main() {
  mkdirSync(DESIGN_OUT, { recursive: true });
  const listenerEnv = JSON.parse(readFileSync(join(B_OUT, "listener-first-envelope.json"), "utf8"));
  const provenance = JSON.parse(readFileSync(join(B_OUT, "provenance-and-listener.json"), "utf8"));
  const triage = JSON.parse(readFileSync(join(B_OUT, "triage-agent-output.json"), "utf8"));

  const listenerSignalId = String(provenance.t3TransportEvidence.listenerEnvelopeSignalId ?? listenerEnv.signal_id ?? "t3chat-signal-1");
  const botThreadId = String(provenance.t3TransportEvidence.botThreadId);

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

  const modelSignals = [
    { id: listenerSignalId, source: "T3_CHAT_BOT_RELAY", text: `【现实世界问题提出者经入口机器人（T3 Chat 模拟接口）带入的原话】${provenance.inputSentenceExact}`, locator: `t3chat:${botThreadId}` },
    { id: "clarif-operator-confirmed", source: "OPERATOR_CARD_CLARIFICATION", text: `【决策者（主控 Harness 操作人）卡片澄清确认的业务范围】${JSON.stringify(businessRulesConfirmed)}`, locator: "clarification-rounds-verbatim.json" },
    { id: "proposal-b-fixed-acceptance", source: "PROPOSAL_SECTION_8_1_B", text: `【提案 §8.1 B 固定验收约束】${proposalFixedRules.join("\n")}`, locator: "docs/11#8.1" },
  ];
  const specSources = [
    { id: listenerSignalId, sourceType: "T3_CHAT_BOT_RELAY", objectRef: `t3chat:${botThreadId}`, revision: String(listenerEnv.source_revision ?? "1"), excerpt: provenance.inputSentenceExact },
    { id: "clarif-operator-confirmed", sourceType: "OPERATOR_CARD_CLARIFICATION", objectRef: "clarification-rounds-verbatim.json", revision: "1", excerpt: JSON.stringify(businessRulesConfirmed).slice(0, 400) },
    { id: "proposal-b-fixed-acceptance", sourceType: "PROPOSAL_SECTION_8_1_B", objectRef: "docs/11#8.1", revision: "2026-12-25", excerpt: proposalFixedRules.join(" ").slice(0, 400) },
  ];

  const roleHeader = "【角色】你是设计 Agent（用户指定由 Codex 担任），上游调度 Agent（OpenCode）已完成意图甄别并转交给你，你的职责是把需求设计转化为规格草稿。严格只输出 JSON，不写任何文件。\n\n";

  const invokeModel = async (prompt: string, attemptNo: number) => {
    try {
      const text = runCodexOnce(roleHeader + prompt, `design-call-attempt-${attemptNo}`);
      return text;
    } catch (e) {
      if (quotaExhausted) throw e; // extract.ts 会捕获并进入下一次 attempt，但我们 invokeModel 首行会立即阻断不再调用
      throw e;
    }
  };

  const ext = await extractClaimsWithModel(modelSignals, invokeModel, { maxAttempts: 3 });
  if (quotaExhausted) return blockOnQuota("EXTRACTION");

  let specDraft = await compileSpecDraftWithModel({
    projectId: "b-ticket-mvp",
    proposalSlug: "ticket-progress-mvp",
    revision: 1,
    goal: buildGoal(triage.result?.businessSummary ?? ""),
    nonGoals: ["不做真实单点登录(SSO)或权限账号体系", "不做外部通知（短信/邮件/企微推送等）", "不做多租户"],
    sources: specSources,
    claims: ext.claims,
    commandsByAcId: { DEFAULT: ["npm test", "npm run test:e2e"] },
  }, invokeModel, { maxAttempts: 3 });
  if (quotaExhausted) return blockOnQuota("SPEC_COMPILE_1");

  // 机械门 2：除 S01 规则门外，B 受控并行要求必须恰好 2 个写域互斥任务（src 与 web）
  let outerAttempt = 1;
  while (!hasTwoDisjointTasks(specDraft.packageInput?.workItems) && outerAttempt < 2) {
    outerAttempt += 1;
    specDraft = await compileSpecDraftWithModel({
      projectId: "b-ticket-mvp",
      proposalSlug: "ticket-progress-mvp",
      revision: 1,
      goal: buildGoal(triage.result?.businessSummary ?? "") + "\n【再次强调】workItems 数组长度必须恰好等于 2，一个 writeScope 只能含 \"src\"，另一个 writeScope 只能含 \"web\"！",
      nonGoals: ["不做真实单点登录(SSO)或权限账号体系", "不做外部通知", "不做多租户"],
      sources: specSources, claims: ext.claims, commandsByAcId: { DEFAULT: ["npm test", "npm run test:e2e"] },
    }, invokeModel, { maxAttempts: 3 });
    if (quotaExhausted) return blockOnQuota("SPEC_COMPILE_RETRY");
  }

  const reportBase = {
    designAgentRole: "设计 Agent（Codex chat / Codex provider）", provider: "codex", model: CODEX_MODEL,
    codexThreads, triageUpstream: { provider: "opencode", model: "opencode/glm-5.3-flash", threadIds: triage.threadIds },
    extraction: { status: ext.status, attempts: ext.attempts, claimsCount: ext.claims.length },
    specDraftStatus: specDraft.status, specDraftAttempts: specDraft.attempts, specDraftIssues: specDraft.issues,
  };

  if (ext.status !== "OK" || specDraft.status !== "OK" || !specDraft.packageInput) {
    writeFileSync(join(DESIGN_OUT, "codex-design-failed.json"), JSON.stringify({ ...reportBase, extErrors: ext.errors, specIssues: specDraft.issues }, null, 2), "utf8");
    console.log(JSON.stringify({ outcome: "CODEX_DESIGN_NEEDS_HUMAN", reportBase, extErrors: ext.errors }, null, 2));
    process.exit(4);
  }

  const packageInput = structuredClone(specDraft.packageInput);
  for (const ac of packageInput.acs) { if ("protectedDigest" in ac) delete ac.protectedDigest; }

  const sp = writeSpecPackage(join(DESIGN_OUT, "spec-packages"), packageInput);
  const vp = verifyWrittenSpecPackage(sp.dir);
  if (!vp.ok) throw new Error("Codex spec package verify failed");

  const summaryMd = readFileSync(join(sp.dir, "summary.md"), "utf8");
  const meta = {
    ...reportBase,
    packageDir: sp.dir, packageHash: sp.packageHash,
    designGoal: buildGoal(triage.result?.businessSummary ?? ""),
    workItems: packageInput.workItems, acs: packageInput.acs, requirements: packageInput.requirements,
    claims: packageInput.claims, summaryMarkdown: summaryMd,
    parallelDecompositionVerified: hasTwoDisjointTasks(packageInput.workItems),
  };
  writeFileSync(join(DESIGN_OUT, "design-meta.json"), JSON.stringify(meta, null, 2), "utf8");

  // 同时记录老脚本预演草稿的状态（不删不改）
  const prelimNote = {
    note: "旧 scripts/b-intake-and-triage.mts 在收到 DEV-028（设计 Agent=Codex）之前已启动第 6 步 Kimi 调用；该脚本若已产出 b-meta.json/spec-packages，其产出仅为 DEV-028 前过渡预演草稿，不作为本次 H1 送审对象。",
    prelimBMataExists: existsSync(join(B_OUT, "b-meta.json")),
    formalDesignMetaPath: join(DESIGN_OUT, "design-meta.json"),
    formalPackageHash: sp.packageHash,
    at: new Date().toISOString(),
  };
  writeFileSync(join(B_OUT, "PRELIMINARY-DRAFT-NOTICE.json"), JSON.stringify(prelimNote, null, 2), "utf8");

  console.log(JSON.stringify({
    outcome: "CODEX_SPEC_PACKAGE_OK", packageHash: sp.packageHash, packageDir: sp.dir,
    codexThreadCount: codexThreads.length, extractionClaims: ext.claims.length,
    parallelDecompositionVerified: meta.parallelDecompositionVerified,
    workItems: meta.workItems,
    acs: meta.acs.map((a) => ({ id: a.id, given: a.given, when: a.when, then: a.then, command: a.command })),
  }, null, 2));

  function blockOnQuota(phase: string): never {
    const block = { status: "PENDING_CODEX_QUOTA", phase, at: new Date().toISOString(), reason: "Codex 返回配额/额度超限信号，按用户指令立即挂起，未重试未偷换模型", quotaDetail: quotaDetail.slice(0, 1000), codexThreadsSoFar: codexThreads };
    writeFileSync(join(DESIGN_OUT, "codex-quota-blocked.json"), JSON.stringify(block, null, 2), "utf8");
    console.log(JSON.stringify(block, null, 2));
    process.exit(21);
  }
}

function hasTwoDisjointTasks(w: Array<{ id: string; writeScope: string[] }> | undefined): boolean {
  if (!Array.isArray(w) || w.length !== 2) return false;
  const scopes = w.map((x) => x.writeScope.map((s) => s.replace(/\\/g, "/").replace(/\/+$/, "")).sort().join(","));
  return scopes[0] !== scopes[1] && scopes.every((s) => s.length > 0);
}

function buildGoal(triageSummary: string): string {
  return [
    "设计「故障处理进度查看小工具」单页 MVP 规格包。上游 OpenCode 调度 Agent 意图摘要：" + triageSummary,
    "【必须恰好 2 个写域互斥的并行 workItems】后端任务（如 id=B-API）writeScope 只写 [\"src\"]，前端任务（如 id=B-UI）writeScope 只写 [\"web\"]；两个 workItems 的 writeScope 绝不相交、不得包含 package.json、test/ 或其他目录；dependsOn 不含环（两任务可互不依赖或单向无环）；两个 workItems 的 acIds 合起来必须覆盖全部强制 AC。",
    "package.json 由初始化器预置（scripts：start=node src/server.js；test=node --test test/b-protected.test.js；test:e2e=node test/e2e-browser.mjs），后端 src/server.js 在 GET / 时读取并返回 web/index.html（不存在时返回简易提示文本，确保后端独立自测可跑），前端把全部 HTML/CSS/JS 内联在 web/index.html 单文件。",
    "固定 HTTP 接口契约（AC 的 given/when/then 可引用这些可判定行为）：GET /api/tickets → 200 {ok:true,tickets:[...]}（初始空列表）；POST /api/tickets {title,creator} 空标题(trim 后空) → 400，否则 200 {ok:true,ticket:{id,title,status:'待处理',creator,assignee:null}} 且 id 唯一；POST /api/tickets/:id/claim {member} 未认领时 → 200 {ok:true,ticket:{assignee:member,status:'处理中'}}，已被认领/非待处理 → 409 {ok:false,code:'CLAIM_CONFLICT',ticket:{含当前assignee}}；POST /api/tickets/:id/complete {member} 仅当状态为'处理中'且 assignee===member → 200 且 status='已完成'，非认领人 → 403 {code:'NOT_ASSIGNEE'}，状态不符 → 409。服务从环境变量 PORT（默认 4173）与 TICKET_DB_PATH（默认 data/tickets.db，Node 24 内置 node:sqlite）读取。",
  ].join("\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
