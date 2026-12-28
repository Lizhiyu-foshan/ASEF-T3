// DEV-033 / R4 确定性程序库全链测试（真实 git 克隆、R5 套件编译、候选 HTTP 进程监督器、4 变异、导出解包）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  inspectSpecPackage, buildProtectedTestSuite, bindAndFreezeContract,
  prepareIsolatedWorkspaces, integrateAndVerify, exportLocalArtifact, repoSnapshot,
} from "../r4-pipeline-program.mts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try { rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 }); } catch { /* ignore */ }
  }
});

function git(cwd: string, args: string[]) {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error("git " + args.join(" ") + " failed: " + r.stderr);
  return (r.stdout || "").trim();
}

const CORRECT_SERVER_JS = `const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
function startServer(opts) {
  const dbFile = path.join(process.cwd(), "rsv-" + (process.env.PORT || 0) + ".json");
  let rows = [];
  try { if (fs.existsSync(dbFile)) rows = JSON.parse(fs.readFileSync(dbFile, "utf8")); } catch (e) { rows = []; }
  const save = () => fs.writeFileSync(dbFile, JSON.stringify(rows));
  function overlaps(a, b) { return a.device === b.device && a.start < b.end && b.start < a.end; }
  const srv = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => b += c);
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      const url = new URL(req.url, "http://x");
      if (req.method === "GET" && url.pathname === "/api/reservations") {
        const dev = url.searchParams.get("device");
        const list = dev ? rows.filter((r) => r.device === dev) : rows;
        res.end(JSON.stringify({ ok: true, reservations: list })); return;
      }
      if (req.method === "POST" && url.pathname === "/api/reservations") {
        const body = JSON.parse(b || "{}");
        if (!body.device || !body.start || !body.end || body.start >= body.end) { res.statusCode = 400; res.end(JSON.stringify({ ok: false })); return; }
        const active = rows.filter((r) => r.status !== "cancelled");
        if (active.some((r) => overlaps(r, body))) { res.statusCode = 409; res.end(JSON.stringify({ ok: false, code: "SLOT_CONFLICT" })); return; }
        const row = { id: "r-" + rows.length + "-" + Math.random().toString(36).slice(2, 6), device: body.device, start: body.start, end: body.end, status: "booked" };
        rows.push(row); save();
        res.end(JSON.stringify({ ok: true, reservation: row })); return;
      }
      const m = /^\\/api\\/reservations\\/([^/]+)\\/cancel$/.exec(url.pathname);
      if (req.method === "POST" && m) {
        const r = rows.find((x) => x.id === m[1]);
        if (!r) { res.statusCode = 404; res.end(JSON.stringify({ ok: false })); return; }
        r.status = "cancelled"; save();
        res.end(JSON.stringify({ ok: true })); return;
      }
      res.statusCode = 404; res.end(JSON.stringify({ ok: false }));
    });
  });
  if (require.main === module) { const port = Number(process.env.PORT || 4173); srv.listen(port, "127.0.0.1"); }
  return srv;
}
if (require.main === module) startServer();
module.exports = { createApp: startServer };
`;

function makeBaselineRepo(base: string): { srcDir: string; baseSha: string } {
  const srcDir = join(base, "baseline-repo");
  mkdirSync(join(srcDir, "src"), { recursive: true });
  writeFileSync(join(srcDir, "package.json"), JSON.stringify({ name: "rsv-mini", version: "1.0.0", private: true, scripts: { start: "node src/server.js" } }), "utf8");
  writeFileSync(join(srcDir, "src/server.js"), 'const http=require("node:http");module.exports={createApp:()=>http.createServer()};if(require.main===module)require("node:http").createServer().listen(process.env.PORT||4173);\n', "utf8");
  writeFileSync(join(srcDir, "README.md"), "# baseline\n", "utf8");
  git(srcDir, ["init", "--quiet", "-b", "main"]);
  git(srcDir, ["add", "-A"]);
  git(srcDir, ["-c", "user.name=Base", "-c", "user.email=b@local", "commit", "--quiet", "-m", "baseline"]);
  const baseSha = git(srcDir, ["rev-parse", "HEAD"]);
  return { srcDir, baseSha };
}

