#!/usr/bin/env node
/**
 * 测试文件不可变哈希守卫（2026-12-25 沙箱测试被删事件后新增机制）。
 * 用法：
 *   委派前：node scripts/check-test-integrity.cjs snapshot <manifest.json> <sandboxRoot>
 *   委派后：node scripts/check-test-integrity.cjs verify <manifest.json> <sandboxRoot>
 * verify 发现任何基线测试被修改或删除、或非 manifest 允许的新增测试文件（可指定 --allow-new <relpath> 列表），退出码 1 并逐项列出。
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function walkTests(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkTests(p, out);
    else if (/\.(test|spec)\.(ts|mts|js|mjs)$/.test(e.name) || /^tests$/i.test(dir)) {
      if (e.isFile()) out.push(p);
    }
  }
  return out;
}

function collectTestHashes(sandboxRoot) {
  const packagesDir = path.join(sandboxRoot, "packages");
  const hashes = {};
  if (!fs.existsSync(packagesDir)) return hashes;
  for (const pkg of fs.readdirSync(packagesDir)) {
    const tdir = path.join(packagesDir, pkg, "tests");
    if (!fs.existsSync(tdir)) continue;
    const files = [];
    (function walk(d) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else files.push(p);
      }
    })(tdir);
    for (const f of files) {
      const rel = path.relative(sandboxRoot, f).split(path.sep).join("/");
      hashes[rel] = crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
    }
  }
  return hashes;
}

const mode = process.argv[2];
const manifestPath = process.argv[3];
const sandboxRoot = process.argv[4];
if (!mode || !manifestPath || !sandboxRoot) {
  console.error("Usage: node scripts/check-test-integrity.cjs snapshot|verify <manifest.json> <sandboxRoot> [--allow-new a,b]");
  process.exit(2);
}
const args = process.argv.slice(5);
const allowNewIdx = args.indexOf("--allow-new");
const allowNew = new Set(allowNewIdx >= 0 && args[allowNewIdx + 1] ? args[allowNewIdx + 1].split(",") : []);

if (mode === "snapshot") {
  const hashes = collectTestHashes(sandboxRoot);
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify({ createdAt: new Date().toISOString(), sandboxRoot, files: hashes }, null, 2) + "\n", "utf8");
  console.log(`SNAPSHOT OK: ${Object.keys(hashes).length} test files recorded in ${manifestPath}`);
  process.exit(0);
}

if (mode === "verify") {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const expected = manifest.files || {};
  const actual = collectTestHashes(sandboxRoot);
  const problems = [];
  for (const [rel, hash] of Object.entries(expected)) {
    if (!(rel in actual)) problems.push(`MISSING/DELETED: ${rel}`);
    else if (actual[rel] !== hash) problems.push(`MODIFIED: ${rel}`);
  }
  for (const rel of Object.keys(actual)) {
    if (!(rel in expected) && !allowNew.has(rel)) problems.push(`UNEXPECTED_NEW_TEST_FILE: ${rel}`);
  }
  if (problems.length > 0) {
    for (const p of problems) console.error("TEST-INTEGRITY FAIL: " + p);
    process.exit(1);
  }
  console.log(`TEST-INTEGRITY OK: ${Object.keys(expected).length} protected test files byte-identical`);
  process.exit(0);
}

console.error("unknown mode: " + mode);
process.exit(2);
