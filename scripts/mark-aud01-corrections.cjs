const fs = require("fs");
const MARK = (stage, addendum) =>
  `<!-- AUD-01 更正（2026-12-23，统筹对话）：本文件历史内容保留原样；其中涉及的下述声明已经\n` +
  `统筹回溯更正——详见 reports/${stage}/AUD01-addendum.md（原始声明与更正对照均在案，Git 留痕）。\n` +
  `涉及：${addendum} -->\n\n`;
const edits = [
  ["reports/M4/M4-05/execution.md", "M4", "Stage 2 检查 10 PASS（实留 7＋3 未录，已披露）；staging-data 目录保留策略；AC-55 恰一次性表述降级（存在＋零新增；恰一实证链＝M4-05 修正＋M8-02 重投精确断言）"],
  ["reports/M4/summary.md", "M4", "Stage 2 计数与部署证据引用（同上）；「完整阶段证据」声明降级为「部分保留＋差异已披露」"],
  ["reports/M5/M5-03/execution.md", "M5", "AC-55 恰一条表述降级（断言 >=1 实证存在＋零新增）；三轮演练留存声明更正（仅一轮入库，前两轮失败证据未留——保留缺口已披露）"],
  ["reports/M5/M5-04/execution.md", "M5", "coverage-matrix AC-55 PASS 限定为「存在＋零新增」口径（恰一次性实证链见 M4-05＋M8-02）"],
  ["reports/M5/coverage-matrix.md", "M5", "AC-55 行 PASS 限定口径（同上）"],
  ["reports/M6/M6-03/execution.md", "M6", "mvpDualGoalEligible=true 归因：M6 时点为推算（留存证据无该字段）；现经 computePilot 同输入回放实测验证为 true（probe-m6-pilot-eligibility.mts 在案）"],
  ["reports/M9/pilot-admission-review.md", "M9", "tsconfig 计数 25→24；任务级去重归因 @asef/meter computePilot（非 observation）"],
];
let n = 0;
for (const [file, stage, what] of edits) {
  if (!fs.existsSync(file)) { console.log("MISSING", file); continue; }
  let t = fs.readFileSync(file, "utf8");
  if (t.includes("AUD-01 更正")) { console.log("skip (already marked)", file); continue; }
  t = MARK(stage, what) + t;
  fs.writeFileSync(file, t, "utf8");
  n++;
  console.log("marked", file);
}
console.log("total marked:", n);
