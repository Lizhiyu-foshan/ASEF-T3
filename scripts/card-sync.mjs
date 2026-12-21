// Card completed-row + HEAD sync via node (UTF-8 reliable).
import { readFileSync, writeFileSync } from "node:fs";

const p = "D:/ASEF-T3/docs/05-Development-Progress.md";
let lines = readFileSync(p, "utf8").split(/\r?\n/);

for (let i = 0; i < lines.length; i++) {
  if (lines[i].startsWith("| 已完成 |")) {
    lines[i] = "| 已完成 | M0×6；M1×6；M2（部分签署：8 项；M2-08 顺延件已随 M4-05 完成真实接入）；M3×4；M4×5；M5×4；M6×3——**全部 USER 签署（路线图 M0–M6 完成）**。分层终态：CORE_DONE ✅／STAGING_DONE ✅／MVP_ENGINEERING_DONE ✅／MVP_DUAL_GOAL_DONE ✅（FROZEN 口径初步签署，3 样本零违约净省 1419 分钟；生产实证未执行如实披露）/PROD_VERIFIED=false。主仓 **458 passed（packages 398＋scripts/tests 60）＋3 live skip**；18 包＋scripts tsc 0 错 |";
    console.log("L" + (i + 1) + " 已完成 row updated");
    break;
  }
}
for (let i = 0; i < lines.length; i++) {
  if (lines[i].startsWith("| 工作目录 / 分支 / HEAD / WIP |")) {
    lines[i] = "| 工作目录 / 分支 / HEAD / WIP | D:\\ASEF-T3 / main / a839c84→（见 git log；HEAD 行随每次账本同步推进）/ 无未登记变更 |";
    console.log("L" + (i + 1) + " HEAD row placeholder (will sync after commit)");
    break;
  }
}

writeFileSync(p, lines.join("\r\n"), "utf8");
console.log("phase 1 written");
