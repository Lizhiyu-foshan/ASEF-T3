// Junction-safe C: scan for migration planning (read-only; skips reparse points).
import { readdirSync, lstatSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function sizeDir(dir, skipNames = new Set(), depth = 0) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let curStat;
    try { curStat = lstatSync(cur); } catch { continue; }
    if (curStat.isSymbolicLink() || !curStat.isDirectory()) continue;
    let entries;
    try { entries = readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (skipNames.has(e.name)) continue;
      const full = path.join(cur, e.name);
      let st;
      try { st = lstatSync(full); } catch { continue; }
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

export function topSizes(base, skip = new Set()) {
  if (!existsSync(base)) return [];
  try {
    const st = lstatSync(base);
    if (st.isSymbolicLink() || !st.isDirectory()) return [];
  } catch {
    return [];
  }
  const out = [];
  for (const e of readdirSync(base, { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const full = path.join(base, e.name);
    let st;
    try { st = lstatSync(full); } catch { continue; }
    if (st.isSymbolicLink()) { out.push({ name: e.name, bytes: -1, junction: true }); continue; }
    if (st.isDirectory()) out.push({ name: e.name, bytes: sizeDir(full), junction: false });
    else out.push({ name: e.name, bytes: st.size, junction: false });
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const fmt = (b) => (b < 0 ? "<junction→D:>" : b >= GB ? (b / GB).toFixed(2) + " GB" : (b / MB).toFixed(0) + " MB");

function limitForDisplay(rows, top) {
  if (top === null) return rows;
  return [...rows].sort((a, b) => b.bytes - a.bytes).slice(0, top);
}

function printRows(rows, predicate, top, name = (r) => r.name) {
  const eligible = rows.filter(predicate);
  for (const r of limitForDisplay(eligible, top)) {
    console.log(`  ${fmt(r.bytes).padStart(10)}  ${name(r)}${r.junction ? " [junction]" : ""}`);
  }
}

function parseArgs(argv) {
  let jsonPath = "D:/ASEF-T3/tmp-scan-c.json";
  let top = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error("--json requires a file path");
      jsonPath = value;
    } else if (arg === "--top") {
      const value = argv[++i];
      const parsed = Number(value);
      if (!value || !Number.isInteger(parsed) || parsed < 0) throw new Error("--top requires a non-negative integer");
      top = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}\nUsage: scan-c.mjs [--json <path>] [--top <n>]`);
    }
  }
  return { jsonPath, top };
}

function main() {
  const { jsonPath, top } = parseArgs(process.argv.slice(2));
  const home = process.env.USERPROFILE;
  if (!home) throw new Error("USERPROFILE is not set");
  const report = {};

  console.log("== C:\\Users\\home 顶层（跳过 junction）==");
  report.homeTop = topSizes(home, new Set(["ntuser.dat", "ntuser.dat.LOG1", "ntuser.dat.LOG2", "NTUSER.DAT"]));
  printRows(report.homeTop, (r) => r.bytes > 100 * MB || r.junction, top);

  console.log("\n== AppData\\Local 顶层（>200MB 或 junction）==");
  report.localTop = topSizes(path.join(home, "AppData", "Local"));
  printRows(report.localTop, (r) => r.bytes > 200 * MB || r.junction, top);

  console.log("\n== AppData\\Roaming 顶层（>200MB 或 junction）==");
  report.roamingTop = topSizes(path.join(home, "AppData", "Roaming"));
  printRows(report.roamingTop, (r) => r.bytes > 200 * MB || r.junction, top);

  console.log("\n== 用户根隐藏目录（.cache/.local/.codex/.config 等）==");
  const dotRows = [];
  for (const d of [".cache", ".local", ".codex", ".config", ".vscode", ".gradle", ".android"]) {
    const full = path.join(home, d);
    if (existsSync(full)) {
      const bytes = sizeDir(full);
      report["dot_" + d] = bytes;
      dotRows.push({ bytes, label: `~/${d}` });
    }
  }
  for (const r of limitForDisplay(dotRows, top)) console.log(`  ${fmt(r.bytes).padStart(10)}  ${r.label}`);

  console.log("\n== ProgramData 顶层（>300MB）==");
  report.pdataTop = topSizes("C:\\ProgramData");
  printRows(report.pdataTop, (r) => r.bytes > 300 * MB, top);

  console.log("\n== Program Files / (x86) 顶层（>300MB）==");
  const programRows = [];
  for (const base of ["C:\\Program Files", "C:\\Program Files (x86)"]) {
    for (const r of topSizes(base)) programRows.push({ ...r, label: `${base}\\${r.name}` });
  }
  printRows(programRows, (r) => r.bytes > 300 * MB, top, (r) => r.label);

  console.log("\n== Temp\\opencode 备份（迁移遗留）==");
  const tb = path.join(process.env.TEMP || path.join(home, "AppData", "Local", "Temp"), "opencode");
  if (existsSync(tb)) {
    const bytes = sizeDir(tb);
    report.tempOpencode = bytes;
    const rows = limitForDisplay([{ bytes, label: tb }], top);
    for (const r of rows) console.log(`  ${fmt(r.bytes).padStart(10)}  ${r.label}`);
  }

  const outputPath = path.resolve(jsonPath);
  writeFileSync(outputPath, JSON.stringify(report, null, 2), "utf8");
  console.log(`\nscan complete -> ${outputPath}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
