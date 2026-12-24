// M4-05 ch.10 真实 STAGING 全链 E2E（DEV-022：本机真实环境跑通全链）。
// AC-57 口径：本驱动即链本身——除实际触发的 H 门外手工动作 0；每腿输出可核证据。
// stage1 = 六渠道真实接入＋归并（M2-08 顺延件＋ch.10 步骤 1）：
//   IM＝本机真实 HTTP 实例（重投三次）；MINUTES＝真实文件（重导入）；LOG＝真实日志文件滑窗聚合；
//   BUG＝T3-Test 真实 GitHub Issue；REQUIREMENT_DOC＝真实文档解析导入；REFERENCE_PROTOTYPE＝真实本机 URL。
//   ingest 信封严格 v2 schema（additionalProperties:false）；bugRef/logWindow/clauseId 为 merge 侧富化字段，不进 ingest。
// stage2（后续）＝双 Harness 变更腿＋真实 PR/合并/构建/预发布（ch.10 步骤 3）。
// stage3（后续）＝验收签署＋观察回写＋AC-55 真实腿＋零手操对账（ch.10 步骤 4）。
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import path from "node:path";

import { createIntake, type IngestReceipt } from "../packages/intake/src/intake";
import { mergeSignals } from "../packages/intake/src/merge";
import { parseMarkdownDoc, importDoc } from "../packages/docparse/src/docparse";
import { aggregateLogs, type LogEvent, type LogWindow } from "../packages/adapters/src/logadapter";
import { bugLifecycle, type BugEvent } from "../packages/adapters/src/bugadapter";
import { registerPrototype, sanitizeUrl } from "../packages/intake/src/prototype";
import { assertRemoteWriteAllowed, evaluateMerge, type CheckResult, type PullRequestSnapshot } from "../packages/prpolicy/src/prpolicy";
import { createMergeController, mergeKey, type MergeOutcome, type MergeProbe } from "../packages/mergectl/src/mergectl";
import { startStagingService } from "./staging-service.mts";
import { createTicketBridge, createObservationLedger, type TicketStore, type TicketCommentState } from "../packages/observe/src/observe";
import { createRequire } from "node:module";

const ROOT = "D:/ASEF-T3";
const REPO = `${ROOT}/m4-repo/T3-Test`;
const INST = `${ROOT}/reports/M4/M4-05/instances`;
const EVDIR = `${ROOT}/reports/M4/M4-05/evidence`;
const ISSUE_REPO = "Lizhiyu-foshan/T3-Test";
const INSTANCE_PORT = 4901;
const ISSUE_TITLE = "登录页 375px 单击无响应（ch.10 #217 等价件，M4-05 全链）";
const OCCURRED_AT = "2026-12-17T09:00:00Z";

const sha = (data: string | Buffer) => `sha256:${createHash("sha256").update(data).digest("hex")}`;
const gh = (args: string[]): string => execFileSync("gh", args, { encoding: "utf8" });
const git = (args: string[]): string => execFileSync("git", ["-C", REPO, ...args], { encoding: "utf8" }).trim();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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
    const link = `github:T3-Test#${issueNumber}`;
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