const TEST_INTENTS = [
  {
    caseId: "rsvA-init", acId: "AC-A", kind: "NORMAL", title: "初始查询为空",
    steps: [{ kind: "http", method: "GET", path: "/api/reservations?device=dev-init", expect: { status: 200, jsonSubset: { ok: true, reservations: [] } } }],
  },
  {
    caseId: "rsvB-overlap", acId: "AC-B", kind: "REVERSE", title: "同设备重叠并发预约只成一个",
    steps: [
      { kind: "http_concurrent", requests: [
        { method: "POST", path: "/api/reservations", body: { device: "dev-A", start: "10:00", end: "11:00" } },
        { method: "POST", path: "/api/reservations", body: { device: "dev-A", start: "10:30", end: "11:30" } },
      ], expect: { statusesUnordered: [200, 409] } },
      { kind: "http", method: "GET", path: "/api/reservations?device=dev-A", expect: { status: 200, jsonArrayLength: { path: "reservations", length: 1 } } },
    ],
  },
  {
    caseId: "rsvC-cancel", acId: "AC-C", kind: "REVERSE", title: "取消后可重订且ID不同",
    steps: [
      { kind: "http", method: "POST", path: "/api/reservations", body: { device: "dev-B", start: "14:00", end: "15:00" }, expect: { status: 200 } },
      { kind: "http", method: "POST", path: "/api/reservations/{{step0.reservation.id}}/cancel", body: {}, expect: { status: 200 } },
      { kind: "http", method: "POST", path: "/api/reservations", body: { device: "dev-B", start: "14:00", end: "15:00" }, expect: { status: 200, distinctBodyFieldFromStep: { field: "reservation.id", otherStep: 0 } } },
    ],
  },
  {
    caseId: "rsvD-restart", acId: "AC-D", kind: "NORMAL", title: "重启后预约仍在",
    steps: [
      { kind: "http", method: "POST", path: "/api/reservations", body: { device: "dev-C", start: "09:00", end: "09:30" }, expect: { status: 200 } },
      { kind: "restart_process" },
      { kind: "http", method: "GET", path: "/api/reservations?device=dev-C", expect: { status: 200, jsonArrayLength: { path: "reservations", length: 1 } } },
    ],
  },
];

