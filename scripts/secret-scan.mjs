// Full-history secret scan (pre-push mandatory gate per AGENTS.md).
// Junction-safe, self-contained, no shell — node scripts/secret-scan.mjs
import { readdirSync, statSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const ROOT = "D:/ASEF-T3";
const GB = 1024 ** 3;

const patterns = [
  { name: "private-key-block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "aws-access-key", re: /AKIA[0-9A-Z]{16}/ },
  { name: "github-pat", re: /gh[pousr]_[A-Za-z0-9]{30,}/ },
  { name: "openai-key", re: /sk-proj-[A-Za-z0-9_-]{20,}/ },
  { name: "generic-sk", re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: "slack-token", re: /xox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: "t3-pairing-token", re: /\b5KV9NDVAQQDQ\b|\bSBZQWW6AYJ4Z\b/ },
  { name: "password-assign", re: /\bpassword\b\s*[:=]\s*['"][^'"]{6,}/i },
  { name: "api-key-assign", re: /\bapi[_-]?key\b\s*[:=]\s*['"][^'"]{8,}/i },
  { name: "secret-assign", re: /\bsecret\b\s*[:=]\s*['"][^'"]{12,}/i },
  { name: "auth-token-assign", re: /\bauth[_-]?token\b\s*[:=]\s*['"][^'"]{12,}/i },
  { name: "credential-json", re: /\{"type":"key","key":"[^"]{10,}"\}/ },
];

// ── 1) 当前树全文件扫描（跳过 junction/symlink）──
function walkFiles(dir, skipNames = new Set(), out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (skipNames.has(e.name)) continue;
    const full = dir + "/" + e.name;
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walkFiles(full, skipNames, out);
    else out.push(full);
  }
  return out;
}

const treeFiles = walkFiles(ROOT, new Set([".git", "node_modules", "apps-home", "backups", "tmp-scan-c.json"]));
let hits = [];
for (const f of treeFiles) {
  let text;
  try { text = readFileSync(f, "utf8"); } catch { continue; }
  for (const p of patterns) {
    if (p.re.test(text)) hits.push({ where: "tree", file: f.replace(ROOT + "/", ""), pattern: p.name });
  }
}

// ── 2) 全历史补丁流扫描 ──
const stream = execFileSync("git", ["log", "-p", "--all", "--no-color"], {
  encoding: "utf8", maxBuffer: 2 * GB, cwd: ROOT,
});
for (const p of patterns) {
  const m = stream.match(p.re);
  if (m) hits.push({ where: "history-patch", file: "(git log -p)", pattern: p.name, sample: m[0].slice(0, 50) });
}

// ── 3) 历史敏感文件名扫描 ──
const names = execFileSync("git", ["log", "--all", "--name-only", "--pretty=format:", "--diff-filter=A"], {
  encoding: "utf8", maxBuffer: 64 * GB, cwd: ROOT,
});
const seen = new Set();
for (const n of names.split(/\r?\n/)) {
  if (!n || seen.has(n)) continue;
  seen.add(n);
  const low = n.toLowerCase();
  for (const s of ["auth.json", "account.json", "credential", ".env", "secret", "apikey", "id_rsa", ".pem"]) {
    if (low.includes(s)) { hits.push({ where: "historical-filename", file: n, pattern: "sensitive-name:" + s }); break; }
  }
}

// ── 汇总 ──
const uniq = {};
for (const h of hits) uniq[h.where + "|" + h.pattern + "|" + (h.file ?? "")] = h;
const list = Object.values(uniq);
console.log("=== SECRET SCAN RESULT ===");
if (list.length === 0) {
  console.log("CLEAN: 0 hits | tree files:", treeFiles.length || "(via tree walk)", "| history scan: done | filename scan: done");
} else {
  console.log("HITS:", list.length);
  for (const h of list.slice(0, 50)) console.log(`  [${h.where}] ${h.pattern}  ${h.file ?? ""}`);
}
import { writeFileSync as wf } from "node:fs";
wf("tmp-secret-scan.json", JSON.stringify(list, null, 2), "utf8");
console.log("(detail -> tmp-secret-scan.json)");
