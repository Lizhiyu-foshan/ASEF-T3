// Final M6 task-table repair: 2x 16:37Z residues + card HEAD sync preparation.
import { readFileSync, writeFileSync } from "node:fs";

const p = "D:/ASEF-T3/docs/05-Development-Progress.md";
let lines = readFileSync(p, "utf8").split(/\r?\n/);

let n = 0;
lines = lines.map((l) => {
  if (l.includes("2026-12-20T16:37:00Z")) {
    n++;
    return l.replaceAll("2026-12-20T16:37:00Z", "2026-12-20T13:52Z（原误记 16:37Z 为本地时间误标 UTC：据引入提交 3c93dd4 更正）");
  }
  return l;
});
console.log("16:37Z fixed:", n);

writeFileSync(p, lines.join("\r\n"), "utf8");

// verify
const check = readFileSync(p, "utf8");
console.log("residues after:", (check.match(/2026-12-20T16:37:00Z/g) ?? []).length);
