// B 浏览器受保护 E2E（统筹独立编写；真实 src/server.js 子进程 + 真实 Edge headless CDP 操作 + 服务重启落库验证）。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const serverJs = path.join(rootDir, 'src', 'server.js');

function findEdge() {
  const cands = [
    process.env.EDGE_EXE,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  for (const c of cands) if (fs.existsSync(c)) return c;
  throw new Error('Edge executable not found');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

async function startChild(port, dbPath) {
  const child = spawn(process.execPath, [serverJs], {
    cwd: rootDir,
    env: { ...process.env, PORT: String(port), TICKET_DB_PATH: dbPath },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let errLog = '';
  child.stderr.on('data', (d) => { errLog += d.toString('utf8'); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error('server child exited early code=' + child.exitCode + ' stderr=' + errLog.slice(0, 400));
    try {
      const r = await fetch(base + '/api/tickets');
      if (r.status === 200) return { child, base };
    } catch { /* retry */ }
    await sleep(150);
  }
  throw new Error('server child did not become ready: ' + errLog.slice(0, 400));
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  try { child.kill('SIGTERM'); } catch {}
  for (let i = 0; i < 20 && child.exitCode === null; i++) await sleep(100);
  if (child.exitCode === null && child.pid) {
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asef-b-e2e-'));
const dbPath = path.join(tmp, 'e2e-tickets.db');
const profile = path.join(tmp, 'edge-profile');
const shotDir = process.env.B_E2E_SHOT_DIR || '';
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

let srv = null, edge = null, ws = null;
try {
  const appPort = await freePort();
  const cdpPort = await freePort();
  srv = await startChild(appPort, dbPath);

  edge = spawn(findEdge(), [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run',
    '--remote-allow-origins=*', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });

  let wsUrl = '';
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const arr = await r.json();
      const page = arr.find((x) => x.type === 'page');
      if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
    await sleep(200);
  }
  if (!wsUrl) throw new Error('CDP websocket not found');
  ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', () => res(), { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let idSeq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id !== undefined && pending.has(m.id)) {
      const p = pending.get(m.id);
      clearTimeout(p.timer);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result ?? {});
    }
  });
  const call = (method, params = {}) => new Promise((res, rej) => {
    const id = ++idSeq;
    const timer = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 10000);
    pending.set(id, { res, rej, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expr) => {
    const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('page JS error: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result?.value;
  };
  async function waitFor(condExpr, label, timeoutMs = 6000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try { if (await evalJs(`Boolean(${condExpr})`)) return; } catch {}
      await sleep(150);
    }
    const dbg = await evalJs(`JSON.stringify({ notice: document.getElementById('notice')?.textContent, body: document.body?.innerText?.slice(0,400) })`).catch(() => 'n/a');
    throw new Error(`E2E timeout waiting: ${label}; page=${dbg}`);
  }

  await call('Page.enable');
  await call('Runtime.enable');
  await call('Page.navigate', { url: srv.base + '/' });

  await waitFor(`document.getElementById('ticket-list') && document.getElementById('create-btn') && document.getElementById('member-select') && document.getElementById('title-input') && document.getElementById('notice')`, '页面核心 DOM 就绪');
  await waitFor(`Array.isArray` , 'noop');
  // 1. 初始空列表
  await waitFor(`document.querySelectorAll('[data-ticket-id]').length === 0 && document.querySelectorAll('[data-ticket-id]').length === 0`, '初始空列表');
  const initialCount = await evalJs(`document.querySelectorAll('[data-ticket-id]').length`);
  if (initialCount !== 0) throw new Error('初始工单数非 0: ' + initialCount);

  // 2. 空标题被拒且有提示
  await evalJs(`document.getElementById('title-input').value='   '; document.getElementById('notice').textContent=''; document.getElementById('create-btn').click(); 'ok'`);
  await waitFor(`document.getElementById('notice').textContent.trim().length > 0`, '空标题拒绝提示显示在 #notice');
  const afterEmptyCount = await evalJs(`document.querySelectorAll('[data-ticket-id]').length`);
  if (afterEmptyCount !== 0) throw new Error('空标题被拒绝后列表仍新增了工单');
  if (shotDir) {
    const s = await call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shotDir, 'b-e2e-1-empty-title-rejected.png'), Buffer.from(String(s.data), 'base64'));
  }

  // 3. 正常登记
  await evalJs(`(() => { const inp = document.getElementById('title-input'); inp.value='浏览器E2E故障单'; inp.dispatchEvent(new Event('input',{bubbles:true})); document.getElementById('member-select').value='甲'; document.getElementById('member-select').dispatchEvent(new Event('change',{bubbles:true})); document.getElementById('create-btn').click(); return 'ok'; })()`);
  await waitFor(`document.querySelectorAll('[data-ticket-id]').length === 1 && document.querySelector('[data-ticket-id]').textContent.includes('浏览器E2E故障单')`, '登记后列表出现该工单');

  // 4. 甲认领
  await evalJs(`(() => { const ms=document.getElementById('member-select'); ms.value='甲'; ms.dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('[data-ticket-id] [data-action="claim"]').click(); return 'ok'; })()`);
  await waitFor(`document.querySelector('[data-role="status"]').textContent.includes('处理中') && document.querySelector('[data-role="assignee"]').textContent.includes('甲')`, '甲认领后状态=处理中且处理人=甲');

  // 5. 乙抢认领 → 冲突提示且处理人不变
  await evalJs(`(() => { const ms=document.getElementById('member-select'); ms.value='乙'; ms.dispatchEvent(new Event('change',{bubbles:true})); document.getElementById('notice').textContent=''; document.querySelector('[data-ticket-id] [data-action="claim"]').click(); return 'ok'; })()`);
  await waitFor(`document.getElementById('notice').textContent.trim().length > 0`, '乙重复认领出现冲突提示');
  if (shotDir) {
    const s = await call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shotDir, 'b-e2e-2-claim-conflict.png'), Buffer.from(String(s.data), 'base64'));
  }

  // 6. 乙尝试完成被拒 → 再切回甲完成
  await evalJs(`(() => { document.getElementById('notice').textContent=''; document.querySelector('[data-ticket-id] [data-action="complete"]').click(); return 'ok'; })()`);
  await waitFor(`document.getElementById('notice').textContent.trim().length > 0`, '非认领人完成出现失败原因提示');
  await evalJs(`(() => { const ms=document.getElementById('member-select'); ms.value='甲'; ms.dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('[data-ticket-id] [data-action="complete"]').click(); return 'ok'; })()`);
  await waitFor(`document.querySelector('[data-role="status"]').textContent.includes('已完成')`, '甲完成后状态=已完成');

  // 7. 重启后端服务进程 → 页面重新加载 → 数据仍在且状态/处理人保留
  await stopChild(srv.child);
  srv = await startChild(appPort, dbPath);
  await call('Page.navigate', { url: srv.base + '/?afterRestart=1' });
  await waitFor(`document.querySelectorAll('[data-ticket-id]').length === 1 && document.querySelector('[data-role="status"]') && document.querySelector('[data-role="status"]').textContent.includes('已完成') && document.querySelector('[data-role="assignee"]').textContent.includes('甲')`, '服务重启后页面刷新工单仍在且状态/处理人保留');
  if (shotDir) {
    const s = await call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shotDir, 'b-e2e-3-after-restart.png'), Buffer.from(String(s.data), 'base64'));
  }

  console.log(JSON.stringify({ ok: true, passedSteps: ['初始空列表', '空标题拒绝并提示', '正常登记', '甲认领处理中', '乙认领冲突提示且处理人不变', '非认领人完成被拒提示', '认领人完成', '重启服务后浏览器刷新仍保留已完成与处理人甲'] }));
  process.exitCode = 0;
} catch (e) {
  console.error('E2E FAILED:', e && e.message ? e.message : String(e));
  process.exitCode = 1;
} finally {
  try { if (ws) ws.close(); } catch {}
  if (edge && edge.pid) { try { spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} }
  if (srv && srv.child) await stopChild(srv.child);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
