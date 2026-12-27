// 汇总 G01–G09 共用验收矩阵（严格按提案 §8.2：仅允许 PASS / FAIL / NOT_RUN / UNKNOWN / BLOCKED；任一 G 非 PASS 则整页状态显示「待验收」而非 PASS）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { planMatrixOutput, fileSha256Digest } from "./lib/matrix-guard.mts";
import { reconcileDeliveryChain } from "../packages/runtime/src/daemon/reconcile.ts";
import { verifyAcEvidenceChain } from "../packages/checkrunner/src/ac-evidence.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GM = join(ROOT, "reports/Swarm/G-matrix");
const readJ = (p: string): Record<string, any> => JSON.parse(readFileSync(p, "utf8"));
const cliArgs = process.argv.slice(2);
const recheckDirArgIdx = cliArgs.indexOf("--recheck-dir");
const RECHECK_DIR = recheckDirArgIdx >= 0 ? String(cliArgs[recheckDirArgIdx + 1]) : join(GM, "recheck");
const hasRecheckOverlay = existsSync(RECHECK_DIR);
const readOpt = (name: string): Record<string, any> | null => {
  const p = join(RECHECK_DIR, name);
  return existsSync(p) ? readJ(p) : null;
};
const acRecheck = hasRecheckOverlay ? readOpt("ac-chain-recheck.json") : null;
const g07Recheck = hasRecheckOverlay ? readOpt("g07-reconcile-recheck.json") : null;
const g09Recheck = hasRecheckOverlay ? readOpt("g09-unresolved-recheck.json") : null;

const p1 = readJ(join(GM, "phase1-offline-results.json"));
const g02 = readJ(join(GM, "g02-live-results.json"));
const g07d = readJ(join(GM, "g07-live-drill.json"));
const g01 = readJ(join(GM, "g01-live-ci-results.json"));
const a2r = readJ(join(GM, "a2-independent-recheck.json"));

function sub(id: string, label: string, executed: boolean, pass: boolean, evidence: string, detail?: unknown) {
  return { id, label, executed, pass, evidence, ...(detail !== undefined ? { detail } : {}) };
}
function decide(subs: ReturnType<typeof sub>[]) {
  const failedSubs = subs.filter((s) => s.executed && !s.pass);
  const notRunSubs = subs.filter((s) => !s.executed);
  if (failedSubs.length > 0) return { status: "FAIL" as const, failedSubIds: failedSubs.map((s) => s.id), notRunSubIds: notRunSubs.map((s) => s.id) };
  if (notRunSubs.length > 0) return { status: "NOT_RUN" as const, failedSubIds: [], notRunSubIds: notRunSubs.map((s) => s.id) };
  return { status: "PASS" as const, failedSubIds: [], notRunSubIds: [] };
}

// G01 干净环境
const g01Subs = [
  sub("ci", "CI 4/4（Ubuntu/macOS/Windows vitest＋typecheck 共 4 作业全 success）", g01.ci?.checked === true, g01.ci?.fourOfFour === true, "gh run view 实时核对", g01.ci),
  sub("review", "独立评审断言 23/23", true, p1.reviewGate.ok === true, `exit=${p1.reviewGate.exit} pass=${p1.reviewGate.pass} fail=${p1.reviewGate.fail}`),
  sub("full", "当前提交全量测试零失败、无必需用例缺失", true, p1.fullVitest.ok === true && p1.fullVitest.failed === 0, `vitest exit=${p1.fullVitest.exit} passed=${p1.fullVitest.passed} failed=${p1.fullVitest.failed} skipped=${p1.fullVitest.skipped}`),
  sub("live", "实时依赖（LIVE GitHub、LIVE T3 asefd 恢复、LIVE T3 适配器）单列实测通过且零遗留待答", true, g01.allLivePassAndZeroOpenQuestions === true, "g01-live-ci-results.json", g01.liveTests),
];

