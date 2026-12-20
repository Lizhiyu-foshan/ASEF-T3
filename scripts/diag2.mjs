import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const f = execSync('powershell -NoProfile -Command "(Get-ChildItem D:\\ASEF-T3\\reports\\audit -Filter \'stage-close-M6-*.md\' | Sort-Object LastWriteTime -Descending | Select-Object -First 1).Name"', { encoding: "utf8" }).trim();
console.log("latest stage-close report:", f);
const rep = readFileSync("D:/ASEF-T3/reports/audit/" + f, "utf8");
for (const line of rep.split(/\r?\n/)) {
  if (line.includes("DRIFT")) console.log(line);
}

const lines = readFileSync("D:/ASEF-T3/docs/05-Development-Progress.md", "utf8").split(/\r?\n/);
console.log("line15:", lines[14].slice(0, 130));
let cnt = 0;
lines.forEach((l, i) => { if (l.includes("16:37:00Z")) { cnt++; console.log("  16:37Z residue L" + (i + 1)); } });
console.log("16:37:00Z residues:", cnt);
