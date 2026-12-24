const { spawnSync } = require("child_process");
const stages = ["M3", "M4", "M5", "M6", "M7", "M8", "M9"];
for (const s of stages) {
  const r = spawnSync("npx.cmd", ["tsx", "scripts/audit-stage.mts", s], { encoding: "utf8", shell: true, timeout: 590000 });
  const lines = (r.stdout || "").split(/\r?\n/).filter(l => l.includes("ALL PASS") || l.includes("DRIFT") || l.includes("RESULT"));
  console.log(`${s}: ${lines.join(" | ")} exit=${r.status}`);
}
