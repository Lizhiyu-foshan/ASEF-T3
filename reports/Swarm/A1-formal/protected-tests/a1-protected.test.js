'use strict';
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const TARGET = path.resolve(__dirname, "..");
const { createApp } = require(path.join(TARGET, "src", "server.js"));
const APP_JS = fs.readFileSync(path.join(TARGET, "web", "app.js"), "utf8");

async function makePage(opts) {
  const server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const listeners = [];
  const btn = {
    addEventListener: (type, fn) => { if (type === "click") listeners.push(fn); },
  };
  const els = {
    account: { value: (opts && opts.account) || "demo@example.com" },
    password: { value: "Passw0rd!" },
    "login-btn": btn,
    message: { textContent: "" },
  };
  const fetchCalls = [];
  const fetchMock = (url, init) => {
    fetchCalls.push(String(url));
    return fetch(base + String(url), init);
  };
  const windowObj = { innerWidth: (opts && opts.width) || 375, location: { hash: "" } };
  const documentObj = { getElementById: (id) => els[id] || null, addEventListener: () => {} };
  const ctx = vm.createContext({ window: windowObj, document: documentObj, fetch: fetchMock, console, setTimeout, clearTimeout });
  vm.runInContext(APP_JS, ctx);
  return {
    els, fetchCalls, windowObj, listeners,
    async clickOnce() {
      for (const fn of [...listeners]) fn.call(btn, { type: "click", preventDefault() {} });
      await new Promise((r) => setTimeout(r, 500));
    },
    close() { server.close(); },
  };
}

test("PROTECTED-A1-1: 375px 单击一次只发送 1 次登录请求且进入成功状态", async () => {
  const p = await makePage({ width: 375, account: "demo@example.com" });
  try {
    assert.equal(p.listeners.length >= 1, true);
    await p.clickOnce();
    assert.equal(p.fetchCalls.length, 1, "expected exactly 1 /api/login request on single 375px click, got " + p.fetchCalls.length);
    assert.equal(p.windowObj.location.hash, "success", "expected hash #success, got " + p.windowObj.location.hash);
  } finally { p.close(); }
});

test("PROTECTED-A1-2: 过期账号留在登录页并显示明确失效提示", async () => {
  const p = await makePage({ width: 375, account: "expired@example.com" });
  try {
    await p.clickOnce();
    assert.notEqual(p.windowObj.location.hash, "success", "expired account must not enter success");
    assert.ok(/失效|过期/.test(p.els.message.textContent), "expected clear expired-account message (含失效/过期), got: " + JSON.stringify(p.els.message.textContent));
  } finally { p.close(); }
});
