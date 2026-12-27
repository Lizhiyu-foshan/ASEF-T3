// B 本轮正式设计 Agent（DEV-029 用户授权：Codex 额度 Exhausted，本轮用 Kimi 替代 Codex chat 出 Spec-Package；产出经框架 S01 validateSpecPackageInput 规则门＋来源白名单＋2 互斥写域机械门）。
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { validateSpecPackageInput } from "../packages/drafting/src/spec-package.ts";
import type { SpecPackageInput, ValidationIssue } from "../packages/drafting/src/spec-package.ts";
import { writeSpecPackage, verifyWrittenSpecPackage } from "../packages/drafting/src/spec-package.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const B_OUT = join(ROOT, "reports/Swarm/B-run");
const SUB_OUT = join(B_OUT, "design-kimi-substitute");
const MODEL_RO_DIR = "D:/ASEF-drill/b-model-ro";
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";

function runKimiOnce(prompt: string): { threadId: string; text: string } {
  const r = spawnSync(process.execPath, [T3, "thread", "start", MODEL_RO_DIR, "-", "--provider", "acpRegistry_kimicode", "--model", "kimi-code/k3.1-pro,thinking", "--wait", "--json"], {
    cwd: ROOT, input: prompt, encoding: "utf8", timeout: 280000, maxBuffer: 32 * 1024 * 1024,
  });
  let threadId = "";
  try { threadId = JSON.parse(r.stdout || "{}").threadId ?? ""; } catch { /* ignore */ }
  if (!threadId) throw new Error(`kimi thread start failed (${r.status}): ${(r.stderr || r.stdout).slice(0, 300)}`);
  const sh = spawnSync(process.execPath, [T3, "thread", "show", threadId, "--messages", "20", "--json"], { encoding: "utf8", timeout: 30000 });
  const j = JSON.parse(sh.stdout || "{}") as { messages?: Array<{ role: string; text: string }> };
  return { threadId, text: String((j.messages || []).filter((m) => m.role === "assistant").pop()?.text ?? "") };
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

async function main() {
  mkdirSync(SUB_OUT, { recursive: true });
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
    "你是 ASEF 流水线的【设计 Agent】（本轮经用户 DEV-029 授权由 Kimi 替代 Codex chat 担任；上游调度 Agent 已由 OpenCode 完成意图甄别并转交给你）。",
    "请把下列已澄清需求转化为规格草稿，严格只输出一个 JSON 对象（可用 ```json 围栏），不要输出多余解释，不要创建任何文件。",
    "字段与结构必须严格遵守：",
    '{',
    '  "claims": [{ "id": string, "kind": "FACT"|"REQUIREMENT"|"ASSUMPTION", "text": string, "sourceRefs": string[] }],  // 5~9 条，sourceRefs 只能取给定来源 id',
    '  "nonGoals": string[],',
    '  "requirements": [{ "id": string, "user": string, "scenario": string, "text": string, "priority": "MUST"|"SHOULD"|"MAY", "rationale": string, "claimRefs": string[] }],',
    '  "acs": [{ "id": string, "requirementIds": string[], "given": string, "when": string, "then": string, "stage": "CANDIDATE", "judge": "RULE", "command": "npm test" 或 "npm run test:e2e", "mandatory": true }],  // 6~8 条，覆盖全部强制判据；protectedDigest 由统筹程序统一注入真实测试哈希，你可不写',
    '  "workItems": [{ "id": string, "title": string, "dependsOn": string[], "readScope": string[], "writeScope": string[], "acIds": string[] }],',
    '  "constraints": string[]',
    '}',
    "硬规则：①所有 AC id 由你自编号，requirementIds 必须存在于 requirements；②workItems 必须恰好 2 个任务：一个 writeScope 严格等于 [\"src\"]，另一个严格等于 [\"web\"]（不要写 src/**，只写 \"src\" 和 \"web\"！），两任务 writeScope 互斥、dependsOn 均为 []、两任务 acIds 合起来必须覆盖全部 mandatory AC；③不要输出 COUNTER 类 claim（需求已澄清无冲突）；④AC 需覆盖：空列表起步、空标题拒绝、登记唯一工单号、B-03 并发认领仅一人成功另一人收到冲突提示且刷新一致、状态流转仅认领人可完成、node:sqlite 重启保留（完成后重启仍在）、单页工作台可找入口识别负责人和失败原因、干净目录可启动复验。",
    `\n【给定来源（claims 的 sourceRefs 只能用这三个 id）】\n${JSON.stringify(sourcesForModel, null, 2)}`,
    `\n【上游 OpenCode 调度 Agent 甄别再给参考】\n${triage.result?.businessSummary ?? ""}\n${JSON.stringify(triage.result?.understoodRules ?? [])}`,
    `\n【固定 HTTP 接口契约（写进 constraints 并让 AC 行为与之相容）】GET /api/tickets → 200 {ok:true,tickets:[...]}；POST /api/tickets {title,creator} 空标题(trim 空) → 400，否则 200 {ok:true,ticket:{id,title,status:'待处理',creator,assignee:null}}；POST /api/tickets/:id/claim {member} 未认领 → 200 {ok:true,ticket:{assignee:member,status:'处理中'}}、已认领/非待处理 → 409 {ok:false,code:'CLAIM_CONFLICT',ticket}；POST /api/tickets/:id/complete {member} 仅状态'处理中'且 assignee===member → 200 且 status='已完成'，非认领人 403，状态不符 409。配置：环境变量 PORT（默认 4173）、TICKET_DB_PATH（默认 data/tickets.db，Node 内置 node:sqlite）。package.json 由初始化器预置（start=node src/server.js、test=node --test test/b-protected.test.js、test:e2e=node test/e2e-browser.mjs），实现任务禁改 package.json 和 test/。`,
  ].join("\n");

  const attemptsLog: Array<{ attemptNo: number; threadId: string; issues: string[] }> = [];
  let finalInput: SpecPackageInput | null = null;
  let feedback = "";

  for (let attemptNo = 1; attemptNo <= 3; attemptNo++) {
    const r = runKimiOnce(basePrompt + feedback);
    const obj = parseJson(r.text);
    const issues: string[] = [];
    let candidate: SpecPackageInput | null = null;

    if (!obj) {
      issues.push(`INVALID_JSON: 返回非 JSON 对象（长度 ${r.text.length}）`);
    } else {
      const rawClaims = Array.isArray(obj["claims"]) ? obj["claims"] as Array<Record<string, unknown>> : [];
      for (const c of rawClaims) {
        const refs = Array.isArray(c?.["sourceRefs"]) ? c["sourceRefs"] as unknown[] : [];
        if (refs.length === 0 || !refs.every((x) => typeof x === "string" && allowedSourceIds.has(x))) {
          issues.push(`SOURCE_REF_VIOLATION: claim ${String(c?.["id"])} 的 sourceRefs=${JSON.stringify(refs)} 不在允许来源白名单 ${JSON.stringify([...allowedSourceIds])} 内`);
        }
      }
      const specSources = [
        { id: listenerSignalId, sourceType: "T3_CHAT_BOT_RELAY", objectRef: `t3chat:${botThreadId}`, revision: String(listenerEnv.source_revision ?? "1"), excerpt: provenance.inputSentenceExact },
        { id: "clarif-operator-confirmed", sourceType: "OPERATOR_CARD_CLARIFICATION", objectRef: "clarification-rounds-verbatim.json", revision: "1", excerpt: JSON.stringify(businessRulesConfirmed).slice(0, 400) },
        { id: "proposal-b-fixed-acceptance", sourceType: "PROPOSAL_SECTION_8_1_B", objectRef: "docs/11#8.1", revision: "2026-12-25", excerpt: proposalFixedRules.join(" ").slice(0, 400) },
      ];
      candidate = {
        projectId: "b-ticket-mvp",
        proposalSlug: "ticket-progress-mvp",
        revision: 1,
        goal: "故障处理进度查看小工具（一句话→多轮澄清→Kimi 替代设计 Agent 出 Spec-Package）",
        nonGoals: Array.isArray(obj["nonGoals"]) ? obj["nonGoals"] as string[] : [],
        sources: specSources,
        claims: rawClaims as never,
        requirements: Array.isArray(obj["requirements"]) ? obj["requirements"] as never : [],
        acs: (Array.isArray(obj["acs"]) ? obj["acs"] : []) as never,
        workItems: Array.isArray(obj["workItems"]) ? obj["workItems"] as never : [],
        ...(Array.isArray(obj["constraints"]) ? { constraints: obj["constraints"] as string[] } : {}),
      };
      // protectedDigest 属统筹可信测试角色注入字段（与 extract.ts 强制覆盖 sources/claims 同理）：绑定统筹真实受保护测试文件 sha256，绝不取模型自报或留空
      const apiTestSha = "sha256:" + createHash("sha256").update(readFileSync(join(ROOT, "reports/Swarm/B-run/protected-tests/b-protected.test.js"))).digest("hex");
      const e2eTestSha = "sha256:" + createHash("sha256").update(readFileSync(join(ROOT, "reports/Swarm/B-run/protected-tests/e2e-browser.mjs"))).digest("hex");
      for (const ac of candidate.acs as unknown as Array<Record<string, unknown>>) {
        const cmd = typeof ac["command"] === "string" ? ac["command"] : "npm test";
        ac["protectedDigest"] = cmd.includes("test:e2e") ? e2eTestSha : apiTestSha;
      }

      const s01Issues: ValidationIssue[] = validateSpecPackageInput(candidate);
      for (const i of s01Issues) issues.push(`${i.code} (${i.path}): ${i.message}`);
      if (!isSrcWebTwoTasks(candidate.workItems)) {
        issues.push(`WORKITEM_SCOPE_SPLIT: workItems 必须恰好 2 个且 writeScope 严格一个为 ["src"]、另一个为 ["web"]，实际为 ${JSON.stringify(candidate.workItems.map((w) => ({ id: w.id, writeScope: w.writeScope })))}`);
      }
    }

    attemptsLog.push({ attemptNo, threadId: r.threadId, issues });
    if (issues.length === 0 && candidate) { finalInput = candidate; break; }
    feedback = `\n\n[上次草稿未通过程序机械门校验，请逐条修正后重新输出完整 JSON。问题清单：\n- ${issues.join("\n- ")}]`;
  }

  writeFileSync(join(SUB_OUT, "attempts-log.json"), JSON.stringify(attemptsLog, null, 2), "utf8");
  if (!finalInput) {
    console.log(JSON.stringify({ outcome: "KIMI_SUBSTITUTE_SPEC_FAILED", attemptsLog }, null, 2));
    process.exit(4);
  }

  const sp = writeSpecPackage(join(SUB_OUT, "spec-packages"), finalInput);
  const vp = verifyWrittenSpecPackage(sp.dir);
  if (!vp.ok) throw new Error("spec package verify failed");
  const summaryMd = readFileSync(join(sp.dir, "summary.md"), "utf8");

  const meta = {
    designAgent: {
      role: "设计 Agent（出 Spec-Package）",
      actual: "kimi-code (kimi-code/k3.1-pro,thinking)",
      substituteFor: "Codex chat（DEV-028 原指定）",
      substituteAuthorizedBy: "DEV-029 用户原话授权本轮 Kimi 替代（因 Codex 额度 Exhausted）",
      productionPolicy: "实际运行时：Codex CLI 主用设计 Agent；额度耗尽时经 packages/drafting/src/design-router.ts fallback 到开发 Agent（Kimi Code）",
    },
    codexQuotaStatus: "PENDING_CODEX_QUOTA（正式 Codex 设计版补跑待 Codex 额度恢复后另行补审/补做，本轮不阻塞）",
    packageDir: sp.dir, packageHash: sp.packageHash,
    workItems: finalInput.workItems, acs: finalInput.acs, requirements: finalInput.requirements, claims: finalInput.claims,
    summaryMarkdown: summaryMd, attemptsUsed: attemptsLog.length,
    triageUpstream: { provider: "opencode", model: "opencode/glm-5.3-flash", threadIds: triage.threadIds, businessSummary: triage.result?.businessSummary },
    listenerSignalId, botThreadId,
  };
  writeFileSync(join(SUB_OUT, "design-meta.json"), JSON.stringify(meta, null, 2), "utf8");
  // 同步到 B_OUT/b-meta.json 作为本轮正式 H1 元数据入口（并在备注注明来源，防混淆）
  writeFileSync(join(B_OUT, "b-meta-formal.json"), JSON.stringify(meta, null, 2), "utf8");

  console.log(JSON.stringify({
    outcome: "KIMI_SUBSTITUTE_SPEC_OK",
    attemptsUsed: attemptsLog.length,
    packageHash: sp.packageHash,
    packageDir: sp.dir,
    workItems: meta.workItems,
    acs: meta.acs.map((a) => ({ id: a.id, given: a.given, when: a.when, then: a.then, command: a.command })),
    summaryPreview: summaryMd.slice(0, 1200),
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
