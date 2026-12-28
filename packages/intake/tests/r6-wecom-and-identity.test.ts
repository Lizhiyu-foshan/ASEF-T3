// DEV-033 / R6 企业微信离线协议与密码学、跨源同业务键单任务归并测试（新写）。
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, createCipheriv } from "node:crypto";
import { createIntake } from "../src/intake";
import { createMemoryStore } from "../src/listeners/store";
import { createDirectoryListener } from "../src/listeners/directory";
import { createGitHubPoller } from "../src/listeners/github-poll";
import { createWeComListener, computeWeComSignature, verifyWeComSignature } from "../src/wecom-channel";
import { extractExplicitBusinessKey, groupSignalsIntoProposals } from "../src/business-identity";
import { openInboxDb } from "../../runtime/src/daemon/inbox-db";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 30 }); });
function tempDir(p = "r6-") { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; }

const TOKEN = "wecomTestToken123";
const AES_KEY = createHash("sha256").update("test-encoding-aes-key-material-for-wecom").digest("base64").replace(/=+$/, "").slice(0, 43);
const CORP_ID = "ww1234567890abcdef";

/** 在测试中按规范独立手工拼字节加密（不复用被测模块的 encrypt 函数，交叉验证格式）。 */
function buildWeComCallbackXml(innerXml: string, opts?: { corpId?: string; timestamp?: string; nonce?: string }) {
  const ts = opts?.timestamp ?? "1735689600";
  const nonce = opts?.nonce ?? "nonce-abc";
  const key = Buffer.from(AES_KEY + "=", "base64");
  const msg = Buffer.from(innerXml, "utf8");
  const len = Buffer.alloc(4); len.writeUInt32BE(msg.length, 0);
  const raw = Buffer.concat([Buffer.from("0123456789abcdef", "utf8"), len, msg, Buffer.from(opts?.corpId ?? CORP_ID, "utf8")]);
  const padLen = 32 - (raw.length % 32);
  const padded = Buffer.concat([raw, Buffer.alloc(padLen, padLen)]);
  const cipher = createCipheriv("aes-256-cbc", key, key.subarray(0, 16));
  cipher.setAutoPadding(false);
  const encryptB64 = Buffer.concat([cipher.update(padded), cipher.final()]).toString("base64");
  const sig = computeWeComSignature(TOKEN, ts, nonce, encryptB64);
  return {
    body: `<xml><Encrypt><![CDATA[${encryptB64}]]></Encrypt><MsgSignature><![CDATA[${sig}]]></MsgSignature><TimeStamp>${ts}</TimeStamp><Nonce><![CDATA[${nonce}]]></Nonce></xml>`,
    msgSignature: sig, timestamp: ts, nonce, encryptB64,
  };
}
const textXml = (msgId: string, content: string, from = "member-zhang") =>
  `<xml><ToUserName><![CDATA[${CORP_ID}]]></ToUserName><FromUserName><![CDATA[${from}]]></FromUserName><CreateTime>1735689601</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${content}]]></Content><MsgId>${msgId}</MsgId><AgentID>1000002</AgentID></xml>`;

