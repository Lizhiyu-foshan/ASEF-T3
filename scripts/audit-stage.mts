// 账实匹配自检（阶段验收前置门，2026-12-14 用户指示 DEV-008 入框架）。
// 用法: npx tsx scripts/audit-stage.mts [STAGE]
// 产出: 控制台明细 + reports/audit/<STAGE>-<UTC>.md （每项附复验命令，供验收方查账）
// 全项 PASS 退出码 0；任何 DRIFT 退出码 1（必须先修复再提交验收）。
// 判定逻辑是 scripts/lib 下的纯函数（受控回归见 scripts/tests/）；本文件只负责取数与输出。
// 2026-12-16 增补（Round 6 审计后）：限定说明的 DONE 行也核对证据；工作树干净；卡片不滞后；
// 账本/报告时间不得晚于写入它的提交。此前这些情形都能 ALL PASS。
import { readFileSync, existsSync, mkdirSync, writeFileSync, statSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { evaluateReviewGate, parseMilestoneStage } from "./lib/review-gate.mts";
import {
  LEDGER_PATH,
  findDoneRows,
  postCardOffenders,
  cleanAuditInputs,
  maxUtcInstant,
  blameLines,
  futureTimestampOffenders,
  isTimeBearingLedgerLine,
  isTimeBearingReportLine,
} from "./lib/ledger.mts";

const stageInput = (process.argv[2] ?? "M1").toUpperCase();
const parsedStage = parseMilestoneStage(stageInput);
if (!parsedStage.ok) throw new Error("Invalid milestone");
const stage = parsedStage.stage;
const stageNum = parsedStage.num;
const items: Array<{ id: string; name: string; pass: boolean; detail: string; cmd: string }> = [];
function check(id: string, name: string, ok: boolean, detail: string, cmd: string): void {
  items.push({ id, name, pass: !!ok, detail, cmd });
  console.log(`${ok ? "PASS" : "DRIFT"}  [${id}] ${name} — ${detail}`);
}

function sh(cmd: string, args: string[], cwd?: string, timeout?: number) {
  return spawnSync(cmd, args, { encoding: "utf8", cwd, timeout, shell: args.length > 0 && cmd === "npx" });
}

function head(list: string[], max = 5): string {
  return list.length > max ? `${list.slice(0, max).join(", ")} …(+${list.length - max})` : list.join(", ");
}

// ---- 0. 工作树干净：审计对象必须由 HEAD 标识（仅允许 reports/audit/ 下的新报告）。须在任何写入之前 ----
const status = sh("git", ["status", "--porcelain", "--untracked-files=all"]);
const dirty = status.status !== 0 ? ["git status failed"] :
  status.stdout.split(/\r?\n/).filter(line => !cleanAuditInputs(line));
check(
  "git.clean",
  "工作树干净（审计对象由 HEAD 标识；仅允许 reports/audit/ 下新报告）",
  dirty.length === 0,
  dirty.length ? `${dirty.length} 个路径: ${head(dirty)}` : "clean",
  "git status --porcelain",
);

// ---- 1. 任务表：本阶段 DONE 行（含"DONE（限定说明）"）的证据报告存在 ----
const doc05 = readFileSync(LEDGER_PATH, "utf8");
const doneRows = findDoneRows(doc05, stage);
for (const row of doneRows) {
  check(
    `${stage}-${row.num}.report`,
    `任务 ${stage}-${row.num} 标记 DONE（含限定说明）且验收报告存在`,
    row.report !== "" && existsSync(row.report) && statSync(row.report).isFile() && statSync(row.report).size > 0,
    row.report || "证据列无 reports/ 路径",
    "查 docs/05 任务表证据列",
  );
}
check(
  `${stage}.tasks`,
  `${stage} 任务表中存在 DONE 行`,
  doneRows.length > 0,
  `DONE rows: ${doneRows.length}`,
  "查 docs/05 任务表",
);

// ---- 2. 交接卡 HEAD：必须在提交历史中，且其后只能有账本与审计报告的改动（防虚构基线、防卡片滞后）----
const cardHead = (doc05.match(/main \/ ([0-9a-f]{7,40})/) ?? [])[1];
if (cardHead) {
  const anc = sh("git", ["merge-base", "--is-ancestor", cardHead, "HEAD"]);
  check("git.head", "卡片 HEAD 在当前提交历史中", anc.status === 0, `card HEAD=${cardHead}`, `git merge-base --is-ancestor ${cardHead} HEAD`);
  const since = (sh("git", ["diff", "--name-only", `${cardHead}..HEAD`]).stdout ?? "").split(/\r?\n/).filter(Boolean);
  const offenders = postCardOffenders(since);
  check(
    "git.card-fresh",
    "卡片 HEAD 之后的提交仅含审计报告与账本（卡片未滞后于内容变更）",
    anc.status === 0 && offenders.length === 0,
    offenders.length ? `卡片之后被改动的非账本路径: ${head(offenders)}` : `card HEAD=${cardHead}`,
    `git diff --name-only ${cardHead}..HEAD`,
  );
} else {
  check("git.head", "交接卡含 HEAD 哈希", false, "未找到 'main / <hash>'", "查 docs/05 交接卡");
}

// ---- 3. 账本与报告里的 UTC 时间不得晚于写入它的提交（防本地时间被误标为 UTC）----
const FUTURE_SLACK_MS = 5 * 60_000;
const trackedReports = (sh("git", ["ls-files", "reports"]).stdout ?? "").split(/\r?\n/).filter((f) => f.endsWith(".md"));
const timeOffenders: string[] = [];
const blameErrors: string[] = [];
let checkedBearingLinesWithCommitTime = 0;
for (const file of [LEDGER_PATH, ...trackedReports]) {
  const isLedger = file === LEDGER_PATH;
  const br = spawnSync("git", ["blame", "--line-porcelain", "--", file], { encoding: "utf8", timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
  if (br.status !== 0 || br.error) {
    blameErrors.push(`${file}: git blame failed (${(br.error as NodeJS.ErrnoException | undefined)?.code ?? br.error?.message ?? br.status})`);
    continue;
  }
  const lines = blameLines(br.stdout ?? "", file)
    .filter((l) => (isLedger ? isTimeBearingLedgerLine(l.text) : isTimeBearingReportLine(l.text)));
  checkedBearingLinesWithCommitTime += lines.filter((l) => l.committedIso !== null).length;
  for (const o of futureTimestampOffenders(lines, FUTURE_SLACK_MS)) {
    const declared = maxUtcInstant(o.text);
    const declaredIso = declared === null ? "?" : new Date(declared).toISOString().replace(".000Z", "Z");
    timeOffenders.push(`${file}:L${o.line} 声明 ${declaredIso}，晚于写入它的提交 ${o.lateMinutes} 分钟`);
  }
}
check(
  "time.future",
  "账本与报告中的 UTC 时间不晚于写入它的提交（防本地时间误标 UTC；blame 解析须覆盖全量行）",
  timeOffenders.length === 0 && blameErrors.length === 0 && checkedBearingLinesWithCommitTime > 0,
  timeOffenders.length || blameErrors.length
    ? `${[...timeOffenders, ...blameErrors].length} 处: ${head([...timeOffenders, ...blameErrors], 3)}`
    : `核对 ${trackedReports.length + 1} 个文件共 ${checkedBearingLinesWithCommitTime} 个带提交时间的时间行，0 处`,
  "git blame --line-porcelain -- <file>",
);

// ---- 4. 测试全绿且数量与跳过数与卡片「测试基线」声明一致 ----
const vitTmpDir = mkdtempSync(path.join(tmpdir(), "asef-audit-vitest-"));
let actualPassed: string | undefined;
let actualSkipped: string | undefined;
let vitExit = 1;
try {
  const vitJsonPath = path.join(vitTmpDir, "vitest-results.json");
  const vit = sh("npx", ["vitest", "run", "--reporter=json", `--outputFile=${vitJsonPath}`], undefined, 300000);
  vitExit = vit.status ?? 1;
  if (existsSync(vitJsonPath)) {
    const j = JSON.parse(readFileSync(vitJsonPath, "utf8")) as { numPassedTests?: number; numPendingTests?: number; numFailedTests?: number };
    if (typeof j.numPassedTests === "number") actualPassed = String(j.numPassedTests);
    if (typeof j.numPendingTests === "number") actualSkipped = String(j.numPendingTests);
    if (typeof j.numFailedTests === "number" && j.numFailedTests > 0) vitExit = 1;
  }
} finally {
  try { rmSync(vitTmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
const baselineLine = (doc05.match(/^\|\s*测试基线\s*\|\s*([^\n]+)$/m)?.[1] ?? "");
const cardClaimPassed = (baselineLine.match(/(\d+)\s+passed/) ?? [])[1];
const cardClaimSkipped = (baselineLine.match(/(\d+)\s+skipped/) ?? [])[1];
check("tests.green", "全量测试退出码 0", vitExit === 0, `exit=${vitExit}`, "npx vitest run --reporter=json");
check(
  "tests.count",
  "测试通过数与跳过数与卡片「测试基线」声明一致",
  Boolean(actualPassed) && actualPassed === cardClaimPassed && (!cardClaimSkipped || actualSkipped === cardClaimSkipped),
  `actual=${actualPassed ?? "?"} passed, skipped=${actualSkipped ?? "?"}; card claims=${cardClaimPassed ?? "?"} passed, ${cardClaimSkipped ?? "?"} skipped`,
  "npx vitest run --reporter=json ＋ 查 05 卡片「测试基线」行",
);

// ---- 5. 版本锁与实际 T3 版本一致 ----
const lockRaw = readFileSync("config/t3-version.lock", "utf8");
const lockVer = (lockRaw.match(/release_version:\s*(\S+)/) ?? [])[1];
const lockVerified = /^verified:\s*true\s*$/m.test(lockRaw);
const launcher = "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const ver = spawnSync(process.execPath, [launcher, "--version"], { encoding: "utf8", timeout: 30000 });
const realVer = ver.status === 0 ? ver.stdout.match(/(\d+\.\d+\.\d+)/)?.[1] : undefined;
check("t3.version", "版本锁 release_version 与实际 t3 --version 一致", !!lockVer && !!realVer && lockVer === realVer, `lock=${lockVer} real=${realVer}`, "node <t3.mjs> --version");
check("t3.verified", "版本锁 verified=true（双 Harness 实测已完成）", lockVerified, String(lockVerified), "查 config/t3-version.lock");

// ---- 6. 试验 Server 在线（127.0.0.1:3773）----
const portUp = await new Promise<boolean>((resolve) => {
  const s = net.createConnection({ host: "127.0.0.1", port: 3773, timeout: 3000 });
  s.on("connect", () => { s.destroy(); resolve(true); });
  s.on("error", () => resolve(false));
  s.on("timeout", () => { s.destroy(); resolve(false); });
});
check("t3.server", "试验 Server 在线（127.0.0.1:3773）", portUp, portUp ? "reachable" : "unreachable", "netstat / t3 status");

// ---- 7. 阶段汇总存在 ----
const summaryPath = path.join("reports", stage, "summary.md");
check(`${stage}.summary`, "阶段汇总报告存在", existsSync(summaryPath), summaryPath, "查 reports/" + stage + "/summary.md");

// ---- 8. E2E 全绿（真实链路）----
// M7 起统一要求全部 23 个指定 ID（C01–C06＋R01–R17）实测 PASS、0 SKIP、0 FAIL、exit=0（DEV-033 R3 收紧统一旧 M7 规则）。
const reviewTestPath = "scripts/review/asef-review.test.mjs";
if (stageNum >= 7 && existsSync(reviewTestPath)) {
  const rev = sh("node", ["--import", "tsx", "--test", "--test-reporter=tap", reviewTestPath], undefined, 300000);
  const gate = evaluateReviewGate(rev.stdout ?? "", rev.status);
  check(
    "review.gate",
    "评审独立用例门：23 个指定 ID（C01–C06＋R01–R17）全 PASS、0 跳过、0 失败",
    gate.pass,
    `pass=${gate.passCount} fail=${gate.failCount} skipped=${gate.skipCount}; ${gate.reason}`,
    `node --import tsx --test --test-reporter=tap ${reviewTestPath}`,
  );
} else if (existsSync("scripts/e2e-m1.ts")) {
  const e2e = sh("npx", ["tsx", "scripts/e2e-m1.ts"], undefined, 300000);
  const result = e2e.stdout?.match(/E2E-M1 RESULT: [A-Z]+ \(\d+ legs\)/)?.[0];
  check("e2e", "E2E 全 leg 绿（真实执行）", e2e.status === 0 && !!result?.includes("PASS"), result ?? "no result line", `npx tsx scripts/e2e-m1.ts`);
} else {
  check("e2e", "E2E 全 leg 绿（真实执行）", false, "missing script", "scripts/e2e-m1.ts");
}

// ---- 汇总 ----
const failed = items.filter((i) => !i.pass);
const utc = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const reportMd = [
  `# 账实匹配自检报告（${stage} 阶段验收前置）`,
  "",
  `- 运行时刻: ${utc}　- 结果: **${failed.length === 0 ? "ALL PASS" : failed.length + " DRIFT"}**（${items.length - failed.length}/${items.length} 项通过）`,
  `- 被核对对象: HEAD ${sh("git", ["rev-parse", "HEAD"]).stdout?.trim() ?? "?"}（工作树${dirty.length === 0 ? "干净" : "有未提交变更"}）`,
  "- 用途: 验收方查账入口。每项附独立复验命令，无需读代码即可核对。",
  "",
  "| # | 检查项 | 结果 | 明细 | 复验命令 |",
  "|---|---|---|---|---|",
  ...items.map((i, n) => `| ${n + 1} | ${i.name} | ${i.pass ? "PASS" : "**DRIFT**"} | ${i.detail} | \`${i.cmd}\` |`),
  "",
  failed.length ? "## DRIFT 清单\n\n" + failed.map((f) => `- [${f.id}] ${f.name}: ${f.detail}`).join("\n") : "",
].join("\n");

mkdirSync("reports/audit", { recursive: true });
const outFile = path.join("reports", "audit", `${stage}-${utc.replace(/[:\-]/g, "").slice(0, 15)}.md`);
writeFileSync(outFile, reportMd, "utf8");

console.log(`\nAUDIT REPORT: ${outFile}`);
console.log(`RESULT: ${failed.length === 0 ? "ALL PASS" : failed.length + " DRIFT"} (${items.length - failed.length}/${items.length})`);
process.exit(failed.length === 0 ? 0 : 1);
