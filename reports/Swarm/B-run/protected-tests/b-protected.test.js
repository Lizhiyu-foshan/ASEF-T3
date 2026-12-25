'use strict';
// B 受保护测试（统筹独立编写与保管，实现方不可见且禁改 test/）——API 契约、并发认领 B-03、状态流、重启持久化。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

function makeTempDb(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `asef-b-${tag}-`));
  return { dir, dbPath: path.join(dir, 'tickets.db') };
}

async function startServer(dbPath) {
  const mod = require(path.resolve(__dirname, '..', 'src', 'server.js'));
  assert.equal(typeof mod.createApp, 'function', 'src/server.js 必须导出 createApp({ dbPath })');
  const server = mod.createApp({ dbPath });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const close = () => new Promise((resolve) => {
    const timer = setTimeout(resolve, 2000);
    server.close(() => { clearTimeout(timer); resolve(); });
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  });
  return { server, base, close };
}

async function api(base, method, p, body) {
  const opts = { method, headers: { 'content-type': 'application/json' } };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const r = await fetch(base + p, opts);
  let json = null;
  try { json = await r.json(); } catch { json = null; }
  return { status: r.status, body: json };
}

test('B-P1 初始空列表、空标题拒绝且不产生脏数据、正常登记生成唯一工单号与待处理状态', async () => {
  const { dir, dbPath } = makeTempDb('p1');
  const s = await startServer(dbPath);
  try {
    const empty = await api(s.base, 'GET', '/api/tickets');
    assert.equal(empty.status, 200);
    assert.ok(empty.body && Array.isArray(empty.body.tickets), '返回含 tickets 数组');
    assert.equal(empty.body.tickets.length, 0, '初始列表应为空');

    for (const bad of [{ title: '', creator: '甲' }, { title: '   ', creator: '甲' }, { creator: '甲' }]) {
      const r = await api(s.base, 'POST', '/api/tickets', bad);
      assert.equal(r.status, 400, '空/缺标题必须返回 400，实得 ' + r.status);
    }
    const afterBad = await api(s.base, 'GET', '/api/tickets');
    assert.equal(afterBad.body.tickets.length, 0, '拒绝后列表不得新增工单');

    const c1 = await api(s.base, 'POST', '/api/tickets', { title: '打印机故障A', creator: '甲' });
    assert.equal(c1.status, 200);
    assert.ok(c1.body.ok && c1.body.ticket, '成功响应含 ticket');
    assert.equal(c1.body.ticket.title, '打印机故障A');
    assert.equal(c1.body.ticket.status, '待处理');
    assert.equal(c1.body.ticket.assignee, null);
    assert.ok(c1.body.ticket.id, '工单须有唯一 id');

    const c2 = await api(s.base, 'POST', '/api/tickets', { title: '网络故障B', creator: '乙' });
    assert.equal(c2.status, 200);
    assert.notEqual(c2.body.ticket.id, c1.body.ticket.id, '两次登记生成不同工单号');
  } finally {
    await s.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test('B-P2 B-03 并发认领：两个成员同时认领仅 1 人成功另一人 409 冲突，刷新后双方看到同一处理人，第三人不能抢占', async () => {
  const { dir, dbPath } = makeTempDb('p2');
  const s = await startServer(dbPath);
  try {
    const c = await api(s.base, 'POST', '/api/tickets', { title: '系统卡顿', creator: '甲' });
    const id = encodeURIComponent(c.body.ticket.id);

    const [r1, r2] = await Promise.all([
      api(s.base, 'POST', `/api/tickets/${id}/claim`, { member: '甲' }),
      api(s.base, 'POST', `/api/tickets/${id}/claim`, { member: '乙' }),
    ]);
    const codes = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(codes, [200, 409], '并发认领必须恰好一个 200 一个 409，实得 ' + JSON.stringify([r1.status, r2.status, r1.body, r2.body]));
    const loser = r1.status === 409 ? r1 : r2;
    assert.equal(loser.body.code, 'CLAIM_CONFLICT', '失败者须返回 CLAIM_CONFLICT');

    const list = await api(s.base, 'GET', '/api/tickets');
    const t = list.body.tickets.find((x) => String(x.id) === String(c.body.ticket.id));
    assert.ok(t, '列表能查到该工单');
    assert.equal(t.status, '处理中');
    assert.ok(t.assignee === '甲' || t.assignee === '乙', '处理人必须是认领成功者之一');
    assert.equal(t.assignee, r1.status === 200 ? '甲' : '乙', '读回处理人必须与成功响应一致');

    const r3 = await api(s.base, 'POST', `/api/tickets/${id}/claim`, { member: '丙' });
    assert.equal(r3.status, 409, '已被认领工单第三人认领必须拒绝');
  } finally {
    await s.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test('B-P3 状态流：未认领不能直接完成、非认领人完成 403、仅认领人完成转已完成且不可再认领或重复完成', async () => {
  const { dir, dbPath } = makeTempDb('p3');
  const s = await startServer(dbPath);
  try {
    const c = await api(s.base, 'POST', '/api/tickets', { title: '登录缓慢', creator: '甲' });
    const id = encodeURIComponent(c.body.ticket.id);

    const early = await api(s.base, 'POST', `/api/tickets/${id}/complete`, { member: '甲' });
    assert.equal(early.status, 409, '待处理状态不可直接完成');

    assert.equal((await api(s.base, 'POST', `/api/tickets/${id}/claim`, { member: '甲' })).status, 200);
    const other = await api(s.base, 'POST', `/api/tickets/${id}/complete`, { member: '乙' });
    assert.equal(other.status, 403, '非认领人完成须 403，实得 ' + other.status);

    const done = await api(s.base, 'POST', `/api/tickets/${id}/complete`, { member: '甲' });
    assert.equal(done.status, 200);
    assert.equal(done.body.ticket.status, '已完成');

    assert.equal((await api(s.base, 'POST', `/api/tickets/${id}/claim`, { member: '乙' })).status, 409);
    assert.equal((await api(s.base, 'POST', `/api/tickets/${id}/complete`, { member: '甲' })).status, 409);
  } finally {
    await s.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test('B-P4 重启持久化：彻底关闭服务实例后，用同一 SQLite 文件新建服务实例，已完成工单与处理人仍在', async () => {
  const { dir, dbPath } = makeTempDb('p4');
  let id = '';
  {
    const s1 = await startServer(dbPath);
    try {
      const c = await api(s1.base, 'POST', '/api/tickets', { title: '持久化验证故障', creator: '乙' });
      id = String(c.body.ticket.id);
      await api(s1.base, 'POST', `/api/tickets/${encodeURIComponent(id)}/claim`, { member: '乙' });
      await api(s1.base, 'POST', `/api/tickets/${encodeURIComponent(id)}/complete`, { member: '乙' });
    } finally {
      await s1.close();
    }
  }
  // 新建全新服务实例（不同端口、全新 require 调用 createApp）模拟重启
  const s2 = await startServer(dbPath);
  try {
    const list = await api(s2.base, 'GET', '/api/tickets');
    assert.equal(list.status, 200);
    const t = list.body.tickets.find((x) => String(x.id) === id);
    assert.ok(t, '重启后工单必须仍在（内存存储将在此失败）');
    assert.equal(t.title, '持久化验证故障');
    assert.equal(t.status, '已完成');
    assert.equal(t.assignee, '乙');
  } finally {
    await s2.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test('B-P5 正常路径对照：多张独立工单各自串行认领均成功（防实现用一律拒绝伪造并发保护）', async () => {
  const { dir, dbPath } = makeTempDb('p5');
  const s = await startServer(dbPath);
  try {
    for (const member of ['甲', '乙', '丙']) {
      const c = await api(s.base, 'POST', '/api/tickets', { title: '工单-' + member, creator: member });
      assert.equal(c.status, 200);
      const cl = await api(s.base, 'POST', `/api/tickets/${encodeURIComponent(c.body.ticket.id)}/claim`, { member });
      assert.equal(cl.status, 200, member + ' 正常认领新工单应成功');
      assert.equal(cl.body.ticket.assignee, member);
      assert.equal(cl.body.ticket.status, '处理中');
    }
  } finally {
    await s.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

test('B-P6 异常目标防护：不存在工单认领/完成返回 4xx 而非 200', async () => {
  const { dir, dbPath } = makeTempDb('p6');
  const s = await startServer(dbPath);
  try {
    const c1 = await api(s.base, 'POST', '/api/tickets/nonexistent-999/claim', { member: '甲' });
    assert.ok(c1.status >= 400 && c1.status < 500, '不存在工单认领应 4xx');
    const c2 = await api(s.base, 'POST', '/api/tickets/nonexistent-999/complete', { member: '甲' });
    assert.ok(c2.status >= 400 && c2.status < 500, '不存在工单完成应 4xx');
  } finally {
    await s.close();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