describe("R6-A 企业微信回调：验签/AES 解密/corpId 校验/echostr 验证/@机器人/幂等/撤回/撤权", () => {
  it("URL 验证 echostr 解密回显、@机器人消息成需求、未 @ 忽略、同 MsgId 重推幂等、撤回映射原对象 DELETE", () => {
    // 独立构造 echostr 密文
    const echostrXmlC = buildWeComCallbackXml("echo-random-string-987", { timestamp: "1735680000", nonce: "n0" });
    void echostrXmlC;
    // echostr 直接加密字符串而非 XML
    const key = Buffer.from(AES_KEY + "=", "base64");
    const m = Buffer.from("echo-random-string-987", "utf8"); const lb = Buffer.alloc(4); lb.writeUInt32BE(m.length, 0);
    const raw = Buffer.concat([Buffer.alloc(16, 7), lb, m, Buffer.from(CORP_ID, "utf8")]);
    const pad = 32 - (raw.length % 32); const padded = Buffer.concat([raw, Buffer.alloc(pad, pad)]);
    const c = createCipheriv("aes-256-cbc", key, key.subarray(0, 16)); c.setAutoPadding(false);
    const echostrB64 = Buffer.concat([c.update(padded), c.final()]).toString("base64");
    const echostrSig = computeWeComSignature(TOKEN, "1735680000", "n0", echostrB64);

    const l = createWeComListener({ projectId: "p-wecom", crypto: { token: TOKEN, encodingAESKey: AES_KEY, corpId: CORP_ID }, botName: "ASEF助手", groupId: "g1", store: createMemoryStore(), nowUtc: () => "2026-12-28T00:00:00.000Z" });
    expect(verifyWeComSignature(TOKEN, "1735680000", "n0", echostrB64, echostrSig)).toBe(true);
    expect(l.verifyUrl({ msgSignature: echostrSig, timestamp: "1735680000", nonce: "n0", echostr: echostrB64 })).toBe("echo-random-string-987");

    // 未 @ 机器人 -> 忽略
    const noMention = buildWeComCallbackXml(textXml("m-nomention", "大家中午吃什么"));
    expect(l.handleCallback({ ...noMention, body: noMention.body }).envelopes).toHaveLength(0);

    // @ 机器人 + 业务键 -> 1 条 IM 需求
    const r1 = buildWeComCallbackXml(textXml("m-1001", "@ASEF助手 希望大家借设备时知道有没有被占用 业务键: BK-7001"));
    const h1 = l.handleCallback(r1);
    expect(h1.envelopes).toHaveLength(1);
    expect(h1.replyText).toBe("success");
    const e1 = h1.envelopes[0]!;
    expect(String(e1.excerpt)).toContain("希望大家借设备时知道有没有被占用");
    expect(String(e1.excerpt)).not.toContain("@ASEF助手");
    expect(extractExplicitBusinessKey(e1)).toBe("bk:BK-7001");
    const intake = createIntake(() => "2026-12-28T00:00:00.000Z");
    expect(intake.ingest(e1).status).toBe("ACCEPTED");

    // 同 MsgId 同内容重推 -> 0 新信封
    expect(l.handleCallback(buildWeComCallbackXml(textXml("m-1001", "@ASEF助手 希望大家借设备时知道有没有被占用 业务键: BK-7001"))).envelopes).toHaveLength(0);

    // 撤回 m-1001 -> 对同一 source_object_id 发 DELETE，intake 标撤回
    const recallXml = `<xml><ToUserName><![CDATA[${CORP_ID}]]></ToUserName><FromUserName><![CDATA[member-zhang]]></FromUserName><MsgType><![CDATA[event]]></MsgType><Event><![CDATA[msg_recall]]></Event><EventKey><![CDATA[m-1001]]></EventKey></xml>`;
    const hr = l.handleCallback(buildWeComCallbackXml(recallXml));
    expect(hr.envelopes).toHaveLength(1);
    expect(hr.envelopes[0]!.operation).toBe("DELETE");
    expect(hr.envelopes[0]!.source_object_id).toBe(e1.source_object_id);
    expect(intake.ingest(hr.envelopes[0]!).status).toBe("ACCEPTED");
    expect(intake.isWithdrawn("p-wecom", l.sourceInstance, String(e1.source_object_id))).toBe(true);
  });

  it("坏签名拒绝、错误 corpId（跨租户伪造）拒绝、授权撤回后 0 信封且不推进游标", () => {
    const l = createWeComListener({ projectId: "p-wecom2", crypto: { token: TOKEN, encodingAESKey: AES_KEY, corpId: CORP_ID }, botName: "ASEF助手", store: createMemoryStore() });
    const bad = buildWeComCallbackXml(textXml("mbad", "@ASEF助手 测试需求"));
    expect(() => l.handleCallback({ ...bad, msgSignature: "deadbeef".repeat(5) })).toThrow(/WECOM_SIGNATURE_INVALID/);

    const wrongCorp = buildWeComCallbackXml(textXml("mwrong", "@ASEF助手 别的企业的消息"), { corpId: "ww-attacker-other-corp" });
    expect(() => l.handleCallback(wrongCorp)).toThrow(/WECOM_CORP_ID_MISMATCH/);

    let revoked = false;
    const lr = createWeComListener({ projectId: "p-wecom3", crypto: { token: TOKEN, encodingAESKey: AES_KEY, corpId: CORP_ID }, botName: "ASEF助手", store: createMemoryStore(), isRevoked: () => revoked });
    expect(lr.handleCallback(buildWeComCallbackXml(textXml("mr1", "@ASEF助手 正常消息"))).envelopes).toHaveLength(1);
    revoked = true;
    const rr = lr.handleCallback(buildWeComCallbackXml(textXml("mr2", "@ASEF助手 撤回期间消息")));
    expect(rr.envelopes).toHaveLength(0);
    expect(rr.stats.revoked).toBe(true);
    revoked = false;
    // 授权恢复后，撤回期间落下的 mr2 仍可读到（游标未偷跑）
    expect(lr.handleCallback(buildWeComCallbackXml(textXml("mr2", "@ASEF助手 撤回期间消息"))).envelopes).toHaveLength(1);
  });
});