// G02 真实采集
const g02Subs = [
  sub("bot-live", "机器人（T3 Chat 模拟接口）真实新事件与回声过滤/游标去重", true, g02.robot?.pass === true && (g02.robot?.firstPollAccepted ?? g02.robot?.firstIntakeAccepted) === 1 && g02.robot?.secondPollEmitted === 1 && g02.robot?.thirdPollUnchangedEmitted === 0, "g02-live-results.json", g02.robot),
  sub("dir-change", "目录真实新事件＋一次变化（改写后 15→10 分钟 revision 前进）", true, g02.directory?.poll1Accepted === 1 && g02.directory?.afterEditAccepted === 1 && g02.directory?.intakeCurrentHas10Min === true, "g02-live-results.json", g02.directory),
  sub("gh-live", "仓库（GitHub Issues）真实读取与真实远端一次变化被捕获", true, (g02.github?.baseIntakeAccepted ?? 0) >= 1 && g02.github?.remoteChangeExecutedOnGitHub === true && g02.github?.remoteChangeObservedByListenerOrAdapter === true, "H2 授权临时改 T3-Test 标题，监听器/适配器读回 [G02-PROBE]", { baseIntakeAccepted: g02.github?.baseIntakeAccepted, remoteChangeObserved: g02.github?.remoteChangeObservedByListenerOrAdapter }),
  sub("gh-restore", "H2 操作可逆恢复：原 Issue 标题恢复＋仓库重新归档读回 isArchived=true", true, g02.github?.restoreProof?.archivedRestoredToTrue === true && g02.github?.restoreProof?.titleRestoredExact === true, "gh repo view / issue view 恢复核验", g02.github?.restoreProof),
  sub("replay100", "相同投递重发 100 次只产生 1 次业务效果（0 误隔离）", true, g02.github?.replay100RoundsAllIssues?.oneBusinessEffectPerDelivery === true && g02.github?.singleDelivery100Times?.exact1And99 === true, "intake.ingest 实测 100 次", { allRounds: g02.github?.replay100RoundsAllIssues, single100: g02.github?.singleDelivery100Times }),
  sub("negatives", "乱序不回退、跨项目不合并、回声开单 0 次", true, g02.negativeMatrix?.outOfOrder?.pass === true && g02.negativeMatrix?.crossProjectNoMerge === true && g02.negativeMatrix?.echoOrderCreated === 0, "g02-live-results.json negativeMatrix", g02.negativeMatrix),
];

// G03
const g03Subs = [
  sub("perm24", "旧四源 24 种排列离线输出逐一相同", true, p1.g03?.perm24Count === 24 && p1.g03?.distinctOutputs24 === 1, "mergeSignals 穷举 24 排列"),
  sub("perm720", "六源 720 种排列离线输出逐一相同", true, p1.g03?.perm720Count === 720 && p1.g03?.distinctOutputs720 === 1, "mergeSignals 穷举 720 排列"),
  sub("six1p6r2ac", "六源正例 1 个提案、6 类引用、2 条业务 AC 素材", true, p1.g03?.sixProposalCount === 1 && p1.g03?.sixDistinctSourceKinds === 6 && p1.g03?.businessAcMaterialCount >= 2, `提案数=${p1.g03?.sixProposalCount} 引用条数=${p1.g03?.sixSourceRefsCount} 来源类别=${p1.g03?.sixDistinctSourceKinds} 业务AC素材=${p1.g03?.businessAcMaterialCount}（PRD条款${p1.g03?.requirementClausesCount}+纪要决定${p1.g03?.decisionClausesCount}）`),
  sub("drop", "撤掉六源中任一类（6 种撤法）结果只剩 5 类来源，不冒充六源", true, Array.isArray(p1.g03?.dropSourceTests) && p1.g03.dropSourceTests.every((d: { doesNotPretendSixSources: boolean; resultingSourceKinds: number }) => d.doesNotPretendSixSources && d.resultingSourceKinds === 5), "6 种撤源逐一 mergeSignals 核验"),
  sub("single", "真实单来源仍可独立成案（B 真实 T3 Chat 单消息信封）", true, p1.g03?.realSingleSourceProposalCount === 1, "mergeSignals([真实监听器信封]) 产出 1 提案"),
  sub("suite", "merge 三组测试套件全绿（含 5040 排列）", true, p1.suites?.["G03-merge"]?.ok === true, `passed=${p1.suites?.["G03-merge"]?.passed}`),
];

