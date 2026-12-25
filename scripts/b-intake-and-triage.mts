// B 场景上游：空项目基线 → T3 Chat 原句入口（用户授权代发，DEV-027 角色归属分离）→ I01 监听器真读回/回声过滤/游标幂等 → intake → 新 IM 分流门 → 调度 Agent 真模型甄别 → 转化 Agent 生成并校验 Spec-Package。
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createT3ChatListener, createMemoryStore } from "../packages/intake/src/listeners/index.ts";
import { createIntake } from "../packages/intake/src/intake.ts";
import { classifyChannelEnvelope } from "../packages/intake/src/im-channel.ts";
import { extractClaimsWithModel, compileSpecDraftWithModel } from "../packages/drafting/src/extract.ts";
import { writeSpecPackage, verifyWrittenSpecPackage } from "../packages/drafting/src/spec-package.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const B_OUT = join(ROOT, "reports/Swarm/B-run");
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const PROJECT_DIR = "D:/ASEF-drill/b-ticket-mvp";
const BOT_ROOM_DIR = "D:/ASEF-drill/b-ticket-bot-room";
const MODEL_RO_DIR = "D:/ASEF-drill/b-model-ro";
const SENTENCE = "报了故障以后，想看谁在处理，能先做个小工具吗？";
const sha256 = (s: string) => "sha256:" + createHash("sha256").update(s, "utf8").digest("hex");

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, input: opts.input, encoding: "utf8", timeout: opts.timeoutMs ?? 30000, maxBuffer: 32 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}
function must(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number } = {}) {
  const r = run(cmd, args, opts);
  if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 4).join(" ")} failed (${r.status}): ${r.stderr.slice(0, 400)}`);
  return r.stdout.trim();
}
function git(cwd: string, args: string[]) { return must("git", args, { cwd }); }

function callModel(cwd: string, provider: string, model: string, prompt: string): { threadId: string; text: string } {
  const r = run(process.execPath, [T3, "thread", "start", cwd, "-", "--provider", provider, "--model", model, "--wait", "--json"], {
    input: prompt, timeoutMs: 240000,
  });
  let threadId = "";
  try { threadId = JSON.parse(r.stdout || "{}").threadId ?? ""; } catch { /* ignore */ }
  if (!threadId) throw new Error(`model thread failed (${provider}/${model}): ${(r.stderr || r.stdout).slice(0, 300)}`);
  const sh = run(process.execPath, [T3, "thread", "show", threadId, "--messages", "20", "--json"]);
  const j = JSON.parse(sh.stdout || "{}") as { messages?: Array<{ role: string; text: string }> };
  return { threadId, text: String((j.messages || []).filter((m) => m.role === "assistant").pop()?.text ?? "") };
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const t = text.replace(/```json\s*/gi, "```").split("```")[0] ?? text;
  const candidates = [text, t];
  for (const c of candidates) {
    try { const v = JSON.parse(c.trim()); if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>; } catch { /* next */ }
  }
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { const v = JSON.parse(m[0]); if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>; } catch { /* ignore */ } }
  return null;
}

