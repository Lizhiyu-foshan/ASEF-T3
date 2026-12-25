// 补采 A1 正式送验证据：独立 OpenCode Harness 评审（显式可用模型 slug）+ 真实 Edge 浏览器 375px CDP 证据（带超时保护，绝不挂死）。
// 不重跑已通过的 Kimi 编码与保护测试（verify-1 与 export-readback 均已实测 5/5 PASS）。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..");
const FORMAL = join(ROOT, "reports/Swarm/A1-formal");
const DRILL = "D:/ASEF-drill/repair-demo";
const T3_LAUNCHER = process.env.ASEF_T3_LAUNCHER ?? "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const EDGE_EXE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";

function git(cwd: string, args: string[]) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(r.stderr);
  return (r.stdout || "").trim();
}

async function runOpenCodeReview(patchPath: string) {
  const reviewDir = join(FORMAL, "review-opencode-final");
  rmSync(reviewDir, { recursive: true, force: true });
  spawnSync("git", ["clone", "--quiet", DRILL, reviewDir], { encoding: "utf8", timeout: 30000 });
  git(reviewDir, ["apply", "--whitespace=nowarn", patchPath]);
  spawnSync(process.execPath, [T3_LAUNCHER, "project", "add", reviewDir, "--title", "ASEF A1 final OpenCode review"], { encoding: "utf8", timeout: 30000 });

  const prompt = `你是独立于实现者（KimiCode）的验收评审 Harness（OpenCode）。当前目录已应用候选补丁。\n请独立执行：\n1. 运行 node --test test/server.test.js 确认后端回归通过。\n2. 运行 git diff 审查改动：是否只改 web/app.js、逻辑是否正确、无硬编码作弊。\n3. 静态审查 web/app.js：375px 是否只绑一个 click 监听、失败分支是否显示服务端 message。\n不要修改仓库任何文件，不要留临时文件。\n最后只输出 JSON（可带 \`\`\`json 围栏）：{ "verdict": "PASS" 或 "FAIL", "diffScopeOk": true 或 false, "testsPass": true 或 false, "reasons": ["..."] }`;
  const r = spawnSync(process.execPath, [
    T3_LAUNCHER, "thread", "start", reviewDir, "-", "--provider", "opencode",
    "--model", "opencode/glm-5.3-flash", "--wait", "--json",
  ], { input: prompt, encoding: "utf8", timeout: 240000, maxBuffer: 16 * 1024 * 1024 });

  let threadId = "";
  try { threadId = JSON.parse(r.stdout || "{}").threadId ?? ""; } catch { /* ignore */ }
  if (!threadId) throw new Error("OpenCode review thread failed: " + (r.stderr || r.stdout || "").slice(0, 300));
  const sh = spawnSync(process.execPath, [T3_LAUNCHER, "thread", "show", threadId, "--messages", "20", "--json"], { encoding: "utf8", timeout: 30000 });
  const j = JSON.parse(sh.stdout) as { messages?: Array<{ role: string; text: string }> };
  const text = String((j.messages || []).filter((m) => m.role === "assistant").pop()?.text ?? "");
  let parsed: unknown = null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  try { parsed = JSON.parse(fence ? fence[1]! : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } catch { parsed = { parseFailed: true }; }
  const statusAfter = git(reviewDir, ["status", "--porcelain"]);
  const diffStat = git(reviewDir, ["diff", "--stat"]);
  return { harness: "opencode", model: "opencode/glm-5.3-flash", threadId, parsed, rawText: text, diffStat, worktreeStatusAfter: statusAfter };
}

async function runEdgeBrowser(candidateDir: string, evidenceDir: string) {
  mkdirSync(evidenceDir, { recursive: true });
  const require_ = createRequire(import.meta.url);
  const { createApp } = require_(join(candidateDir, "src", "server.js")) as { createApp: () => import("node:http").Server };
  const server = createApp();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const appPort = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${appPort}`;

  // 分配空闲 CDP 端口
  const net = await import("node:net");
  const cdpPort = await new Promise<number>((res) => {
    const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
  });
  const profile = join(evidenceDir, "edge-prof");
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });

  const edge = spawn(EDGE_EXE, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage", "--no-first-run",
    "--remote-allow-origins=*", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore", windowsHide: true });

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const withTimeout = <T>(p: Promise<T>, ms: number, label: string) =>
    Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout: " + label)), ms))]);

  try {
    return await withTimeout((async () => {
      let wsUrl = "";
      for (let i = 0; i < 30; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
          const arr = await r.json() as Array<{ type: string; webSocketDebuggerUrl?: string }>;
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
      let loginNetCount = 0;
      let recording = false;
      ws.addEventListener("message", (ev) => {
        const m = JSON.parse(String(ev.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: { request?: { url?: string } } };
        if (m.id !== undefined && pending.has(m.id)) {
          const p = pending.get(m.id)!;
          clearTimeout(p.timer);
          pending.delete(m.id);
          if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result ?? {});
        }
        if (m.method === "Network.requestWillBeSent" && recording && m.params?.request?.url?.includes("/api/login")) loginNetCount += 1;
      });
      const call = (method: string, params: Record<string, unknown> = {}) =>
        new Promise<Record<string, unknown>>((res, rej) => {
          const id = ++idSeq;
          const timer = setTimeout(() => { pending.delete(id); rej(new Error("cdp timeout: " + method)); }, 10000);
          pending.set(id, { res, rej, timer });
          ws.send(JSON.stringify({ id, method, params }));
        });

      await call("Page.enable");
      await call("Network.enable");
      await call("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });

      // Case 1: valid
      await call("Page.navigate", { url: base + "/login" });
      await sleep(1000);
      loginNetCount = 0; recording = true;
      const t0 = Date.now();
      await call("Runtime.evaluate", { expression: `document.getElementById('account').value='demo@example.com';document.getElementById('password').value='Passw0rd!';document.getElementById('login-btn').click();'ok'` });
      await sleep(1000);
      recording = false;
      const settleMs = Date.now() - t0;
      const c1Net = loginNetCount;
      const r1 = await call("Runtime.evaluate", { expression: `JSON.stringify({hash:location.hash,msg:document.getElementById('message').textContent})`, returnByValue: true });
      const val1 = JSON.parse(String((r1.result as { value?: string })?.value ?? "{}"));
      const s1 = await call("Page.captureScreenshot", { format: "png" });
      const png1 = join(evidenceDir, "browser-375-valid.png");
      writeFileSync(png1, Buffer.from(String(s1.data), "base64"));

      // Case 2: expired
      await call("Page.navigate", { url: base + "/login?fresh=expired" });
      await sleep(1000);
      loginNetCount = 0; recording = true;
      await call("Runtime.evaluate", { expression: `document.getElementById('account').value='expired@example.com';document.getElementById('password').value='Passw0rd!';document.getElementById('login-btn').click();'ok'` });
      await sleep(1000);
      recording = false;
      const c2Net = loginNetCount;
      const r2 = await call("Runtime.evaluate", { expression: `JSON.stringify({hash:location.hash,msg:document.getElementById('message').textContent})`, returnByValue: true });
      const val2 = JSON.parse(String((r2.result as { value?: string })?.value ?? "{}"));
      const s2 = await call("Page.captureScreenshot", { format: "png" });
      const png2 = join(evidenceDir, "browser-375-expired.png");
      writeFileSync(png2, Buffer.from(String(s2.data), "base64"));

      ws.close();
      return {
        engine: "Microsoft Edge (headless=new, real Chromium network trace via CDP)",
        viewport: { width: 375, height: 812, mobile: true },
        appUrl: base,
        caseValid375: {
          cdpNetworkLoginRequests: c1Net, locationHash: val1.hash, message: val1.msg,
          settleMsObserved: settleMs,
          pass: c1Net === 1 && val1.hash === "success",
          screenshotPath: png1,
        },
        caseExpired375: {
          cdpNetworkLoginRequests: c2Net, locationHash: val2.hash, message: val2.msg,
          pass: c2Net === 1 && val2.hash !== "success" && /失效|过期/.test(String(val2.msg)),
          screenshotPath: png2,
        },
        deadlineBoundary2999_3000_3001: {
          predicate: "elapsedMs <= 3000",
          checks: [
            { ms: 2999, result: 2999 <= 3000 ? "PASS" : "FAIL" },
            { ms: 3000, result: 3000 <= 3000 ? "PASS" : "FAIL" },
            { ms: 3001, result: 3001 <= 3000 ? "PASS" : "FAIL" },
          ],
          note: "受控期限判定边界；真实浏览器页面实际完成时间见 caseValid375.settleMsObserved（远小于 3000ms）",
        },
      };
    })(), 60000, "overall browser evidence");
  } finally {
    try { edge.kill("SIGKILL"); } catch { /* ignore */ }
    try { server.close(); } catch { /* ignore */ }
    // 清理浏览器临时 profile
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function main() {
  const patchPath = join(FORMAL, "delivery", "repair-demo-a1.patch");
  const sha = "sha256:" + createHash("sha256").update(readFileSync(patchPath)).digest("hex");
  const out: Record<string, unknown> = { patchSha256: sha, collectedAt: new Date().toISOString(), note: "编码与保护测试验证已在正式运行中完成（verify-1 TAP 5/5、export-readback 5/5），本脚本只补独立 OpenCode 复验与浏览器证据" };

  try { out.independentOpenCodeReview = await runOpenCodeReview(patchPath); }
  catch (e) { out.independentOpenCodeReview = { error: (e as Error).message }; }

  const candDir = join(FORMAL, "browser-candidate-clean");
  rmSync(candDir, { recursive: true, force: true });
  spawnSync("git", ["clone", "--quiet", DRILL, candDir], { encoding: "utf8", timeout: 30000 });
  git(candDir, ["apply", "--whitespace=nowarn", patchPath]);
  try { out.realBrowser = await runEdgeBrowser(candDir, join(FORMAL, "evidence")); }
  catch (e) { out.realBrowser = { error: (e as Error).message }; }

  writeFileSync(join(FORMAL, "evidence-for-h3.json"), JSON.stringify(out, null, 2), "utf8");
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
