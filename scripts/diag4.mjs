import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const rep = readFileSync("D:/ASEF-T3/reports/audit/M6-20261220T141054.md", "utf8");
console.log("=== audit-stage detail (141054) ===");
console.log(rep.split(/\r?\n/).filter((l) => l.includes("DRIFT") || l.includes("PASS") || l.includes("2026") || l.includes("HEAD")).join("\n"));

console.log("\n=== git log -12 ===");
console.log(execSync("git log --oneline -12", { encoding: "utf8", cwd: "D:/ASEF-T3" }));

console.log("=== ancestry checks ===");
for (const c of ["a03317c", "c92a3fa", "040570d", "191dca8", "8a21390"]) {
  try {
    execSync(`git merge-base --is-ancestor ${c} HEAD`, { cwd: "D:/ASEF-T3" });
    console.log(c, ": ancestor OK");
  } catch {
    console.log(c, ": NOT in history !!");
  }
}