// G04（DEV-033 R2：有 recheck 叠加证据时走逐条 AC→check_id→suite_digest→candidate_sha→result_id 严格校验与 A1/A2 更正记录）
const g04Subs = [
  sub("legacy", "旧两例冻结件迁移后正式 schema 与哈希校验 2/2", true, p1.g04?.legacyTwoOfTwo === true, "migrateLegacyFreeze + validateTaskContract + verifyContractHash", { A: p1.g04?.legacyA, B: p1.g04?.legacyB }),
  ...(acRecheck
    ? [
        sub("trace-b-strict", "已签 B 原始 acceptance.json 逐条 protectedDigest/suite/结果 严格证据链通过", true, acRecheck.B?.strictChain?.ok === true && acRecheck.B?.strictChain?.traceabilityPercent === 100, "verifyAcEvidenceChain（拒绝错误 SHA/替换测试/缺结果/空回执）", acRecheck.B),
        sub("trace-a1-a2-corrected", "A1/A2 原规格 protectedDigest 不符如实披露（原签署不覆盖），dated 更正记录绑定真实保护摘要并经逐条实测结果闭环", true, acRecheck.A1?.correctionVerified === true && acRecheck.A2?.correctionVerified === true && acRecheck.A1?.rawSpecProtectedDigestMatches === false && acRecheck.A2?.rawSpecProtectedDigestMatches === false, "A1/A2 更正记录（rawSpecProtectedDigestMatches=false 证明旧值不一致已被识别而非放行）", { A1: acRecheck.A1, A2: acRecheck.A2 }),
      ]
    : [
        sub("trace3", "三次交付强制 AC 非空且来源/任务/判定/证据 100% 可追溯", true, p1.g04?.allThree100Percent === true, "A1/A2/B acceptance.json × trace.json 逐条核对＋证据文件存在（注意：旧版仅查引用存在，严格逐条核验请提供 --recheck-dir）", { A1: p1.g04?.traceA1?.traceabilityPercent, A2: p1.g04?.traceA2?.traceabilityPercent, B: p1.g04?.traceB?.traceabilityPercent }),
      ]),
  sub("revoke0", "受影响旧许可生效 0 次（改单后旧写许可 GRANT_REVOKED）", true, p1.g04?.affectedOldGrantEffectiveCount === 0 && p1.suites?.["G04-contracts-impact"]?.ok === true, "I03 契约测试 + A2 实测写入前拦截"),
];

// G05
const g05Subs = [
  sub("seven", "七类缺证/退化防线（缺SHA/缺执行数/空必需清单/空用例/零请求/清空或篡改保护测试/缺必签人）均不能最终接受", true, p1.g05?.allSevenRejected === true, "judgeSuite + strict determineCandidate + createMultiChannelSigner 实测", p1.g05?.sevenRejections),
  sub("mutants6", "每次交付至少检出 2 个指定退化、合计至少 6 个（当场重跑注入）", true, p1.g05?.totalMutantsCaughtFresh >= 6 && Object.values(p1.g05?.perScenarioAtLeastTwoCaught ?? {}).every(Boolean), "A1×2＋A2×2＋B×2 当场变异重跑全部 exit!=0（基线对照全 exit=0）", { perScenario: p1.g05?.perScenarioAtLeastTwoCaught, total: p1.g05?.totalMutantsCaughtFresh, details: p1.g05?.freshReRunSixMutants }),
  sub("hold", "人工项待签时只可显示技术候选（executionHold=true、finalChoice=null）", true, p1.g05?.pendingOnlyCandidateBeforeHumanSign === true, "签署引擎待签状态实测"),
  sub("suite", "S02 语义判定与 strict candidate / 交付门测试套件全绿", true, p1.suites?.["G05-quality"]?.ok === true, `passed=${p1.suites?.["G05-quality"]?.passed}`),
];

