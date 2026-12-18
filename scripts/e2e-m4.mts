// M4-05 ch.10 真实 STAGING 全链 E2E（DEV-022：本机真实环境跑通全链）。
// AC-57 口径：本驱动即链本身——除实际触发的 H 门外手工动作 0；每腿输出可核证据。
// stage1 = 六渠道真实接入＋归并（M2-08 顺延件＋ch.10 步骤 1）：
//   IM＝本机真实 HTTP 实例（重投三次）；MINUTES＝真实文件（重导入）；LOG＝真实日志文件滑窗聚合；
//   BUG＝T3-ASEF 真实 GitHub Issue；REQUIREMENT_DOC＝真实文档解析导入；REFERENCE_PROTOTYPE＝真实本机 URL。
//   ingest 信封严格 v2 schema（additionalProperties:false）；bugRef/logWindow/clauseId 为 merge 侧富化字段，不进 ingest。
// stage2（后续）＝双 Harness 变更腿＋真实 PR/合并/构建/预发布（ch.10 步骤 3）。
// stage3（后续）＝验收签署＋观察回写＋AC-55 真实腿＋零手操对账（ch.10 步骤 4）。
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import path from "node:path";

import { createIntake, type IngestReceipt } from "../packages/intake/src/intake";
import { mergeSignals } from "../packages/intake/src/merge";
import { parseMarkdownDoc, importDoc } from "../packages/docparse/src/docparse";
import { aggregateLogs, type LogEvent, type LogWindow } from "../packages/adapters/src/logadapter";
import { bugLifecycle, type BugEvent } from "../packages/adapters/src/bugadapter";
import { registerPrototype, sanitizeUrl } from "../packages/intake/src/prototype";

const ROOT = "D:/ASEF-T3";
const REPO = `${ROOT}/m4-repo/T3-ASEF`;
const INST = `${ROOT}/reports/M4/M4-05/instances`;
const EVDIR = `${ROOT}/reports/M4/M4-05/evidence`;
const ISSUE_REPO = "Lizhiyu-foshan/T3-ASEF";
const INSTANCE_PORT = 4901;
const ISSUE_TITLE = "登录页 375px 单击无响应（ch.10 #217 等价件，M4-05 全链）";
const OCCURRED_AT = "2026-12-17T09:00:00Z";

const sha = (data: string | Buffer) => `sha256:${createHash("sha256").update(data).digest("hex")}`;
const gh = (args: string[]): string => execFileSync("gh", args, { encoding: "utf8" });

const results: Array<{ leg: string; check: string; pass: boolean; detail: string }> = [];
function check(leg: string, name: string, pass: boolean, detail: string): void {
  results.push({ leg, check: name, pass, detail });
  console.log(`  [${pass ? "PASS" : "FAIL"}] ${leg}/${name} — ${detail}`);
}

