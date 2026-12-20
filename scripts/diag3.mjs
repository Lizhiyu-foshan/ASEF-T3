import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
const rep = readFileSync("D:/ASEF-T3/reports/audit/stage-close-M6-20261220T141111.md", "utf8");
console.log("=== 141111 report ===");
console.log(rep.split(/\r?\n/).filter((l) => l.includes("DRIFT") || l.includes("PASS") || l.includes("Overall") || l.includes("核对对象")).join("\n"));
console.log("\n=== git state ===");
console.log(execSync("git log --oneline -3", { encoding: "utf8", cwd: "D:/ASEF-T3" }));
console.log(execSync("git status --short", { encoding: "utf8", cwd: "D:/ASEF-T3" }) || "(clean)");
// card-fresh 明细：diff fed8e83..HEAD 的非账本路径
const diff = execSync("git diff --name-only fed8e83..HEAD", { encoding: "utf8", cwd: "D:/ASEF-T3" });
console.log("=== diff fed8e83..HEAD ===");
console.log(diff);