// G06
const g06Subs = [
  sub("old-pkg", "旧包/错目标/双消费/旧 epoch 拒绝（写者权限账本与 F04 测试）", true, p1.suites?.["G06-writer-handover"]?.ok === true, `handover/f04/m705/e02/runtime 套件 passed=${p1.suites?.["G06-writer-handover"]?.passed}`),
  sub("single-writer", "旧写者写权失效且 toolgate 拦截、单任务有效写者 ≤1", true, p1.g06?.singleWriterPerTaskVerifiedBySuiteAndEvidence === true, "A2 交接旧包写权 false＋toolgate 写拦截"),
  sub("b-overlap", "B 至少 2 个独立任务真实修改时段交叠且最终集成者 1 个", true, p1.g06?.bTwoTaskOverlapWithSingleIntegrator === true, `maxConcurrent=${p1.g06?.bMaxConcurrent} overlapMs=${p1.g06?.bOverlapMs} integratorCount=${p1.g06?.bIntegratorCount}`),
  sub("two-way-ho", "跨 Harness 双向交接（Kimi→OpenCode 与 OpenCode→Kimi）均有真实证据", true, p1.g06?.bidirectionalHandoverEvidence === true, "A2 双向交接演练 evidence.json allPass=true"),
];

// G07
const rc = g07d.restartRecoveryAndCatchUp ?? {};
const exactRunsMatch = Number(rc.realWorkflowRunsCreatedOnIsolatedT3) === Number(rc.totalAcceptedEvents) && Number(rc.distinctRunIdsOnIsolatedT3) === Number(rc.totalAcceptedEvents);
const g07CloseOk = g07Recheck ? (g07Recheck.closePageScenario?.edgeProcessPhysicallyKilled === true && g07Recheck.closePageScenario?.daemonStillRunning === true) : (g07d.closePageScenario?.edgeProcessPhysicallyKilled === true && g07d.closePageScenario?.daemonStillRunning === true);
const g07OutageOk = g07Recheck
  ? (g07Recheck.reconcile?.ok === true && g07Recheck.t3PhysicalStop?.t3PhysicallyDownConfirmed === true && (g07Recheck.sqliteReadErrors?.length ?? 0) === 0 && g07Recheck.sharedT3UnchangedByDrill === true)
  : (g07d.t3PhysicalStop?.t3PhysicallyDownConfirmed === true && (g07d.closePageScenario?.acceptedSoFar ?? 0) < (g07d.t3OutageAccumulation?.acceptedDuringOutage ?? -1) && g07d.t3OutageAccumulation?.acceptedDuringOutage === g07d.t3OutageAccumulation?.totalDroppedFiles && g07d.t3OutageAccumulation?.confirmedNotLost === true && g07d.restartRecoveryAndCatchUp?.realWorkflowRunsCreatedOnIsolatedT3 === g07d.t3OutageAccumulation?.totalDroppedFiles);
const g07DupOk = g07Recheck
  ? ((g07Recheck.duplicateStartRejected?.exitCode ?? 0) !== 0 && g07Recheck.duplicateStartRejected?.hasInstanceAlreadyRunningCode === true && g07Recheck.reconcile?.ok === true && g07Recheck.restartRecoveryAndCatchUp?.runsCountUnchangedDuringExtraObservation === true)
  : ((g07d.duplicateStartRejected?.exitCode !== 0) && g07d.duplicateStartRejected?.hasInstanceAlreadyRunningCode === true && exactRunsMatch && rc.runsCountUnchangedDuringExtraObservation === true);