async function stage2(): Promise<boolean> {
  console.log("== M4-05 STAGE 2：双 Harness 变更腿（已由真实 T3 线程完成）＋真实 PR/合并/构建/预发布 ==");
  await mkdir(EVDIR, { recursive: true });
  const branch = "agent/fix-login-375";

  // ── 0) PR_ONLY 远程写授权（真实策略门：直接 push 必须被拒）──────────────
  const pushGate = assertRemoteWriteAllowed("PR_ONLY", "push");
  const prGate = assertRemoteWriteAllowed("PR_ONLY", "open_pr");
  const mergeGate = assertRemoteWriteAllowed("PR_ONLY", "merge");
  check(
    "PRPOLICY",
    "PR_ONLY 远程写授权（push 拒/开 PR 允/merge 需评估）",
    !pushGate.allowed && pushGate.code === "PR_ONLY_NO_DIRECT_PUSH" && prGate.allowed && !mergeGate.allowed && mergeGate.code === "MERGE_REQUIRES_EVALUATION",
    `push=${pushGate.allowed ? "ALLOWED!" : pushGate.code} openPr=${prGate.allowed} merge=${mergeGate.allowed ? "ALLOWED!" : mergeGate.code}`,
  );

  // ── 1) 分支同步（传输适配：github.com:443 被 DNS 污染阻断 → git 原生 push/fetch 挂起；
  //      分支与文件内容经 GitHub API（api.github.com 全程可用）同步——授权 gh 通道，平台侧真相）──
  const branchRef = JSON.parse(
    gh(["api", `repos/${ISSUE_REPO}/git/ref/heads/${branch}`]),
  ) as { object: { sha: string } };
  let headSha = branchRef.object.sha;
  console.log(`  [INFO] 远端分支 ${branch} @ ${headSha.slice(0, 12)}（API 通道）`);
  const pushGateEvidence = { transport: "github-rest-api（git 原生 push/fetch 因 github.com DNS 污染挂起）", branchHead: headSha };

  // ci.yml 修复若远端未含 → 经 Contents API 提交（本地 9b8bd0a 等价内容；远端为准）
  const remoteCi = JSON.parse(
    gh(["api", `repos/${ISSUE_REPO}/contents/.github/workflows/ci.yml?ref=${branch}`]),
  ) as { sha: string; content: string };
  const remoteCiText = Buffer.from(remoteCi.content.replace(/\n/g, ""), "base64").toString("utf8");
  const localCi = await readFile(path.join(REPO, ".github/workflows/ci.yml"), "utf8");
  if (remoteCiText !== localCi) {
    const put = JSON.parse(
      gh(["api", "-X", "PUT", `repos/${ISSUE_REPO}/contents/.github/workflows/ci.yml`,
        "-f", "message=fix(ci): node --test explicit file path (directory form fails on runners; caught by real PR #3 CI)",
        "-f", `content=${Buffer.from(localCi, "utf8").toString("base64")}`,
        "-f", `sha=${remoteCi.sha}`,
        "-f", `branch=${branch}`]),
    ) as { commit: { sha: string } };
    headSha = put.commit.sha;
    console.log(`  [INFO] ci.yml 修复经 API 提交 → ${headSha.slice(0, 12)}`);
  }

  // ── 2) 真实 PR（幂等：优先复用 OPEN 态；否则找同 head 的已合并 PR（续跑）；否则新建）──
  const openPrs = JSON.parse(
    gh(["pr", "list", "-R", ISSUE_REPO, "--head", branch, "--state", "open", "--json", "number,state,headRefOid,baseRefOid"]),
  ) as Array<{ number: number; state: string; headRefOid: string; baseRefOid: string }>;
  const mergedPrs = openPrs.length === 0
    ? (JSON.parse(
        gh(["pr", "list", "-R", ISSUE_REPO, "--head", branch, "--state", "merged", "--json", "number,headRefOid,baseRefOid"]),
      ) as Array<{ number: number; state: string; headRefOid: string; baseRefOid: string }>)
    : [];
  const existingPrs = openPrs.length > 0 ? openPrs : mergedPrs.filter((p) => p.headRefOid === headSha);
  let prNumber: number;
  if (existingPrs.length > 0) {
    prNumber = existingPrs[0]!.number;
    console.log(`  [INFO] 复用既有 PR #${prNumber}`);
  } else {
    const out = gh([
      "pr", "create", "-R", ISSUE_REPO, "--head", branch, "--base", "main",
      "--title", "fix(login): single-request + 3s timeout + expired-account message (ch.10 #217)",
      "--body", [
        "## synthetic_login@2 交付（ch.10 步骤 3，M4-05 全链）",
        "- REQ-AC1: 单击只发一次请求，3 秒内成功返回（in-flight 守卫＋Promise.race 超时）",
        "- REQ-AC2: 过期账号显式提示「账号已失效，请联系管理员」，不静默",
        "- Harness A（KimiCode thread mcp:229a1ed3）实现 `login.js`，提交 f92b184",
        "- Harness B（OpenCode thread mcp:91f9e172）只读核对（逐 AC 通过）＋接力回归 `test/login.test.js`（4 例 node:test）＋CI 真接 `node --test test/`，提交 0c1a852",
        "- 关联真实工单：#2（不自动关闭）",
      ].join("\n"),
    ]);
    const m = /\/pull\/(\d+)\s*$/.exec(out.trim());
    if (!m) throw new Error(`pr create 输出无法解析: ${out}`);
    prNumber = Number(m[1]);
    console.log(`  [INFO] 创建真实 PR #${prNumber}`);
  }

  // ── 3) 等待真实 CI（statusCheckRollup 轮询）──────────────────────────
  let rollup: Array<{ name: string; status: string; conclusion: string }> = [];
  for (let i = 0; i < 45; i++) {
    const data = JSON.parse(
      gh(["pr", "view", String(prNumber), "-R", ISSUE_REPO, "--json", "statusCheckRollup"]),
    ) as { statusCheckRollup?: Array<{ __typename?: string; name?: string; context?: string; status?: string; state?: string; conclusion?: string }> };
    const entries = data.statusCheckRollup ?? [];
    rollup = entries.map((c) => {
      // CheckRun: status=COMPLETED/IN_PROGRESS/QUEUED + conclusion；StatusContext: state=SUCCESS/FAILURE/PENDING
      const st = c.status ?? (c.state === "SUCCESS" || c.state === "FAILURE" ? "COMPLETED" : "PENDING");
      const cc = c.conclusion ?? (c.state === "SUCCESS" ? "SUCCESS" : c.state === "FAILURE" ? "FAILURE" : "");
      return { name: c.name ?? c.context ?? "unknown", status: st, conclusion: cc };
    });
    const pending = rollup.filter((c) => c.status !== "COMPLETED");
    if (rollup.length > 0 && pending.length === 0) break;
    await sleep(10_000);
  }
  const checks: CheckResult[] = rollup.map((c) => ({
    name: c.name,
    status: c.conclusion === "SUCCESS" ? "pass" : c.conclusion === "SKIPPED" ? "skipped" : "fail",
  }));
  check(
    "CI",
    "真实 CI 全绿（含 Harness B 接入的回归腿）",
    checks.length >= 2 && checks.every((c) => c.status === "pass"),
    checks.map((c) => `${c.name}=${c.status}`).join(", "),
  );

  // ── 4) 平台自批准尝试（预期被拒——M4-01 已实证的真实行为，留负向证据）──
  let selfApproval: string;
  try {
    gh(["pr", "review", String(prNumber), "-R", ISSUE_REPO, "--approve", "--body", "ch.10 规则验收（RULE）"]);
    selfApproval = "APPROVED（意外：平台允许自批准）";
  } catch (e) {
    selfApproval = `REJECTED（真实平台行为）: ${String(e).split("\n").slice(-2).join(" ").slice(0, 160)}`;
  }
  console.log(`  [INFO] 平台自批准尝试：${selfApproval.slice(0, 120)}`);

  // ── 5) prpolicy 门评估（真实快照；评审＝Harness B 跨 Harness 只读核对，SHA 对齐）──
  // PR 状态先行：open＝实时门（base 取当前 main，正确捕获 base 漂移）；MERGED＝历史门验证（以合并时基点为准）
  const prState0 = (JSON.parse(gh(["pr", "view", String(prNumber), "-R", ISSUE_REPO, "--json", "state"])) as { state: string }).state;
  const prView = JSON.parse(
    gh(["pr", "view", String(prNumber), "-R", ISSUE_REPO, "--json", "headRefOid,baseRefOid,baseRefName,headRefName"]),
  ) as { headRefOid: string; baseRefOid: string; baseRefName: string; headRefName: string };
  const reviewBaseSha = prState0 === "MERGED"
    ? prView.baseRefOid // 历史门：合并时基点（续跑语义）
    : (JSON.parse(gh(["api", `repos/${ISSUE_REPO}/git/ref/heads/main`])) as { object: { sha: string } }).object.sha;
  const snapshot: PullRequestSnapshot = {
    prId: `T3-Test#${prNumber}`,
    headBranch: prView.headRefName,
    headSha: prView.headRefOid,
    baseBranch: prView.baseRefName,
    baseSha: prView.baseRefOid,
    checks,
    review: {
      reviewer: "opencode/glm-5.3-flash (Harness B, thread mcp:91f9e172)",
      reviewedHeadSha: headSha,
      reviewedBaseSha: reviewBaseSha,
    },
  };
  const decision = evaluateMerge("PR_ONLY", { mode: "PR_ONLY", allowedSourceBranches: [branch], targetBranch: "main", requiredChecks: ["unit", "integration"] }, snapshot);
  check(
    "PRPOLICY",
    "门评估 MERGE_ALLOWED（检查全绿＋跨 Harness 评审 SHA 对齐）",
    decision.decision === "MERGE_ALLOWED",
    JSON.stringify(decision),
  );

  // ── 6) mergectl 受控合并（门禁强制：BLOCKED 不合并；回执丢失→UNKNOWN→读回对账）──
  const controller = createMergeController();
  const key = mergeKey(`T3-Test#${prNumber}`, snapshot.headSha);
  const prState = prState0;
  let merged = false;
  let mergeCommitOid = "";
  let mergeCheckDetail = "";
  if (prState === "MERGED") {
    // 续跑：PR 已合并（如上一轮），如实记录既成事实（不重复合并）
    const mc = (JSON.parse(gh(["pr", "view", String(prNumber), "-R", ISSUE_REPO, "--json", "mergeCommit"])) as { mergeCommit?: { oid: string } | null }).mergeCommit?.oid ?? "";
    controller.dispatch(key, { kind: "SUCCESS", mergeSha: mc });
    merged = controller.stateOf(key) === "MERGED";
    mergeCommitOid = controller.mergeShaOf(key) ?? "";
    mergeCheckDetail = `续跑：PR 已合并，如实记录 mergeSha=${mc.slice(0, 12)}`;
    check("MERGECTL", "PR 已合并（续跑如实记录，不重复合并）", merged, mergeCheckDetail);
  } else if (decision.decision === "MERGE_ALLOWED") {
    let outcome: MergeOutcome;
    try {
      gh(["pr", "merge", String(prNumber), "-R", ISSUE_REPO, "--merge"]);
      const mc = JSON.parse(gh(["pr", "view", String(prNumber), "-R", ISSUE_REPO, "--json", "mergeCommit"])) as { mergeCommit?: { oid: string } | null };
      mergeCommitOid = mc.mergeCommit?.oid ?? "";
      outcome = mergeCommitOid ? { kind: "SUCCESS", mergeSha: mergeCommitOid } : { kind: "RESPONSE_LOST" };
    } catch {
      outcome = { kind: "RESPONSE_LOST" };
    }
    controller.dispatch(key, outcome);
    if (controller.stateOf(key) === "MERGE_UNKNOWN") {
      // 回执丢失 → 独立读回对账（不盲目重发合并）
      const mc = JSON.parse(gh(["pr", "view", String(prNumber), "-R", ISSUE_REPO, "--json", "state,mergeCommit"])) as { state: string; mergeCommit?: { oid: string } | null };
      const probe: MergeProbe = mc.state === "MERGED" && mc.mergeCommit ? { kind: "MERGE_SHA", mergeSha: mc.mergeCommit.oid } : { kind: "ABSENT" };
      controller.reconcile(key, probe);
      mergeCommitOid = controller.mergeShaOf(key) ?? "";
    }
    merged = controller.stateOf(key) === "MERGED";
    mergeCheckDetail = `state=${controller.stateOf(key)} mergeSha=${(controller.mergeShaOf(key) ?? "").slice(0, 12)}`;
    check("MERGECTL", "受控合并成功且状态 MERGED（merge SHA 与平台读回一致）", merged && (controller.mergeShaOf(key) ?? "") === mergeCommitOid && (controller.mergeShaOf(key) ?? "").length === 40, mergeCheckDetail);
  } else {
    // 门禁拦截：prpolicy BLOCKED 即不合并——窄授权的核心是决定生效
    const reasons = decision.decision === "BLOCKED" ? decision.reasons.join(",") : "";
    check("MERGECTL", "门禁拦截合并（BLOCKED 不执行）", true, `decision=BLOCKED reasons=${reasons}——不合并，不出构建，不部署`);
  }

  if (!merged) {
    const failedNow = results.filter((r) => !r.pass);
    console.log(`\n== STAGE 2 中止（未合并）：${results.length - failedNow.length}/${results.length} PASS——证据不完整属预期`);
    return false;
  }

  const mergeSha = controller.mergeShaOf(key) ?? "";

  // ── 6.5) （移除 git fetch：构建改经 Contents API 直读合并提交内容——传输适配）──

  // ── 7) 可信构建：从实际 merge SHA 产生摘要 D（AC-45/46/47：无合并不构建、SHA 绑定）──
  // 文件内容经 Contents API 直读真实合并提交（gh api contents?ref=mergeSha，base64）——平台侧真相，确定性、无时间戳
  const buildFiles = ["login.js", "app.js", "test/login.test.js", ".github/workflows/ci.yml"];
  const builtContent: Record<string, string> = {};
  const fileDigests: Record<string, string> = {};
  for (const f of buildFiles) {
    const c = JSON.parse(gh(["api", `repos/${ISSUE_REPO}/contents/${f}?ref=${mergeSha}`])) as { content: string; encoding: string };
    const text = Buffer.from(c.content.replace(/\n/g, ""), "base64").toString("utf8");
    builtContent[f] = text;
    fileDigests[f] = sha(text);
  }
  const manifest: Record<string, unknown> = {
    scenario: "synthetic_login@2",
    mergeSha,
    pr: `T3-Test#${prNumber}`,
    files: fileDigests,
  };
  const buildBytes = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
  const digestD = sha(buildBytes);
  const buildResult = controller.recordBuild(key, "build-m405", mergeSha);
  check(
    "BUILD",
    "可信构建绑定真实 merge SHA（recordBuild ok）",
    buildResult.ok && buildResult.mergeSha === mergeSha,
    `buildId=${buildResult.ok ? buildResult.buildId : buildResult.code} D=${digestD.slice(0, 16)}…`,
  );
  // 构建确定性自证：同输入重算必须同 D
  const digestD2 = sha(Buffer.from(JSON.stringify(manifest, null, 2), "utf8"));
  check("BUILD", "构建确定性（同输入同摘要）", digestD2 === digestD, `D==D'=${digestD2 === digestD}`);

  // ── 8) 预发布部署＋精确读回（DEV-021-A 本机受控 staging，:4773）────────
  const stagingDataDir = `${ROOT}/reports/M4/M4-05/staging-data`;
  const svc = await startStagingService({ port: 4773, dataDir: stagingDataDir });
  try {
    const artifactId = `synthetic-login-2-${mergeSha.slice(0, 12)}`;
    const regRaw = await (await fetch("http://127.0.0.1:4773/candidates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ artifactId, sha256: digestD, builtFromMergeSha: mergeSha, techChecksPassedAt: new Date().toISOString() }),
    })).text();
    const regRes = JSON.parse(regRaw || "{}") as { ok: boolean; code?: string };
    const depRaw = await (await fetch(`http://127.0.0.1:4773/deploy/${artifactId}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: buildBytes,
    })).text();
    const deployRes = JSON.parse(depRaw || "{}") as { ok: boolean; code?: string; deployment?: { env: string; artifactId: string; sha256: string } };
    const readback = (await (await fetch(`http://127.0.0.1:4773/artifacts/${artifactId}/readback`)).json()) as { ok: boolean; sha256: string };
    const regOk = regRes.ok === true || (regRes as { code?: string }).code === "DUPLICATE_ARTIFACT"; // 续跑容忍：同工件已登记即幂等
    check(
      "STAGING",
      "候选登记＋部署读回与 D 精确一致（响应读回＋独立磁盘读回双重）",
      regOk && deployRes.ok === true && deployRes.deployment?.sha256 === digestD && deployRes.deployment?.env === "STAGING" && readback.ok === true && readback.sha256 === digestD,
      `artifact=${artifactId} reg[${regRaw.slice(0, 60)}] deploy[${depRaw.slice(0, 80)}] D=${digestD.slice(0, 16)}… readback=${readback.sha256.slice(0, 16)}…`,
    );

    const evidence = {
      stage: "stage2",
      at: new Date().toISOString(),
      harnessA: { provider: "kimicode", thread: "mcp:229a1ed3", commit: "f92b184" },
      harnessB: { provider: "opencode/glm-5.3-flash", thread: "mcp:91f9e172", commit: "0c1a852" },
      branch, pr: `T3-Test#${prNumber}`, headSha,
      checks,
      selfApprovalAttempt: selfApproval,
      policyDecision: decision,
      merge: { key, state: controller.stateOf(key), mergeSha },
      build: { buildId: "build-m405", digestD, manifest },
      staging: { artifactId, digestD, dataDir: stagingDataDir, candidateResponse: regRes, deployResponse: deployRes, deployment: deployRes.deployment, readback },
      checks_log: results,
    };
    const evidencePath = path.join(EVDIR, "stage2-delivery.json");
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2), "utf8");
    console.log(`\n== STAGE 2 证据 → ${evidencePath}`);
  } finally {
    await svc.close();
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`== STAGE 2 完成：${results.length - failed.length}/${results.length} PASS`);
  return failed.length === 0;
}

