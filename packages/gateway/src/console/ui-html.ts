// ASEF 三视图控制台前端（原生 HTML/CSS/JS，零外部 CDN 依赖，内嵌为字符串避免打包路径问题）。
// 三个视图：① 项目配置 ② 收件评审 ③ 运行验收；正式批准只走原签署引擎 approve/reject，Chat 绝不代签。

export function renderConsoleHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>ASEF 控制台 · 本地试用</title>
<style>
  :root { --bg:#0f172a; --panel:#1e293b; --card:#111827; --text:#e2e8f0; --muted:#94a3b8; --accent:#38bdf8; --green:#34d399; --red:#f87171; --amber:#fbbf24; --line:#334155; }
  * { box-sizing:border-box; }
  body { margin:0; font-family: "Segoe UI", "Microsoft YaHei", sans-serif; background:var(--bg); color:var(--text); }
  header { padding:14px 22px; border-bottom:1px solid var(--line); display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; }
  header h1 { font-size:18px; margin:0; font-weight:650; }
  .badge { padding:3px 9px; border-radius:999px; font-size:12px; border:1px solid var(--line); background:#0b1220; color:var(--accent); }
  nav.tabs { display:flex; gap:8px; padding:12px 22px 0; border-bottom:1px solid var(--line); }
  nav.tabs button { background:transparent; color:var(--muted); border:1px solid transparent; border-bottom:none; padding:10px 16px; font-size:14px; cursor:pointer; border-radius:8px 8px 0 0; }
  nav.tabs button.active { color:var(--text); background:var(--panel); border-color:var(--line); font-weight:600; }
  main { padding:20px 22px 48px; max-width:1280px; margin:0 auto; }
  .view { display:none; } .view.active { display:block; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(340px, 1fr)); gap:16px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:16px; margin-bottom:14px; }
  .card h2, .card h3 { margin-top:0; font-size:15px; }
  label { display:block; font-size:12px; color:var(--muted); margin:8px 0 4px; }
  input, select, textarea { width:100%; background:var(--card); color:var(--text); border:1px solid var(--line); border-radius:6px; padding:8px 10px; font-size:13px; font-family:inherit; }
  textarea { min-height:64px; resize:vertical; }
  button.btn { background:#0284c7; color:#fff; border:none; border-radius:6px; padding:8px 14px; font-size:13px; cursor:pointer; margin-top:8px; margin-right:6px; }
  button.btn.secondary { background:#334155; } button.btn.warn { background:#b45309; } button.btn.danger { background:#b91c1c; } button.btn.ok { background:#059669; }
  button.btn:hover { filter:brightness(1.1); }
  .muted { color:var(--muted); font-size:12px; } .mono { font-family:Consolas, monospace; font-size:12px; }
  .status-pill { display:inline-block; padding:2px 8px; border-radius:6px; font-size:12px; font-weight:600; }
  .st-ok { background:#064e3b; color:var(--green); } .st-warn { background:#78350f; color:var(--amber); } .st-bad { background:#7f1d1d; color:var(--red); } .st-info { background:#0c4a6e; color:var(--accent); }
  table { width:100%; border-collapse:collapse; font-size:12px; } th, td { text-align:left; padding:7px 8px; border-bottom:1px solid var(--line); vertical-align:top; } th { color:var(--muted); font-weight:600; }
  .chat-line { padding:8px 10px; border-left:3px solid var(--accent); background:var(--card); margin-bottom:8px; border-radius:4px; }
  .notice { padding:10px 12px; border-radius:8px; margin-bottom:12px; font-size:13px; display:none; } .notice.show { display:block; }
  .notice.ok { background:#064e3b; color:#d1fae5; } .notice.err { background:#7f1d1d; color:#fee2e2; }
  a { color:var(--accent); text-decoration:none; } a:hover { text-decoration:underline; }
  pre.diff { background:var(--card); padding:10px; border-radius:6px; overflow:auto; max-height:240px; font-size:12px; }
  .gate-box { border:1px solid var(--line); border-radius:8px; padding:12px; margin-top:10px; background:var(--card); }
</style>
</head>
<body>
<header>
  <h1>ASEF × T3 控制台 <span class="muted" style="font-weight:400;font-size:13px">（本地试用 · EXPORT_ONLY）</span></h1>
  <div>
    <span class="badge" id="hdr-cap">EXPORT_ONLY</span>
    <span class="badge" id="hdr-last">最后同步：—</span>
    <button class="btn secondary" style="margin:0" onclick="refreshAll()">刷新全部</button>
  </div>
</header>
<nav class="tabs">
  <button id="tab-config" class="active" onclick="switchTab('config')">① 项目配置</button>
  <button id="tab-review" onclick="switchTab('review')">② 收件评审</button>
  <button id="tab-runs" onclick="switchTab('runs')">③ 运行验收</button>
</nav>
<main>
  <div id="notice" class="notice"></div>

  <!-- 第一屏：项目配置 -->
  <section id="view-config" class="view active">
    <div class="grid">
      <div class="card">
        <h2>项目与角色模型配置</h2>
        <label>项目名称</label><input id="cfg-name" />
        <label>交付上限（下调/上调都受授权边界约束）</label>
        <select id="cfg-cap"><option>EXPORT_ONLY</option><option>PR_ONLY</option><option>STAGING</option><option>PRODUCTION</option></select>
        <label>角色 → 模型（JSON，如 {"draft":"codex/...","implementer":"kimi-code/...","review":"opencode/..."}）</label>
        <textarea id="cfg-roles" rows="5" class="mono"></textarea>
        <button class="btn" id="cfg-save" onclick="saveConfig()">保存配置</button>
        <div class="muted" style="margin-top:8px">保存后写入 SQLite 持久层，重启控制台后自动恢复。</div>
      </div>
      <div class="card">
        <h2>同步、积压与缺口</h2>
        <div id="cfg-stats" class="mono"></div>
        <h3 style="margin-top:14px">当前缺口 / 异常</h3>
        <ul id="cfg-gaps"></ul>
      </div>
    </div>
    <div class="card">
      <h2>需求来源与授权状态</h2>
      <div class="muted" style="margin-bottom:8px">授权撤回后运行守护进程下一轮即停采该源（写撤回标记文件与持久记录）；恢复须填写授权依据。</div>
      <table><thead><tr><th>ID</th><th>类型 / 引用</th><th>状态</th><th>周期(ms)</th><th>操作</th></tr></thead><tbody id="cfg-sources"></tbody></table>
    </div>
  </section>

  <!-- 第二屏：收件评审 -->
  <section id="view-review" class="view">
    <div class="grid">
      <div class="card">
        <h2>收件箱事件与业务消费</h2>
        <div class="muted" id="rev-inbox-summary">加载中…</div>
        <div style="max-height:320px;overflow:auto;margin-top:8px"><table><thead><tr><th>来源 / 对象</th><th>修订</th><th>状态</th><th>摘录</th></tr></thead><tbody id="rev-events"></tbody></table></div>
      </div>
      <div class="card">
        <h2>规格版本与差异（Spec-Package 变更）</h2>
        <div id="rev-proposals" class="muted"></div>
        <pre id="rev-diff" class="diff">选择两条已持久化规格修订后此处显示差异</pre>
        <button class="btn secondary" onclick="showSpecDiff()">查看最新两版差异</button>
        <h3 style="margin-top:12px">规格 Wiki（互链 Markdown）</h3>
        <ul id="rev-wiki"></ul>
      </div>
    </div>
    <div class="card">
      <h2>正式决策门（走原签署引擎 · approve / reject）</h2>
      <div class="muted">规则：两端选项严格 approve / reject；reject 不给修改意见则挂起（SUSPENDED_AWAITING_REVISION_NOTES），给意见则交设计角色修订规格并重新发起决定。</div>
      <div style="margin-top:8px">
        <input id="new-gate-title" placeholder="新决定标题（如：H1 需求确认）" style="width:40%;display:inline-block" />
        <select id="new-gate-kind" style="width:110px;display:inline-block"><option>H1</option><option>H2</option><option>H3</option></select>
        <button class="btn secondary" onclick="openNewGate()">发起新决定卡</button>
      </div>
      <div id="rev-gates"></div>
    </div>
    <div class="card">
      <h2>项目 Chat（聊天不作为批准！）</h2>
      <div id="chat-list"></div>
      <label>发送需求补充 / 澄清回答（若在聊天里说“同意/approve”，系统只记为聊天，绝不改变签署门状态）</label>
      <textarea id="chat-input" placeholder="输入消息…"></textarea>
      <button class="btn" onclick="sendChat()">发送 Chat</button>
      <div id="chat-note" class="muted" style="margin-top:6px"></div>
    </div>
  </section>

  <!-- 第三屏：运行验收 -->
  <section id="view-runs" class="view">
    <div class="grid">
      <div class="card">
        <h2>写者 / 预算余量总览</h2>
        <div id="runs-summary" class="mono"></div>
      </div>
      <div class="card">
        <h2>暂停与取消纪律</h2>
        <div class="muted">点“请求暂停”只发起停写请求；只有执行端确认停写读回后才显示「已暂停（已读回确认停写）」。可多次点「刷新停写读回」等待真实停写。</div>
      </div>
    </div>
    <div id="runs-list"></div>
  </section>
</main>
<script>
let CSRF = "";
let LAST = { config: null, review: null, runs: null };
async function api(path, opts = {}) {
  const headers = { ...(opts.body ? { "content-type": "application/json" } : {}), ...(opts.method === "POST" ? { "x-csrf-token": CSRF } : {}), ...(opts.headers || {}) };
  const r = await fetch(path, { method: opts.method || "GET", headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || j.code || ("HTTP " + r.status));
  return j;
}
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function notify(msg, ok = true) {
  const n = document.getElementById("notice");
  n.textContent = msg; n.className = "notice show " + (ok ? "ok" : "err");
  clearTimeout(window.__nt); window.__nt = setTimeout(() => { n.className = "notice"; }, 6000);
}
function pill(text, kind) { return '<span class="status-pill st-' + kind + '">' + esc(text) + '</span>'; }
function switchTab(name) {
  for (const t of ["config", "review", "runs"]) {
    document.getElementById("tab-" + t).className = t === name ? "active" : "";
    document.getElementById("view-" + t).className = "view" + (t === name ? " active" : "");
  }
  if (location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
}
window.addEventListener("hashchange", () => { const h = location.hash.replace("#", ""); if (["config", "review", "runs"].includes(h)) switchTab(h); });

async function refreshConfig() {
  const c = await api("/api/view/config"); LAST.config = c;
  document.getElementById("hdr-cap").textContent = c.deliveryCap;
  document.getElementById("hdr-last").textContent = "最后同步：" + (c.lastSyncAt ? new Date(c.lastSyncAt).toLocaleTimeString() : "—");
  document.getElementById("cfg-name").value = c.projectName || "";
  document.getElementById("cfg-cap").value = c.deliveryCap;
  document.getElementById("cfg-roles").value = JSON.stringify(c.roleModels || {}, null, 2);
  document.getElementById("cfg-stats").innerHTML =
    "积压 PENDING outbox: <b>" + esc(c.backlog?.pendingOutbox ?? "?") + "</b><br>隔离事件: <b>" + esc(c.backlog?.quarantined ?? 0) + "</b><br>已收件箱事件: <b>" + esc(c.backlog?.inboxTotal ?? 0) + "</b><br>数据库读错: <b>" + esc(c.backlog?.readError || "无") + "</b>";
  document.getElementById("cfg-gaps").innerHTML = (c.gaps || []).map((g) => "<li>" + esc(g) + "</li>").join("") || "<li class='muted'>当前无报告缺口</li>";
  document.getElementById("cfg-sources").innerHTML = (c.sources || []).map((s) => {
    const st = s.revoked ? pill("已撤回停用", "bad") : (s.enabled === false ? pill("未启用", "warn") : pill("运行中", "ok"));
    const btn = s.revoked
      ? '<button class="btn secondary" data-action="restore-source" data-src="' + esc(s.id) + '">凭授权恢复</button>'
      : '<button class="btn warn" data-action="revoke-source" data-src="' + esc(s.id) + '">撤回授权停用</button>';
    return '<tr><td class="mono">' + esc(s.id) + '</td><td>' + esc(s.kind || "") + ' ' + esc(s.ref || s.root_ref || s.repository_ref || "") + '</td><td>' + st + '</td><td>' + esc(s.poll_interval_ms ?? s.intervalMs ?? "—") + '</td><td>' + btn + '</td></tr>';
  }).join("");
}
async function saveConfig() {
  try {
    const roles = JSON.parse(document.getElementById("cfg-roles").value || "{}");
    await api("/api/view/config", { method: "POST", body: { projectName: document.getElementById("cfg-name").value, deliveryCap: document.getElementById("cfg-cap").value, roleModels: roles } });
    notify("配置已保存并写入持久层"); await refreshConfig();
  } catch (e) { notify("保存失败：" + e.message, false); }
}
async function revokeSource(id) {
  const reason = prompt("撤回来源 " + id + " 授权的原因：", "操作员在控制台撤回授权") || "operator revoke";
  await api("/api/sources/revoke", { method: "POST", body: { sourceId: id, reason } }); notify("已撤回并停用来源 " + id); await refreshConfig();
}
async function restoreSource(id) {
  const authRef = prompt("输入恢复该来源授权的依据（如 H2 决定 ID / 操作员授权记录）：");
  if (!authRef) { notify("未提供授权依据，未恢复", false); return; }
  try { await api("/api/sources/restore", { method: "POST", body: { sourceId: id, authorizationRef: authRef } }); notify("来源已恢复"); await refreshConfig(); }
  catch (e) { notify("恢复失败：" + e.message, false); }
}

async function refreshReview() {
  const r = await api("/api/view/review"); LAST.review = r;
  document.getElementById("rev-inbox-summary").innerHTML = "共 <b>" + esc(r.inbox.total) + "</b> 条持久事件（pending outbox: " + esc(r.inbox.pendingOutbox) + "）" + (r.inbox.readError ? " · " + pill("读取异常: " + r.inbox.readError, "bad") : "");
  document.getElementById("rev-events").innerHTML = (r.inbox.events || []).slice(-40).reverse().map((e) =>
    "<tr><td class='mono'>" + esc(e.sourceInstance) + "<br>" + esc(e.objectId) + "</td><td>" + esc(e.revision) + "</td><td>" + pill(e.state, e.state === "ACCEPTED" ? "ok" : e.state.includes("CONFLICT") ? "bad" : "info") + "</td><td>" + esc(String(e.excerpt || JSON.stringify(e.payload) || "").slice(0, 70)) + "</td></tr>"
  ).join("");
  document.getElementById("rev-proposals").innerHTML = (r.proposals || []).map((p) => "<div>" + pill("v" + p.revision, "info") + " <b>" + esc(p.title || p.id) + "</b> <span class='mono'>" + esc((p.bindingDigest || "").slice(0, 18)) + "…</span> (" + esc(p.status) + ")</div>").join("") || "<div class='muted'>暂无已保存规格版本</div>";
  document.getElementById("rev-wiki").innerHTML = (r.wikiPages || []).map((w) => "<li><a href='" + esc(w.url) + "' target='_blank' rel='noopener'>" + esc(w.title) + "</a> <span class='muted'>" + esc(w.file) + "</span></li>").join("") || "<li class='muted'>未配置 Wiki 目录</li>";
  renderGates("rev-gates", r.gates || []);
  document.getElementById("chat-list").innerHTML = (r.chat || []).slice(-30).map((m) =>
    "<div class='chat-line'><div class='muted'>" + esc(m.role) + " · " + esc(m.tsUtc) + (m.requiresFormal ? " · " + pill("聊天不代签", "warn") : "") + "</div><div>" + esc(m.text) + "</div></div>"
  ).join("");
}
async function showSpecDiff() {
  const d = await api("/api/review/spec-diff");
  document.getElementById("rev-diff").textContent = JSON.stringify(d, null, 2);
}
async function sendChat() {
  const ta = document.getElementById("chat-input"); const text = ta.value.trim(); if (!text) return;
  try {
    const r = await api("/api/review/chat", { method: "POST", body: { text } });
    ta.value = "";
    document.getElementById("chat-note").textContent = r.chatApproved === false ? "提示：聊天中的批准话术已被拦截——仅正式签署卡 approve 生效（本门状态未变）。" : "消息已持久记录。";
    await refreshReview();
  } catch (e) { notify("Chat 发送失败：" + e.message, false); }
}
async function openNewGate() {
  const title = document.getElementById("new-gate-title").value.trim() || "未命名决定";
  const kind = document.getElementById("new-gate-kind").value;
  try {
    await api("/api/gates", { method: "POST", body: { kind, title, body: title + "（控制台发起）", bindingDigest: "sha256:" + "0".repeat(64) } });
    notify("决定卡已发起（approve / reject）"); await refreshReview();
  } catch (e) { notify("发起失败：" + e.message, false); }
}
function renderGates(containerId, gates) {
  const el = document.getElementById(containerId); if (!el) return;
  el.innerHTML = gates.slice().reverse().map((g) => {
    const st = g.status === "DECIDED_SYNCED" || g.finalChoice === "approve" ? pill(g.status + (g.finalChoice ? " · " + g.finalChoice : ""), "ok")
      : (g.status.includes("SUSPENDED") ? pill(g.status, "warn") : (g.status.includes("EXPIRED") || g.status.includes("CONFLICT") ? pill(g.status, "bad") : pill(g.status, "info")));
    return '<div class="gate-box" data-gate-id="' + esc(g.decisionId) + '">' +
      '<div>' + (String(g.title || "").trim().toLowerCase().indexOf(String(g.kind || "").toLowerCase()) === 0 ? "" : "<b>" + esc(g.kind) + "</b> ") + esc(g.title) + ' ' + st + '</div>' +
      '<div class="muted mono">ID: ' + esc(g.decisionId) + ' · options: ' + esc((g.options || ["approve", "reject"]).join(" / ")) + '</div>' +
      (g.revisionNotes ? '<div class="muted">修改意见：' + esc(g.revisionNotes) + '</div>' : '') +
      '<label>修改意见（选 reject 时填写；不填则挂起等待修改意见）</label>' +
      '<input id="notes-' + esc(g.decisionId) + '" placeholder="reject 修改项（approve 可留空）" />' +
      '<div><button class="btn ok" data-action="gate-vote" data-choice="approve" data-gate="' + esc(g.decisionId) + '">approve</button>' +
      '<button class="btn danger" data-action="gate-vote" data-choice="reject" data-gate="' + esc(g.decisionId) + '">reject</button></div>' +
      '</div>';
  }).join("");
}
async function gateAction(id, choice) {
  const notes = (document.getElementById("notes-" + id)?.value || "").trim();
  try {
    const r = await api("/api/gates/" + encodeURIComponent(id) + "/action", { method: "POST", body: { action: choice, notes } });
    const g = r.gate || r;
    notify(choice === "reject" ? (g.status.includes("SUSPENDED") ? "已记拒绝；未给修改意见，已挂起等待修改意见（SUSPENDED_AWAITING_REVISION_NOTES）" : "已记拒绝与修改意见，送设计角色修订并重新发起决定") : ("已提交 approve，引擎状态 " + g.status));
    await refreshReview(); await refreshRuns();
  } catch (e) { notify("签署操作失败：" + e.message, false); }
}

async function refreshRuns() {
  const r = await api("/api/view/runs"); LAST.runs = r;
  document.getElementById("runs-summary").innerHTML =
    "活动写者数: <b>" + esc(r.activeWriters?.length ?? 0) + "</b> (" + esc((r.activeWriters || []).join(", ") || "无") + ")<br>" +
    "预算: 已用 <b>" + esc(r.budget?.used ?? 0) + "</b> / 上限 <b>" + esc(r.budget?.limit ?? "—") + "</b>，余量 <b>" + esc(r.budget?.remaining ?? "—") + "</b>";
  const list = document.getElementById("runs-list");
  list.innerHTML = (r.runs || []).map((run) => {
    const ps = run.pauseState || "NONE";
    const pauseText = ps === "PAUSED_CONFIRMED" ? pill("已暂停（已读回确认停写）", "ok")
      : ps === "PAUSE_REQUESTED_UNCONFIRMED" ? pill("暂停未确认（执行端尚未确认停写）", "warn")
      : ps === "CANCELLED_CONFIRMED" ? pill("已取消（读回确认）", "bad")
      : ps === "CANCEL_REQUESTED_UNCONFIRMED" ? pill("取消请求中（未读回确认）", "warn") : pill(run.stage || "RUNNING", "info");
    const acRows = (run.acEvidence || []).map((a) => "<tr><td>" + esc(a.acId) + "</td><td class='mono'>" + esc(a.checkId || "—") + "</td><td class='mono'>" + esc(String(a.suiteDigest || "").slice(0, 16)) + "…</td><td class='mono'>" + esc(String(a.candidateSha || "").slice(0, 12)) + "</td><td class='mono'>" + esc((a.resultIds || []).join(",")) + "</td></tr>").join("");
    return '<div class="card" data-run-id="' + esc(run.runId) + '">' +
      '<h3>' + esc(run.runId) + " · 任务 " + esc(run.taskId || "—") + '</h3>' +
      '<div class="muted">执行角色/模型: ' + esc(run.harness || "—") + " / " + esc(run.model || "—") + ' · 写域: ' + esc(JSON.stringify(run.writeScope || [])) + '</div>' +
      '<div style="margin:8px 0">状态：' + pauseText + '</div>' +
      '<button class="btn warn" data-action="run-op" data-op="pause" data-run="' + esc(run.runId) + '">请求暂停</button>' +
      '<button class="btn secondary" data-action="run-op" data-op="readback-pause" data-run="' + esc(run.runId) + '">刷新停写读回</button>' +
      '<button class="btn danger" data-action="run-op" data-op="cancel" data-run="' + esc(run.runId) + '">请求取消</button>' +
      (acRows ? '<h4 style="margin-bottom:4px">逐 AC 证据链</h4><table><thead><tr><th>AC</th><th>check_id</th><th>suite_digest</th><th>candidate_sha</th><th>result_id</th></tr></thead><tbody>' + acRows + '</tbody></table>' : '<div class="muted">暂无 AC 证据行</div>') +
      '</div>';
  }).join("") || "<div class='card muted'>当前没有持久化运行记录</div>";
}
async function runAction(id, kind) {
  try {
    await api("/api/runs/" + encodeURIComponent(id) + "/" + kind, { method: "POST", body: {} });
    await refreshRuns();
    const run = (LAST.runs?.runs || []).find((x) => x.runId === id);
    if (kind !== "cancel" && run && run.pauseState !== "PAUSED_CONFIRMED") notify("暂停请求已记录，但执行端尚未确认停写——界面如实显示「暂停未确认」", false);
    else notify("操作已执行并读回更新");
  } catch (e) { notify("运行控制失败：" + e.message, false); }
}

async function refreshAll() {
  try { await refreshConfig(); await refreshReview(); await refreshRuns(); } catch (e) { notify("刷新异常：" + e.message, false); }
}
(async function init() {
  document.addEventListener("click", (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest("button[data-action]") : null;
    if (!btn) return;
    const a = btn.getAttribute("data-action");
    if (a === "gate-vote") void gateAction(btn.getAttribute("data-gate"), btn.getAttribute("data-choice"));
    else if (a === "run-op") void runAction(btn.getAttribute("data-run"), btn.getAttribute("data-op"));
    else if (a === "revoke-source") void revokeSource(btn.getAttribute("data-src"));
    else if (a === "restore-source") void restoreSource(btn.getAttribute("data-src"));
  });
  const s = await api("/api/session"); CSRF = s.csrfToken;
  const initial = location.hash.replace("#", "");
  switchTab(["config", "review", "runs"].includes(initial) ? initial : "config");
  await refreshAll();
})();
</script>
</body>
</html>`;
}
