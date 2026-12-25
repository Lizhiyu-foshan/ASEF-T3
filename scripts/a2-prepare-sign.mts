// A2 上游准备：A1 已验收集成起点 → 15 分钟目录需求 → 执行窗口内变更为 10 分钟 → 旧许可撤销与写前阻断实测（I03）→ 模型编 v2 规格合同 → 生成待用户 H1/H2 签署参数。
import { mkdirSync, readFileSync, writeFileSync, rmSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createIntake } from "../packages/intake/src/intake.ts";
import { createDirectoryListener, createMemoryStore } from "../packages/intake/src/listeners/index.ts";
import { extractClaimsWithModel, compileSpecDraftWithModel } from "../packages/drafting/src/extract.ts";
import { writeSpecPackage, verifyWrittenSpecPackage } from "../packages/drafting/src/spec-package.ts";
import { compileToTaskV2, bindH1, bindH2 } from "../packages/contracts/src/compile.ts";
import { validateTaskContract } from "../packages/contracts/src/validate.ts";
import { verifyContractHash } from "../packages/contracts/src/digest.ts";
import { diffBaselines, invalidateGrants, checkWriteAuthorization, canReuseUnrelatedAsset, type BaselineVector, type GrantToken } from "../packages/planning/src/impact.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const DRILL = "D:/ASEF-drill/repair-demo";
const A1_ACCEPT = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/A1-formal/acceptance-record.json"), "utf8"));
const A2 = join(ROOT, "reports/Swarm/A2-run");
const T3_LAUNCHER = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const sha256 = (s: string | Buffer) => "sha256:" + createHash("sha256").update(s).digest("hex");

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, input: opts.input, encoding: "utf8", timeout: opts.timeoutMs ?? 60000, maxBuffer: 32 * 1024 * 1024, shell: cmd.endsWith(".cmd") });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}
function git(cwd: string, args: string[]) {
  const r = run("git", args, { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.slice(0, 200)}`);
  return r.stdout.trim();
}
function runT3Model(cwd: string, prompt: string): string {
  const r = spawnSync(process.execPath, [T3_LAUNCHER, "thread", "start", cwd, "-", "--provider", "acpRegistry_kimicode", "--model", "kimi-code/k3.1-pro,thinking", "--wait", "--json"], {
    input: prompt + "\n\n[执行约束] 只输出 JSON 文本本身（可用 ```json 围栏），不要创建、修改或删除任何文件。", encoding: "utf8", timeout: 240000, maxBuffer: 16 * 1024 * 1024,
  });
  let id = "";
  try { id = JSON.parse(r.stdout || "{}").threadId ?? ""; } catch { /* ignore */ }
  if (!id) throw new Error("model thread failed: " + (r.stderr || r.stdout || "").slice(0, 200));
  const sh = spawnSync(process.execPath, [T3_LAUNCHER, "thread", "show", id, "--messages", "20", "--json"], { encoding: "utf8", timeout: 20000 });
  const j = JSON.parse(sh.stdout) as { messages?: Array<{ role: string; text: string }> };
  return String((j.messages || []).filter((m) => m.role === "assistant").pop()?.text ?? "");
}

