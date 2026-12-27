// 基于框架 createMultiChannelSigner 引擎的双通道签署会话 CLI（strictOptionParity=true；通道适配器：T3 workflow gate + Host control）。
// 子命令：
//   open --dir <stateDir> --id <decisionId> --kind <H1|H2|H3> --title <t> --body <b> --digest <sha256:...> --labels '<json>'
//   submit-oc --dir <stateDir> --label <OpenCode 选项 label 或 canonical> --quote <原话> [--t3-check-only]
//   poll --dir <stateDir>           # 读 T3 端新投票并在 DECIDED_CONVERGING 时触发 convergePending
//   status --dir <stateDir>
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createMultiChannelSigner, createFileStateStore, createT3WorkflowChannel, createHostControlChannel,
  buildHostQuestionFromRequest, resolveHostChoice,
  type HostControlSignPort,
} from "../packages/policy/src/signing/index";
import { createRealT3EnginePort } from "./lib/t3-sign-transport.mts";

const args = process.argv.slice(2);
const cmd = args[0] ?? "status";
const opt = (k: string): string | undefined => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const dir = resolve(opt("--dir") ?? "reports/Swarm/sign-session");
mkdirSync(dir, { recursive: true });
const stateFile = join(dir, "engine-state.json");
const viewFile = join(dir, "host-question-view.json");
const answersFile = join(dir, "host-answers.json");

function makeChannels(labelMap?: Record<string, string>) {
  const labels = labelMap ?? (existsSync(viewFile) ? JSON.parse(readFileSync(viewFile, "utf8")).labels as Record<string, string> : undefined);
  const hostPort: HostControlSignPort = {
    presentToHost: async (req) => {
      const q = buildHostQuestionFromRequest(req, labels ? { header: `${req.kind} 签署`, labels } : { header: `${req.kind} 签署` });
      writeFileSync(viewFile, JSON.stringify({ header: q.header, question: q.question, options: q.options, canonicalValues: q.canonicalValues, labels: labelMap ?? {} }, null, 2), "utf8");
      // 主控端按 q.options 渲染（本脚本返回 q.canonicalValues 作为真实渲染的规范选项值供 parity 核验）
      return { externalRef: `opencode-${req.decisionId}`, presentedOptions: q.canonicalValues };
    },
    pollHostAnswer: async () => null, // OpenCode 端通过 submit-oc 主动提交 vote
    convergeOnHost: async (externalRef, choice, note) => {
      writeFileSync(join(dir, "host-converged.json"), JSON.stringify({ externalRef, choice, note, at: new Date().toISOString() }, null, 2), "utf8");
      return { ok: true };
    },
    invalidateOnHost: async (_ref, reason) => {
      writeFileSync(join(dir, "host-invalidated.json"), JSON.stringify({ reason, at: new Date().toISOString() }, null, 2), "utf8");
    },
  };
  return [
    createT3WorkflowChannel("t3-gate", "bot-ingress", createRealT3EnginePort()),
    createHostControlChannel("opencode-host", "opencode", hostPort),
  ];
}

function makeCoord() {
  return createMultiChannelSigner({
    store: createFileStateStore(stateFile),
    authorizer: { canSign: (actor) => actor === "user:operator", canArbitrate: (actor) => actor === "user:operator" },
    strictOptionParity: true, // 严格选项一致性：任何一端少选项/多选项/不回报都作废并 hold
    syncWindowMs: 15_000,
  });
}

