// A1 正式送验/复验证据采集（DEV-033 R2 修正版）：
// - 独立 OpenCode Harness 评审（可选 --with-review；历史已签评审不重跑覆盖）；
// - 真实 Edge 375px CDP：location.hash 用 normalizeLocationHash 归一（"#success" 去 "#"）；
// - 受控服务端响应延迟代理（不改候选源码），页面内 MutationObserver + performance.now() 记录成功状态首次可见时刻，
//   用 evaluateDeadlineMs 真实判定 ≤3000ms 门限（慢响应 3350ms 案例必须被判超时 FAIL 才算门限有效）。
// - 默认输出到非历史签署文件，绝不覆盖 evidence-for-h3.json（历史签署保留）。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { judgeA1LoginCase, evaluateDeadlineMs, A1_DEADLINE_MS } from "./lib/a1-timing.mts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FORMAL = join(ROOT, "reports/Swarm/A1-formal");
const DRILL = process.env.ASEF_A1_DRILL_REPO ?? "D:/ASEF-drill/repair-demo";
const T3_LAUNCHER = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const EDGE_EXE = process.env.EDGE_EXE ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";

function git(cwd: string, args: string[]) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(r.stderr);
  return (r.stdout || "").trim();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runOpenCodeReview(patchPath: string) {
  const reviewDir = join(FORMAL, "review-opencode-a1-recheck");
  rmSync(reviewDir, { recursive: true, force: true });
  spawnSync("git", ["clone", "--quiet", DRILL, reviewDir], { encoding: "utf8", timeout: 30000 });
  git(reviewDir, ["apply", "--whitespace=nowarn", patchPath]);
  spawnSync(process.execPath, [T3_LAUNCHER, "project", "add", reviewDir, "--title", "ASEF A1 recheck OpenCode review"], { encoding: "utf8", timeout: 30000 });

  const prompt = `你是独立于实现者的验收评审 Harness（OpenCode）。当前目录已应用候选补丁。\n请独立执行：\n1. 运行 node --test test/server.test.js 确认后端回归通过。\n2. 运行 git diff 审查改动：是否只改 web/app.js、逻辑是否正确、无硬编码作弊。\n3. 静态审查 web/app.js：375px 是否只绑一个 click 监听、失败分支是否显示服务端 message。\n不要修改仓库任何文件，不要留临时文件。\n最后只输出 JSON（可带 \`\`\`json 围栏）：{ "verdict": "PASS" 或 "FAIL", "diffScopeOk": true 或 false, "testsPass": true 或 false, "reasons": ["..."] }`;
  const r = spawnSync(process.execPath, [
    T3_LAUNCHER, "thread", "start", reviewDir, "-", "--provider", "opencode",
    "--model", "opencode/glm-5.3-flash", "--wait", "--json",
  ], { input: prompt, encoding: "utf8", timeout: 240000, maxBuffer: 16 * 1024 * 1024 });

  let threadId = "";
  try { threadId = JSON.parse(r.stdout || "{}").threadId ?? ""; } catch { /* ignore */ }
  if (!threadId) throw new Error("OpenCode review thread failed: " + (r.stderr || r.stdout || "").slice(0, 300));
  const sh = spawnSync(process.execPath, [T3_LAUNCHER, "thread", "show", threadId, "--messages", "20", "--json"], { encoding: "utf8", timeout: 30000 });
  const j = JSON.parse(sh.stdout || "{}") as { messages?: Array<{ role: string; text: string }> };
  const text = String((j.messages || []).filter((m) => m.role === "assistant").pop()?.text ?? "");
  let parsed: unknown = null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  try { parsed = JSON.parse(fence ? fence[1]! : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } catch { parsed = { parseFailed: true }; }
  const statusAfter = git(reviewDir, ["status", "--porcelain"]);
  const diffStat = git(reviewDir, ["diff", "--stat"]);
  return { harness: "opencode", model: "opencode/glm-5.3-flash", threadId, parsed, rawText: text, diffStat, worktreeStatusAfter: statusAfter };
}

const TIMING_OBSERVER_SCRIPT = `
(function () {
  window.__asefT = { clickAt: null, successAt: null };
  function check() {
    try {
      var t = window.__asefT;
      if (t.clickAt !== null && t.successAt === null) {
        var h = (location.hash || '').replace(/^#/, '');
        if (h === 'success') t.successAt = performance.now();
      }
    } catch (e) {}
  }
  function install() {
    try {
      var obs = new MutationObserver(check);
      obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true });
      window.addEventListener('hashchange', check);
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true });
  else install();
})();
`;

/** 可控响应延迟代理：仅对 POST /api/login 把服务端响应推迟到距请求到达 delayMs 毫秒后发出，其余请求透传。 */
async function startLatencyProxy(upstreamPort: number) {
  const state = { loginDelayMs: 0, loginRequestsAtProxy: 0 };
  const server = http.createServer((req, res) => {
    const isLogin = (req.url ?? "").startsWith("/api/login");
    const startMs = Date.now();
    if (isLogin) state.loginRequestsAtProxy += 1;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const forward = () => {
        const proxyReq = http.request({
          host: "127.0.0.1", port: upstreamPort, path: req.url, method: req.method,
          headers: { ...req.headers, host: `127.0.0.1:${upstreamPort}`, "content-length": body.length },
        }, (upRes) => {
          const resChunks: Buffer[] = [];
          upRes.on("data", (c: Buffer) => resChunks.push(c));
          upRes.on("end", () => {
            const send = () => {
              const outBody = Buffer.concat(resChunks);
              const headers: Record<string, string | number | string[]> = {};
              for (const [k, v] of Object.entries(upRes.headers)) if (v !== undefined && k !== "transfer-encoding" && k !== "content-length") headers[k] = v as string;
              headers["content-length"] = outBody.length;
              res.writeHead(upRes.statusCode ?? 502, headers);
              res.end(outBody);
            };
            const elapsed = Date.now() - startMs;
            const remain = isLogin ? Math.max(0, state.loginDelayMs - elapsed) : 0;
            if (remain > 0) setTimeout(send, remain); else send();
          });
        });
        proxyReq.on("error", (e) => { res.writeHead(502); res.end(String(e)); });
        if (body.length > 0) proxyReq.write(body);
        proxyReq.end();
      };
      forward();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  return { server, port, state };
}

export async function runEdgeBrowser(candidateDir: string, evidenceDir: string) {
  mkdirSync(evidenceDir, { recursive: true });
  const require_ = createRequire(import.meta.url);
  const { createApp } = require_(join(candidateDir, "src", "server.js")) as { createApp: () => http.Server };
  const server = createApp();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const appPort = (server.address() as net.AddressInfo).port;
  const proxy = await startLatencyProxy(appPort);
  const base = `http://127.0.0.1:${proxy.port}`;

  const cdpPort = await new Promise<number>((res) => {
    const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); });
  });
  // 浏览器 profile 放系统临时目录（绝不留在证据目录污染版本控制），退出时杀整棵进程树再清理
  const { tmpdir } = await import("node:os");
  const profile = join(tmpdir(), `asef-a1-edge-prof-${process.pid}-${Date.now()}`);
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });

  const edge = spawn(EDGE_EXE, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--no-first-run",
    "--remote-allow-origins=*", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore", windowsHide: true });

  const withTimeout = <T,>(p: Promise<T>, ms: number, label: string): Promise<T> =>
    Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout: " + label)), ms))]);

  try {
    return await withTimeout((async () => {
      let wsUrl = "";
      for (let i = 0; i < 50; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
          const arr = (await r.json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
          const page = arr.find((x) => x.type === "page");
          if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
        } catch { /* retry */ }
        await sleep(200);
      }
      if (!wsUrl) throw new Error("CDP websocket URL not found");

      const ws = new WebSocket(wsUrl);
      await withTimeout(new Promise<void>((res, rej) => {
        ws.addEventListener("open", () => res(), { once: true });
        ws.addEventListener("error", (e) => rej(new Error("WS error " + String(e))), { once: true });
      }), 8000, "ws connect");

      let idSeq = 0;
      const pending = new Map<number, { res: (v: Record<string, unknown>) => void; rej: (e: Error) => void; timer: NodeJS.Timeout }>();
      ws.addEventListener("message", (ev) => {
        const m = JSON.parse(String(ev.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string } };
        if (m.id !== undefined && pending.has(m.id)) {
          const p = pending.get(m.id)!;
          clearTimeout(p.timer);
          pending.delete(m.id);
          if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result ?? {});
        }
      });
      const call = (method: string, params: Record<string, unknown> = {}) =>
        new Promise<Record<string, unknown>>((res, rej) => {
          const id = ++idSeq;
          const timer = setTimeout(() => { pending.delete(id); rej(new Error("cdp timeout: " + method)); }, 15000);
          pending.set(id, { res, rej, timer });
          ws.send(JSON.stringify({ id, method, params }));
        });
      const evalJs = async (expression: string): Promise<unknown> => {
        const r = await call("Runtime.evaluate", { expression, returnByValue: true });
        return (r.result as { value?: unknown } | undefined)?.value;
      };

      await call("Page.enable");
      await call("Runtime.enable");
      await call("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
      await call("Page.addScriptToEvaluateOnNewDocument", { source: TIMING_OBSERVER_SCRIPT });

      async function runCase(label: string, account: string, delayMs: number, expectSuccess: boolean, screenshotName: string) {
        proxy.state.loginDelayMs = delayMs;
        proxy.state.loginRequestsAtProxy = 0;
        await call("Page.navigate", { url: base + "/login?case=" + encodeURIComponent(label) + "&t=" + Date.now() });
        // 等待页面交互元素就绪（替代固定 sleep(1000) 盲等）
        const navStart = Date.now();
        for (;;) {
          const ready = await evalJs(`Boolean(document.getElementById('login-btn') && document.getElementById('account'))`) as boolean;
          if (ready) break;
          if (Date.now() - navStart > 8000) throw new Error("login form not ready for " + label);
          await sleep(50);
        }
        await evalJs(`window.__asefT = { clickAt: performance.now(), successAt: null }; 'ok'`);
        await evalJs(`(function(){document.getElementById('account').value=${JSON.stringify(account)};document.getElementById('password').value='Passw0rd!';document.getElementById('login-btn').click();return 'clicked';})()`);

        const obsStart = Date.now();
        let snapshot: { hash: string; msg: string; clickAt: number | null; successAt: number | null } | null = null;
        for (;;) {
          const raw = await evalJs(`JSON.stringify({hash:location.hash,msg:(document.getElementById('message')||{}).textContent||'',clickAt:(window.__asefT||{}).clickAt??null,successAt:(window.__asefT||{}).successAt??null})`);
          snapshot = JSON.parse(String(raw)) as { hash: string; msg: string; clickAt: number | null; successAt: number | null };
          if (expectSuccess && snapshot.successAt !== null) break;
          if (!expectSuccess && snapshot.msg && snapshot.msg !== "登录成功" && Date.now() - obsStart > delayMs + 300) break;
          if (Date.now() - obsStart > Math.max(6500, delayMs + 2500)) break;
          await sleep(40);
        }
        const elapsedToSuccessMs = snapshot?.clickAt !== null && snapshot?.successAt !== null && snapshot?.clickAt !== undefined && snapshot?.successAt !== undefined
          ? Math.round((snapshot.successAt - snapshot.clickAt) * 100) / 100
          : null;
        const judgement = judgeA1LoginCase({
          cdpLoginRequests: proxy.state.loginRequestsAtProxy,
          locationHash: snapshot?.hash ?? "",
          elapsedToSuccessMs,
          message: snapshot?.msg ?? "",
        }, { expectSuccess, deadlineMs: A1_DEADLINE_MS });

        // 额外给 500ms 观察窗口核对真实网络上也只发 1 次登录请求（即便按钮重复触发也该被幂等挡住）
        await sleep(500);
        const totalProxyLoginRequests = proxy.state.loginRequestsAtProxy;
        const s = await call("Page.captureScreenshot", { format: "png" });
        const png = join(evidenceDir, screenshotName);
        writeFileSync(png, Buffer.from(String(s.data), "base64"));

        return {
          label, configuredServerDelayMs: delayMs, expectSuccess,
          cdpNetworkLoginRequests: totalProxyLoginRequests,
          cdpNetworkLoginRequestsWithinSampleWindow: proxy.state.loginRequestsAtProxy >= 1 ? 1 : 0,
          locationHashRaw: snapshot?.hash ?? "",
          locationHashNormalized: (snapshot?.hash ?? "").replace(/^#/, ""),
          message: snapshot?.msg ?? "",
          elapsedToSuccessMsMeasuredInPage: elapsedToSuccessMs,
          deadlineMs: A1_DEADLINE_MS,
          withinDeadline: expectSuccess ? evaluateDeadlineMs(elapsedToSuccessMs ?? Number.NaN, A1_DEADLINE_MS) : null,
          pass: judgement.pass && totalProxyLoginRequests === 1,
          reasons: judgement.reasons,
          screenshotPath: png,
        };
      }

      // 1) 真实无人工延迟基线（有效 + 过期）
      const caseValid375 = await runCase("valid-baseline", "demo@example.com", 0, true, "recheck-valid-375.png");
      const caseExpired375 = await runCase("expired-baseline", "expired@example.com", 0, false, "recheck-expired-375.png");

      // 2) 可控响应延迟实测：快延迟与近边界内延迟须 PASS，超边界 3350ms 延迟必须被判超时 FAIL（证明门限真在判时间）
      const controlledFast = await runCase("controlled-delay-600ms", "demo@example.com", 600, true, "recheck-delay-600.png");
      const controlledNearLimit = await runCase("controlled-delay-2650ms", "demo@example.com", 2650, true, "recheck-delay-2650.png");
      const controlledOverLimit = await runCase("controlled-delay-3350ms-must-fail-gate", "demo@example.com", 3350, true, "recheck-delay-3350.png");
      const slowCaseCorrectlyRejectedByGate = controlledOverLimit.withinDeadline === false && !controlledOverLimit.pass
        && (controlledOverLimit.elapsedToSuccessMsMeasuredInPage ?? 0) > A1_DEADLINE_MS;

      const deadlineBoundary2999_3000_3001 = {
        predicate: "evaluateDeadlineMs(observedMs, 3000) === (observedMs <= 3000)",
        checks: [
          { observedMs: 2999, result: evaluateDeadlineMs(2999, A1_DEADLINE_MS) ? "PASS" : "FAIL" },
          { observedMs: 3000, result: evaluateDeadlineMs(3000, A1_DEADLINE_MS) ? "PASS" : "FAIL" },
          { observedMs: 3001, result: evaluateDeadlineMs(3001, A1_DEADLINE_MS) ? "PASS" : "FAIL" },
        ],
      };
      const boundaryPureOk = deadlineBoundary2999_3000_3001.checks[0]!.result === "PASS"
        && deadlineBoundary2999_3000_3001.checks[1]!.result === "PASS"
        && deadlineBoundary2999_3000_3001.checks[2]!.result === "FAIL";

      ws.close();

      return {
        engine: "Microsoft Edge (headless=new, CDP, MutationObserver + performance.now() in-page first-visible measurement, HTTP latency proxy)",
        viewport: { width: 375, height: 812, mobile: true },
        appUrl: base,
        caseValid375, caseExpired375,
        controlledResponseDelayCases: {
          fast600ms: controlledFast,
          nearLimit2650ms: controlledNearLimit,
          overLimit3350msExpectedGateReject: controlledOverLimit,
          slowCaseCorrectlyRejectedByGate,
        },
        deadlineBoundary2999_3000_3001,
        timingRecheckAllPass: Boolean(
          caseValid375.pass && caseExpired375.pass
          && controlledFast.pass && controlledNearLimit.pass
          && slowCaseCorrectlyRejectedByGate && boundaryPureOk
        ),
      };
    })(), 120000, "overall browser evidence");
  } finally {
    try {
      if (process.platform === "win32" && edge.pid) spawnSync("taskkill", ["/PID", String(edge.pid), "/T", "/F"], { stdio: "ignore" });
      else edge.kill("SIGKILL");
    } catch { /* ignore */ }
    try { proxy.server.closeAllConnections?.(); } catch { /* ignore */ }
    try { proxy.server.close(); } catch { /* ignore */ }
    try { server.closeAllConnections?.(); } catch { /* ignore */ }
    try { server.close(); } catch { /* ignore */ }
    await sleep(300);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ignore */ }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const getOpt = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const patchPath = join(FORMAL, "delivery", "repair-demo-a1.patch");
  const sha = "sha256:" + createHash("sha256").update(readFileSync(patchPath)).digest("hex");
  const out: Record<string, unknown> = {
    patchSha256: sha, collectedAt: new Date().toISOString(),
    note: "DEV-033 R2 修正版证据（location.hash 归一、受控延迟代理 + 页面首次可见 performance.now() 取时；不覆盖历史已签 evidence-for-h3.json）",
  };

  if (args.includes("--with-review")) {
    try { out.independentOpenCodeReview = await runOpenCodeReview(patchPath); }
    catch (e) { out.independentOpenCodeReview = { error: (e as Error).message }; }
  }

  // 干净隔离克隆应用 A1 补丁（不动演练源仓）
  const candDir = join(FORMAL, `browser-candidate-recheck-${process.pid}`);
  rmSync(candDir, { recursive: true, force: true });
  spawnSync("git", ["clone", "--quiet", DRILL, candDir], { encoding: "utf8", timeout: 30000 });
  git(candDir, ["checkout", "--quiet", "10bb2cf31c92b3002dbe85895f84346419ddae06"]);
  git(candDir, ["apply", "--whitespace=nowarn", patchPath]);
  try { out.realBrowser = await runEdgeBrowser(candDir, getOpt("--evidence-dir") ? String(getOpt("--evidence-dir")) : join(FORMAL, "evidence-recheck")); }
  catch (e) { out.realBrowser = { error: (e as Error).message, stack: (e as Error).stack }; }
  finally { try { rmSync(candDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ignore */ } }

  const defaultOut = join(FORMAL, `recheck-a1-evidence-${new Date().toISOString().slice(0, 10)}.json`);
  const outPath = getOpt("--out") ? String(getOpt("--out")) : defaultOut;
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(out, null, 2), "utf8");
  console.log(JSON.stringify({ outPath, timingRecheckAllPass: (out.realBrowser as { timingRecheckAllPass?: boolean })?.timingRecheckAllPass ?? false }, null, 2));
  process.exit(out.realBrowser && (out.realBrowser as { timingRecheckAllPass?: boolean }).timingRecheckAllPass ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
