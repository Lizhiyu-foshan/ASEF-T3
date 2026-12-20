// Junction-safe C: scan for migration planning (read-only; skips reparse points).
import { readdirSync, statSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

function sizeDir(dir, skipNames = new Set(), depth = 0) {
  let total = 0;
  let stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (skipNames.has(e.name)) continue;
      const full = path.join(cur, e.name);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.isSymbolicLink()) continue; // never follow links/junctions
      if (st.isDirectory()) {
        if (depth < 60) stack.push(full);
      } else {
        total += st.size;
      }
    }
  }
  return total;
}

function topSizes(base, skip = new Set()) {
  if (!existsSync(base)) return [];
  const out = [];
  for (const e of readdirSync(base, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const full = path.join(base, e.name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isSymbolicLink()) { out.push({ name: e.name, bytes: -1, junction: true }); continue; }
    if (st.isDirectory()) out.push({ name: e.name, bytes: sizeDir(full), junction: false });
    else out.push({ name: e.name, bytes: st.size, junction: false });
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const fmt = (b) => (b < 0 ? "<junction→D:>" : b >= GB ? (b / GB).toFixed(2) + " GB" : (b / MB).toFixed(0) + " MB");

const home = process.env.USERPROFILE;
const report = {};

console.log("== C:\\Users\\home 顶层（跳过 junction）==");
report.homeTop = topSizes(home, new Set(["ntuser.dat", "ntuser.dat.LOG1", "ntuser.dat.LOG2", "NTUSER.DAT"]));
for (const r of report.homeTop.filter((r) => r.bytes > 100 * MB || r.junction)) console.log(`  ${fmt(r.bytes).padStart(10)}  ${r.name}${r.junction ? " [junction]" : ""}`);

console.log("\n== AppData\\Local 顶层（>200MB 或 junction）==");
report.localTop = topSizes(path.join(home, "AppData", "Local"));
for (const r of report.localTop.filter((r) => r.bytes > 200 * MB || r.junction)) console.log(`  ${fmt(r.bytes).padStart(10)}  ${r.name}`);

console.log("\n== AppData\\Roaming 顶层（>200MB 或 junction）==");
report.roamingTop = topSizes(path.join(home, "AppData", "Roaming"));
for (const r of report.roamingTop.filter((r) => r.bytes > 200 * MB || r.junction)) console.log(`  ${fmt(r.bytes).padStart(10)}  ${r.name}`);

console.log("\n== 用户根隐藏目录（.cache/.local/.codex/.config 等）==");
for (const d of [".cache", ".local", ".codex", ".config", ".vscode", ".gradle", ".android"]) {
  const full = path.join(home, d);
  if (existsSync(full)) {
    const s = sizeDir(full);
    console.log(`  ${fmt(s).padStart(10)}  ~/${d}`);
    report["dot_" + d] = s;
  }
}

console.log("\n== ProgramData 顶层（>300MB）==");
report.pdataTop = topSizes("C:\\ProgramData");
for (const r of report.pdataTop.filter((r) => r.bytes > 300 * MB)) console.log(`  ${fmt(r.bytes).padStart(10)}  ${r.name}`);

console.log("\n== Program Files / (x86) 顶层（>300MB）==");
for (const base of ["C:\\Program Files", "C:\\Program Files (x86)"]) {
  for (const r of topSizes(base)) {
    if (r.bytes > 300 * MB) console.log(`  ${fmt(r.bytes).padStart(10)}  ${base}\\${r.name}`);
  }
}

console.log("\n== Temp\\opencode 备份（迁移遗留）==");
const tb = path.join(process.env.TEMP || path.join(home, "AppData", "Local", "Temp"), "opencode");
if (existsSync(tb)) {
  const s = sizeDir(tb);
  console.log(`  ${fmt(s).padStart(10)}  ${tb}`);
  report.tempOpencode = s;
}

writeFileSync("D:/ASEF-T3/tmp-scan-c.json", JSON.stringify(report, null, 2), "utf8");
console.log("\nscan complete -> tmp-scan-c.json (gitignored? check before commit)");
