const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/ASEF-T3/apps-home/.t3/userdata/statev2.sqlite", { readOnly: true });
// M3-04 drill 的第 33 个 Run：AC-25 定义回滚演练后新注册的 run（ff142176 前缀）
const tables = ["workflow_runs", "orchestration_v2_projection_runs"];
for (const t of tables) {
  try {
    const cols = db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
    const rows = db.prepare(`SELECT * FROM ${t}`).all().filter(r => JSON.stringify(r).includes("ff142176"));
    console.log(`== ${t} == matches: ${rows.length}`);
    for (const r of rows.slice(0, 3)) console.log(JSON.stringify(r).slice(0, 400));
  } catch (e) { console.log(`${t}: ${e.message}`); }
}
// 全局 Run 状态分布（当期"33 全终态"声明的现时核验）
try {
  const st = db.prepare("SELECT status, COUNT(*) n FROM workflow_runs GROUP BY status").all();
  console.log("workflow_runs status distribution:", JSON.stringify(st));
} catch (e) { console.log("status query:", e.message); }