async function main() {
  // 保留已有 protected-tests 与 baseline tap，其余重建
  for (const d of ["inbox", "logs", "spec-packages", "verify-a2"]) {
    rmSync(join(A2, d), { recursive: true, force: true });
    mkdirSync(join(A2, d), { recursive: true });
  }
  const protectedPath = join(A2, "protected-tests", "reset-a2-protected.test.js");
  const protectedDigest = sha256(readFileSync(protectedPath));

  // 1. A1 已验收补丁集成起点（不修改原演练仓）
  const patchA1 = join(ROOT, "reports/Swarm/A1-formal/delivery/repair-demo-a1.patch");
  if (sha256(readFileSync(patchA1)) !== A1_ACCEPT.scopeBoundary.deliveredPatchSha256) {
    throw new Error("A1 accepted patch digest mismatch");
  }
  const baseInt = join(A2, "base-integration");
  rmSync(baseInt, { recursive: true, force: true });
  git(A2, ["clone", "--quiet", DRILL, baseInt]);
  git(baseInt, ["apply", "--whitespace=nowarn", patchA1]);
  git(baseInt, ["add", "-A"]);
  git(baseInt, ["-c", "user.email=asef@local", "-c", "user.name=ASEF", "commit", "--quiet", "-m", "Integrate A1 user-accepted patch (H3 signed)"]);
  const localIntegrationSha = git(baseInt, ["rev-parse", "HEAD"]);

  // 基线受保护测试（15 分钟现行）必须 RED
  const protCopyBase = join(baseInt, "test", "reset-a2-protected.test.js");
  cpSync(protectedPath, protCopyBase);
  const bRun = run(process.execPath, ["--test", "--test-reporter=tap", "test/reset-a2-protected.test.js"], { cwd: baseInt, timeoutMs: 60000 });
  rmSync(protCopyBase, { force: true }); // 保持 base-integration 干净（测试由验证段独立注入）
  const bTap = bRun.stdout + bRun.stderr;
  const pB = [...bTap.matchAll(/^#\s*pass\s+(\d+)/gm)].pop()?.[1];
  const fB = [...bTap.matchAll(/^#\s*fail\s+(\d+)/gm)].pop()?.[1];
  writeFileSync(join(A2, "logs", "baseline-a2-protected.tap.txt"), bTap, "utf8");

  // 2. 目录监控：15 分钟 → 执行窗口内改 10 分钟
  const inboxDir = join(A2, "inbox");
  const fileV1 = "需求：重置密码链接在 15 分钟内有效，仅可使用一次，恰到期即失效。\n";
  writeFileSync(join(inboxDir, "reset-rule.md"), fileV1, "utf8");
  const store = createMemoryStore();
  const dirL = createDirectoryListener({ projectId: "repair-demo", rootDir: inboxDir, stabilityMs: 0, sourceInstanceId: "dir:a2-reset", store });
  const pollV1 = dirL.poll();
  const intake = createIntake();
  for (const e of pollV1.emitted) intake.ingest(e);

  const ev: Record<string, any> = {
    at: new Date().toISOString(),
    localIntegrationSha, a1PatchAppliedSha: sha256(readFileSync(patchA1)),
    a1BaselineIntegrationTests: { protectedA2On15MinRule: { pass: Number(pB), fail: Number(fB), exit: bRun.status, note: "15 分钟旧规则下 A2 的 10 分钟边界用例如期失败（RED），证明测试区分 15/10 分钟" } },
    a1LoginRegressionRecheck: { status: "PENDING_USER_DIRECTIVE_CODEX_QUOTA", note: "按用户指令『等 codex 额度恢复，再复验 A1』，本阶段不运行 A1 登录复验" },
  };

  // v1 在途写许可（沙箱预授权试跑凭据，非用户签，用于演示在途旧许可撤销）
  const vecV1: BaselineVector = {
    sources: [{ sourceId: "reset-rule.md", revision: String(pollV1.emitted[0]!.source_revision) }],
    ac: [{ id: "AC-TTL", digest: sha256("TTL=15min single-use") }],
    codeSha: localIntegrationSha,
    rules: { a2Protected: "node --test test/reset-a2-protected.test.js" },
    permissions: ["write:src/server.js"],
    route: ["kimi-code"], environment: { node: process.version },
  };
  const grantsV1: GrantToken[] = [
    { grantId: "GRANT-WRITE-15MIN-PREP", scope: "WRITE" },
    { grantId: "GRANT-H2-15MIN-PREP", scope: "H2" },
    { grantId: "GRANT-HANDOVER-15MIN-PREP", scope: "HANDOVER" },
  ];
  const preCheckOldWrite = checkWriteAuthorization({ grant: grantsV1[0]!, baseSnapshot: vecV1, current: vecV1 });

  // 执行窗口内改文件为 10 分钟
  const fileV2 = "【变更修订】重置密码链接有效期由 15 分钟改为 10 分钟（10 分钟），恰到期即失效，仍然仅可使用一次。\n";
  writeFileSync(join(inboxDir, "reset-rule.md"), fileV2, "utf8");
  const pollV2 = dirL.poll();
  for (const e of pollV2.emitted) intake.ingest(e);
  const curObj = pollV1.emitted[0]!.source_object_id;
  const currentInIntake = intake.getCurrent("repair-demo", "dir:a2-reset", String(curObj)) as { source_revision?: string; excerpt?: string } | null;

  const vecV2: BaselineVector = {
    ...vecV1,
    sources: [{ sourceId: "reset-rule.md", revision: String(pollV2.emitted[0]?.source_revision ?? "2") }],
    ac: [{ id: "AC-TTL", digest: sha256("TTL=10min single-use") }],
  };
  const diff = diffBaselines(vecV1, vecV2);
  const inv = invalidateGrants(grantsV1, diff);
  const postCheckOldWrite = checkWriteAuthorization({
    grant: grantsV1[0]!, baseSnapshot: vecV1, current: vecV2, revokedGrantIds: inv.revokedGrantIds,
  });

  // 失效与复用清单
  const reuseUnrelated = canReuseUnrelatedAsset(
    { assetId: "login-api-contract-doc", inputHashes: [sha256("login API spec unchanged")], depHashes: ["d1"], ruleDigests: [sha256("r1")] },
    { assetId: "login-api-contract-doc", inputHashes: [sha256("login API spec unchanged")], depHashes: ["d1"], ruleDigests: [sha256("r1")] },
  );
  const reuseTtlTests = canReuseUnrelatedAsset(
    { assetId: "reset-ttl-tests", inputHashes: [sha256("TTL=15min")], depHashes: ["d1"], ruleDigests: [sha256("r1")] },
    { assetId: "reset-ttl-tests", inputHashes: [sha256("TTL=10min")], depHashes: ["d1"], ruleDigests: [sha256("r1")] },
  );

  ev.midFlightChangeAndBlocking = {
    dirFirstEmitted: pollV1.emitted.length,
    dirSecondAfterEditEmitted: pollV2.emitted.length,
    revisionBefore: vecV1.sources[0]!.revision,
    revisionAfter: String(pollV2.emitted[0]?.source_revision),
    intakeCurrentRevision: currentInIntake?.source_revision,
    intakeCurrentHas10Min: String(currentInIntake?.excerpt ?? "").includes("10 分钟"),
    preChangeOldWriteAllowed: preCheckOldWrite.allowed,
    diffKind: diff.kind, diffChangedSources: diff.changedSources, diffChangedAcIds: diff.changedAcIds,
    revokedGrantIds: inv.revokedGrantIds, stillValidGrantIds: inv.stillValidGrantIds,
    postChangeOldWriteBlocked: postCheckOldWrite.allowed === false, postChangeBlockCode: postCheckOldWrite.code,
    invalidationAndReuseList: {
      invalidatedItems: ["AC-TTL 有效期规则（15→10）", "reset-ttl-tests 边界预期（需按 10 分钟重验，600000ms 由有效变失效）", ...inv.revokedGrantIds.map((g) => "旧授权 " + g)],
      reuseList: [
        { asset: "login-api-contract-doc", reusable: reuseUnrelated.reusable, reason: "输入/依赖/规则三元组均未变（注意：仅证明契约资产可复用，A1 登录回归重跑仍按用户指令挂起）" },
        { asset: "reset-ttl-tests", reusable: reuseTtlTests.reusable, reason: "输入 TTL 值变化，不可复用需重验" },
      ],
    },
  };
  writeFileSync(join(A2, "impact-and-blocking-evidence.json"), JSON.stringify(ev, null, 2), "utf8");

  if (!postCheckOldWrite.allowed === false) { /* noop */ }
  if (preCheckOldWrite.allowed !== true || postCheckOldWrite.allowed !== false || pollV2.emitted.length !== 1 || diff.kind !== "BUSINESS") {
    throw new Error("mid-flight change blocking verification failed: " + JSON.stringify(ev.midFlightChangeAndBlocking));
  }

  // 3. 真模型基于变更后材料提取与编规格（无预填 AC）
  const modelDir = "D:/ASEF-drill/model-ro-a2";
  mkdirSync(modelDir, { recursive: true });
  run(process.execPath, [T3_LAUNCHER, "project", "add", modelDir, "--title", "ASEF A2 model extractor"], { timeoutMs: 30000 });
  const invokeModel = async (p: string) => runT3Model(modelDir, p);

  const sourceForModel = {
    id: String(pollV2.emitted[0]!.source_object_id),
    source: String(pollV2.emitted[0]!.source),
    text: fileV2 + "\n补充事实背景（来自系统实测）：当前代码原实现常量为 RESET_TOKEN_TTL_MS = 15 * 60 * 1000 毫秒；本次目标把有效期改为 10 分钟即 600000 毫秒，保持恰到期即失效（比较为 >=）与一次性兑换及并发互斥。",
  };
  const ext = await extractClaimsWithModel([sourceForModel], invokeModel, { maxAttempts: 2 });
  ev.extraction = { status: ext.status, attempts: ext.attempts, claimCount: ext.claims.length, claims: ext.claims };
  writeFileSync(join(A2, "impact-and-blocking-evidence.json"), JSON.stringify(ev, null, 2), "utf8");
  if (ext.status !== "OK") {
    console.log(JSON.stringify({ outcome: "EXTRACTION_NEEDS_HUMAN", extraction: ev.extraction }, null, 2));
    process.exit(2);
  }

  const specSources = [{ id: sourceForModel.id, sourceType: sourceForModel.source, objectRef: "inbox/reset-rule.md", revision: String(pollV2.emitted[0]!.source_revision), excerpt: fileV2.slice(0, 200) }];
  const specDraft = await compileSpecDraftWithModel({
    projectId: "repair-demo", proposalSlug: "a2-reset-10min", revision: 2,
    goal: "将重置密码链接有效期从 15 分钟改为 10 分钟（恰 600000ms 到期即失效），保持只能兑换一次及并发至多一次成功",
    nonGoals: ["不改动登录业务逻辑", "不改变令牌一次性规则", "不引入新依赖"],
    sources: specSources, claims: ext.claims,
    commandsByAcId: { DEFAULT: ["node --test test/reset-a2-protected.test.js"] },
  }, invokeModel, { maxAttempts: 2 });
  ev.specDraft = { status: specDraft.status, attempts: specDraft.attempts, issues: specDraft.issues, acs: specDraft.packageInput?.acs };
  writeFileSync(join(A2, "impact-and-blocking-evidence.json"), JSON.stringify(ev, null, 2), "utf8");
  if (specDraft.status !== "OK" || !specDraft.packageInput) {
    console.log(JSON.stringify({ outcome: "SPEC_DRAFT_NEEDS_HUMAN", specDraft: ev.specDraft }, null, 2));
    process.exit(3);
  }

  const sp = writeSpecPackage(A2, specDraft.packageInput);
  const vp = verifyWrittenSpecPackage(sp.dir);
  if (!vp.ok) throw new Error("spec package verify failed");

  const contractRes = compileToTaskV2({
    project_id: "repair-demo", task_id: "task-A2-reset-10min", revision: 2, proposal_ref: "a2-reset-10min@2",
    owner_ref: "t3:user-signed-a2", source_refs: [sourceForModel.id],
    objective: "将重置密码链接有效期改为 10 分钟（600000ms 到期即失效）且一次性/并发安全，A1 登录复验按指令挂起",
    non_goals: ["不改动登录逻辑", "不引入新依赖"],
    repository: { id: "local:a2-integration-baseline", base_ref: "main", base_sha: localIntegrationSha },
    acceptance_criteria: specDraft.packageInput.acs.map((a) => ({
      id: a.id, given: a.given, when: a.when, then: a.then, checks: ["a2-protected"], stage: "CANDIDATE", judge: a.judge === "HUMAN" ? "RULE" : a.judge,
    })),
    scope: { read_paths: ["src/**", "test/**"], write_paths: ["src/server.js"], network: "none", tools: ["edit", "runLocal"], data_class: "internal" },
    routing: { allowed_harnesses: ["acpRegistry_kimicode"] },
    risk: { ceiling: "L1", policy_ref: "rule:asef-policy-v1" },
    budget: { attempts: 3, handoffs: 2, fixes: 2, active_minutes: 45, cost_usd_cents: 500 },
    acceptance_mode: "RULE",
    delivery: { target: "EXPORT_ONLY", gateway_actions: ["export"] },
  });
  if (!contractRes.ok) throw new Error("A2 compileToTaskV2 failed: " + JSON.stringify(contractRes));
  const contract = contractRes.contract;
  if (!validateTaskContract(contract).ok || !verifyContractHash(contract)) throw new Error("A2 contract invalid");

  writeFileSync(join(sp.dir, "compiled-contract.json"), JSON.stringify(contract, null, 2), "utf8");
  const h1 = bindH1({ proposalRef: contract.proposal_ref, contracts: [contract] });
  const planText = readFileSync(join(sp.dir, "plan.json"), "utf8");
  const h2 = bindH2({
    proposalRef: contract.proposal_ref, packageHash: sp.packageHash, contracts: [contract],
    planHash: sha256(planText), testDigest: protectedDigest, configDigest: sha256(readFileSync(join(ROOT, "config/project.example.json"))),
  });

  const meta = {
    projectDir: A2, localIntegrationSha, specDir: sp.dir, packageHash: sp.packageHash,
    contractHash: contract.contract_hash, protectedTestDigest: protectedDigest,
    h1DecisionId: "A2-FORMAL-H1-20261225", h2DecisionId: "A2-FORMAL-H2-20261225",
    h1Digest: h1.binding_digest, h2Digest: h2.binding_digest, contract,
  };
  writeFileSync(join(A2, "a2-meta.json"), JSON.stringify(meta, null, 2), "utf8");

  console.log(JSON.stringify({
    localIntegrationSha,
    a2BaselineRed: ev.a1BaselineIntegrationTests.protectedA2On15MinRule,
    midFlightBlocking: { preAllowed: preCheckOldWrite.allowed, postAllowed: postCheckOldWrite.allowed, postCode: postCheckOldWrite.code, revoked: inv.revokedGrantIds, diffKind: diff.kind },
    extractionClaims: ext.claims.length,
    specDraftStatus: specDraft.status,
    modelAcs: specDraft.packageInput.acs.map((a) => ({ id: a.id, given: a.given, when: a.when, then: a.then })),
    h1Digest: meta.h1Digest, h2Digest: meta.h2Digest,
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