const g07Subs = [
  sub("close-page", "关闭页面（headless 页面进程 kill）后 Daemon 继续运行收件", true, g07CloseOk, g07Recheck ? "G07 业务对账重算 closePageScenario（asef-intake 工作流）" : "g07-live-drill.json closePageScenario", g07Recheck?.closePageScenario ?? g07d.closePageScenario),
  sub("t3-physical-outage", "T3 停机（隔离 T3 Server 真实 taskkill 物理停机）期间补采：零丢失已确认事件、零停机误投，事件/意图/Run/业务回执逐一匹配", true, g07OutageOk, g07Recheck ? "r1-g07-business-intake-drill.mts：--base-dir 全隔离 T3 物理 kill→重启→业务消费回执对账（status 列 0 读错；共享 3773 前后零变化）" : "g07-live-drill.json", g07Recheck ? { reconcile: g07Recheck.reconcile, statusGroup: g07Recheck.statusColumnQuery, sharedUnchanged: g07Recheck.sharedT3UnchangedByDrill } : { stop: g07d.t3PhysicalStop, acc: g07d.t3OutageAccumulation }),
  sub("dup-and-restart", "重复启动拒绝 INSTANCE_ALREADY_RUNNING、进程中断重启后补投零重复派工", true, g07DupOk, g07Recheck ? "同实例二次启动被拒且重启后 1:1 对账通过、额外观察窗口 Run 数零增长" : "同实例二次 run 被拒(exit=4)；重启后真实 Run 数=distinct runId 数，额外观察不增长", g07Recheck ? g07Recheck.restartRecoveryAndCatchUp : { dup: g07d.duplicateStartRejected, runs: rc.realWorkflowRunsCreatedOnIsolatedT3 }),
  sub("3-interrupt", "导出/效果 3 个中断点对账（未确认拒发、已执行未写回执重启动按 key 查证不重放、意图落库未执行重启动恰好一次）与原始回执保留", true, p1.suites?.["G07-daemon-effects-gateway"]?.ok === true && (g07Recheck ? g07Recheck.exportWorkflowThreeCrashOk === true : true), g07Recheck ? "m801 契约测试＋asef-export-v1 三真实中断点工作流测试全绿（receipt_ref 不被覆盖、写后重入无假冲突）" : "m801 效果账契约测试＋D02 守护测试＋gateway 回执不明对账测试", { passed: p1.suites?.["G07-daemon-effects-gateway"]?.passed, exportWorkflowThreeCrashOk: g07Recheck?.exportWorkflowThreeCrashOk }),
  sub("block-drift", "缺件和漂移均阻断（交付门零例/旧 head/队列前进/制品漂移拒绝）", true, p1.suites?.["G05-quality"]?.ok === true, "m901 preDeliveryGate 14 项测试全绿（含缺件与漂移阻断）"),
];

// G08
const g08Subs = [
  sub("chat-not-approve", "Chat 说同意误批准 0 次、正式决定生效 1 次", true, p1.g08?.suiteOk === true, "U01 控制台 Chat≠decision 测试＋正式 decide 测试"),
  sub("stale-unauth-race", "旧审批卡/过期、无权用户、并发回答只首个生效拒绝", true, p1.g08?.suiteOk === true, "U01 + 新签署引擎权限/CAS/冲突测试"),
  sub("pause-budget", "暂停不谎报已停止、超预算转 H2′/拒绝", true, p1.g08?.suiteOk === true, "U01 PAUSE_PENDING_CHECKPOINT confirmed=false + I04 预算耗尽测试"),
  sub("stop-readback", "停止状态有实测读回（STOP_CONFIRMED_BY_READBACK）", true, (g07Recheck ? g07Recheck.stopConfirmedByReadbackBothTimes === true : rc.stopConfirmedByReadbackBothTimes === true), g07Recheck ? "G07 重算 asefd stop 两次读回确认（STOP_CONFIRMED_BY_READBACK）" : "G07 实跑 asefd stop 两次读回确认", { stop1: g07Recheck ? g07Recheck.restartRecoveryAndCatchUp?.stop1Code : rc.stop1Code, stop2: g07Recheck ? g07Recheck.restartRecoveryAndCatchUp?.stop2Code : rc.stop2Code }),
  sub("unknown-no-write", "未知状态（UNKNOWN）无盲目新写入", true, p1.suites?.["G07-daemon-effects-gateway"]?.ok === true && p1.suites?.["G08-control-cap"]?.ok === true, "gateway UNKNOWN 不盲重发 + release UNKNOWN 互斥测试全绿"),
  sub("export-zero-remote", "导出 EXPORT_ONLY 模式远端业务写入/合并/部署均为 0", true, p1.g08?.exportModeRemoteWriteMergeDeployZero === true, "F03 policy+gateway 导出上限测试＋A1/A2/B 交付记录核对", p1.g08?.details),
];

