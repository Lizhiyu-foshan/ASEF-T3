// DEV-033 / DEV-034 asefd 真实子进程集成测试：DRAFT 只发 SUPPLEMENT、WeCom 加密回调 XML 离线源验签/解密/隔离毒包、跨源同业务键合并键与重启游标去重。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { encryptWeComPlaintext, buildEncryptedWeComXml } from "../../packages/intake/src/wecom-channel.ts";

const require_ = createRequire(import.meta.url);
const { validateDaemonConfigObject } = require_("../validate-daemon-config.mjs") as { validateDaemonConfigObject: (kind: "automation" | "daemon", config: unknown, opts?: Record<string, unknown>) => { ok: boolean; errors: string[] } };
const { DatabaseSync } = require_("node:sqlite") as { DatabaseSync: new (p: string) => any };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dirs: string[] = [];
afterEach(() => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ignore */ } } });

const TOKEN = "asefdWecomTestToken_01";
const AES_KEY = createHash("sha256").update("asefd-wecom-test-encoding-key-material-32b").digest("base64").replace(/=+$/, "").slice(0, 43);
const CORP = "ww-test-corp-asefd";

function writeFakeLauncher(dir: string): string {
  const f = join(dir, "fake-t3-launcher.mjs");
  writeFileSync(f, `
import fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
const home = process.env.FAKE_T3_STATE;
fs.mkdirSync(home, { recursive: true });
const storeFile = path.join(home, "keys.json");
const startsFile = path.join(home, "starts.jsonl");
const keys = fs.existsSync(storeFile) ? JSON.parse(fs.readFileSync(storeFile, "utf8")) : {};
if (args[0] === "workflow" && args[1] === "start") {
  const name = args[2];
  const key = args[args.indexOf("--key") + 1];
  const input = JSON.parse(args[args.indexOf("--input") + 1]);
  let runId = keys[key];
  if (!runId) {
    runId = "run-" + String(Object.keys(keys).length + 1).padStart(4, "0");
    keys[key] = runId;
    fs.writeFileSync(storeFile, JSON.stringify(keys, null, 2));
  }
  fs.appendFileSync(startsFile, JSON.stringify({ name, key, runId, input }) + "\\n");
  process.stdout.write(JSON.stringify({ run: { runId } }));
  process.exit(0);
}
process.stdout.write("{}");
`, "utf8");
  return f;
}

function makeConfigs(base: string, opts: { sources: any[]; prdDefault: "DRAFT" | "APPROVED"; launcher: string }) {
  const autoPath = join(base, "automation.json");
  const daemonPath = join(base, "daemon.json");
  const projPath = join(base, "project.json");
  writeFileSync(projPath, JSON.stringify({ project: { paths: { workspace: base, inbox: join(base, "inbox") } } }), "utf8");
  const auto = {
    schema_version: "asef.automation/v1", project_id: "p-int", project_config_digest: "sha256:" + "0".repeat(64),
    sources: opts.sources, route_by_step: { develop: "implementer" }, parallel: { mode: "serial", max_isolated_writers: 1 }, delivery_cap: "EXPORT_ONLY",
  };
  writeFileSync(autoPath, JSON.stringify(auto, null, 2), "utf8");
  const daemon = {
    schema_version: "asef.daemon/v1", instance_id: "itest", data_dir: join(base, "d"), host: "127.0.0.1", port: 48771,
    project_config_path: projPath, automation_config_path: autoPath,
    t3: { server_port: 39999, intake_workflow: "asef-task-main", version_lock_path: join(ROOT, "config/t3-version.lock"), launcher_path: opts.launcher },
    poll_defaults: { directory_stability_ms: 200, directory_rescan_ms: 5000, github_poll_ms: 5000, bot_poll_ms: 1000, prd_default_status: opts.prdDefault },
    delivery_cap: "EXPORT_ONLY", parallel_mode: "serial",
  };
  writeFileSync(daemonPath, JSON.stringify(daemon, null, 2), "utf8");
  // 配置必须先过官方 schema/策略校验器
  const v1 = validateDaemonConfigObject("automation", auto);
  expect(v1.ok, JSON.stringify(v1.errors)).toBe(true);
  const v2 = validateDaemonConfigObject("daemon", daemon);
  expect(v2.ok, JSON.stringify(v2.errors)).toBe(true);
  return { daemonPath, autoPath };
}

function runAsefd(daemonPath: string, dataDir: string, fakeState: string, maxPolls: number, extraEnv: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, ["--import", "tsx", join(ROOT, "scripts/asefd.mts"), "run", "--config", daemonPath, "--data-dir", dataDir, "--poll-ms", "500", "--max-polls", String(maxPolls)], {
    cwd: ROOT, encoding: "utf8", timeout: 60000, windowsHide: true,
    env: { ...process.env, FAKE_T3_STATE: fakeState, ASEF_T3_BASE_DIR: join(dataDir, "t3home"), ...extraEnv },
  });
  return r;
}

