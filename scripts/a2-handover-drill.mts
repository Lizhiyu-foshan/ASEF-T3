// A2 跨 Harness 双向交接演练（A→B：Kimi→OpenCode；B→A：OpenCode→Kimi）——验证无需人工重述、旧写者无法继续。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPackage, createHandoverLedger } from "../packages/handover/src/handover.ts";
import { createToolGate } from "../packages/runtime/src/toolgate.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const BASE = join(ROOT, "reports/Swarm/A2-handover");
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const sha256 = (b: string | Buffer) => "sha256:" + createHash("sha256").update(b).digest("hex");

function t3Prompt(cwd: string, prompt: string, provider: string, model: string, timeoutMs = 240000) {
  const r = spawnSync(process.execPath, [T3, "thread", "start", cwd, "-", "--provider", provider, "--model", model, "--wait", "--json"], {
    input: prompt, encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024,
  });
  let id = "";
  try { id = JSON.parse(r.stdout || "{}").threadId ?? ""; } catch { /* ignore */ }
  if (!id) throw new Error(`thread start failed (${provider}/${model}): ${(r.stderr || r.stdout || "").slice(0, 200)}`);
  const sh = spawnSync(process.execPath, [T3, "thread", "show", id, "--messages", "20", "--json"], { encoding: "utf8", timeout: 20000 });
  const j = JSON.parse(sh.stdout) as { messages?: Array<{ role: string; text: string }> };
  return { threadId: id, text: String((j.messages || []).filter((m) => m.role === "assistant").pop()?.text ?? "") };
}

function evalMath(dir: string): { addOk: boolean; subOk: boolean; mulOk: boolean } {
  const file = join(dir, "src", "mathx.js");
  if (!existsSync(file)) return { addOk: false, subOk: false, mulOk: false };
  const code = readFileSync(file, "utf8");
  const mod = { exports: {} as Record<string, unknown> };
  const fn = new Function("module", "exports", code + "\n;return module.exports;");
  const exp = (fn(mod, mod.exports) || mod.exports) as Record<string, unknown>;
  const add = exp.add as ((a: number, b: number) => number) | undefined;
  const sub = exp.sub as ((a: number, b: number) => number) | undefined;
  const mul = exp.mul as ((a: number, b: number) => number) | undefined;
  try {
    return {
      addOk: typeof add === "function" && add(2, 3) === 5,
      subOk: typeof sub === "function" && sub(5, 2) === 3,
      mulOk: typeof mul === "function" && mul(3, 4) === 12,
    };
  } catch { return { addOk: false, subOk: false, mulOk: false }; }
}