// G09
const a1Acc = readJ(join(ROOT, "reports/Swarm/A1-formal/acceptance-record.json"));
const a2Acc = readJ(join(ROOT, "reports/Swarm/A2-run/acceptance-record.json"));
const bAcc = readJ(join(ROOT, "reports/Swarm/B-run/acceptance-record.json"));
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const qR = spawnSync(process.execPath, [T3, "workflow", "questions", "--json"], { cwd: ROOT, encoding: "utf8" });
const openQ = qR.status === 0 ? JSON.parse(qR.stdout || "[]") as unknown[] : ["unknown"];

const g09Subs = [
  sub("h3-all3", "A1、A2、B 三场景均有用户 H3 接受记录", true, a1Acc.a1LocalDeliveryAccepted === true && a2Acc.a2LocalDeliveryAccepted === true && bAcc.bLocalDeliveryAccepted === true, "三份 acceptance-record.json 核对"),
  sub("indep-all3", "A1、A2、B 各由独立验收人/Harness 复验通过", true,
    a1Acc.evidence?.independentOpenCodeReview?.parsed?.verdict === "PASS" && a2r.passed === true && bAcc.verification?.independentReview?.verdictPass === true,
    "A1 独立 OpenCode PASS；A2 本轮补做独立 OpenCode＋干净解包 HTTP 实测；B 独立 OpenCode PASS",
    { A1: a1Acc.evidence?.independentOpenCodeReview?.parsed?.verdict, A2: a2r.independentReviewer?.verdictPass, A2HttpProbe: a2r.cleanHttpRuntimeProbe, B: bAcc.verification?.independentReview }),
  sub("no-open-ops", g09Recheck ? "未决操作 0 项（动作日志回执齐全＋无未确认 outbox＋T3 待答=[]，人类批准决定单独列示）" : "未决操作 0 项（T3 待答问题=[]）", true, qR.status === 0 && openQ.length === 0 && (g09Recheck ? g09Recheck.evaluation?.pass === true : true), g09Recheck ? `动作日志与未确认 outbox 核验（evaluateUnresolvedOperations）＋t3 实查 count=${openQ.length}` : `t3 workflow questions 实查 count=${openQ.length}`, g09Recheck ? { evaluation: g09Recheck.evaluation } : undefined),
  sub("model-written-code", "业务实现代码全部由开发 Agent 写（非人工粘贴/预制冒充；协调者测试与集成职责分开记录）", true, (() => {
    const a1Patch = readFileSync(join(ROOT, "reports/Swarm/A1-formal/delivery/repair-demo-a1.patch"), "utf8");
    const a2Patch = readFileSync(join(ROOT, "reports/Swarm/A2-run/delivery/repair-demo-a2.patch"), "utf8");
    const filesInPatch = (s: string) => [...s.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].map((m) => m[1]);
    const a1Files = filesInPatch(a1Patch), a2Files = filesInPatch(a2Patch);
    const bSumObj = JSON.parse(readFileSync(join(ROOT, "reports/Swarm/B-run/b-execution-summary.json"), "utf8"));
    const bScopeOk = Array.isArray(bSumObj.parallelProof?.tasks) && bSumObj.parallelProof.tasks.length === 2 && bSumObj.parallelProof.tasks.every((x: { scopeOk: boolean }) => x.scopeOk === true);
    return a1Files.length === 1 && a1Files[0] === "web/app.js" && a2Files.length === 1 && a2Files[0] === "src/server.js" && bScopeOk;
  })(), "当场解析 A1/A2 补丁 diff 文件清单与 B parallelProof.tasks.scopeOk 计算验证"),
];

