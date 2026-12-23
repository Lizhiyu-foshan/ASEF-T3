const fs = require("fs");
const MARK = (stage, addendum, what) =>
  `<!-- AUD-01 更正二（2026-12-23，统筹对话）：本文件历史内容保留原样。涉及：${what}。\n` +
  `详见 reports/${stage}/AUD01-addendum.md（Git 留痕）。 -->\n\n`;
const edits = [
  ["reports/M7/M7-04/execution.md", "M7", "变更文件计数 9→10（漏计 m704-contract.test.mts；Git 为准）"],
  ["reports/M7/M7-05/execution.md", "M7", "51/51 为集成时点 m705 沙箱总数；当前主仓按包分布 31+24=55（含后续阶段新增）——口径不同不再并用"],
  ["reports/M7/summary.md", "M7", "tsconfig 计数按阶段时点更正（M7 收口=20，当前=24）；裁决计数 4→5；UTC 时戳系统性误标披露（00:xxZ 等为 UTC+8 本地误标）"],
  ["reports/M5/summary.md", "M5", "§2「三轮运行证据全部留存」声明更正：仅第三轮入库，前两轮失败证据未留（AUD01-addendum §A2）；AC-55 限定口径"],
  ["reports/M4/summary.md", "M4", "staging-data/artifacts 目录本地存在（未入库），内含 PR #4 制品且 SHA-256 与报告摘要一致（Codex 复核）——部署证据部分在案"],
];
let n = 0;
for (const [file, stage, what] of edits) {
  if (!fs.existsSync(file)) { console.log("MISSING", file); continue; }
  let t = fs.readFileSync(file, "utf8");
  if (t.includes("AUD-01 更正二")) { console.log("skip", file); continue; }
  t = MARK(stage, stage + "/AUD01-addendum.md", what) + t;
  fs.writeFileSync(file, t, "utf8");
  n++;
  console.log("marked", file);
}
console.log("total:", n);