describe("R4 确定性程序库全链：规格→R5 套件→摘要绑定冻结→隔离集成验证→导出解包", () => {
  it("正确实现全过且 4 个针对性变异全抓；越界写保护测试被拒；导出包独立解包可启动", async () => {
    const base = mkdtempSync(join(tmpdir(), "r4-proglib-"));
    dirs.push(base);
    const { srcDir, baseSha } = makeBaselineRepo(base);
    const srcBefore = repoSnapshot(srcDir);

    const specDir = join(base, "spec-r1");
    mkdirSync(specDir, { recursive: true });
    writeFileSync(join(specDir, "spec.json"), JSON.stringify({ goal: "设备借用预约占用查询", non_goals: ["不做支付"] }), "utf8");
    // 故意给模型占位 protectedDigest，验证 freeze 程序会覆盖为真实文件摘要
    writeFileSync(join(specDir, "acceptance.json"), JSON.stringify([
      { id: "AC-A", given: "新库启动", when: "查询列表", then: "200 且空数组", protectedDigest: "e3b0c442" },
      { id: "AC-B", given: "同一设备", when: "重叠并发预约", then: "仅一方成功" },
      { id: "AC-C", given: "已有预约", when: "取消后重订", then: "可重订" },
      { id: "AC-D", given: "已有预约", when: "重启服务", then: "预约保留" },
    ]), "utf8");
    writeFileSync(join(specDir, "plan.json"), JSON.stringify({ tasks: [{ taskId: "task-core", title: "预约后端", writePaths: ["src"], brief: "实现预约 REST 接口" }] }), "utf8");
    writeFileSync(join(specDir, "test-intents.json"), JSON.stringify(TEST_INTENTS), "utf8");

    const insp = inspectSpecPackage(specDir);
    expect(insp.ok, JSON.stringify(insp.errors)).toBe(true);
    expect(existsSync(insp.summaryMdPath!)).toBe(true);

    const suite = buildProtectedTestSuite({ specDir, outDir: join(base, "protected-suite") });
    expect(suite.ok, JSON.stringify(suite)).toBe(true);

    const frz = bindAndFreezeContract({ specDir, suiteFilePath: suite.suiteFilePath!, baseSha, deliveryCap: "EXPORT_ONLY" });
    expect(frz.ok).toBe(true);
    expect(frz.protectedDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect((frz.acceptance![0] as Record<string, unknown>).protectedDigest).toBe(frz.protectedDigest); // 程序覆盖了占位摘要
    expect(existsSync(join(specDir, "acceptance.json")) && JSON.parse(readFileSync(join(specDir, "acceptance.json"), "utf8"))[0].protectedDigest).toBe("e3b0c442"); // 原草稿不覆盖

    const prep = prepareIsolatedWorkspaces({ baseSource: srcDir, baseSha, workRoot: join(base, "work"), tasks: insp.tasks! });
    expect(prep.ok).toBe(true);
    for (const d of [...Object.values(prep.workspaces), prep.integrationDir]) {
      expect(git(d, ["remote", "-v"])).toBe(""); // 全部去 origin
      expect(git(d, ["rev-parse", "HEAD"])).toBe(baseSha);
    }

    // 模拟实现者（程序单测中用固定正确实现填充 src/server.js，真实 T3 agent 写作由 live 脚本另证）
    writeFileSync(join(prep.workspaces["task-core"]!, "src/server.js"), CORRECT_SERVER_JS, "utf8");

    const ver = await integrateAndVerify({
      baseSource: srcDir, baseSha, integrationDir: prep.integrationDir, checkWorkRoot: join(base, "verify-work"),
      workspaces: prep.workspaces, tasks: insp.tasks!, protectedSuiteFilePath: suite.suiteFilePath!,
      checks: [{ checkId: "full-suite", args: ["--test", "--test-reporter=tap", "__PROTECTED_SUITE__"] }],
      candidateServer: { appCommand: process.execPath, appArgs: ["src/server.js"], readyPath: "/api/reservations" },
      frozenAcceptance: frz.acceptance!,
      mutants: [
        { name: "m1-overlap-removed", fileRelPath: "src/server.js", find: "if (active.some((r) => overlaps(r, body)))", replace: "if (false)", expectedAcIds: ["AC-B"] },
        { name: "m2-cancel-not-freed", fileRelPath: "src/server.js", find: "const active = rows.filter((r) => r.status !== \"cancelled\");", replace: "const active = rows;", expectedAcIds: ["AC-C"] },
        { name: "m3-restart-volatile", fileRelPath: "src/server.js", find: "try { if (fs.existsSync(dbFile)) rows = JSON.parse(fs.readFileSync(dbFile, \"utf8\")); }", replace: "try { rows = []; }", expectedAcIds: ["AC-D"] },
        { name: "m4-init-503", fileRelPath: "src/server.js", find: "if (req.method === \"GET\" && url.pathname === \"/api/reservations\") {", replace: "if (req.method === \"GET\" && url.pathname === \"/api/reservations\") { if (url.searchParams.get(\"device\") === \"dev-init\") { res.statusCode=503; res.end(\"{}\"); return; }", expectedAcIds: ["AC-A"] },
      ],
      logsDir: join(base, "verify-logs"),
    });

    writeFileSync(join(ROOT, "reports/GapFix-20261228/r4-program-lib-last-ver.json"), JSON.stringify(ver, null, 2), "utf8");
    expect(ver.ok, JSON.stringify({ errors: ver.errors, acErrors: ver.acChain?.errors, logTails: ver.logTails, mutants: ver.mutants.map((m: Record<string, unknown>) => ({ name: m.name, caught: m.caught, failed: m.failedTestTitles })) })).toBe(true);
    expect(ver.candidateSha).toMatch(/^[0-9a-f]{40}$/);
    expect(ver.checksAllPass).toBe(true);
    expect(ver.acChain?.traceabilityPercent).toBe(100);
    expect(ver.mutantsAllCaught).toBe(true);
    expect(ver.mutants.length).toBe(4);
    expect(ver.mutants.every((m: Record<string, unknown>) => m.caught === true)).toBe(true);

    // 导出本地 bundle 与 patch，重入幂等保留 exported_at，独立克隆 bundle 后能启动
    const expDir = join(base, "export");
    const e1 = exportLocalArtifact({ candidateRepoDir: prep.integrationDir, candidateSha: ver.candidateSha!, baseSha, exportDir: expDir, contractId: "contract-r4-test", taskId: "task-r4-test" });
    const e2 = exportLocalArtifact({ candidateRepoDir: prep.integrationDir, candidateSha: ver.candidateSha!, baseSha, exportDir: expDir, contractId: "contract-r4-test", taskId: "task-r4-test" });
    expect(e2.reused).toBe(true);
    expect(e2.exportedAtUtc).toBe(e1.exportedAtUtc); // 首张回执时间保留
    expect(existsSync(e1.bundlePath)).toBe(true);

    const unpack = join(base, "independent-unpack");
    git(base, ["clone", "--quiet", "-b", "asef-delivery", e1.bundlePath, unpack]);
    expect(git(unpack, ["rev-parse", "HEAD"])).toBe(ver.candidateSha);

    // 越界写入保护：实现者若改了 test/ 或写域外文件，integrateAndVerify 拒收且不产生候选提交
    mkdirSync(join(prep.workspaces["task-core"]!, "test"), { recursive: true });
    writeFileSync(join(prep.workspaces["task-core"]!, "test", "hacked.test.js"), "// unauthorized test tamper", "utf8");
    const badVer = await integrateAndVerify({
      baseSource: srcDir, baseSha, integrationDir: prep.integrationDir, checkWorkRoot: join(base, "verify-bad"),
      workspaces: prep.workspaces, tasks: insp.tasks!, protectedSuiteFilePath: suite.suiteFilePath!,
      checks: [{ checkId: "full-suite", args: ["--test", "__PROTECTED_SUITE__"] }], frozenAcceptance: frz.acceptance!, logsDir: join(base, "verify-bad-logs"),
    });
    expect(badVer.ok).toBe(false);
    expect(badVer.code).toBe("INTEGRATION_OR_SCOPE_REJECTED");
    expect(git(prep.integrationDir, ["rev-parse", "HEAD"])).toBe(ver.candidateSha!); // 集成仓未再被写入

    // 源仓前后完全未变（只读纪律）
    expect(repoSnapshot(srcDir)).toEqual(srcBefore);
  }, 180000);
});