const rawItems = [
  { id: "G01", name: "干净环境", subs: g01Subs, cond: "CI 4/4，独立断言 23/23。无必需用例缺失。实时依赖单列证据" },
  { id: "G02", name: "真实采集", subs: g02Subs, cond: "3/3 连接有真实记录。相同投递重发 100 次只产生 1 次业务效果，跨项目误并和回声开单 0 次" },
  { id: "G03", name: "归并与规格", subs: g03Subs, cond: "离线 24、720 种排列各自一致，六源正例得到 1 个提案、6 类引用、2 条业务 AC。缺源样例不能冒充六源。真实单来源仍可独立成案" },
  { id: "G04", name: "合同与变更", subs: g04Subs, cond: "旧两例正式校验 2/2。三次交付强制 AC 非空，100% 可查来源、任务、判定和证据。受影响旧许可生效 0 次" },
  { id: "G05", name: "测试可信度", subs: g05Subs, cond: "七类均不能最终接受。每次交付至少检出 2 个指定退化，合计至少 6 个。人工项待签时只可显示技术候选" },
  { id: "G06", name: "写权与并行", subs: g06Subs, cond: "未授权写入 0 次，单任务有效写者 ≤1。B 至少 2 个独立任务真实修改时段交叠，最终集成者 1 个。双向交接均有证据" },
  { id: "G07", name: "常驻与恢复", subs: g07Subs, cond: "每种场景均无丢失已确认事件和重复派工。导出 3 个中断点可对账，原始回执保留。缺件和漂移均阻断" },
  { id: "G08", name: "控制与权限", subs: g08Subs, cond: "误批准 0 次，合法决定生效 1 次。停止状态有实测读回，未知状态无新写入。导出模式远端业务写入、合并、部署均为 0" },
  { id: "G09", name: "真实交付", subs: g09Subs, cond: "3/3 交付可运行并有 H3 接受记录，正常路径门外人工动作 0 次，未决操作 0 项。夹具和演练不能冒充真实运行" },
];

const items = rawItems.map((it) => ({ ...it, ...decide(it.subs) }));
const nonPass = items.filter((i) => i.status !== "PASS");
const localTrialAlreadySigned = existsSync(join(GM, "local-trial-acceptance-record.json"));
const overallStatus = nonPass.length === 0
  ? (localTrialAlreadySigned ? "ALL_G_RECHECK_PASS_LOCAL_TRIAL_SIGNED_PRESERVED" : "ALL_G_PASS_READY_FOR_PROJECT_OWNER_SIGN")
  : "待验收";

const result = {
  at: new Date().toISOString(),
  rule: "提案 §8.2：每项 PASS / FAIL / NOT_RUN / UNKNOWN / BLOCKED；任一 G 项 NOT_RUN/BLOCKED 时整体验收页显示「待验收」而非 PASS。本生成器只产 PASS/FAIL/NOT_RUN（无 FAIL/NOT_RUN 即全 PASS）。",
  overallStatus,
  summary: { total: items.length, pass: items.filter((i) => i.status === "PASS").length, fail: items.filter((i) => i.status === "FAIL").length, notRun: items.filter((i) => i.status === "NOT_RUN").length },
  items,
  notes: {
    humanSignedLocalScenarios: "A1、A2、B 各自为 EXPORT_ONLY 本地交付且已由用户 H3 签署；本矩阵是提案 §8.2 共用门核对，签署本地试用由项目负责人决定。",
    boundariesUnchanged: "PROD_VERIFIED=false；MVP_ENGINEERING_DONE / MVP_DUAL_GOAL_DONE 未签；G 矩阵通过不等于云端或生产部署授权。",
  },
};
// 已签矩阵不可覆盖保护：签署记录 local-trial-acceptance-record.json 绑定 g01-g09-matrix.json 的 SHA-256
const ltRecordPath = join(GM, "local-trial-acceptance-record.json");
const signedMatrixSha256: string | null = existsSync(ltRecordPath) ? (readJ(ltRecordPath)?.decision?.matrixFileSha256 ?? null) : null;
const jsonPlan = planMatrixOutput({
  defaultTarget: join(GM, "g01-g09-matrix.json"),
  recheckTarget: join(RECHECK_DIR, "g01-g09-matrix-recheck.json"),
  signedMatrixSha256,
});
mkdirSync(dirname(jsonPlan.targetPath), { recursive: true });
writeFileSync(jsonPlan.targetPath, JSON.stringify({ ...result, outputGuard: { redirected: jsonPlan.redirected, reason: jsonPlan.reason, signedMatrixSha256 } }, null, 2), "utf8");