function startInstanceServer(): Promise<Server> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${INSTANCE_PORT}`);
    const rel = decodeURIComponent(url.pathname).replace(/^\//, "");
    readFile(path.join(INST, rel)).then(
      (data) => {
        const type = rel.endsWith(".json")
          ? "application/json; charset=utf-8"
          : rel.endsWith(".html")
            ? "text/html; charset=utf-8"
            : "text/plain; charset=utf-8";
        res.writeHead(200, { "content-type": type, connection: "close" });
        res.end(data);
      },
      () => {
        res.writeHead(404, { connection: "close" });
        res.end("NOT_FOUND");
      },
    );
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(INSTANCE_PORT, "127.0.0.1", () => resolve(server));
  });
}

interface SignalEnvelope {
  [key: string]: unknown;
  schema_version: "asef.signal/v2";
  signal_id: string;
  project_id: string;
  source: string;
  source_instance: string;
  source_object_id: string;
  source_revision: string;
  delivery_id: string;
  operation: "UPSERT";
  occurred_at: string;
  received_at: string;
  actor_ref: string;
  classification: string;
  content_hash: string;
}

let seq = 0;
function envelope(
  base: { source: string; sourceObjectId: string; revision: string; deliveryId: string },
  content: string | Buffer,
  extra: Record<string, unknown> = {},
): SignalEnvelope {
  return {
    schema_version: "asef.signal/v2",
    signal_id: `sig-m405-${String(++seq).padStart(3, "0")}`,
    project_id: "synthetic_login",
    source: base.source,
    source_instance: `${base.source.toLowerCase()}_primary`,
    source_object_id: base.sourceObjectId,
    source_revision: base.revision,
    delivery_id: base.deliveryId,
    operation: "UPSERT",
    occurred_at: OCCURRED_AT,
    received_at: new Date().toISOString(),
    actor_ref: "principal/ch10-replay",
    classification: "internal",
    content_hash: sha(content),
    ...extra,
  };
}

async function stage1(): Promise<boolean> {
  console.log("== M4-05 STAGE 1：六渠道真实接入＋归并 ==");
  await mkdir(EVDIR, { recursive: true });
  const intake = createIntake();
  const server = await startInstanceServer();
  server.unref();

  try {
    // ── BUG 渠道先行：真实 GitHub Issue（幂等：先查后建，取全链引用号）────
    const existing = JSON.parse(
      gh(["issue", "list", "-R", ISSUE_REPO, "--state", "all", "--search", ISSUE_TITLE, "--json", "number,state,title"]),
    ) as Array<{ number: number; state: string; title: string }>;
    let issueNumber: number;
    if (existing.length > 0) {
      issueNumber = existing[0]!.number;
      console.log(`  [INFO] 复用既有 issue #${issueNumber}`);
    } else {
      const out = gh([
        "issue", "create", "-R", ISSUE_REPO,
        "--title", ISSUE_TITLE,
        "--body", [
          "## ch.10 等价件（synthetic #217）",
          "- 指定设备：375px 逻辑宽度（iPhone SE/12 mini 级别）",
          "- 测试账号：qa-expired@synthetic.local（过期）＋正常账号",
          "- 复现步骤：进入登录页 → 输入账号 → 单击登录",
          "- 期望结果：单击仅发一次请求且 3 秒内成功；过期账号显式提示失效",
          "- 实际结果（v2.4.1 基线）：400 次有效点击中 18 次未产生提交事件（4.5%）",
          "",
          "本 issue 为 M4-05 全链验证的真实工单对象（DEV-022 本机口径）。",
        ].join("\n"),
      ]);
      const m = /\/issues\/(\d+)\s*$/.exec(out.trim());
      if (!m) throw new Error(`issue create 输出无法解析: ${out}`);
      issueNumber = Number(m[1]);
      console.log(`  [INFO] 创建真实 issue #${issueNumber}`);
    }
    const link = `github:T3-ASEF#${issueNumber}`;
    const issueJson = gh(["issue", "view", String(issueNumber), "-R", ISSUE_REPO, "--json", "number,state,title,body"]);
    const bugLifecycleResult = bugLifecycle([
      { bugId: link, deliveryId: `bugdev-${issueNumber}`, source: "user", action: "opened", occurredAt: OCCURRED_AT },
    ] satisfies BugEvent[]);

    // ── IM 渠道：本机真实 HTTP 实例，重投三次（ch.10 步骤 1）─────────────
    const imUrl = `http://127.0.0.1:${INSTANCE_PORT}/im/message-17.v2.json`;
    const imRaw = await (await fetch(imUrl)).text(); // 真实网络 I/O
    const imEnvelope = envelope(
      { source: "IM", sourceObjectId: "channel42/thread6/msg17", revision: "2", deliveryId: "imdev-17v2" },
      imRaw,
      { links: [link], excerpt: "手机 375px，点登录没反应，见 #217", locator: `${imUrl}（本机实例）` },
    );
    const imReceipts: IngestReceipt[] = [intake.ingest(imEnvelope), intake.ingest(imEnvelope), intake.ingest(imEnvelope)];
    check(
      "IM",
      "真实实例接入＋重投三次仅收一次",
      imReceipts[0]!.status === "ACCEPTED" && imReceipts[1]!.status === "DUPLICATE" && imReceipts[2]!.status === "DUPLICATE",
      imReceipts.map((r) => r.status).join(" → "),
    );

    // ── MINUTES 渠道：真实文件，重新导入（ingest document 需快照五要素）───
    const minutesRaw = await readFile(path.join(INST, "minutes/minutes-09.v3.md"), "utf8");
    const minutesEnvelope = envelope(
      { source: "MINUTES", sourceObjectId: "minutes-09", revision: "3", deliveryId: "mindev-09v3" },
      minutesRaw,
      {
        links: [link],
        excerpt: "负责人定稿（纪要 09 第 3 版第 4 段）：登录按钮单击只发一次请求，3 秒内必须成功返回；过期账号单击后仍提示失败，不得静默；双击确认方案被否决",
        message: "纪要 09 v3 第 4 段（APPROVED 决议）：单击只发一次请求，3 秒内必须成功返回；过期账号单击后仍提示失败",
        locator: "instances/minutes/minutes-09.v3.md 第 4 段（决议快照见 evidence.stage1）",
      },
    );
    const minReceipts = [intake.ingest(minutesEnvelope), intake.ingest(minutesEnvelope)];
    check(
      "MINUTES",
      "真实文件接入＋重新导入去重",
      minReceipts[0]!.status === "ACCEPTED" && minReceipts[1]!.status === "DUPLICATE",
      minReceipts.map((r) => r.status).join(" → "),
    );

    // ── LOG 渠道：真实日志文件滑窗聚合（ch.10 c_log20：400 点击/18 无提交）──
    const logText = await readFile(path.join(INST, "logs/app-20.log"), "utf8");
    const logEvents: LogEvent[] = [];
    for (const line of logText.split("\n")) {
      if (!line) continue;
      const m = /^(\S+) (v[\d.]+) (click|submit) seq=(\d+)/.exec(line);
      if (!m) throw new Error(`bad log line: ${line}`);
      logEvents.push({
        service: "login-web",
        version: m[2]!,
        fingerprint: m[3] === "click" ? "login-click" : "login-submit",
        occurredAt: m[1]!,
        message: line,
      });
    }
    const windows: LogWindow[] = aggregateLogs(logEvents, 60_000);
    const clickCount = logEvents.filter((e) => e.fingerprint === "login-click").length;
    const submitCount = logEvents.filter((e) => e.fingerprint === "login-submit").length;
    const missing = clickCount - submitCount;
    const clickWindow = windows.find((w) => w.fingerprint === "login-click");
    check(
      "LOG",
      "真实文件滑窗聚合症状基线",
      clickCount === 400 && submitCount === 382 && missing === 18 && (clickWindow?.count ?? 0) > 0,
      `clicks=${clickCount} submits=${submitCount} missing=${missing}（${((missing / clickCount) * 100).toFixed(1)}%）windows=${windows.length}`,
    );
    const logEnvelope = envelope(
      { source: "LOG", sourceObjectId: "log-window-20", revision: "1", deliveryId: "logdev-20" },
      logText,
      {
        links: [link],
        excerpt: `v2.4.1 在 ${clickCount} 次有效点击中有 ${missing} 次未产生提交事件（${((missing / clickCount) * 100).toFixed(1)}%），未证明根因`,
        locator: "instances/logs/app-20.log（滑窗 60s）",
      },
    );
    const logReceipt = intake.ingest(logEnvelope);
    check("LOG", "症状信封入库", logReceipt.status === "ACCEPTED", `receipt=${logReceipt.status}`);

    // ── REQUIREMENT_DOC 渠道：真实文档解析＋两条业务 AC 入库（ingest 同样 schema 净）──
    const docRaw = await readFile(path.join(INST, "docs/synthetic-login-requirement.md"), "utf8");
    const parsed = parseMarkdownDoc(docRaw, "synthetic_login@2");
    const imported = importDoc(parsed.clauses);
    const ac1 = imported.accepted.find((c) => c.clauseId === "REQ-AC1");
    check(
      "REQUIREMENT_DOC",
      "真实文档解析与导入",
      parsed.clauses.length === 4 && imported.accepted.length === 4 && parsed.unparsed.length === 0 &&
        ac1?.metric?.value === 3 && ac1?.metric?.unit === "秒",
      `clauses=${parsed.clauses.length} accepted=${imported.accepted.length} unparsed=${parsed.unparsed.length} AC1 指标=${ac1?.metric?.value ?? "?"}${ac1?.metric?.unit ?? ""}`,
    );
    const docClauseEnv = (clauseId: string, clause: { excerpt: string; sectionPath: string }): SignalEnvelope =>
      envelope(
        { source: "REQUIREMENT_DOC", sourceObjectId: `synthetic_login@2/${clauseId}`, revision: "2", deliveryId: `docdev-${clauseId}` },
        docRaw,
        {
          links: [link],
          document: {
            title: "synthetic_login@2 需求文档",
            status: "APPROVED",
            snapshot_ref: "instances/docs/synthetic-login-requirement.md",
            snapshot_sha256: sha(docRaw),
            locator: clause.sectionPath,
            clause_id: clauseId,
            excerpt: clause.excerpt,
          },
        },
      );
    const ac1Clause = imported.accepted.find((c) => c.clauseId === "REQ-AC1");
    const ac2Clause = imported.accepted.find((c) => c.clauseId === "REQ-AC2");
    if (!ac1Clause || !ac2Clause) throw new Error("业务 AC 条款缺失");
    const docEnv1 = docClauseEnv("REQ-AC1", ac1Clause);
    const docEnv2 = docClauseEnv("REQ-AC2", ac2Clause);
    const docReceipts = [intake.ingest(docEnv1), intake.ingest(docEnv2)];
    check(
      "REQUIREMENT_DOC",
      "两条业务 AC 信封入库",
      docReceipts.every((r) => r.status === "ACCEPTED"),
      docReceipts.map((r) => r.status).join(" / "),
    );

    // ── BUG ingest（schema 净：bugRef 留给 merge 富化）───────────────────
    const bugEnvelope = envelope(
      { source: "BUG", sourceObjectId: `issue-${issueNumber}`, revision: "1", deliveryId: `bugdev-${issueNumber}` },
      issueJson,
      { links: [link], excerpt: `真实 GitHub Issue（state=${bugLifecycleResult.currentState}）` },
    );
    const bugReceipt = intake.ingest(bugEnvelope);
    check(
      "BUG",
      "真实 GitHub Issue 接入",
      bugReceipt.status === "ACCEPTED" && bugLifecycleResult.currentState === "open",
      `issue=#${issueNumber} receipt=${bugReceipt.status} lifecycle=${bugLifecycleResult.currentState}`,
    );

    // ── REFERENCE_PROTOTYPE 渠道：真实本机 URL（可达性实证；模块结构性零外访）──
    const protoUrl = `http://127.0.0.1:${INSTANCE_PORT}/prototype/login-prototype.html`;
    const protoResp = await fetch(protoUrl); // 真实可达性证据（驱动侧）
    const reg = registerPrototype({
      system: "login-web",
      url: protoUrl,
      role: "参考实现",
      viewport: "375px",
      referenceScope: ["登录交互", "过期账号提示文案"],
      exclusions: ["真实账号凭据"],
      disposition: "REFERENCE_ONLY",
    });
    check(
      "REFERENCE_PROTOTYPE",
      "真实 URL 登记＋脱敏＋零外访",
      protoResp.status === 200 && reg.urlSanitized === sanitizeUrl(protoUrl) && reg.externalRequestCount === 0 && reg.disposition === "REFERENCE_ONLY",
      `HTTP=${protoResp.status} sanitized=${reg.urlSanitized} externalRequests=${reg.externalRequestCount}`,
    );

    // ── 归并（ch.10 步骤 1：一个提案；bugRef/logWindow/clauseId 为富化字段）──
    const minutesSignal = {
      ...minutesEnvelope,
      document: { clauseId: "MINUTES09-P4", status: "APPROVED" as const, locator: "第 4 段", excerpt: minutesEnvelope.document ? (minutesEnvelope.document as { excerpt: string }).excerpt : "" },
    };
    const logSignal = {
      ...logEnvelope,
      logWindow: {
        fingerprint: "login-click",
        count: clickCount,
        windowStart: clickWindow?.windowStart ?? OCCURRED_AT,
        windowEnd: clickWindow?.windowEnd ?? OCCURRED_AT,
      },
    };
    const bugSignal = { ...bugEnvelope, bugRef: { bugId: link, currentState: bugLifecycleResult.currentState } };
    const docSignal1 = { ...docEnv1, document: { clauseId: "REQ-AC1", status: "APPROVED" as const, locator: ac1Clause.sectionPath, excerpt: ac1Clause.excerpt } };
    const docSignal2 = { ...docEnv2, document: { clauseId: "REQ-AC2", status: "APPROVED" as const, locator: ac2Clause.sectionPath, excerpt: ac2Clause.excerpt } };
    const proposals = mergeSignals([imEnvelope, minutesSignal, logSignal, bugSignal, docSignal1, docSignal2]);
    const p = proposals[0];
    const srcSources = (p?.sourceRefs ?? []).map((r) => r.source);
    check(
      "MERGE",
      "ch.10 步骤 1：一提案/四源引用/两业务 AC/H1 不触发",
      proposals.length === 1 &&
        ["IM", "MINUTES", "LOG", "BUG"].every((s) => srcSources.includes(s)) &&
        (p?.requirementClauses.filter((c) => c.clauseId === "REQ-AC1" || c.clauseId === "REQ-AC2").length ?? 0) === 2 &&
        (p?.decisionClauses.length ?? 0) >= 1 &&
        (p?.decisionClauses.every((c) => !c.draft) ?? false) &&
        (p?.logWindows.length ?? 0) === 1 &&
        (p?.bugRefs.length ?? 0) === 1 &&
        p?.h1Required === false,
      `proposals=${proposals.length} sources=${srcSources.join(",")} AC=${p?.requirementClauses.map((c) => c.clauseId).join("/")} decisions=${p?.decisionClauses.length}(draft=${p?.decisionClauses.some((c) => c.draft)}) logWindows=${p?.logWindows.length} bugRefs=${p?.bugRefs.length} h1Required=${p?.h1Required}`,
    );

    // ── 观察索引（claims 引用集，供观察链路 stage3 使用）─────────────────
    const claimSets = [imEnvelope, minutesEnvelope, logEnvelope, bugEnvelope, docEnv1, docEnv2].map((e) => ({
      source: e.source,
      claims: intake.extractClaims(e).map((c) => `${c.kind}:${c.text.slice(0, 30)}`),
    }));

    const evidence = {
      stage: "stage1",
      at: new Date().toISOString(),
      instanceBaseUrl: `http://127.0.0.1:${INSTANCE_PORT}（仅运行期，文件实例持久于 instances/）`,
      realIssue: {
        repo: ISSUE_REPO, number: issueNumber, state: bugLifecycleResult.currentState,
        url: `https://github.com/${ISSUE_REPO}/issues/${issueNumber}`,
      },
      receipts: {
        im: imReceipts.map((r) => r.status),
        minutes: minReceipts.map((r) => r.status),
        log: logReceipt.status,
        bug: bugReceipt.status,
        requirementDoc: docReceipts.map((r) => r.status),
      },
      logBaseline: { clicks: clickCount, submits: submitCount, missing, ratio: `${((missing / clickCount) * 100).toFixed(1)}%` },
      doc: { parsed: parsed.clauses.length, accepted: imported.accepted.length, unparsed: parsed.unparsed.length },
      prototype: { urlSanitized: reg.urlSanitized, externalRequestCount: reg.externalRequestCount, httpStatus: protoResp.status },
      claims: claimSets.map((c) => ({ source: c.source, claims: c.claims })),
      proposal: {
        count: proposals.length,
        linkRef: p?.linkRef,
        sourceRefs: p?.sourceRefs ?? [],
        requirementClauses: p?.requirementClauses ?? [],
        decisionClauses: p?.decisionClauses ?? [],
        logWindows: p?.logWindows ?? [],
        bugRefs: p?.bugRefs ?? [],
        h1Required: p?.h1Required,
      },
      checks: results,
    };
    const evidencePath = path.join(EVDIR, "stage1-intake.json");
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2), "utf8");

    const failed = results.filter((r) => !r.pass);
    console.log(`\n== STAGE 1 完成：${results.length - failed.length}/${results.length} PASS；证据 → ${evidencePath}`);
    return failed.length === 0;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve())); // 等关闭回调，避免 process.exit 与句柄销毁竞态
  }
}

async function main(): Promise<void> {
  const stage = process.argv[2] ?? "";
  if (stage === "stage1") {
    const ok = await stage1();
    process.exitCode = ok ? 0 : 1; // 自然退出：不调 process.exit，避开 libuv 句柄销毁竞态断言
    return;
  }
  console.log("用法: npx tsx scripts/e2e-m4.mts stage1|stage2|stage3");
  process.exitCode = 2;
}

void main();
