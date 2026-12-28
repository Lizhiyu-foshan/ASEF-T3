// DEV-033 / R4+R6 控制台三视图 ↔ T3 ask 门桥 parity 测试（HTTP API 真调 persistent-server，模拟 T3 CLI 记录真实 signal 载荷）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPersistentConsoleServer } from "../../packages/gateway/src/console/persistent-server.ts";
import { createT3ConsoleGatePort } from "../lib/console-t3-gate-port.mts";

const dirs: string[] = [];
afterEach(async () => { while (dirs.length) { try { rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ignore */ } } });

function makeFakeT3(t3BaseDir: string): string {
  const script = join(t3BaseDir, "fake-t3.mjs");
  writeFileSync(script, `
import fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
const bd = args[args.indexOf("--base-dir") + 1];
const qf = path.join(bd, "questions.json");
const sf = path.join(bd, "signals.jsonl");
const readQ = () => fs.existsSync(qf) ? JSON.parse(fs.readFileSync(qf, "utf8")) : [];
if (args[0] === "workflow" && args[1] === "questions") {
  process.stdout.write(JSON.stringify(readQ()));
} else if (args[0] === "workflow" && args[1] === "signal") {
  const payload = JSON.parse(args[2]);
  const runId = args[args.indexOf("--run") + 1];
  const wait = args[args.indexOf("--wait") + 1];
  const id = args[args.indexOf("--id") + 1];
  fs.appendFileSync(sf, JSON.stringify({ payload, runId, wait, id }) + "\\n");
  fs.writeFileSync(qf, JSON.stringify(readQ().filter((q) => !(q.runId === runId && q.name === wait))));
  process.stdout.write("Delivered.\\n");
} else {
  process.stdout.write("[]");
}
`, "utf8");
  return script;
}

function seedQuestions(t3BaseDir: string, names: string[]) {
  const qf = join(t3BaseDir, "questions.json");
  writeFileSync(qf, JSON.stringify(names.map((n) => ({
    runId: "run1234567890abcdef", name: n,
    request: { title: "门标题 " + n, choices: ["approve", "reject"], data: { gate: n.slice(0, 2).toUpperCase(), packageHash: "sha256:" + "a".repeat(64) } },
  }))), "utf8");
}
function readSignals(t3BaseDir: string) {
  const sf = join(t3BaseDir, "signals.jsonl");
  if (!existsSync(sf)) return [];
  return readFileSync(sf, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

async function callApi(srvUrl: string, path: string, body?: unknown) {
  const s = await fetch(`${srvUrl}/api/session`);
  const cookie = (s.headers.get("set-cookie") || "").split(";")[0]!;
  const { csrfToken } = await s.json() as { csrfToken: string };
  const r = await fetch(`${srvUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", cookie, "x-csrf-token": csrfToken, origin: srvUrl },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const j: any = await r.json();
  return { status: r.status, json: j };
}

describe("T3ConsoleGatePort 与 persistent-server HTTP API 的 DEV-032 parity", () => {
  it("approve、reject 无意见（不带 reason 且只发一次）、reject 有意见（带 reason 且只发一次）与历史持久化", async () => {
    const base = mkdtempSync(join(tmpdir(), "t3gate-")); dirs.push(base);
    const script = makeFakeT3(base);
    const qBase = join(base, "qd"); require_mkdir(qBase);
    seedQuestions(qBase, ["h1_gate_r1", "h1_gate_r2", "h1_gate_r3"]);

    const bridge = createT3ConsoleGatePort({ t3Exe: "unused", t3BaseDir: qBase, historyPath: join(base, "bridge-history.json"), t3NodeScript: script });
    bridge.syncFromT3();

    const srv = await startPersistentConsoleServer({ dbPath: join(base, "console.db"), gateEngine: bridge.port, onRevisionNotes: bridge.onRevisionNotes }, 0);
    try {
      const l1 = await callApi(srv.url, "/api/view/runs");
      const cards = l1.json.gates;
      expect(cards.length).toBe(3);
      const idOf = (suffix: string) => cards.find((c: any) => c.decisionId.endsWith(suffix)).decisionId;

      // 1) approve
      const a = await callApi(srv.url, `/api/gates/${encodeURIComponent(idOf("h1_gate_r1"))}/action`, { action: "approve" });
      expect(a.status).toBe(200);
      expect(a.json.gate.status).toBe("DECIDED_SYNCED");
      let sigs = readSignals(qBase);
      expect(sigs.length).toBe(1);
      expect(sigs[0].payload).toEqual({ choice: "approve" });

      // 2) reject 无意见 → 只发 1 个 { choice: "reject" } 且不含 reason（绝不把占位串当意见）
      const r2 = await callApi(srv.url, `/api/gates/${encodeURIComponent(idOf("h1_gate_r2"))}/action`, { action: "reject", notes: "" });
      expect(r2.status).toBe(200);
      expect(r2.json.gate.status).toBe("SUSPENDED_AWAITING_REVISION_NOTES");
      expect(r2.json.nextAction).toBe("WAIT_FOR_REVISION_NOTES");
      sigs = readSignals(qBase);
      expect(sigs.length).toBe(2);
      expect(sigs[1].payload).toEqual({ choice: "reject" });
      expect("reason" in sigs[1].payload).toBe(false);

      // 3) reject 有意见 → 只发 1 个 { choice: "reject", reason: notes }（不在 vote 提前发无意见 reject）
      const notes = "取消后需要允许 30 分钟内恢复原预约";
      const r3 = await callApi(srv.url, `/api/gates/${encodeURIComponent(idOf("h1_gate_r3"))}/action`, { action: "reject", notes });
      expect(r3.status).toBe(200);
      expect(r3.json.nextAction).toBe("T3_SIGNAL_DELIVERED_WITH_NOTES_DESIGN_REVISING");
      sigs = readSignals(qBase);
      expect(sigs.length).toBe(3);
      expect(sigs[2].payload).toEqual({ choice: "reject", reason: notes });

      // 4) 新实例加载同一 history 文件 → 历史卡片状态保留
      const bridge2 = createT3ConsoleGatePort({ t3Exe: "unused", t3BaseDir: qBase, historyPath: join(base, "bridge-history.json"), t3NodeScript: script });
      expect(bridge2.port.list().some((c) => c.status === "SUSPENDED_AWAITING_REVISION_NOTES")).toBe(true);
      expect(bridge2.port.list().some((c) => c.status === "REVISION_NOTES_RECEIVED")).toBe(true);
    } finally {
      await srv.close();
    }
  }, 120000);
});

import { mkdirSync } from "node:fs";
function require_mkdir(p: string) { mkdirSync(p, { recursive: true }); }