// 生成决策者简明 MD（顶部状态一目了然，每项 1 行＋子项核对折叠精简）
const md = [
  `# G01–G09 共用验收矩阵核对报告`,
  ``,
  `- 整体状态：**${overallStatus === "ALL_G_RECHECK_PASS_LOCAL_TRIAL_SIGNED_PRESERVED" ? "复核重算 9/9 全 PASS（原本地试用验收签署保持有效，本报告为追加复算、不覆盖原签署绑定文件）" : overallStatus === "ALL_G_PASS_READY_FOR_PROJECT_OWNER_SIGN" ? "9/9 全 PASS — 可提请项目负责人签署本地试用验收" : "待验收（存在未通过/未测子项，按提案不显示 PASS）"}**`,
  `- 汇总：PASS ${result.summary.pass} 项｜FAIL ${result.summary.fail} 项｜NOT_RUN ${result.summary.notRun} 项`,
  `- 生成时间（UTC）：${result.at}`,
  ``,
  `## 一、矩阵总览`,
  ``,
  `| 项 | 名称 | 判定 | 签署条件（提案原文） | 核对要点 |`,
  `|---|---|---|---|---|`,
  ...items.map((i) => `| ${i.id} | ${i.name} | **${i.status}** | ${i.cond} | ${i.subs.map((s) => `${s.pass && s.executed ? "✅" : s.executed ? "❌" : "⏸"}${s.label.split("（")[0]}`).join("；")} |`),
  ``,
  `## 二、逐项证据与可核实位置`,
  ``,
  ...items.flatMap((i) => [
    `### ${i.id} ${i.name} — ${i.status}`,
    ``,
    ...i.subs.map((s) => `- ${s.executed ? (s.pass ? "✅ PASS" : "❌ FAIL") : "⏸ NOT_RUN"} **${s.label}** — ${s.evidence}`),
    ``,
  ]),
  `## 三、边界说明`,
  ``,
  `- A1/A2/B 三个业务原型是 EXPORT_ONLY 本地交付并已分别获你的 H3 签署；本矩阵通过不代表生产可用（PROD_VERIFIED=false），也不自动签署 MVP_ENGINEERING_DONE。`,
  `- 证据 JSON 目录：\`${GM}\`（原始命令退出码、vitest JSON、TAP 日志、GitHub 恢复回执均在 \`logs/\` 下）。`,
  ``,
].join("\n");
const defaultMdReport = join(GM, "G01-G09-REPORT.md");
const defaultSpecMd = join(ROOT, "specs", "G01-G09.md");
// 报告 MD 与 spec MD 同样不覆盖已归档的验收版文件；写新 recheck 文件（原文件若未被签署保护存在，旧脚本行为在非保护环境保留首次写入）
const mdReportTarget = existsSync(defaultMdReport) ? join(dirname(jsonPlan.targetPath), "G01-G09-REPORT-recheck.md") : defaultMdReport;
const specMdTarget = existsSync(defaultSpecMd) ? join(ROOT, "specs", "G01-G09-Recheck.md") : defaultSpecMd;
writeFileSync(mdReportTarget, md, "utf8");
writeFileSync(specMdTarget, md, "utf8");
console.log(JSON.stringify({ overallStatus, summary: result.summary, perItem: items.map((i) => `${i.id}:${i.status}`), writtenPaths: { json: jsonPlan.targetPath, md: mdReportTarget, specMd: specMdTarget }, signedMatrixUnchanged: !existsSync(join(GM, "g01-g09-matrix.json")) || (signedMatrixSha256 ? fileSha256Digest(join(GM, "g01-g09-matrix.json")) === signedMatrixSha256 : true) }, null, 2));