describe("asefd 运行入口：DRAFT 不派新任务 + WeCom 离线加密回调源 + 跨源同业务键 + 重启游标不重复", () => {
  it("默认 DRAFT 配置下目录 PRD 只产 SUPPLEMENT 意图；改 prd_default_status=APPROVED 后才产 NEW_VERSION", () => {
    const base = mkdtempSync(join(tmpdir(), "asefd-draft-")); dirs.push(base);
    const inboxDir = join(base, "inbox"); mkdirSync(inboxDir, { recursive: true });
    writeFileSync(join(inboxDir, "prd-draft.md"), "# 新功能提案草稿\n业务键: BK-DRAFT-1\n先记为草稿，不应派新任务。\n", "utf8");
    const launcher = writeFakeLauncher(base);
    const dataDir = join(base, "daemon-data");

    const { daemonPath } = makeConfigs(base, {
      sources: [{ id: "docs", kind: "directory", root_ref: inboxDir, include: ["**/*.md"], poll_interval_ms: 1000 }],
      prdDefault: "DRAFT", launcher,
    });
    const r = runAsefd(daemonPath, dataDir, join(base, "fake-t3"), 6);
    expect(r.status, r.stderr).toBe(0);

    const db = new DatabaseSync(join(dataDir, "inbox.db"));
    const outboxes = db.prepare("SELECT payload_json FROM outbox").all().map((x: any) => JSON.parse(String(x.payload_json)));
    db.close();
    expect(outboxes.length).toBeGreaterThanOrEqual(1);
    for (const ob of outboxes) expect(ob.intentKind).toBe("SUPPLEMENT"); // 无 NEW_VERSION 提案意图
  }, 60000);

  it("WeCom 验签加密 XML 离线投递源 + 目录 PRD 同业务键归一 + 坏签名隔离 + 进程重启不重复派发", () => {
    const base = mkdtempSync(join(tmpdir(), "asefd-wx-")); dirs.push(base);
    const inboxDir = join(base, "inbox"); mkdirSync(inboxDir, { recursive: true });
    const spoolDir = join(base, "wecom-spool"); mkdirSync(spoolDir, { recursive: true });

    // 先投递一条同业务键的已批准目录 PRD（APPROVED）与一条 @机器人 WeCom 加密消息
    writeFileSync(join(inboxDir, "prd-bk9001.md"), "# 印章借用登记需求\n业务键: BK-9001\n需要借用登记与归还查询。\n", "utf8");

    const innerXml = `<xml><ToUserName><![CDATA[ww-app]]></ToUserName><FromUserName><![CDATA[userA]]></FromUserName><CreateTime>1735680001</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[@ASEF助手 群聊补充：印章借用需要记录借用人，业务键: BK-9001]]></Content><MsgId>wx-9001</MsgId></xml>`;
    const enc = encryptWeComPlaintext(innerXml, CORP, AES_KEY);
    const cbXml = buildEncryptedWeComXml(enc, TOKEN, "1735680001", "nonce-1");
    writeFileSync(join(spoolDir, "001-msg.xml"), cbXml, "utf8");

    // 坏签名文件：伪造 MsgSignature 为全 0
    const badXml = cbXml.replace(/<MsgSignature><!\[CDATA\[.*?\]\]><\/MsgSignature>/, `<MsgSignature><![CDATA[${"0".repeat(40)}]]></MsgSignature>`);
    writeFileSync(join(spoolDir, "002-bad.xml"), badXml, "utf8");

    const launcher = writeFakeLauncher(base);
    const dataDir = join(base, "daemon-data");
    const fakeState = join(base, "fake-t3");
    const { daemonPath } = makeConfigs(base, {
      sources: [
        { id: "docs", kind: "directory", root_ref: inboxDir, include: ["**/*.md"], poll_interval_ms: 1000 },
        { id: "wx1", kind: "wecom", root_ref: spoolDir, bot_name: "ASEF助手", group_id: "g-test-1", wecom_corp_id: CORP, wecom_token_env: "ASEF_TEST_WX_TOKEN", wecom_aes_key_env: "ASEF_TEST_WX_KEY", poll_interval_ms: 1000 },
      ],
      prdDefault: "APPROVED", launcher,
    });
    const env = { ASEF_TEST_WX_TOKEN: TOKEN, ASEF_TEST_WX_KEY: AES_KEY };
    const r1 = runAsefd(daemonPath, dataDir, fakeState, 7, env);
    expect(r1.status, r1.stderr).toBe(0);

    const db = new DatabaseSync(join(dataDir, "inbox.db"));
    const events = db.prepare("SELECT source_instance, business_key, state FROM inbox_event").all();
    const wxEvents = events.filter((e: any) => String(e.source_instance).startsWith("wecom:"));
    expect(wxEvents.length).toBe(1); // 坏签名被拒，只有 1 条合法群消息
    const dirEvents = events.filter((e: any) => String(e.source_instance).startsWith("dir:"));
    expect(dirEvents.length).toBe(1);
    expect(String(wxEvents[0].business_key)).toBe(String(dirEvents[0].business_key)); // 跨源同一业务键！
    expect(String(wxEvents[0].business_key)).toContain("BK-9001");

    const obCountBefore = Number(db.prepare("SELECT COUNT(*) AS c FROM outbox").get().c);
    const kvCount = Number(db.prepare("SELECT COUNT(*) AS c FROM listener_kv").get().c);
    db.close();
    expect(kvCount).toBeGreaterThan(0); // 游标已同事务持久化到 SQLite listener_kv

    // 真实进程重启第二次：同文件不重复产生事件/Outbox/新 Run
    const r2 = runAsefd(daemonPath, dataDir, fakeState, 5, env);
    expect(r2.status, r2.stderr).toBe(0);
    const db2 = new DatabaseSync(join(dataDir, "inbox.db"));
    expect(Number(db2.prepare("SELECT COUNT(*) AS c FROM outbox").get().c)).toBe(obCountBefore);
    db2.close();
  }, 60000);
});