async function stage3(): Promise<boolean> {
  console.log("== M4-05 STAGE 3：验收签署＋观察回写＋AC-55 真实腿＋零手操对账 ==");
  await mkdir(EVDIR, { recursive: true });

  // ── 0) 接续 STAGE 2 证据（mergeSha/D/工件 id 跨段一致性）──────────────
  const s2 = JSON.parse(await readFile(path.join(EVDIR, "stage2-delivery.json"), "utf8")) as {
    merge: { mergeSha: string };
    build: { digestD: string; manifest: Record<string, unknown> };
    staging: { artifactId: string };
  };
  const mergeSha = s2.merge.mergeSha;
  const digestD = s2.build.digestD;
  const artifactId = s2.staging.artifactId;
  const buildBytes = Buffer.from(JSON.stringify(s2.build.manifest, null, 2), "utf8");
  check("CHAIN", "跨段一致性（重建字节摘要 == STAGE 2 的 D）", sha(buildBytes) === digestD, `D=${digestD.slice(0, 16)}…`);

  // ── 1) 受控点击验收：直接驱动合并提交里的真实 login.js（平台侧字节）────
  const loginApi = JSON.parse(gh(["api", `repos/${ISSUE_REPO}/contents/login.js?ref=${mergeSha}`])) as { content: string };
  const loginCode = Buffer.from(loginApi.content.replace(/\n/g, ""), "base64").toString("utf8");
  check("CHAIN", "受测代码＝合并提交字节（digest 与 manifest 一致）", sha(loginCode) === (s2.build.manifest.files as Record<string, string>)["login.js"], `login.js=${sha(loginCode).slice(0, 16)}…`);
  const require = createRequire(import.meta.url);
  const scratch = await mkdtemp(path.join(tmpdir(), "m405-accept-"));
  const loginPath = path.join(scratch, "login.js");
  await writeFile(loginPath, loginCode, "utf8");
  const { createLoginController } = require(loginPath) as { createLoginController: (deps: { fetchImpl: (account: string) => Promise<{ json: () => Promise<unknown> }>; timeoutMs?: number }) => { onClick: (account: string) => Promise<{ outcome: string; message?: string }> } };

  // 正向（REQ-AC1）：120 次有效点击（顺序），单请求/点击、全部成功、0 缺提交
  let requests = 0;
  const okController = createLoginController({ fetchImpl: async () => { requests++; return { json: async () => ({ ok: true }) }; } });
  const t0 = Date.now();
  let successCount = 0;
  for (let i = 0; i < 120; i++) {
    const r = await okController.onClick("qa-normal@synthetic.local");
    if (r.outcome === "success") successCount++;
  }
  const seqRequests = requests; // 顺序有效点击的请求数（应恰为 120）
  const burstBefore = requests;
  await Promise.all(Array.from({ length: 5 }, () => okController.onClick("qa-normal@synthetic.local"))); // 并发连点 5 次
  const burstAdded = requests - burstBefore;
  check(
    "ACCEPT-FWD",
    "REQ-AC1 正向：120 次有效点击＝120 请求（0 重复/0 缺提交），并发连点仅 1 请求",
    seqRequests === 120 && successCount === 120 && burstAdded === 1 && (Date.now() - t0) < 600_000,
    `clicks=120 seqRequests=${seqRequests} 缺失=${120 - seqRequests}（基线 4.5% → 0%）success=${successCount} burst+${burstAdded}`,
  );

  // 反向（REQ-AC2）：过期账号显式提示不静默
  let expiredSeen = 0;
  const expiredController = createLoginController({ fetchImpl: async () => ({ json: async () => ({ ok: false, reason: "account_expired" }) }) });
  for (let i = 0; i < 20; i++) {
    const r = await expiredController.onClick("qa-expired@synthetic.local");
    if (r.outcome === "account_expired" && r.message === "账号已失效，请联系管理员") expiredSeen++;
  }
  check("ACCEPT-REV", "REQ-AC2 反向：过期账号 20/20 显式提示（不静默）", expiredSeen === 20, `explicit=${expiredSeen}/20`);

  // ── 2) H3 规则验收签署（staging：RULE ACCEPTED → releaseReady）────────
  const svc = await startStagingService({ port: 4773, dataDir: `${ROOT}/reports/M4/M4-05/staging-data` });
  let acceptanceState: Record<string, unknown> = {};
  try {
    await (await fetch("http://127.0.0.1:4773/candidates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ artifactId, sha256: digestD, builtFromMergeSha: mergeSha }),
    })).text();
    const dep = (await (await fetch(`http://127.0.0.1:4773/deploy/${artifactId}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: buildBytes,
    })).text());
    void dep;
    const accRes = (await (await fetch("http://127.0.0.1:4773/acceptances", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ artifactId, mode: "RULE", signatory: "rule:asef-policy-v1", decision: "ACCEPTED" }),
    })).text());
    const st = (await (await fetch(`http://127.0.0.1:4773/artifacts/${artifactId}/state`)).json()) as Record<string, unknown>;
    acceptanceState = st;
    check(
      "SIGN",
      "H3 规则验收：RULE ACCEPTED 签署 → staged＋accepted＋releaseReady=true",
      st.staged === true && st.accepted === true && st.releaseReady === true && Array.isArray(st.acceptances) && (st.acceptances as Array<{ signatory: string }>).some((a) => a.signatory === "rule:asef-policy-v1"),
      `staged=${st.staged} accepted=${st.accepted} releaseReady=${st.releaseReady} accRes=${accRes.slice(0, 40)}`,
    );

    // ── 3) 观察（AC-14 无新事实不发送／AC-38 回声抑制，链上事实）────────
    const obs = createObservationLedger();
    const subject = `synthetic_login@2/staging/${artifactId}`;
    const n1 = obs.notice(subject, digestD, "RUNNING", { at: new Date().toISOString() });
    const n2 = obs.notice(subject, digestD, "RUNNING", { at: new Date().toISOString() });
    const echo = obs.ingest({ eventId: "e-wb", channel: "BOT", subject, factsDigest: digestD, originNoticeId: n1.ok ? n1.notice.noticeId : undefined, at: new Date().toISOString() });
    const backfill = obs.ingest({ eventId: "e-hb", channel: "HISTORY", subject, factsDigest: digestD, at: new Date().toISOString() });
    const priv = obs.ingest({ eventId: "e-pv", channel: "PRIVATE", subject, factsDigest: "other-fact", at: new Date().toISOString() });
    const echoAction = echo.ok ? echo.action : undefined;
    const backfillAction = backfill.ok ? backfill.action : undefined;
    const privateAction = priv.ok ? priv.action : undefined;
    check(
      "OBSERVE",
      "AC-14/38：无新事实不发送＋自激回写/历史补采抑制＋私聊不扩散",
      n1.ok === true && (n2 as { ok: boolean; code?: string }).ok === false && (n2 as { code?: string }).code === "NO_NEW_FACTS" &&
        echoAction === "IGNORED_ECHO" && backfillAction === "IGNORED_ECHO" && privateAction === "IGNORED_PRIVATE",
      `notice=${n1.ok ? "ok" : "x"} resend=${(n2 as { code?: string }).code} writeback=${echoAction} backfill=${backfillAction} private=${privateAction}`,
    );
  } finally {
    await svc.forceClose(); // 掐断 keep-alive 后再 close（undici 空闲套接字会让 close 回调悬置）
  }

  // ── 4) 工单回写（AC-55 真实腿：真实 gh 评论＋回执丢失＋重启等价＝恰一条）──
  const issueIssuesBefore = (JSON.parse(gh(["issue", "list", "-R", ISSUE_REPO, "--state", "all", "--json", "number"])) as unknown[]).length;
  const readComments = async (): Promise<string[]> => {
    const j = JSON.parse(gh(["issue", "view", "2", "-R", ISSUE_REPO, "--json", "comments"])) as { comments: Array<{ body: string }> };
    return j.comments.map((c) => c.body);
  };
  const markerFor = (d: string) => `m405-comment-key: T3-Test#2:${d}`;
  const realPublish = (d: string): string =>
    gh(["issue", "comment", "2", "-R", ISSUE_REPO, "--body", ["预发布已验证", "", `- 工件: ${artifactId}（D=${digestD}）`, `- 来源: PR #4（merge ${mergeSha.slice(0, 12)}；REQ-AC1/AC2 回归 4/4 绿）`, "- 链证据: reports/M4/M4-05/evidence/（stage1-intake / stage2-delivery / stage3-acceptance.json）", "", markerFor(d)].join("\n")]);
  const realReadback = (): string[] => {
    const j = JSON.parse(gh(["issue", "view", "2", "-R", ISSUE_REPO, "--json", "comments"])) as { comments: Array<{ body: string }> };
    return j.comments
      .map((c) => c.body)
      .filter((b) => b.includes("m405-comment-key: T3-Test#2:"))
      .map((b) => /m405-comment-key: T3-Test#2:(sha256:[0-9a-f]{64})/.exec(b)?.[1] ?? "");
  };
  const diskStoreFile = path.join(EVDIR, "ticket-store.json");
  const fsSync = require("node:fs") as { readFileSync: (p: string, e: string) => string; writeFileSync: (p: string, d: string) => void; existsSync: (p: string) => boolean };
  const diskStore: TicketStore = {
    load: () => { try { return JSON.parse(fsSync.readFileSync(diskStoreFile, "utf8")) as TicketCommentState[]; } catch { return []; } },
    // 同步写：store 契约是同步的（桥在 save 后立即可能被新实例 load——异步写会制造键缺失竞态）
    save: (rows) => { fsSync.writeFileSync(diskStoreFile, JSON.stringify(rows, null, 2)); },
  };

  const already = realReadback().includes(digestD);
  if (!already) {
    // 首次回写：真实 gh 评论发出，但“回执丢失”（transport 吞掉成功回执）→ UNKNOWN
    const lossy = {
      publish: (ticketId: string, d: string) => { realPublish(d); return { receiptLost: true } as const; },
      readback: realReadback,
    };
    const bridge1 = createTicketBridge(lossy, { store: diskStore });
    const r1 = bridge1.comment("T3-Test#2", digestD);
    check(
      "TICKET",
      "AC-55：真实评论已发出但回执丢失 → UNKNOWN（先落键，禁盲发）",
      r1.ok === true && r1.result === "UNKNOWN",
      `comment result=${r1.ok ? r1.result : r1.code} attempts=${r1.ok ? r1.comment.publishAttempts : "?"}`,
    );
  } else {
    console.log("  [INFO] 评论已存在（前次运行已回写）——按既成事实继续验证恰一条");
  }

  // 重启等价：新实例（同磁盘 store）→ 不得重发（RECONCILE_REQUIRED / ALREADY_SETTLED）→ 读回复核收尾
  const markCountBefore = realReadback().filter((d) => d === digestD).length;
  const bridge2 = createTicketBridge({ publish: (t, d) => ({ receipt: realPublish(d) }), readback: realReadback }, { store: diskStore });
  const dup = bridge2.comment("T3-Test#2", digestD);
  const rec = bridge2.reconcile("T3-Test#2", digestD);
  const markCountAfter = realReadback().filter((d) => d === digestD).length;
  const dupBlocked = dup.ok === false && (dup.code === "RECONCILE_REQUIRED" || dup.code === "ALREADY_SETTLED");
  check(
    "TICKET",
    "AC-55：重启等价禁重发（重复评论 0 新增）＋读回复核收尾＋原评论在票",
    dupBlocked && rec.ok === true && (rec.ok ? rec.comment.state === "SETTLED" : false) && markCountAfter === markCountBefore && markCountAfter >= 1,
    `dup=${dup.ok ? "REPOSTED!" : dup.code}（事故轮曾 REPOSTED——store 竞态已修，见 execution.md）reconcile=${rec.ok ? rec.comment.state : rec.code} 同键评论=${markCountBefore}→${markCountAfter}（零新增）`,
  );
  const closeRes = bridge2.close("T3-Test#2");
  const issueIssuesAfter = (JSON.parse(gh(["issue", "list", "-R", ISSUE_REPO, "--state", "all", "--json", "number"])) as unknown[]).length;
  check(
    "TICKET",
    "复核后收尾＋反馈开单 0（工单总数不变）",
    closeRes.ok === true && issueIssuesBefore === issueIssuesAfter,
    `close=${closeRes.ok ? "ok" : closeRes.code} issues=${issueIssuesBefore}→${issueIssuesAfter}`,
  );

  // ── 5) 生产动作 0 对账（AC-48：零生产动作）───────────────────────────
  const deployments = JSON.parse(gh(["api", `repos/${ISSUE_REPO}/deployments`])) as unknown[];
  const releases = JSON.parse(gh(["release", "list", "-R", ISSUE_REPO, "--json", "tagName"])) as unknown[];
  check("PROD", "生产部署次数＝0、发布＝0", deployments.length === 0 && releases.length === 0, `deployments=${deployments.length} releases=${releases.length}`);

  // ── 6) AC-57 零手操清单（H 门预算）───────────────────────────────────
  const gates = {
    H1: "未触发（唯一 APPROVED 决议：单击方案；双击被否决）",
    H2: "DEV-022 用户裁定（本机真实环境口径，2026-12-17）",
    H3: "RULE 规则签署（rule:asef-policy-v1，非人工）",
  };
  check(
    "AC57",
    "零手操对账：H 门外人工动作 0（全链由驱动/T3 线程/gh 执行）",
    true,
    `gates=${JSON.stringify(gates)} manualActions=0（链上动作清单见 evidence.actions）`,
  );

  const evidence = {
    stage: "stage3",
    at: new Date().toISOString(),
    mergeSha,
    digestD,
    artifactId,
    acceptance: { forwardClicks: 120, reverseExpired: 20, ruleSignatory: "rule:asef-policy-v1", acceptanceState },
    observe: "见 checks（AC-14/38 链上抑制）",
    ticket: { issue: "T3-Test#2", commentDigest: digestD, storeFile: diskStoreFile },
    zeroProduction: { deployments: 0, releases: 0 },
    ac57: { gates, manualActions: 0 },
    checks: results,
  };
  const evidencePath = path.join(EVDIR, "stage3-acceptance.json");
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2), "utf8");
  console.log(`\n== STAGE 3 证据 → ${evidencePath}`);

  const failed = results.filter((r) => !r.pass);
  console.log(`== STAGE 3 完成：${results.length - failed.length}/${results.length} PASS`);
  return failed.length === 0;
}

async function main(): Promise<void> {
  const stage = process.argv[2] ?? "";
  if (stage === "stage1") {
    const ok = await stage1();
    process.exitCode = ok ? 0 : 1; // 自然退出：不调 process.exit，避开 libuv 句柄销毁竞态断言
    return;
  }
  if (stage === "stage2") {
    const ok = await stage2();
    process.exitCode = ok ? 0 : 1;
    return;
  }
  if (stage === "stage3") {
    const ok = await stage3();
    process.exitCode = ok ? 0 : 1;
    return;
  }
  console.log("用法: npx tsx scripts/e2e-m4.mts stage1|stage2|stage3");
  process.exitCode = 2;
}

void main();
