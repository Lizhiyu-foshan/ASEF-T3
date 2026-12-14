// 账实匹配自检（阶段验收前置门，2026-12-14 用户指示入框架）。
// 用法: npx tsx scripts/audit-stage.ts [STAGE]
// 产出: 控制台明细 + reports/audit/<STAGE>-<UTC>.md （每项附复验命令，供验收方查账）
// 全项 PASS 退出码 0；任何 DRIFT 退出码 1（必须先修复再提交验收）。
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import net from "node:net";
import path from "node:path";

const stage = (process.argv[2] ?? "M1").toUpperCase();
const items: Array<{ id: string; name: string; pass: boolean; detail: string; cmd: string }> = [];
function check(id: string, name: string, ok: boolean, detail: string, cmd: string): void {
  items.push({ id, name, pass: !!ok, detail, cmd });
  console.log(`${ok ? "PASS" : "DRIFT"}  [${id}] ${name} — ${detail}`);
}

function sh(cmd: string, args: string[], cwd?: string, timeout?: number) {
  return spawnSync(cmd, args, { encoding: "utf8", cwd, timeout, shell: args.length > 0 && cmd === "npx" });
}

// ---- 1. 任务表：stage 各 DONE 行的证据报告存在 ----
const doc05 = readFileSync("docs/05-Development-Progress.md", "utf8");
const doneRows = [...doc05.matchAll(new RegExp(`^\\| ${stage}-(\\d+) \\|[^|]*\\| DONE \\|[^|]*\\|([^|]*)\\|`, "gm"))];
for (const m of doneRows) {
  const num = m[1];
  const evidence = m[2] ?? "";
  const report = (evidence.match(/reports\/[A-Za-z0-9._/-]+/) ?? [null])[0];
  check(
    `${stage}-${num}.report`,
    `任务 ${stage}-${num} 标记 DONE 且验收报告存在`,
    !!report && existsSync(report),
    report ?? "证据列无 reports/ 路径",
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

// ---- 2. 卡片 HEAD 必须在当前提交历史中（防虚构基线）----
const cardHead = (doc05.match(/main \/ ([0-9a-f]{7,40})/) ?? [])[1];
if (cardHead) {
  const anc = sh("git", ["merge-base", "--is-ancestor", cardHead, "HEAD"]);
  check("git.head", "卡片 HEAD 在当前提交历史中", anc.status === 0, `card HEAD=${cardHead}`, `git merge-base --is-ancestor ${cardHead} HEAD`);
}

// ---- 3. 测试全绿且数量与卡片声明一致 ----
const vit = sh("npx", ["vitest", "run", "--reporter=basic"], undefined, 300000);
const clean = vit.stdout.replace(/\x1b\[[0-9;]*m/g, ""); // 剥离 ANSI 色码
const mTests = clean.match(/Tests\s+(\d+) passed\s*\|\s*(\d+) skipped/);
const actualPassed = mTests?.[1];
const actualSkipped = mTests?.[2];
const cardClaimPassed = (doc05.match(/(\d+) passed/) ?? [])[1];
check("tests.green", "全量测试退出码 0", vit.status === 0, `exit=${vit.status}`, "npx vitest run");
check(
  "tests.count",
  "测试通过数与卡片声明一致",
  !!actualPassed && actualPassed === cardClaimPassed,
  `actual=${actualPassed ?? "?"} passed, skipped=${actualSkipped ?? "?"}; card claims=${cardClaimPassed ?? "?"}`,
  "npx vitest run ＋ 查 05 卡片「已完成」行",
);

// ---- 4. 版本锁与实际 T3 版本一致 ----
const lockRaw = readFileSync("config/t3-version.lock", "utf8");
const lockVer = (lockRaw.match(/release_version:\s*(\S+)/) ?? [])[1];
const lockVerified = /verified:\s*true/.test(lockRaw);
const launcher = "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const ver = spawnSync(process.execPath, [launcher, "--version"], { encoding: "utf8", timeout: 30000 });
const realVer = (ver.stdout.match(/(\d+\.\d+\.\d+)/) ?? [])[1];
check("t3.version", "版本锁 release_version 与实际 t3 --version 一致", !!lockVer && !!realVer && lockVer === realVer, `lock=${lockVer} real=${realVer}`, "node <t3.mjs> --version");
check("t3.verified", "版本锁 verified=true（双 Harness 实测已完成）", lockVerified, String(lockVerified), "查 config/t3-version.lock");

// ---- 5. 试验 Server 在线（127.0.0.1:3773）----
const portUp = await new Promise<boolean>((resolve) => {
  const s = net.createConnection({ host: "127.0.0.1", port: 3773, timeout: 3000 });
  s.on("connect", () => { s.destroy(); resolve(true); });
  s.on("error", () => resolve(false));
  s.on("timeout", () => { s.destroy(); resolve(false); });
});
check("t3.server", "试验 Server 在线（127.0.0.1:3773）", portUp, portUp ? "reachable" : "unreachable", "netstat / t3 status");

// ---- 6. 阶段汇总存在 ----
const summaryPath = path.join("reports", stage, "summary.md");
check(`${stage}.summary`, "阶段汇总报告存在", existsSync(summaryPath), summaryPath, "查 reports/" + stage + "/summary.md");

// ---- 7. E2E 全绿（真实链路）----
const e2ePath = "scripts/e2e-m1.ts";
if (existsSync(e2ePath)) {
  const e2e = sh("npx", ["tsx", e2ePath], undefined, 300000);
  check("e2e", "E2E 全 leg 绿（真实执行）", /E2E-M1 RESULT: PASS/.test(e2e.stdout), e2e.stdout.includes("E2E-M1 RESULT") ? (e2e.stdout.match(/E2E-M1 RESULT: [A-Z]+ \(\d+ legs\)/) ?? ["see e2e output"])[0] : "no result line", `npx tsx ${e2ePath}`);
}

// ---- 汇总 ----
const failed = items.filter((i) => !i.pass);
const utc = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const reportMd = [
  `# 账实匹配自检报告（${stage} 阶段验收前置）`,
  "",
  `- 运行时刻: ${utc}　- 结果: **${failed.length === 0 ? "ALL PASS" : failed.length + " DRIFT"}**（${items.length - failed.length}/${items.length} 项通过）`,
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