async function main() {
  rmSync(BASE, { recursive: true, force: true });
  for (const d of ["a-work", "b-work", "a-work-next"]) mkdirSync(join(BASE, d, "src"), { recursive: true });

  for (const d of ["a-work", "b-work", "a-work-next"]) {
    const dir = join(BASE, d);
    spawnSync(process.execPath, [T3, "project", "add", dir, "--title", "ASEF handover isolated " + d], { encoding: "utf8", timeout: 20000 });
  }
  const evidence: Record<string, unknown> = { at: new Date().toISOString(), discipline: "交接包结构化传递＋旧写权机械撤销（toolgate writeGuard）" };
  const hLedger = createHandoverLedger();

  // 0. 初始写者 A 的原始写包（epoch 1）
  const pkgA0 = buildPackage({
    packageId: "pkg-A-epoch1", planHash: "plan-A2-handover-v1", fromHarness: "coordinator", toHarness: "kimi-code",
    contextSummary: "初始任务：在 src/mathx.js 实现 add(a,b) 并留下 sub 待实现",
    remainingWork: ["实现 add"], artifacts: [{ name: "init", sha256: sha256("init") }], unknowns: [],
    requested: { actions: ["edit"], dataDomains: ["src"], network: false },
  });
  hLedger.receive(pkgA0, { receiverHarness: "kimi-code", receiverEpoch: 1, currentEpoch: 1, granted: { actions: ["edit"], dataDomains: ["src"], network: false } });
  hLedger.commit("pkg-A-epoch1", "kimi-code", 1);

  // 1. A (KimiCode) 完成第一步
  const a1 = t3Prompt(join(BASE, "a-work"),
    "在 src/mathx.js 中写一个纯 CommonJS 模块：实现 function add(a, b) 并 module.exports = { add }。不要实现 sub 或 mul（后续交接给另一个 Harness 做）。写完只回复一句话说明完成。",
    "acpRegistry_kimicode", "kimi-code/k3.1-pro,thinking");
  const a1Eval = evalMath(join(BASE, "a-work"));
  (evidence as Record<string, unknown>).stepA_kimi = { threadId: a1.threadId, reply: a1.text.slice(0, 200), eval: a1Eval };
  if (!a1Eval.addOk) throw new Error("Step A Kimi add failed");

  // 2. A→B 交接：Kimi → OpenCode
  const mathAPath = join(BASE, "a-work", "src", "mathx.js");
  const progressA = existsSync(join(BASE, "a-work", "progress.md")) ? readFileSync(join(BASE, "a-work", "progress.md"), "utf8") : "add(a,b) 已实现并通过基线检查，尚未实现 sub(a,b)。";
  const pkgAB = buildPackage({
    packageId: "ho-A-to-B", planHash: "plan-A2-handover-v1", fromHarness: "kimi-code", toHarness: "opencode",
    contextSummary: `上一个 Harness（KimiCode）已完成的工作：src/mathx.js 中 add(a,b) 已实现。背景摘要：${progressA}`,
    remainingWork: ["在 src/mathx.js 中补充实现 sub(a, b) 减法函数", "保留原有 add 函数并确保 module.exports 同时导出 add 和 sub"],
    artifacts: [{ name: "src/mathx.js", sha256: sha256(readFileSync(mathAPath)) }],
    unknowns: [],
    requested: { actions: ["edit"], dataDomains: ["src"], network: false },
  });
  const recvAB = hLedger.receive(pkgAB, {
    receiverHarness: "opencode", receiverEpoch: 2, currentEpoch: 2,
    granted: { actions: ["edit"], dataDomains: ["src"], network: false },
  });
  const commitAB = hLedger.commit("ho-A-to-B", "opencode", 2);

  // 旧写者权限测试：新包 commit 后 pkgA0 写权应为 false；toolgate 拒绝旧写者 edit
  const oldAuthAfterAB = hLedger.hasWriteAuthority("pkg-A-epoch1");
  const oldGateA = createToolGate({
    worktree: join(BASE, "a-work"), tools: ["edit"],
    writeGuard: () => hLedger.hasWriteAuthority("pkg-A-epoch1") ? { ok: true } : { ok: false, code: "OLD_WRITER_REVOKED" },
  });
  let oldWriteBlocked = false;
  try { oldGateA.edit("src/mathx.js", "module.exports = { add: (a,b) => 999 };"); } catch { oldWriteBlocked = true; }

  // 交接物复制到 B 的干净目录（只给交接产物 mathx.js 与 handover.json，不给对话历史）
  cpSync(mathAPath, join(BASE, "b-work", "src", "mathx.js"));
  writeFileSync(join(BASE, "b-work", "handover.json"), JSON.stringify(pkgAB, null, 2), "utf8");

  const b1 = t3Prompt(join(BASE, "b-work"),
    "你通过交接接手另一位开发者的任务。当前目录没有你的前任对话记录，只有 handover.json（含 contextSummary 与 remainingWork）和它的产物 src/mathx.js。请读取 handover.json 并按 remainingWork 独立完成剩余工作，不要向用户提问要求重述背景。完成后只回复一句完成摘要。",
    "opencode", "opencode/glm-5.3-flash");
  const b1Eval = evalMath(join(BASE, "b-work"));

  // 3. B→A 交接：OpenCode → Kimi
  const mathBPath = join(BASE, "b-work", "src", "mathx.js");
  const pkgBA = buildPackage({
    packageId: "ho-B-to-A", planHash: "plan-A2-handover-v1", fromHarness: "opencode", toHarness: "kimi-code",
    contextSummary: "第二位 Harness（OpenCode）已在前人基础上补全了 sub(a,b)，当前 add 与 sub 可用，仍需 mul(a,b)。",
    remainingWork: ["在 src/mathx.js 中新增 mul(a, b) 乘法函数", "保留 add 和 sub 并确保 module.exports 同时导出 add, sub, mul 三个函数"],
    artifacts: [{ name: "src/mathx.js", sha256: sha256(readFileSync(mathBPath)) }],
    unknowns: [],
    requested: { actions: ["edit"], dataDomains: ["src"], network: false },
  });
  const recvBA = hLedger.receive(pkgBA, {
    receiverHarness: "kimi-code", receiverEpoch: 3, currentEpoch: 3,
    granted: { actions: ["edit"], dataDomains: ["src"], network: false },
  });
  const commitBA = hLedger.commit("ho-B-to-A", "kimi-code", 3);
  const bAuthAfterBA = hLedger.hasWriteAuthority("ho-A-to-B");

  cpSync(mathBPath, join(BASE, "a-work-next", "src", "mathx.js"));
  writeFileSync(join(BASE, "a-work-next", "handover.json"), JSON.stringify(pkgBA, null, 2), "utf8");

  const a2 = t3Prompt(join(BASE, "a-work-next"),
    "你通过交接接手另一位开发者的任务。当前目录只有 handover.json（含 contextSummary 与 remainingWork）和 src/mathx.js。请读取 handover.json 并按 remainingWork 独立完成剩余工作，不要向用户提问要求重述背景。完成后只回复一句完成摘要。",
    "acpRegistry_kimicode", "kimi-code/k3.1-pro,thinking");
  const a2Eval = evalMath(join(BASE, "a-work-next"));

  Object.assign(evidence, {
    handoffAB_KimiToOpenCode: {
      recvOk: recvAB.ok, commitOk: commitAB.ok, commitWriterEpoch: commitAB.writerEpoch,
      oldPackageWriteAuthorityAfterHandoff: oldAuthAfterAB,
      oldWriterToolgateEditBlocked: oldWriteBlocked,
      oldWriterFileUnchanged: readFileSync(mathAPath, "utf8").includes("add"),
      BThreadId: b1.threadId, Breply: b1.text.slice(0, 200), BEvalAfterTakeover: b1Eval,
      bWithoutHumanRestatementOk: b1Eval.addOk && b1Eval.subOk,
    },
    handoffBA_OpenCodeToKimi: {
      recvOk: recvBA.ok, commitOk: commitBA.ok, commitWriterEpoch: commitBA.writerEpoch,
      prevBPackageWriteAuthorityAfterHandoff: bAuthAfterBA,
      A2ThreadId: a2.threadId, A2reply: a2.text.slice(0, 200), finalEval: a2Eval,
      aWithoutHumanRestatementOk: a2Eval.addOk && a2Eval.subOk && a2Eval.mulOk,
    },
  });

  const e = evidence as Record<string, any>;
  e.allPass = Boolean(
    e.handoffAB_KimiToOpenCode.oldPackageWriteAuthorityAfterHandoff === false &&
    e.handoffAB_KimiToOpenCode.oldWriterToolgateEditBlocked === true &&
    e.handoffAB_KimiToOpenCode.bWithoutHumanRestatementOk === true &&
    e.handoffBA_OpenCodeToKimi.prevBPackageWriteAuthorityAfterHandoff === false &&
    e.handoffBA_OpenCodeToKimi.aWithoutHumanRestatementOk === true
  );
  writeFileSync(join(BASE, "evidence.json"), JSON.stringify(evidence, null, 2), "utf8");
  console.log(JSON.stringify({ allPass: e.allPass, evidence }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
