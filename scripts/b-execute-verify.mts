// B 执行与独立验证流水线（DEV-024/E02 并行隔离开发＋Kimi Code 开发 Agent＋统筹受保护测试＋两退化＋干净目录解包实测）。
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync, readdirSync, mkdtempSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import path, { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runParallelOrSerial, type ParallelTaskSpec, type ParallelRunResult } from "../packages/runtime/src/parallel.ts";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const B_OUT = join(ROOT, "reports/Swarm/B-run");
const PROJECT_DIR = "D:/ASEF-drill/b-ticket-mvp";
const T3 = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const sha256 = (b: string | Buffer) => "sha256:" + createHash("sha256").update(b).digest("hex");

function run(cmd: string, args: string[], opts: { cwd?: string; input?: string; timeoutMs?: number; env?: Record<string, string | undefined> } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, input: opts.input, encoding: "utf8", timeout: opts.timeoutMs ?? 60000, maxBuffer: 32 * 1024 * 1024, env: opts.env ? { ...process.env, ...opts.env } as NodeJS.ProcessEnv : process.env });
  return { status: r.status, signal: r.signal, stdout: r.stdout || "", stderr: r.stderr || "" };
}
function git(cwd: string, args: string[]) {
  const r = run("git", args, { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.stderr.slice(0, 300)}`);
  return r.stdout.trim();
}
function findNpmCli(): string {
  for (const p of [path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"), "D:/nodejs/node_modules/npm/bin/npm-cli.js", "C:/Users/home/AppData/Roaming/npm/node_modules/npm/bin/npm-cli.js"]) if (existsSync(p)) return p;
  throw new Error("npm-cli.js not found");
}
const NPM_CLI = findNpmCli();
function npmRun(cwd: string, args: string[], timeoutMs = 120000, extraEnv?: Record<string, string | undefined>) {
  return run(process.execPath, [NPM_CLI, ...args], { cwd, timeoutMs, env: extraEnv });
}
function tapCounts(text: string) {
  // 兼容 node:test TAP 输出（# pass N）与 Node 24 默认 spec 输出（ℹ pass N）
  const pAll = [...text.matchAll(/(?:^|\r?\n)\s*[#ℹ]\s*pass\s+(\d+)/g)].map((m) => Number(m[1]));
  const fAll = [...text.matchAll(/(?:^|\r?\n)\s*[#ℹ]\s*fail\s+(\d+)/g)].map((m) => Number(m[1]));
  return { pass: pAll.length ? pAll[pAll.length - 1]! : 0, fail: fAll.length ? fAll[fAll.length - 1]! : 0 };
}
function t3Prompt(cwd: string, prompt: string, threadId?: string) {
  const args = threadId
    ? [T3, "thread", "send", threadId, "-", "--wait", "--json"]
    : [T3, "thread", "start", cwd, "-", "--provider", "acpRegistry_kimicode", "--model", "kimi-code/k3.1-pro,thinking", "--wait", "--json"];
  const r = run(process.execPath, args, { cwd, input: prompt, timeoutMs: 420000 });
  let id = threadId ?? "";
  if (!threadId) { try { id = JSON.parse(r.stdout || "{}").threadId ?? ""; } catch { /* ignore */ } }
  let text = "";
  if (id) {
    const sh = run(process.execPath, [T3, "thread", "show", id, "--messages", "20", "--json"], { timeoutMs: 30000 });
    try {
      const j = JSON.parse(sh.stdout || "{}");
      text = String((j.messages || []).filter((m: { role: string }) => m.role === "assistant").pop()?.text ?? "");
    } catch { /* ignore */ }
  }
  return { threadId: id, text, exit: r.status, stderrTail: r.stderr.slice(-400) };
}

const API_PROMPT = [
  "你是后端开发 Agent（Kimi Code）。本项目 H1/H2 已由用户签署批准，你负责后端任务 task-B-API。",
  "【严格写域】只允许在当前目录的 src/ 子目录下创建或修改文件！严禁修改或创建 src/ 以外的任何文件（禁止碰 package.json、package-lock.json、web/、config.example.json、.gitignore，尤其禁止创建 test/ 目录！）。若需自测，请把临时脚本放在系统临时目录（如 C:/Users/home/AppData/Local/Temp）运行并在完成后删除，不要留在仓库目录里。完成后确保 git status --short 只显示 src/ 下的文件。",
  "【运行环境与依赖】Node 24（>=24.0.0），package.json 已设定 \"type\":\"commonjs\"。只准用 Node 内置模块：node:http、node:sqlite（const { DatabaseSync } = require('node:sqlite')）、node:fs、node:path、node:crypto。零外部 npm 包！",
  "【必须实现的文件与入口】",
  "1. src/server.js：CommonJS 模块，导出 function createApp(options)，其中 options 可选 { dbPath }。createApp 返回一个已配置好路由但尚未 listen 的 http.Server 实例。dbPath 取值优先级：options.dbPath > process.env.TICKET_DB_PATH > path.join(process.cwd(), 'data', 'tickets.db')；打开前 fs.mkdirSync(path.dirname(dbPath), { recursive: true })，自动建表 tickets（字段 id TEXT PRIMARY KEY、title TEXT NOT NULL、status TEXT NOT NULL、creator TEXT NOT NULL、assignee TEXT 可空）。在 server.on('close', ...) 时关闭 SQLite db.close() 防句柄泄漏。",
  "   同时支持 CLI 直接启动：if (require.main === module) { const app = createApp(); const port = Number(process.env.PORT || 4173); app.listen(port, '127.0.0.1', ...); }（监听 127.0.0.1）。",
  "2. src/reset-data.js：供 package.json 的 npm run reset:data 调用（node src/reset-data.js），打开同一 dbPath 并 DELETE FROM tickets 清空全部工单（保持空表结构），执行后关闭 db 并退出码 0。",
  "3. 静态页面：GET / 与 GET /index.html 读取 path.join(__dirname, '..', 'web', 'index.html') 并以 200 + content-type: text/html; charset=utf-8 返回；若文件暂不存在返回简易 HTML 占位页（200），确保后端独立运行时页面接口也不报错。",
  "【固定 HTTP API 契约（响应必须 JSON，content-type application/json；测试逐字段断言）】",
  "- GET /api/tickets → 200 { ok: true, tickets: [...] }（数组，元素字段含 id:string, title:string, status:string, creator:string, assignee:string|null，顺序稳定如按 rowid 升序）。",
  "- POST /api/tickets，body JSON { title, creator }：若 title 不是字符串或 title.trim()==='' → 返回 400 { ok:false, code:'TITLE_REQUIRED' }（且不写库）；creator 若非非空字符串则默认 '甲'。合法时生成唯一 id（如 crypto.randomUUID()），插入 status='待处理'、assignee=null → 返回 200 { ok:true, ticket:{ id, title, status:'待处理', creator, assignee:null } }。",
  "- POST /api/tickets/:id/claim，body { member }（member 非空字符串否则 400）：先用 SELECT 查 id，不存在 → 404 { ok:false, code:'NOT_FOUND' }；存在则用单条原子 SQL 更新：UPDATE tickets SET assignee = ?, status = '处理中' WHERE id = ? AND status = '待处理' AND assignee IS NULL 并检查返回 info.changes === 1（node:sqlite 同步执行单语句原子，防并发双成功）：changes===1 → 重新查询该 ticket 返回 200 { ok:true, ticket }（ticket.assignee===member、ticket.status==='处理中'）；changes!==1（说明并发下已被别人抢走或当前非待处理）→ 重新查询当前 ticket 返回 409 { ok:false, code:'CLAIM_CONFLICT', ticket: 当前ticket }（code 必须精确等于字符串 'CLAIM_CONFLICT'！）。",
  "- POST /api/tickets/:id/complete，body { member }：id 不存在 → 404 { ok:false, code:'NOT_FOUND' }；若当前 status==='处理中' 且 assignee===member → 更新为 status='已完成' 返回 200 { ok:true, ticket }（处理人保持 member）；若 status==='处理中' 但 assignee!==member → 403 { ok:false, code:'NOT_ASSIGNEE' }（状态不得改变）；若 status 不是处理中（如待处理或已完成）→ 409 { ok:false, code:'INVALID_STATE' }。",
  "- 请求 body 解析需容错（空串或非 JSON 按 {} 处理以返回 4xx 而非崩溃）；路径参数 :id 需 decodeURIComponent。",
  "完成后用 node --check src/server.js 和 node --check src/reset-data.js 自测语法，并在系统临时目录用 createApp({ dbPath: 临时文件 }) 简单自测几个接口（自测完删临时脚本与临时 db），最后回复改了哪些 src/ 文件及自测结论。",
].join("\n");

const WEB_PROMPT = [
  "你是前端开发 Agent（Kimi Code）。本项目 H1/H2 已获用户签署批准，你负责前端单页任务 task-B-WEB。",
  "【严格写域】只允许在当前目录的 web/ 子目录下创建/修改文件！推荐只创建一个文件 web/index.html（HTML+CSS+JS 全部内联）。严禁创建或修改 web/ 以外的任何文件（禁止碰 package.json、src/、test/、config.example.json 等，git status --short 只能有 web/ 下文件）。",
  "【后端接口契约（页面用 fetch 调这些同源接口，已实现）】",
  "- GET /api/tickets → 200 { ok:true, tickets:[{ id, title, status, creator, assignee }] }（status 为 '待处理'/'处理中'/'已完成'，未认领 assignee 为 null）",
  "- POST /api/tickets（JSON { title, creator }）→ 200 { ok:true, ticket }；标题为空/纯空格时后端返回 400 { ok:false, code:'TITLE_REQUIRED' }",
  "- POST /api/tickets/<encodeURIComponent(id)>/claim（JSON { member }）→ 成功 200 { ok:true, ticket }；冲突 409 { ok:false, code:'CLAIM_CONFLICT', ticket }",
  "- POST /api/tickets/<encodeURIComponent(id)>/complete（JSON { member }）→ 成功 200；非认领人 403 { ok:false, code:'NOT_ASSIGNEE' }；状态不符 409 { ok:false, code:'INVALID_STATE' }",
  "【DOM 与交互契约（独立受保护浏览器测试按这些精确 id/属性自动操作，必须完全一致！）】",
  "1. 成员选择器：<select id=\"member-select\">，里面必须有 <option value=\"甲\">、<option value=\"乙\">、<option value=\"丙\">（默认选中甲）。",
  "2. 标题输入框：<input id=\"title-input\" type=\"text\">。",
  "3. 登记按钮：<button id=\"create-btn\">。点击时取 title-input.value 和 member-select.value（作为 creator）调 POST /api/tickets；非 2xx 把失败原因写入 #notice（含「标题」字样，例如「标题不能为空，请填写故障标题」）；2xx 则重新拉 GET /api/tickets 刷新列表并把成功提示写入 #notice。",
  "4. 提示区：<div id=\"notice\">，页面初始渲染后 textContent 必须为空字符串（初始不要预填提示文字）。每次用户操作把本次结果或错误原因写入 notice.textContent（空标题含「标题」；认领冲突含「冲突」，如「认领冲突：该工单已被他人认领」；非认领人完成含「只有认领人才能完成」或响应 code）。",
  "5. 工单列表容器：<div id=\"ticket-list\"></div>。页面打开（DOMContentLoaded）时自动 fetch GET /api/tickets 渲染。每个工单渲染一个带 data-ticket-id=\"<工单id>\" 属性的元素，其内部必须有：",
  "   - 显示标题的元素/文本（含 title）；",
  "   - 带 data-role=\"status\" 属性的元素（如 <span data-role=\"status\">待处理</span>，textContent 恰好为 待处理 / 处理中 / 已完成 三者之一）；",
  "   - 带 data-role=\"assignee\" 属性的元素（已认领时 textContent 含 assignee 如 甲，未认领时为 未认领）；",
  "   - <button data-action=\"claim\">认领</button>：点击时用当前 member-select.value 作为 member 调 POST .../claim；无论成功或失败最后都重新拉取 GET /api/tickets 刷新列表；若响应非 2xx，把含「冲突」的说明写入 #notice（在刷新完成后保持显示提示，不要被列表刷新清掉！）。",
  "   - <button data-action=\"complete\">完成</button>：点击时用当前 member-select.value 作为 member 调 POST .../complete；同样刷新列表并在失败时把具体失败原因写入 #notice（如「失败：只有认领人才能完成此工单（NOT_ASSIGNEE）」）。",
  "6. 纯前端交互无整页跳转（不 form submit 默认刷新页面，按钮用 type=\"button\" 或阻止默认提交）。样式清爽易读即可，展示标题、状态、处理人和按钮清晰可辨。",
  "完成后检查 web/index.html 包含上述全部 id（member-select、title-input、create-btn、notice、ticket-list）与 data-role/data-action 属性，回复完成摘要。",
].join("\n");

async function main() {
  // 0. 核验 H1/H2 引擎与 T3 都已 approve
  for (const d of ["h1-24h", "h2-24h"]) {
    const s = JSON.parse(readFileSync(join(B_OUT, d, "engine-state.json"), "utf8"));
    if (s.status !== "DECIDED_SYNCED" || s.finalChoice !== "approve" || s.executionHold !== false) throw new Error(`${d} engine not approved: ${s.status}/${s.finalChoice}`);
    const show = JSON.parse(run(process.execPath, [T3, "workflow", "show", s.channelRefs[0].externalRef, "--json"]).stdout);
    const gr = show.steps.find((x: { name: string }) => x.name === "gate")?.result as { choice?: string } | null;
    if (show.run.status !== "completed" || gr?.choice !== "approve") throw new Error(`${d} T3 not completed approve`);
  }

  const meta = JSON.parse(readFileSync(join(B_OUT, "b-meta-formal.json"), "utf8"));
  const hb = JSON.parse(readFileSync(join(B_OUT, "b-h2-bundle.json"), "utf8"));
  const scaffoldSha = hb.scaffoldSha as string;
  const [apiContract, webContract] = hb.contracts as Array<Record<string, any>>;

  for (const sub of ["work", "delivery", "mutants", "e2e-shots"]) { mkdirSync(join(B_OUT, sub), { recursive: true }); }
  const workRoot = join(B_OUT, "work");
  const apiWork = join(workRoot, "api-work");
  const webWork = join(workRoot, "web-work");
  const integrationDir = join(workRoot, "integration");
  for (const d of [apiWork, webWork, integrationDir]) {
    rmSync(d, { recursive: true, force: true });
    git(workRoot, ["clone", "--quiet", PROJECT_DIR, d]);
    git(d, ["checkout", "--quiet", "-b", "work-branch", scaffoldSha]);
    git(d, ["remote", "remove", "origin"]); // 防沿 git origin 越界回写源仓
    run(process.execPath, [T3, "project", "add", d, "--title", "B isolated work " + path.basename(d)], { timeoutMs: 30000 });
  }

  const logsDir = join(B_OUT, "logs");
  mkdirSync(logsDir, { recursive: true });
  const threadIds: Record<string, string | undefined> = { api: undefined, web: undefined };
  const kimiCalls: Array<Record<string, unknown>> = [];
  const parallelRuns: ParallelRunResult[] = [];

  async function callKimi(key: "api" | "web", prompt: string): Promise<void> {
    const r = t3Prompt(key === "api" ? apiWork : webWork, prompt, threadIds[key]);
    if (!threadIds[key] && r.threadId) threadIds[key] = r.threadId;
    kimiCalls.push({ key, threadId: r.threadId, exit: r.exit, at: new Date().toISOString(), replyTail: r.text.slice(0, 400), stderrTail: r.stderrTail });
  }

  const makeTask = (key: "api" | "web", prompt: string): ParallelTaskSpec => ({
    taskId: key === "api" ? "task-B-API" : "task-B-WEB",
    writePaths: [key === "api" ? "src" : "web"],
    workDir: key === "api" ? apiWork : webWork,
    isolation: {
      port: key === "api" ? 52201 : 52202,
      tmpDir: join(os.tmpdir(), `b-e02-${key}-tmp`),
      dbPath: join(os.tmpdir(), `b-e02-${key}-tickets.db`),
      cacheDir: join(os.tmpdir(), `b-e02-${key}-cache`),
    },
    run: async () => { await callKimi(key, prompt); },
  });

  const integrateFn = async (ctx: { workDir: string; filesChanged: string[]; integrationDir: string }) => {
    for (const rel of ctx.filesChanged) {
      const src = path.join(ctx.workDir, rel);
      const dst = path.join(ctx.integrationDir, rel);
      if (existsSync(src)) {
        mkdirSync(path.dirname(dst), { recursive: true });
        cpSync(src, dst, { recursive: true });
      } else if (existsSync(dst)) {
        rmSync(dst, { recursive: true, force: true });
      }
    }
    return { ok: true };
  };

  const runChecksOnCandidate = async (attemptNo: number) => {
    const vd = join(workRoot, `verify-attempt-${attemptNo}`);
    rmSync(vd, { recursive: true, force: true });
    git(workRoot, ["clone", "--quiet", PROJECT_DIR, vd]);
    git(vd, ["remote", "remove", "origin"]);
    // 只把集成产物 src/ 与 web/ 复制进独立验证副本（不复制实现者 worktree 里任何其他文件）
    for (const sub of ["src", "web"]) {
      const from = path.join(integrationDir, sub);
      if (existsSync(from)) cpSync(from, join(vd, sub), { recursive: true });
    }
    git(vd, ["add", "-A"]);
    const st = git(vd, ["status", "--porcelain"]);
    if (st) git(vd, ["-c", "user.email=a@b", "-c", "user.name=A", "commit", "--quiet", "-m", `candidate attempt ${attemptNo}`]);
    const candSha = git(vd, ["rev-parse", "HEAD"]);

    // 注入统筹受保护测试（实现者从未见过）
    mkdirSync(join(vd, "test"), { recursive: true });
    cpSync(join(B_OUT, "protected-tests/b-protected.test.js"), join(vd, "test/b-protected.test.js"));
    cpSync(join(B_OUT, "protected-tests/e2e-browser.mjs"), join(vd, "test/e2e-browser.mjs"));

    const tApi = npmRun(vd, ["test"], 120000);
    const tapApi = tApi.stdout + tApi.stderr;
    writeFileSync(join(logsDir, `attempt-${attemptNo}-npm-test.log.txt`), tapApi, "utf8");
    const cApi = tapCounts(tapApi);
    const apiOk = tApi.status === 0 && cApi.fail === 0 && cApi.pass >= 6;

    let e2eOk = false, tapE2e = "", e2eStatus = -1;
    if (apiOk) {
      const shotDir = join(B_OUT, "e2e-shots", `attempt-${attemptNo}`);
      const tE2e = npmRun(vd, ["run", "test:e2e"], 180000, { B_E2E_SHOT_DIR: shotDir });
      tapE2e = tE2e.stdout + tE2e.stderr;
      writeFileSync(join(logsDir, `attempt-${attemptNo}-npm-run-test-e2e.log.txt`), tapE2e, "utf8");
      e2eStatus = tE2e.status ?? -1;
      e2eOk = e2eStatus === 0;
    } else {
      writeFileSync(join(logsDir, `attempt-${attemptNo}-npm-run-test-e2e.log.txt`), "(skipped because npm test failed)", "utf8");
    }

    return { vd, candSha, apiOk, e2eOk, pass: cApi.pass, fail: cApi.fail, apiExit: tApi.status, e2eExit: e2eStatus, apiTail: tapApi.slice(-2000), e2eTail: tapE2e.slice(-1200) };
  };

  // ── 预算循环（最多 3 次尝试；第 1 次并行 isolated，后续修复失败的侧）──
  let attempt = 0;
  let lastInfo: Awaited<ReturnType<typeof runChecksOnCandidate>> | null = null;

  while (attempt < 3) {
    attempt++;
    let scopeTasks: ParallelTaskSpec[];
    if (attempt === 1) {
      scopeTasks = [makeTask("api", API_PROMPT), makeTask("web", WEB_PROMPT)];
    } else {
      // 根据上一轮失败反馈决定修哪侧（或两侧）
      const fb = lastInfo ? `上次独立受保护测试未通过（npm test exit=${lastInfo.apiExit}, e2e exit=${lastInfo.e2eExit}）。测试输出尾部摘要：\n${(lastInfo.fail > 0 || !lastInfo.apiOk ? lastInfo.apiTail : lastInfo.e2eTail).slice(0, 1400)}\n请修复你负责目录内的代码问题，仍严格遵守只写自己目录、不改其他文件的红线。` : "请检查并补全实现。";
      const needApi = !lastInfo || !lastInfo.apiOk || lastInfo.fail > 0;
      const apiFilesOk = existsSync(join(apiWork, "src", "server.js"));
      const webFilesOk = existsSync(join(webWork, "web", "index.html"));
      scopeTasks = [];
      if (!webFilesOk) scopeTasks.push(makeTask("web", WEB_PROMPT + "\n\n" + fb));
      if (apiFilesOk && (needApi || scopeTasks.length === 0)) scopeTasks.push(makeTask("api", fb));
      if (scopeTasks.length === 0) scopeTasks.push(makeTask("web", fb));
    }

    const pr = await runParallelOrSerial({
      mode: attempt === 1 ? "isolated" : "serial",
      specPackageHash: meta.packageHash,
      frozenSpecPackage: true,
      h1BaselineApprovalRef: "DEV-024",
      tasks: scopeTasks,
      integrationDir,
      integrate: integrateFn,
    });
    parallelRuns.push(pr);
    writeFileSync(join(logsDir, `e02-parallel-attempt-${attempt}.json`), JSON.stringify(pr, null, 2), "utf8");

    lastInfo = await runChecksOnCandidate(attempt);
    console.log(`attempt ${attempt}: modeUsed=${pr.modeUsed} maxConc=${pr.maxConcurrentActive} overlapMs=${pr.overlapMs} apiOk=${lastInfo.apiOk} (${lastInfo.pass}/${lastInfo.pass + lastInfo.fail}) e2eOk=${lastInfo.e2eOk}`);
    if (lastInfo.apiOk && lastInfo.e2eOk) break;
  }

  const lv = lastInfo!;
  if (!lv || !lv.apiOk || !lv.e2eOk) {
    writeFileSync(join(B_OUT, "b-execution-failed.json"), JSON.stringify({ ok: false, attempts: attempt, kimiCalls, parallelRuns, lastVerify: lv }, null, 2), "utf8");
    console.log(JSON.stringify({ outcome: "B_EXECUTION_FAILED_AFTER_BUDGET", attempts: attempt, lastVerify: lv, kimiCalls }, null, 2));
    process.exit(5);
  }

  // ── 导出集成候选到干净仓库（含交付自带测试、README 运行说明，无 node_modules/db）──
  const deliverRepo = join(B_OUT, "delivery", "b-ticket-mvp-repo");
  rmSync(deliverRepo, { recursive: true, force: true });
  git(B_OUT, ["clone", "--quiet", PROJECT_DIR, deliverRepo]);
  git(deliverRepo, ["remote", "remove", "origin"]);
  for (const sub of ["src", "web"]) {
    const from = path.join(integrationDir, sub);
    if (existsSync(from)) cpSync(from, join(deliverRepo, sub), { recursive: true });
  }
  mkdirSync(join(deliverRepo, "test"), { recursive: true });
  cpSync(join(B_OUT, "protected-tests/b-protected.test.js"), join(deliverRepo, "test/b-protected.test.js"));
  cpSync(join(B_OUT, "protected-tests/e2e-browser.mjs"), join(deliverRepo, "test/e2e-browser.mjs"));

  const readme = [
    "# 故障处理小工具 MVP（B 场景交付原型）",
    "",
    "## 运行时与依赖",
    `- Node.js >= 24.0.0（本次验收实测版本：\`${process.version}\`），使用内置 \`node:http\` 与 \`node:sqlite\`，**零外部 npm 依赖**。`,
    "- 浏览器端到端测试（`npm run test:e2e`）使用本机 Microsoft Edge（headless 模式自动驱动）。",
    "",
    "## 安装与启动",
    "```bash",
    "npm ci",
    "npm start",
    "```",
    "- 默认启动地址：`http://127.0.0.1:4173`（页面 `/`，接口 `/api/tickets`）。",
    "- 自定义端口或数据库位置：设置环境变量 `PORT` 与 `TICKET_DB_PATH`（示例配置见 `config.example.json`）。",
    "",
    "## 停止方法",
    "- 前台运行按 `Ctrl+C` 停止；脚本启动可结束对应 `node src/server.js` 进程。停止后数据保留在 SQLite 文件中，再次 `npm start` 自动恢复。",
    "",
    "## 数据初始化与重置",
    "- 首次启动自动创建 SQLite 数据库与表，初始为空列表。",
    "- 重置为空列表：执行 `npm run reset:data`（清空 `tickets` 表，恢复初始空状态）。",
    "- 或直接删除数据文件 `data/tickets.db` 后重启。",
    "",
    "## 测试",
    "- `npm test`：运行 `node --test test/b-protected.test.js`（接口、空标题拒绝、唯一 ID、并发认领仅一人成功、状态权限、重启持久化）。",
    "- `npm run test:e2e`：运行 `node test/e2e-browser.mjs`（真实浏览器登记/认领/冲突/完成与后端进程重启后页面刷新核对落库）。",
    "",
  ].join("\n");
  writeFileSync(join(deliverRepo, "README.md"), readme, "utf8");
  git(deliverRepo, ["add", "-A"]);
  git(deliverRepo, ["-c", "user.email=asef@local", "-c", "user.name=ASEF", "commit", "--quiet", "-m", "feat: B MVP ticket progress tracker (parallel isolated tasks integrated & verified)"]);
  const finalSha = git(deliverRepo, ["rev-parse", "HEAD"]);

  const bundlePath = join(B_OUT, "delivery", "b-ticket-mvp.bundle");
  rmSync(bundlePath, { force: true });
  git(deliverRepo, ["bundle", "create", bundlePath, "--all"]);
  const bundleSha = sha256(readFileSync(bundlePath));
  const patchText = git(deliverRepo, ["diff", scaffoldSha, finalSha]);
  const patchPath = join(B_OUT, "delivery", "b-from-scaffold.patch");
  writeFileSync(patchPath, patchText, "utf8");

  // ── 退化 1：移除并发保护变体（在独立副本改 SQL 守卫）──
  const m1Dir = join(B_OUT, "mutants", "m1-no-concurrency-guard");
  rmSync(m1Dir, { recursive: true, force: true });
  git(B_OUT, ["clone", "--quiet", deliverRepo, m1Dir]);
  git(m1Dir, ["checkout", "--quiet", finalSha]);
  git(m1Dir, ["remote", "remove", "origin"]);
  const m1Info = injectMutantNoConcurrency(m1Dir);
  const m1Run = npmRun(m1Dir, ["test"], 120000);
  const m1Tap = m1Run.stdout + m1Run.stderr;
  writeFileSync(join(logsDir, "mutant1-no-concurrency-guard.tap.txt"), m1Tap, "utf8");
  const m1Counts = tapCounts(m1Tap);
  const m1NotOk = m1Tap.split(/\r?\n/).filter((l) => /^not ok/m.test(l));

  // ── 退化 2：改用内存存储变体（DatabaseSync 路径换成 ":memory:"）──
  const m2Dir = join(B_OUT, "mutants", "m2-in-memory-storage");
  rmSync(m2Dir, { recursive: true, force: true });
  git(B_OUT, ["clone", "--quiet", deliverRepo, m2Dir]);
  git(m2Dir, ["checkout", "--quiet", finalSha]);
  git(m2Dir, ["remote", "remove", "origin"]);
  const m2Info = injectMutantMemoryOnly(m2Dir);
  const m2Run = npmRun(m2Dir, ["test"], 120000);
  const m2Tap = m2Run.stdout + m2Run.stderr;
  writeFileSync(join(logsDir, "mutant2-in-memory-storage.tap.txt"), m2Tap, "utf8");
  const m2Counts = tapCounts(m2Tap);
  const m2NotOk = m2Tap.split(/\r?\n/).filter((l) => /^not ok/m.test(l));

  // ── 干净目录解包复验（git bundle → 全新临时目录 clone → npm ci → npm test → 单命令 npm start → 停止 → npm run test:e2e）──
  const cleanParent = fsMkdtemp("b-clean-unpack-");
  const cleanDir = path.join(cleanParent, "b-ticket-mvp");
  git(cleanParent, ["clone", "--quiet", bundlePath, cleanDir]);
  git(cleanDir, ["remote", "remove", "origin"]);

  const ciRun = npmRun(cleanDir, ["ci", "--no-audit", "--no-fund", "--offline"], 120000);
  const cleanTestRun = npmRun(cleanDir, ["test"], 120000);
  const cleanTap = cleanTestRun.stdout + cleanTestRun.stderr;
  writeFileSync(join(logsDir, "clean-unpack-npm-test.log.txt"), cleanTap, "utf8");

  // npm start 单命令启动 + 停止实测
  const startProbe = await probeNpmStart(cleanDir, 52337);

  const cleanE2eShots = join(B_OUT, "e2e-shots", "clean-unpack");
  const cleanE2eRun = npmRun(cleanDir, ["run", "test:e2e"], 180000, { B_E2E_SHOT_DIR: cleanE2eShots });
  writeFileSync(join(logsDir, "clean-unpack-e2e.log.txt"), cleanE2eRun.stdout + cleanE2eRun.stderr, "utf8");

  try { rmSync(cleanParent, { recursive: true, force: true }); } catch { /* ignore cleanup */ }

  const srcTree = collectSrcTreeSha(deliverRepo);
  const summary = {
    at: new Date().toISOString(), scenario: "B", deliveryTarget: "EXPORT_ONLY",
    h1: { decisionId: "B-FORMAL-H1-24H-20261226", choice: "approve" },
    h2: { decisionId: "B-FORMAL-H2-24H-20261226", choice: "approve" },
    specPackageHash: meta.packageHash, designAgent: meta.designAgent,
    scaffoldSha, finalCandidateSha: finalSha,
    deliverRepo, bundlePath, bundleSha256: bundleSha, patchPath, patchSha256: sha256(readFileSync(patchPath)), sourceTreeSha256: srcTree,
    devHarness: "Kimi Code (acpRegistry_kimicode / kimi-code/k3.1-pro,thinking)",
    kimiThreads: threadIds, kimiCallCount: kimiCalls.length,
    parallelProof: {
      attempt1ModeUsed: parallelRuns[0]?.modeUsed, attempt1FallbackReason: parallelRuns[0]?.fallbackReason,
      maxConcurrentActive: parallelRuns[0]?.maxConcurrentActive, overlapMs: parallelRuns[0]?.overlapMs, overlapProven: parallelRuns[0]?.overlapProven,
      integratorCount: parallelRuns[0]?.integratorCount,
      taskWindows: parallelRuns[0]?.tasks.map((t) => ({ taskId: t.taskId, startMs: t.startMs, endMs: t.endMs, filesChanged: t.filesChanged, scopeOk: t.scopeOk, integrated: t.integrated })),
      h1BaselineApprovalRef: "DEV-024",
    },
    attemptsUsed: attempt,
    candidateProtectedVerification: { npmTestPass: lv.pass, npmTestFail: lv.fail, npmTestExit: lv.apiExit, npmRunTestE2eExit: lv.e2eExit, passed: lv.apiOk && lv.e2eOk, candSha: lv.candSha },
    mutants: {
      mutant1RemoveConcurrencyGuard: { transform: m1Info, exitCode: m1Run.status, caught: m1Run.status !== 0, ...m1Counts, notOkLines: m1NotOk.slice(0, 8) },
      mutant2InMemoryStorage: { transform: m2Info, exitCode: m2Run.status, caught: m2Run.status !== 0, ...m2Counts, notOkLines: m2NotOk.slice(0, 8), persistenceTestFailed: /B-P4|重启/.test(m2NotOk.join("\n")) },
    },
    cleanUnpackVerification: {
      clonedFromBundle: true, npmCiExit: ciRun.status, npmTestExit: cleanTestRun.status, npmTestPass: tapCounts(cleanTap).pass, npmTestFail: tapCounts(cleanTap).fail,
      npmStartProbe: startProbe, npmRunTestE2eExit: cleanE2eRun.status,
      passed: ciRun.status === 0 && cleanTestRun.status === 0 && startProbe.passed && cleanE2eRun.status === 0,
      e2eShotsDir: cleanE2eShots,
    },
    boundaries: { prodVerified: false, remoteBusinessPush: 0, mergeToRemote: 0, deploy: 0 },
  };

  const allOk = summary.candidateProtectedVerification.passed
    && summary.parallelProof.maxConcurrentActive === 2 && summary.parallelProof.overlapProven && (summary.parallelProof.overlapMs ?? 0) > 0 && summary.parallelProof.integratorCount === 1
    && summary.mutants.mutant1RemoveConcurrencyGuard.caught
    && summary.mutants.mutant2InMemoryStorage.caught
    && summary.cleanUnpackVerification.passed;

  (summary as Record<string, unknown>).allMachineChecksPass = allOk;
  writeFileSync(join(B_OUT, "b-execution-summary.json"), JSON.stringify(summary, null, 2), "utf8");
  console.log(JSON.stringify(summary, null, 2));
  process.exit(allOk ? 0 : 11);
}