describe("R6-B 同一需求跨群聊(企业微信)、目录、Issue 只归一个提案与一个活动任务（接入工作流实测）", () => {
  let mockSeq = 0;
  beforeEach(() => {
    (globalThis as any).Schema = { Struct: (f: unknown) => f, String: {}, optional: (x: unknown) => x, Boolean: {}, Unknown: {} };
    (globalThis as any).Effect = { sync: (fn: () => unknown) => ({ run: fn }), fn: (g: (...a: never[]) => Generator) => (...a: never[]) => g(...a) };
    const step = function* (name: string, _o: unknown, eff: { run: () => unknown }) { return yield { name, run: eff.run }; };
    (globalThis as any).T3 = { workflow: (name: string, cfg: unknown, handler: unknown) => ({ name, cfg, handler }), step, title: function* () {} };
  });
  afterEach(() => {
    delete (globalThis as any).T3; delete (globalThis as any).Schema; delete (globalThis as any).Effect;
    vi.resetModules();
  });
  function runWf(handler: (p: unknown) => Generator, payload: unknown) {
    const gen = handler(payload);
    let v: unknown;
    for (;;) { const n = gen.next(v); if (n.done) return n.value as Record<string, unknown>; v = (n.value as { run: () => unknown }).run(); }
  }

  it("三渠道同一业务键生成 1 个提案组、1 个 active_task、三次接入只首次 dispatchedNewWork=true；源修订变更才撤销许可转 H1", async () => {
    const dir = tempDir("r6-multi-src-");
    // 1) 企业微信群聊
    const w = createWeComListener({ projectId: "p-multi", crypto: { token: TOKEN, encodingAESKey: AES_KEY, corpId: CORP_ID }, botName: "ASEF助手", store: createMemoryStore() });
    const botEnv = w.handleCallback(buildWeComCallbackXml(textXml("wx-1", "@ASEF助手 借设备要能看到占用状态 业务键: BK-7001"))).envelopes[0]!;
    // 2) 目录 .md 文件
    const docDir = join(dir, "inbox"); const { mkdirSync } = await import("node:fs"); mkdirSync(docDir, { recursive: true });
    writeFileSync(join(docDir, "req.md"), "设备借用占用查询需求（目录补充） 业务键: BK-7001", "utf8");
    const dirStore = createMemoryStore();
    const dirListener = createDirectoryListener({ projectId: "p-multi", rootDir: docDir, stabilityMs: 0, store: dirStore });
    const dirEnv = dirListener.poll().emitted[0]!;
    // 3) GitHub Issue
    const ghEnv = createGitHubPoller({ projectId: "p-multi", repo: "o/r", store: createMemoryStore(), fetchIssues: () => [{ number: 9, title: "借设备查看占用", body: "Issue 描述：借设备要能看到占用状态 业务键: BK-7001", state: "OPEN" }] }).poll().emitted[0]!;

    expect(extractExplicitBusinessKey(dirEnv)).toBe("bk:BK-7001");
    expect(extractExplicitBusinessKey(ghEnv)).toBe("bk:BK-7001");
    const groups = groupSignalsIntoProposals([botEnv, dirEnv, ghEnv]);
    expect(groups.proposalCount).toBe(1); // 三个来源合并为 1 个提案组
    expect(groups.groups[0]!.sourceInstances).toHaveLength(3);
    expect(groups.groups[0]!.activeSourceCount).toBe(3);

    // 入库 Daemon Inbox（各自源游标，共享 businessKey）
    const dbPath = join(dir, "inbox.db");
    const db = openInboxDb(dbPath);
    const srcs = [
      { e: botEnv, inst: w.sourceInstance },
      { e: dirEnv, inst: String(dirEnv.source_instance) },
      { e: ghEnv, inst: String(ghEnv.source_instance) },
    ];
    for (let i = 0; i < srcs.length; i++) {
      const { e, inst } = srcs[i]!;
      db.receiveBatch({
        sourceInstance: inst, cursorValue: "cur-" + i,
        items: [{ deliveryId: String(e.delivery_id), projectId: "p-multi", objectId: String(e.source_object_id), revision: String(e.source_revision), operation: "UPSERT", occurredAt: String(e.occurred_at), payload: e, businessKey: "bk:BK-7001" }],
      });
    }
    const outbox = db.listPendingOutbox();
    expect(outbox).toHaveLength(3); // 三个源事件各有持久 outbox 引用，无假冲突（quarantined 0）
    expect(db.getQuarantineCount()).toBe(0);
    db.close();

    // 通过真实 asef-intake 工作流逻辑按顺序消费三条引用
    const wf = (await import("../../../workflows/asef-intake-v1.ts")).default;
    void mockSeq;
    const results = outbox.map((o) => {
      const p = o.payload as Record<string, unknown>;
      return runWf(wf.handler, { inboxDbPath: dbPath, outboxId: o.outboxId, deliveryId: String(p.deliveryId), businessKey: p.businessKey });
    });
    expect(results.every((r) => r.ok === true)).toBe(true);
    const taskIds = new Set(results.map((r) => r.taskId));
    expect(taskIds.size).toBe(1); // 三个来源归并到同一个 taskId！
    expect(results.map((r) => r.dispatchedNewWork)).toEqual([true, false, false]); // 只有首次新任务认领派工，后两源只挂接证据
    expect(results.map((r) => r.action)).toEqual(["NEW_TASK_CLAIMED", "ADDITIONAL_SOURCE_LINKED_TO_TASK", "ADDITIONAL_SOURCE_LINKED_TO_TASK"]);

    const db2 = openInboxDb(dbPath);
    expect(db2.getDurableSummary().activeTasks).toBe(1); // 活动任务表只有 1 行
    db2.close();

    // 同一目录源真实改写成修订 2 -> 同源版本前进 -> 撤销旧写许可并转 AWAITING_DECISION
    writeFileSync(join(docDir, "req.md"), "设备借用占用查询需求 v2：还要显示预计归还时间 业务键: BK-7001", "utf8");
    const dirEditEnv = dirListener.poll().emitted[0]!;
    expect(String(dirEditEnv.source_revision)).toBe("2");
    const db3 = openInboxDb(dbPath);
    db3.receiveBatch({
      sourceInstance: String(dirEditEnv.source_instance), cursorValue: "cur-edit-2",
      items: [{ deliveryId: String(dirEditEnv.delivery_id), projectId: "p-multi", objectId: String(dirEditEnv.objectId ?? dirEditEnv.source_object_id), revision: "2", operation: "UPSERT", occurredAt: String(dirEditEnv.occurred_at), payload: dirEditEnv, businessKey: "bk:BK-7001" }],
    });
    const pendOb = db3.listPendingOutbox().find((o) => String((o.payload as Record<string, unknown>).deliveryId) === String(dirEditEnv.delivery_id))!;
    db3.close();
    const chRes = runWf(wf.handler, { inboxDbPath: dbPath, outboxId: pendOb.outboxId, deliveryId: String(dirEditEnv.delivery_id), businessKey: "bk:BK-7001" });
    expect(chRes.action).toBe("CHANGE_RECORDED_AWAITING_DECISION");
    expect(chRes.stage).toBe("AWAITING_DECISION");
    expect(chRes.dispatchedNewWork).toBe(false);
    const db4 = openInboxDb(dbPath);
    expect(db4.getDurableSummary().activeTasks).toBe(1); // 修订仍归同一活动任务
    expect(db4.getDurableSummary().businessStages["AWAITING_DECISION"]).toBe(1);
    db4.close();
  }, 60000);
});