async function main() {
  rmSync(B_OUT, { recursive: true, force: true });
  for (const d of ["logs", "spec-packages"]) mkdirSync(join(B_OUT, d), { recursive: true });

  // ── 1. 新项目空白基线（E03：不得用预制业务代码）──
  rmSync(PROJECT_DIR, { recursive: true, force: true });
  mkdirSync(PROJECT_DIR, { recursive: true });
  mkdirSync(BOT_ROOM_DIR, { recursive: true });
  mkdirSync(MODEL_RO_DIR, { recursive: true });

  git(PROJECT_DIR, ["init", "--quiet", "-b", "main"]);
  writeFileSync(join(PROJECT_DIR, ".gitignore"), "node_modules/\ndata/\n*.log\n", "utf8");
  git(PROJECT_DIR, ["add", ".gitignore"]);
  git(PROJECT_DIR, ["-c", "user.email=asef@local", "-c", "user.name=ASEF", "commit", "--quiet", "-m", "chore: initial empty project baseline"]);
  const emptyBaseSha = git(PROJECT_DIR, ["rev-parse", "HEAD"]);
  const trackedFiles = git(PROJECT_DIR, ["ls-files"]).split(/\r?\n/).filter(Boolean);
  if (trackedFiles.length !== 1 || trackedFiles[0] !== ".gitignore") throw new Error("baseline is not empty of business code: " + JSON.stringify(trackedFiles));

  // 预置固定接口与工程骨架契约由初始化器在 H1/H2 批准后才写入（上游只记录空基线真实 SHA）
  for (const [dir, title] of [[PROJECT_DIR, "B ticket MVP empty baseline"], [BOT_ROOM_DIR, "B simulated T3 Chat bot room"], [MODEL_RO_DIR, "B model read-only agents"]] as const) {
    run(process.execPath, [T3, "project", "add", dir, "--title", title], { timeoutMs: 30000 });
  }

  // ── 2. 发送唯一一句话到 T3 Chat（用户授权代发，DEV-027 注明系模拟群成员李四 @机器人，由入口机器人引述）──
  const botStart = callModel(BOT_ROOM_DIR, "opencode", "opencode/glm-5.3-flash", SENTENCE);
  const botThreadId = botStart.threadId;

  // ── 3. I01 真实 T3 Chat 监听器（不配置关键词过滤，过滤 assistant 回声与游标去重）──
  const store = createMemoryStore();
  const listener = createT3ChatListener({
    projectId: "b-ticket-mvp", threadIds: [botThreadId], sourceInstanceId: "t3chat:bot-sim-room", store,
  });
  const poll1 = listener.poll();
  const poll2 = listener.poll();

  if (poll1.emitted.length !== 1 || poll2.emitted.length !== 0) {
    throw new Error(`T3 Chat listener emission mismatch: first=${poll1.emitted.length} second=${poll2.emitted.length} stats=${JSON.stringify(poll1.stats)}`);
  }
  const env = poll1.emitted[0]!;
  const intake = createIntake();
  const ingest1 = intake.ingest(env);
  const ingestDup = intake.ingest(structuredClone(env));

  const signalText = JSON.stringify(env);
  const containsExactSentence = signalText.includes(SENTENCE);
  const envelopeSource = String(env.source ?? "IM");
  const imRouting = classifyChannelEnvelope({ ...(env as object), source: envelopeSource, signal_id: String(env.signal_id ?? env.id ?? "sig"), project_id: "b-ticket-mvp" } as never);

  const provenance = {
    at: new Date().toISOString(),
    decisionRef: "DEV-027（三方角色分离：需求提出者 ≠ 认领处理机器人/流水线 ≠ 主控 Harness 操作人）",
    inputSentenceExact: SENTENCE,
    sentenceExactMatchInListenerEnvelope: containsExactSentence,
    roles: {
      requester: { ref: "member:group-lisi", label: "群聊里的需求提出者（模拟群成员李四）", note: "非机器人、非主控操作人；在真实群里通过 @机器人 提出需求" },
      relayBot: { ref: "bot:entry-t3chat-sim", label: "入口机器人（T3 Chat 仅为其模拟承载）", note: "引述/带入群成员需求；用户在 OpenCode 授权统筹把原句原样送入 T3 Chat 模拟这一过程" },
      processor: { ref: "processor:asef-agent-pipeline", label: "认领处理方（机器人 + ASEF Agent 流水线）", note: "认领后调调度 Agent 甄别 → 卡片式多轮澄清 → 转化 Agent 生成 Spec-Package" },
      operator: { ref: "user:operator", label: "主控 Harness 操作人（用户本人）", note: "对 Spec-Package 做 H1/H2/H3 决策，非需求提出者" },
    },
    t3TransportEvidence: {
      botThreadId,
      t3ProviderModelForNativeEchoTurn: "opencode/glm-5.3-flash（T3 原生回合，I01 监听器已把其回复作为 assistant 回声跳过）",
      listenerPoll1: { emitted: poll1.emitted.length, stats: poll1.stats },
      listenerPoll2: { emitted: poll2.emitted.length, stats: poll2.stats },
      intakeReceiptFirst: ingest1.status,
      intakeReceiptSecond: ingestDup.status,
      listenerEnvelopeSignalId: env.signal_id,
      imChannelClassificationGate: { proposalEligible: imRouting.proposalEligible, codeChangePermittedWithoutHumanGate: imRouting.codeChangePermittedWithoutHumanGate, bucket: imRouting.bucket },
    },
  };
  writeFileSync(join(B_OUT, "provenance-and-listener.json"), JSON.stringify(provenance, null, 2), "utf8");

  // 保存监听器收到的信封原文供审计
  writeFileSync(join(B_OUT, "listener-first-envelope.json"), JSON.stringify(env, null, 2), "utf8");
  if (ingest1.status !== "ACCEPTED" || !containsExactSentence) {
    throw new Error(`intake ingest failed or sentence mismatch: ingest=${ingest1.status}`);
  }

  // ── 4. 多轮澄清原话档案（逐字保留用户回答）──
  const clarificationRounds = [
    {
      round: 1,
      atUtc: "2026-12-25T16:16Z（卡片往返批次时间，详见会话记录）",
      targetAudience: "主控 Harness 操作人（就业务原型规则代需求提出者确认最小演示范围）",
      qaVerbatim: [
        { q: "B-0 机器人来源：这句话怎么进入 T3 Chat 机器人？", a: "授权统筹代发到 T3 Chat（推荐）" },
        { q: "B-1 谁登记：demo 里谁可以登记故障工单？", a: "单团队模拟成员可登记（推荐）" },
        { q: "B-2 认领人数（初轮选择补充）", a: "补充其他认领规则（未附文字，触发第 2 轮追问）" },
        { q: "B-3 重启保留与存储：底层存储用哪种？", a: "内置 node:sqlite 落盘保留（推荐）" },
        { q: "B-4 状态流：状态怎样改变？", a: "待处理→处理中→已完成（推荐）（注：该推荐项说明含「仅认领人可完成」）" },
        { q: "B-5 演示页面：演示原型需要哪些页面？", a: "单页工作台（推荐）" },
      ],
    },
    {
      round: 2,
      targetAudience: "主控 Harness 操作人（追问 B-2 具体认领补充规则）",
      userAnswerVerbatim: "其实逻辑不是这样的，因为这个T3的终端其实只是在模拟机器人，我的初衷是群里里面有人@了机器人，所以不是机器人自己提了一句话需求，而是群聊里面的其他人发送的（只是在T3的模拟里面，像是机器人自己提出的，其实他只是引述了其他人的需求，带入了这个框架的信息渠道中），而处理人（或者说是认领人）恰恰就是这个机器人，而需求提出者本身不是这个机器人，所以可以把提出者和处理者（认领者）区分，机器人认领后，就是有自动化的处理流程，甄别这个一句话的需求是什么（调要一个做调度的Agent），如有需要就需澄清模糊的需求（向用户卡片式提问），再根据用户回复（可能是多次往来），逐步理清需求，再调要转化需求的Agent，生成Spec-Package，交用户（注意这个用户，指的是主控Harness的操作人而非需求提出者）决策后转给设定的开发Agent或者Agentic Swarm进行隔离开发，然后就是后面的验证、CI这些。",
      coordinatorInterpretation: "此轮回答明确的是【框架层需求处理链的三方角色分工】（提出者群成员 ≠ 认领处理机器人/Agent 流水线 ≠ 主控审批人），而非额外修改业务原型工单认领规则；业务原型内认领规则按提案 B-03 硬判据（每单最多 1 位处理人、并发认领仅 1 人成功另一人冲突提示、仅认领人可完成）执行。",
    },
  ];
  writeFileSync(join(B_OUT, "clarification-rounds-verbatim.json"), JSON.stringify(clarificationRounds, null, 2), "utf8");

  // ── 5. 调度 Agent 真模型甄别（OpenCode glm-5.3-flash 角色，独立线程）──
  const proposalFixedRules = [
    "提案 §8.1 B 固定判据：未回答前只出草案（澄清已完成）；单团队、模拟成员、状态流待处理→处理中→已完成，不做真实单点登录、外部通知、多租户。",
    "B-03：一条待处理工单，甲乙同时打开 → 甲乙分别提交认领 → 仅一人成功，另一人收到冲突提示，刷新后双方看到同一处理人（给定约束 work_items/checks 语义：api-claim-race 与 ui-claim-conflict）。",
    "原型可启动并实际操作：打开应用从空列表开始，空标题被拒，正常登记生成唯一工单；可查处理人和状态，完成后重启仍保留。",
    "两个退化必须被测试检出：故意移除并发保护 → 并发认领测试失败；改用内存存储 → 重启保留测试失败。",
    "干净目录可复验：提供 npm ci / npm start / npm test / npm run test:e2e 命令、运行时版本与锁文件、示例配置、初始化/重置数据说明、启动地址与停止方法。",
  ];
  const businessRulesConfirmed = {
    creator: "单团队模拟成员可登记（如模拟成员甲、乙，无真实登录）",
    claim: "每单最多 1 位处理人；并发认领仅 1 人成功，另一人收到冲突提示（B-03）；仅认领人可把处理中工单标为已完成",
    persist: "使用 Node 24 内置 node:sqlite 持久化到本地文件数据库，重启后记录与处理人保留",
    statusFlow: ["待处理", "处理中", "已完成"],
    pages: "单页工作台（登记表单＋工单列表显示单号/标题/状态/处理人＋认领/完成操作＋冲突或错误原因提示区）",
  };

  const triagePromptBase = [
    "你是 ASEF 流水线的【调度 Agent / Triage Agent】，已被入口机器人调用，对机器人认领进来的一条一句话需求做甄别。",
    "三方角色必须区分：需求提出者是群成员（非机器人）；处理/认领方是机器人＋Agent 流水线；最终 H1/H2/H3 审批决策者是主控 Harness 操作人（非需求提出者）。",
    "请判断需求类型、归纳已理解的业务规则，并判断【业务原型本身】是否还存在【会改变验收范围】的阻塞性模糊点。注意：不要把框架处理流程说明当成业务工单字段规则；提案固定判据和用户已确认规则直接视为已明确约束，不要就它们重复提问。",
    "只输出一个 JSON 对象（不要写文件），字段严格为：",
    '{ "requirementType": "NEW_MVP_TOOL"|"BUGFIX"|"CONSULTATION"|"OTHER", "businessSummary": string, "understoodRules": string[], "blockingAmbiguities": Array<{ "id": string, "question": string, "impact": string }>, "canProceedToSpecDraft": boolean }',
    "若无会改变范围的阻塞模糊点，blockingAmbiguities 必须输出空数组 [] 且 canProceedToSpecDraft=true。",
    `\n【原始一句话（监听器实收）】${SENTENCE}`,
    `\n【已确认业务澄清结论（主控操作人已确认）】${JSON.stringify(businessRulesConfirmed)}`,
    `\n【提案固定判据（无需再问用户）】${JSON.stringify(proposalFixedRules)}`,
  ].join("\n");

  let triageObj: Record<string, unknown> | null = null;
  let triageThreadIds: string[] = [];
  let lastTriageText = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = callModel(MODEL_RO_DIR, "opencode", "opencode/glm-5.3-flash", triagePromptBase + (attempt > 1 ? "\n上次输出非合法 JSON 或缺字段，请只重新输出合法 JSON。" : ""));
    triageThreadIds.push(r.threadId);
    lastTriageText = r.text;
    const parsed = parseJsonObject(r.text);
    if (parsed && typeof parsed.businessSummary === "string" && Array.isArray(parsed.understoodRules) && Array.isArray(parsed.blockingAmbiguities) && typeof parsed.canProceedToSpecDraft === "boolean") {
      triageObj = parsed;
      break;
    }
  }
  const triageEvidence = { agentRole: "调度 Agent（分诊甄别）", provider: "opencode", model: "opencode/glm-5.3-flash", threadIds: triageThreadIds, parsed: triageObj !== null, rawReplyTail: lastTriageText.slice(-1500), result: triageObj };
  writeFileSync(join(B_OUT, "triage-agent-output.json"), JSON.stringify(triageEvidence, null, 2), "utf8");
  if (!triageObj) throw new Error("triage agent failed to return valid JSON after 2 attempts");

  if (triageObj["canProceedToSpecDraft"] !== true || (triageObj["blockingAmbiguities"] as unknown[]).length > 0) {
    console.log(JSON.stringify({ outcome: "TRIAGE_REQUIRES_MORE_CLARIFICATION", triage: triageObj }, null, 2));
    process.exit(2); // 按 DEV-027：未理清前不调用转化 Agent，回给用户卡片继续澄清
  }

  // ── 6. 转化 Agent（KimiCode k3.1-pro 角色）提取 claims 并生成 Spec-Package ──
  const listenerSignalId = String(env.signal_id ?? "t3chat-signal-1");
  const modelSignals = [
    { id: listenerSignalId, source: "T3_CHAT_BOT_RELAY", text: `【群成员需求提出者经入口机器人带入的原话】${SENTENCE}`, locator: `t3chat:${botThreadId}` },
    { id: "clarif-operator-confirmed", source: "OPERATOR_CARD_CLARIFICATION", text: `【主控 Harness 操作人卡片澄清确认的业务范围】${JSON.stringify(businessRulesConfirmed)}\n【角色区分背景（不改变工单字段规则）】入口需求的提出者是群成员（如李四），非机器人；机器人认领后由 Agent 流水线处理，最终由主控操作人审批。`, locator: "docs/05 DEV-027 + clarification-rounds-verbatim.json" },
    { id: "proposal-b-fixed-acceptance", source: "PROPOSAL_SECTION_8_1_B", text: `【提案 §8.1 B 固定验收约束】${proposalFixedRules.join("\n")}`, locator: "docs/11-Agentic-Swarm-Proposal-2026-12-25.md#8.1" },
  ];

  const invokeKimi = async (prompt: string) => callModel(MODEL_RO_DIR, "acpRegistry_kimicode", "kimi-code/k3.1-pro,thinking", prompt + "\n\n[约束] 只输出 JSON 文本本身（可用 ```json 围栏），不要创建、修改或删除任何文件。").text;

  const ext = await extractClaimsWithModel(modelSignals, invokeKimi, { maxAttempts: 3 });
  if (ext.status !== "OK") {
    writeFileSync(join(B_OUT, "b-upstream-evidence.json"), JSON.stringify({ provenance, triageEvidence, extractionFailed: ext }, null, 2), "utf8");
    console.log(JSON.stringify({ outcome: "EXTRACTION_NEEDS_HUMAN", ext }, null, 2));
    process.exit(3);
  }

  const specSources = [
    { id: listenerSignalId, sourceType: "T3_CHAT_BOT_RELAY", objectRef: `t3chat:${botThreadId}`, revision: String(env.source_revision ?? "1"), excerpt: SENTENCE },
    { id: "clarif-operator-confirmed", sourceType: "OPERATOR_CARD_CLARIFICATION", objectRef: "clarification-rounds-verbatim.json", revision: "1", excerpt: JSON.stringify(businessRulesConfirmed).slice(0, 400) },
    { id: "proposal-b-fixed-acceptance", sourceType: "PROPOSAL_SECTION_8_1_B", objectRef: "docs/11#8.1", revision: "2026-12-25", excerpt: proposalFixedRules.join(" ").slice(0, 400) },
  ];

  const goalText = [
    "生成「故障处理进度查看小工具」单页 MVP 规格。核心业务：登记故障工单、并发认领唯一处理人、状态流转与重启保留。",
    "为支持受控前后端并行开发，workItems 建议恰为 2 个写域互斥任务：后端任务（id 自取如 B-API）writeScope 仅 [\"src\"]（负责 src/server.js 等，GET / 读取并返回 web/index.html 静态页）；前端任务（如 B-UI）writeScope 仅 [\"web\"]（全部 HTML/JS/CSS 内联在 web/index.html 单文件）。package.json 由初始化器预置（npm start=node src/server.js；npm test=node --test test/b-protected.test.js；npm run test:e2e=node test/e2e-browser.mjs），workItems 的 writeScope 禁止包含 package.json 或 test/。",
    "固定 HTTP 接口契约（实现须一致）：GET /api/tickets 返回 200 {ok:true,tickets:[]}；POST /api/tickets {title,creator} 空标题 trim 后为空返回 400，否则 200 {ok:true,ticket:{id,title,status:'待处理',creator,assignee:null}}；POST /api/tickets/:id/claim {member} 未认领时 200 {ok:true,ticket:{assignee:member,status:'处理中'}}、已被认领返回 409 {ok:false,code:'CLAIM_CONFLICT',ticket:{当前assignee}}；POST /api/tickets/:id/complete {member} 仅当状态为'处理中'且 assignee===member 返回 200 且 status='已完成'，非认领人 403 {code:'NOT_ASSIGNEE'}，状态不符 409。服务从环境变量 PORT（默认 4173）与 TICKET_DB_PATH（默认 data/tickets.db，node:sqlite）读取配置。",
  ].join("\n");

  const specDraft = await compileSpecDraftWithModel({
    projectId: "b-ticket-mvp",
    proposalSlug: "ticket-progress-mvp",
    revision: 1,
    goal: goalText,
    nonGoals: ["不做真实单点登录(SSO)或权限账号体系", "不做外部通知（短信/邮件/企微推送等）", "不做多租户"],
    sources: specSources,
    claims: ext.claims,
    commandsByAcId: { DEFAULT: ["npm test", "npm run test:e2e"] },
  }, invokeKimi, { maxAttempts: 3 });

  const upstreamEvidence: Record<string, unknown> = {
    at: nowIso(),
    provenance,
    triageEvidence,
    extraction: { status: ext.status, attempts: ext.attempts, claimsCount: ext.claims.length },
    specDraftStatus: specDraft.status,
    specDraftAttempts: specDraft.attempts,
    specDraftIssues: specDraft.issues,
  };
  writeFileSync(join(B_OUT, "b-upstream-evidence.json"), JSON.stringify(upstreamEvidence, null, 2), "utf8");

  if (specDraft.status !== "OK" || !specDraft.packageInput) {
    console.log(JSON.stringify({ outcome: "SPEC_DRAFT_NEEDS_HUMAN", issues: specDraft.issues }, null, 2));
    process.exit(4);
  }

  // 协调者持有受保护测试哈希绑定门：不采信模型自报的 protectedDigest（在 H2 testDigest 与 manifest 绑真值）
  const packageInput = structuredClone(specDraft.packageInput);
  for (const ac of packageInput.acs) {
    if ("protectedDigest" in ac) delete ac.protectedDigest;
  }
  const sp = writeSpecPackage(join(B_OUT, "spec-packages"), packageInput);
  const vp = verifyWrittenSpecPackage(sp.dir);
  if (!vp.ok) throw new Error("written spec package verify failed");

  const summaryMd = readFileSync(join(sp.dir, "summary.md"), "utf8");
  const meta = {
    projectDir: PROJECT_DIR, emptyBaseSha, botThreadId,
    packageDir: sp.dir, packageHash: sp.packageHash,
    provenance, triage: triageObj, businessRulesConfirmed, goalText,
    workItems: packageInput.workItems, acs: packageInput.acs, requirements: packageInput.requirements,
    claimsCount: packageInput.claims.length, summaryMarkdown: summaryMd,
  };
  writeFileSync(join(B_OUT, "b-meta.json"), JSON.stringify(meta, null, 2), "utf8");

  console.log(JSON.stringify({
    emptyBaseSha,
    botThreadId,
    listenerPoll1: { emitted: poll1.emitted.length, skippedEcho: poll1.stats.skippedEcho },
    listenerPoll2Emitted: poll2.emitted.length,
    intakeFirst: ingest1.status, intakeSecond: ingestDup.status,
    imClassification: provenance.t3TransportEvidence.imChannelClassificationGate,
    triage: { requirementType: triageObj["requirementType"], canProceed: triageObj["canProceedToSpecDraft"], blocking: (triageObj["blockingAmbiguities"] as unknown[]).length },
    extractionClaims: ext.claims.length,
    specDraftAttempts: specDraft.attempts,
    packageHash: sp.packageHash,
    workItems: packageInput.workItems,
    acs: packageInput.acs.map((a) => ({ id: a.id, given: a.given, when: a.when, then: a.then, command: a.command })),
  }, null, 2));
}

function nowIso() { return new Date().toISOString(); }

main().catch((e) => { console.error(e); process.exit(1); });