function fsMkdtemp(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

function injectMutantNoConcurrency(dir: string): string {
  const srcDir = path.join(dir, "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".js"));
  for (const f of files) {
    const fp = path.join(srcDir, f);
    let t = readFileSync(fp, "utf8");
    const orig = t;
    // 1) 去掉 SQL 中并发原子守卫条件（assignee IS NULL / status = '待处理'）
    t = t.replace(/\s+AND\s+assignee\s+IS\s+NULL/gi, "");
    t = t.replace(/assignee\s+IS\s+NULL\s+AND\s+/gi, "");
    t = t.replace(/WHERE\s+assignee\s+IS\s+NULL/gi, "WHERE 1=1");
    // 2) 若守卫在 JS 层判断当前 assignee/status 后才更新，把条件中的 status==='待处理' / !assignee 判断放开为恒真
    if (t === orig) {
      t = t.replace(/\.status\s*===\s*['"]待处理['"]/g, "true");
      t = t.replace(/\.status\s*!==\s*['"]待处理['"]/g, "false");
    }
    if (t !== orig) { writeFileSync(fp, t, "utf8"); return `modified src/${f}: removed concurrency guard predicates`; }
  }
  // 3) 最后兜底：把 changes 计数检查恒置为成功（绕过互斥结果校验）
  for (const f of files) {
    const fp = path.join(srcDir, f);
    const t = readFileSync(fp, "utf8");
    const nt = t.replace(/\.changes\s*===\s*1/g, "true").replace(/\.changes\s*>\s*0/g, "true");
    if (nt !== t) { writeFileSync(fp, nt, "utf8"); return `modified src/${f}: forced changes-check to true (bypass mutex result)`; }
  }
  throw new Error("could not inject concurrency-guard mutant — inspect candidate SQL manually");
}

function injectMutantMemoryOnly(dir: string): string {
  const srcDir = path.join(dir, "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".js"));
  for (const f of files) {
    const fp = path.join(srcDir, f);
    const t = readFileSync(fp, "utf8");
    if (!t.includes("DatabaseSync")) continue;
    // 把所有 new DatabaseSync( ... ) 的数据库路径参数替换为 ':memory:'
    const nt = t.replace(/new\s+DatabaseSync\s*\(\s*[^)]+\)/g, 'new DatabaseSync(":memory:")');
    if (nt !== t) { writeFileSync(fp, nt, "utf8"); return `modified src/${f}: DatabaseSync opened with ':memory:' (volatile RAM store)`; }
  }
  throw new Error("could not inject in-memory storage mutant");
}

function collectSrcTreeSha(dir: string): string {
  const entries: string[] = [];
  const walk = (sub: string) => {
    for (const e of readdirSync(path.join(dir, sub), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === ".git" || e.name === "node_modules" || e.name === "data") continue;
      const rel = sub ? `${sub}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.isFile()) entries.push(rel + ":" + sha256(readFileSync(path.join(dir, rel))));
    }
  };
  walk("");
  return sha256(entries.join("\n"));
}

async function probeNpmStart(cwd: string, port: number): Promise<{ passed: boolean; httpApiStatus?: number; pageStatus?: number; detail: string }> {
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [NPM_CLI, "start"], { cwd, env: { ...process.env, PORT: String(port), TICKET_DB_PATH: path.join(cwd, `data`, `probe-${port}.db`) }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = "";
  child.stdout?.on("data", (d) => { out += d.toString("utf8"); });
  child.stderr?.on("data", (d) => { out += d.toString("utf8"); });
  let apiStatus = 0, pageStatus = 0;
  try {
    for (let i = 0; i < 50; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/tickets`);
        if (r.status === 200) {
          apiStatus = r.status;
          const pr = await fetch(`http://127.0.0.1:${port}/`);
          pageStatus = pr.status;
          const html = await pr.text();
          if (html.includes("ticket-list")) break;
        }
      } catch { /* retry */ }
      await new Promise((r) => setTimeout(r, 150));
    }
  } finally {
    try { spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  }
  return { passed: apiStatus === 200 && pageStatus === 200, httpApiStatus: apiStatus, pageStatus, detail: `npm start HTTP /api/tickets=${apiStatus} page=${pageStatus}` };
}

main().catch((e) => { console.error(e); process.exit(1); });