async function main() {
  const coord = makeCoord();
  const channels = makeChannels(opt("--labels") ? JSON.parse(opt("--labels")!) : undefined);

  if (cmd === "open") {
    // DEV-032：决策项统一为 approve / reject（小写 canonical，T3 与主控两端严格一致）
    const s = await coord.open({
      decisionId: opt("--id")!, kind: opt("--kind")!, title: opt("--title")!, body: opt("--body")!,
      options: ["approve", "reject"], bindingDigest: opt("--digest")!,
      timeoutMs: 72 * 60 * 60 * 1000, // 2026-12-27：跨天工作节奏下调为 72 小时硬有效期（绑定精确摘要，过期仍拒签；变更即作废旧卡）
    }, channels);
    const parity = coord.assertOptionParity();
    const view = JSON.parse(readFileSync(viewFile, "utf8"));
    console.log(JSON.stringify({
      status: s.status, executionHold: s.executionHold, parity,
      t3RunId: s.channelRefs.find((r) => r.channelId === "t3-gate")?.externalRef ?? null,
      channelsPresented: s.channelRefs.map((r) => ({ channelId: r.channelId, presentedOptions: r.presentedOptions, ref: r.externalRef })),
      questionView: { question: view.question, options: view.options, canonicalValues: view.canonicalValues },
      failedEvents: s.events.filter((e) => e.type === "OPTION_PARITY_VIOLATION"),
    }, null, 2));
    return;
  }

  if (cmd === "submit-oc") {
    await coord.pollOnce(channels); // 先看用户是否已在 T3 端点过
    let st = coord.get()!;
    const view = JSON.parse(readFileSync(viewFile, "utf8"));
    const choice = resolveHostChoice({ header: view.header, question: view.question, options: view.options, canonicalValues: view.canonicalValues }, opt("--label")!);

    if (st.status !== "DECIDED_SYNCED" && st.status !== "CONFLICT_REVIEW") {
      coord.submitVote({
        channelId: "opencode-host", choice, actorRef: "user:operator",
        answeredAtUtc: new Date().toISOString(), rawReceiptRef: `oc-answer-${Date.now()}`,
        quote: opt("--quote") ?? opt("--label")!,
      });
      st = (await coord.convergePending(channels)) ?? coord.get()!;
    }
    const s2 = await coord.pollOnce(channels);
    // DEV-032：reject 后需要提示输入修改项；由外层卡片收集，无输入则调 suspend 落挂起状态
    const isReject = s2?.finalChoice === "reject";
    const outObj = {
      status: s2?.status, executionHold: s2?.executionHold, finalChoice: s2?.finalChoice,
      approvedToProceed: s2?.finalChoice === "approve" && s2?.status === "DECIDED_SYNCED" && s2?.executionHold === false,
      requiresRevisionNotes: isReject, // true 时外层必须提示用户输入修改项
      nextAction: isReject ? "PROMPT_REVISION_NOTES_OR_SUSPEND" : (s2?.status === "CONFLICT_REVIEW" ? "CONFLICT_ARBITRATION" : "PROCEED_PER_CHOICE"),
      votes: s2?.votes.map((v) => ({ channelId: v.channelId, choice: v.choice, classification: v.classification, quote: v.quote })),
      conflicts: s2?.conflicts.length, parity: coord.assertOptionParity(), t3RunId: s2?.channelRefs.find((r) => r.channelId === "t3-gate")?.externalRef,
    };
    writeFileSync(join(dir, "last-submit-result.json"), JSON.stringify(outObj, null, 2), "utf8");
    console.log(JSON.stringify(outObj, null, 2));
    return;
  }

  if (cmd === "suspend") {
    // 用户 reject 后未提供修改项 → 显式暂时挂起，不推进任何后续开发/门
    const s = coord.get();
    const rec = {
      status: "SUSPENDED_AWAITING_REVISION_NOTES",
      decisionId: s?.decisionId, kind: s?.kind, finalChoice: s?.finalChoice,
      suspendedAtUtc: new Date().toISOString(),
      executionAllowed: false,
      resumeCondition: "用户提供具体修改项后交设计 Agent 修订 Spec-Package 并重新发起 approve/reject 决策",
    };
    writeFileSync(join(dir, "suspension-record.json"), JSON.stringify(rec, null, 2), "utf8");
    console.log(JSON.stringify(rec, null, 2));
    return;
  }

  if (cmd === "revision-notes") {
    const notes = opt("--text") ?? "";
    if (!notes.trim()) { throw new Error("revision-notes requires non-blank --text; use suspend when no notes"); }
    const rec = { status: "REVISION_NOTES_RECEIVED", decisionId: coord.get()?.decisionId, notes, recordedAtUtc: new Date().toISOString(), nextAction: "DESIGN_AGENT_REVISE_SPEC_AND_REOPEN_H1" };
    writeFileSync(join(dir, "revision-notes.json"), JSON.stringify(rec, null, 2), "utf8");
    console.log(JSON.stringify(rec, null, 2));
    return;
  }

  if (cmd === "poll") {
    const s = await coord.pollOnce(channels);
    if (s?.status === "DECIDED_CONVERGING") await coord.convergePending(channels);
    const fin = coord.get();
    console.log(JSON.stringify({ status: fin?.status, executionHold: fin?.executionHold, finalChoice: fin?.finalChoice }, null, 2));
    return;
  }

  const s = coord.get();
  if (existsSync(join(dir, "suspension-record.json"))) {
    console.log(JSON.stringify({ status: "SUSPENDED_AWAITING_REVISION_NOTES", executionHold: true, executionAllowed: false, finalChoice: s?.finalChoice ?? null }, null, 2));
    return;
  }
  console.log(JSON.stringify(s ? { status: s.status, executionHold: s.executionHold, finalChoice: s.finalChoice, parity: coord.assertOptionParity(), t3RunId: s.channelRefs.find((r) => r.channelId === "t3-gate")?.externalRef } : { status: "NONE" }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
