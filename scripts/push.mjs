// Push all commits to GitHub via proxy (repo-level config already set).
import { execSync } from "node:child_process";

console.log(execSync("git -c http.proxy=http://127.0.0.1:10090 -c https.proxy=http://127.0.0.1:10090 push origin main", {
  encoding: "utf8", cwd: "D:/ASEF-T3", timeout: 300_000,
}));
console.log("push OK");
