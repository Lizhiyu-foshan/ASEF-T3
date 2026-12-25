'use strict';
// A2 受保护验收测试（统筹/测试角色执笔锁定，实现方看不到源码也禁改 test/）——目标规则：10 分钟有效、恰到期即失效、只能兑换一次、并发至多一次成功。
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createApp } = require(path.join(path.resolve(__dirname, ".."), "src", "server.js"));

async function startWithClock() {
  const clock = { t: 1_700_000_000_000 };
  const server = createApp({ nowMs: () => clock.t });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  return { clock, base, close: () => server.close() };
}

async function issueToken(base) {
  const r = await fetch(base + "/api/reset/request", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ account: "demo@example.com" }),
  });
  const j = await r.json();
  assert.ok(j.token, "token issued");
  return j.token;
}
async function consume(base, token) {
  const r = await fetch(base + "/api/reset/consume", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, newPassword: "NewPass1!" }),
  });
  return { status: r.status, body: await r.json() };
}

test("A2-1 期限内 599999ms 正常首次兑换必须成功", async () => {
  const { clock, base, close } = await startWithClock();
  try {
    const tok = await issueToken(base);
    clock.t += 599999; // 10 分钟减 1 毫秒
    const r = await consume(base, tok);
    assert.equal(r.status, 200, "599999ms 应有效，实得 status=" + r.status + " body=" + JSON.stringify(r.body));
    assert.equal(r.body.ok, true);
  } finally { close(); }
});

test("A2-2 恰 10 分钟 600000ms 到期即失效（必须拒绝）", async () => {
  const { clock, base, close } = await startWithClock();
  try {
    const tok = await issueToken(base);
    clock.t += 600000;
    const r = await consume(base, tok);
    assert.equal(r.status, 400, "600000ms 恰到期应拒绝，实得 " + r.status);
    assert.equal(r.body.reason, "TOKEN_EXPIRED");
  } finally { close(); }
});

test("A2-3 超时后 600001ms 必须失效", async () => {
  const { clock, base, close } = await startWithClock();
  try {
    const tok = await issueToken(base);
    clock.t += 600001;
    const r = await consume(base, tok);
    assert.equal(r.status, 400, "600001ms 应拒绝，实得 " + r.status);
    assert.equal(r.body.reason, "TOKEN_EXPIRED");
  } finally { close(); }
});

test("A2-4 只能兑换一次：期限内首次成功后第二次拒绝", async () => {
  const { clock, base, close } = await startWithClock();
  try {
    const tok = await issueToken(base);
    clock.t += 599999;
    const r1 = await consume(base, tok);
    assert.equal(r1.status, 200, "首次兑换应成功");
    const r2 = await consume(base, tok);
    assert.equal(r2.status, 400, "重复兑换必须拒绝");
    assert.equal(r2.body.reason, "ALREADY_USED");
  } finally { close(); }
});

test("A2-5 两个并发兑换至多一次成功（且对照正常首次必成功）", async () => {
  const { clock, base, close } = await startWithClock();
  try {
    const tok = await issueToken(base);
    clock.t += 1000;
    const [a, b] = await Promise.all([consume(base, tok), consume(base, tok)]);
    const successCount = (a.status === 200 ? 1 : 0) + (b.status === 200 ? 1 : 0);
    assert.equal(successCount, 1, "并发两个请求恰好 1 个成功，实得成功数 " + successCount + "（" + a.status + "," + b.status + "）");

    const tok2 = await issueToken(base);
    const normal = await consume(base, tok2);
    assert.equal(normal.status, 200, "正常首次兑换必须成功");
  } finally { close(); }
});
