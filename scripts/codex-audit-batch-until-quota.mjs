// Codex 交叉审计批次（用户指令 2026-12-25：继续试进行审计验证，直至 run out 额度；超额立即挂起标注不重试）
// 串行逐阶段跑 cross-audit.mts <stage> --via-t3；检测配额耗尽信号立即停止整个批次，绝不重试超额项。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = "D:/ASEF-T3";
const tsxCli = path.join(root, "node_modules/tsx/dist/cli.mjs");
const stages = ["M9", "M7", "M6", "M5", "M4", "M3"]; // M8 已于 15:02Z 实跑（INCONSISTENT 6/11）纳入汇总

const QUOTA_PATTERNS = [
  /insufficient_quota/i,
  /quota.{0,20}(exceeded|exhaust|limit|run out)/i,
  /rate.?limit.{0,20}(exceed|hit|429)/i,
  /usage limit.{0,20}(reached|exceed|exhaust)/i,
  /exceeded your.{0,30}(limit|quota)/i,
  /\b429\b.{0,40}(rate|quota|too many)/i,
  /额度.{0,10}(不足|用尽|耗尽|超限|超额)/,
  /配额.{0,10}(不足|用尽|耗尽|超限|超额)/,
  /超出.{0,6}(额度|配额)/,
  /credits?.{0,15}(exhaust|depleted|insufficient)/i,
];

function looksLikeQuota(text) {
  for (const p of QUOTA_PATTERNS) {
    const m = text.match(p);
    if (m) return { matched: m[0], pattern: String(p) };
  }
  return null;
}

const summary = {
  startedAt: new Date().toISOString(),
  instruction: "Codex还有额度，可以继续试进行审计验证，直至run out额度；报超额即挂起标注",
  previouslyCompletedM8: {
    at: "2026-12-25T15:02:05Z",
    stage: "M8",
    verdict: "INCONSISTENT",
    ratio: "6/11",
    report: "reports/audit/cross-audit-M8-20261225T150205.md",
  },
  results: [],
  remainingStagesNotAudited: [],
  stoppedReason: null,
  quotaEvidence: null,
};

const outJson = path.join(root, "reports/Swarm/codex-audit-batch-summary.json");
function save() { fs.writeFileSync(outJson, JSON.stringify(summary, null, 2), "utf8"); }

for (let i = 0; i < stages.length; i++) {
  const st = stages[i];
  const t0 = Date.now();
  console.log(`\n=== [${i + 1}/${stages.length}] Running Codex cross-audit for ${st} ===`);
  const r = spawnSync(process.execPath, [tsxCli, "scripts/cross-audit.mts", st, "--via-t3"], {
    cwd: root, encoding: "utf8", timeout: 560000, maxBuffer: 32 * 1024 * 1024,
  });
  const stdout = r.stdout || "";
  const stderr = r.stderr || "";
  const combined = stdout + "\n" + stderr;
  const durSec = Math.round((Date.now() - t0) / 1000);

  const vMatch = stdout.match(/verdict:\s*(CONSISTENT|INCONSISTENT|UNDETERMINED|PARTIAL)(?:\s*\(Codex\s*([\d/]+)\s*PASS\))?/i);
  const verdict = vMatch ? vMatch[1].toUpperCase() : (r.status === 0 ? "UNKNOWN" : "UNDETERMINED");
  const ratio = vMatch && vMatch[2] ? vMatch[2] : null;
  const repMatch = stdout.match(/CROSS-AUDIT REPORT:\s*([^\r\n]+)/);
  const reportPath = repMatch ? repMatch[1].trim() : null;

  const quotaHit = looksLikeQuota(combined) || (verdict === "UNDETERMINED" && looksLikeQuota(stdout));

  summary.results.push({
    stage: st, processExit: r.status, durationSec: durSec, verdict, ratio,
    reportPath, quotaDetected: Boolean(quotaHit), quotaMarker: quotaHit ? quotaHit.matched : null,
    finishedAt: new Date().toISOString(),
    stdoutTail: stdout.slice(-800),
  });
  save();

  if (quotaHit) {
    summary.stoppedReason = "CODEX_QUOTA_EXHAUSTED";
    summary.quotaEvidence = { stage: st, marker: quotaHit.matched, snippet: combined.slice(Math.max(0, (combined.indexOf(quotaHit.matched) - 120)), combined.indexOf(quotaHit.matched) + 240) };
    summary.remainingStagesNotAudited = stages.slice(i);
    save();
    console.log(`\n!!! CODEX QUOTA EXHAUSTED DETECTED at ${st} — stopping immediately without retry. Remaining: ${stages.slice(i).join(", ")}`);
    process.exit(2); // 2 = quota exhausted stop (not a crash)
  }

  if (verdict === "UNDETERMINED" || r.status !== 0 && !vMatch) {
    // 非配额原因的失败（超时/进程错误）：按纪律也停止批次避免盲目烧额度，记录 UNDETERMINED 原因
    summary.stoppedReason = "NON_ZERO_OR_UNDETERMINED_NON_QUOTA";
    summary.quotaEvidence = { stage: st, processExit: r.status, tail: combined.slice(-600) };
    summary.remainingStagesNotAudited = stages.slice(i);
    save();
    console.log(`\n!! Non-quota failure at ${st} (exit=${r.status}, verdict=${verdict}) — stopping batch to avoid blind burn.`);
    process.exit(3);
  }

  console.log(`Stage ${st}: verdict=${verdict} ratio=${ratio} duration=${durSec}s (continuing to next stage)`);
}

summary.stoppedReason = summary.stoppedReason || "ALL_PLANNED_STAGES_COMPLETED_WITHOUT_QUOTA_ERROR";
save();
console.log("\nBATCH FINISHED NORMALLY:\n" + JSON.stringify(summary, null, 2));
