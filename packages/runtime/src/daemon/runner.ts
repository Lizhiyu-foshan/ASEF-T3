// D02 常驻循环引擎：实例锁 → SQLite 收件箱/发件箱 → 原子状态文件投影 → 受控停止读回。
// 不导入其他包（保持 runtime rootDir 约束）；监听器与 T3 启动均由调用方注入。
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { openInboxDb, type ReceiveBatchInput, type InboxDb } from "./inbox-db";
import { dispatchOutbox } from "./outbox";
import { acquireInstanceLock } from "./instance-lock";

export interface DaemonTotals {
  accepted: number;
  duplicate: number;
  quarantined: number;
  outboxCreated: number;
  outboxSent: number;
  outboxFailed: number;
  failedBatches: number;
}

export interface DaemonStatusSnapshot {
  status: "running" | "stopped";
  pid: number;
  startedAt: string;
  updatedAt: string;
  lastPollAt?: string;
  endedAt?: string;
  stoppedBy?: string;
  stopToken: string;
  pollsCompleted: number;
  totals: DaemonTotals;
  /** 跨进程权威的 SQLite 持久汇总（进程内 totals 重启会清零，业务核对一律看 durable）。 */
  durable?: ReturnType<InboxDb["getDurableSummary"]>;
  lastError: string | null;
}

export interface ActionJournalLike {
  recordIntent(entry: { actionId: string; tsUtc: string; triggerSource: string; initiator: string; actorKind: string; action: string; authorizationRef: string; objectRef: string; idempotencyKey: string; detail?: unknown }): void;
  recordReceipt(actionId: string, receipt: { status: string; receiptRef: string; tsUtc: string; receiptJson?: unknown }): void;
}

export interface DaemonRunLoopOptions {
  dataDir: string;
  workflowName: string;
  pollSources: () => ReceiveBatchInput[] | Promise<ReceiveBatchInput[]>;
  startWorkflow: (name: string, key: string, input: unknown) => Promise<{ runId: string }>;
  pollIntervalMs?: number;
  maxPolls?: number;
  nowUtc?: () => string;
  actionJournal?: ActionJournalLike;
  daemonInstanceId?: string;
}

function atomicWriteJson(filePath: string, value: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const payload = JSON.stringify(value, null, 2);
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 6)}.tmp`;
  writeFileSync(tmp, payload, "utf8");
  // Windows 下并发读取目标文件时 rename 覆盖可能瞬态 EPERM/EBUSY：短退避重试，最后直写兜底并清理临时文件
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      renameSync(tmp, filePath);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EPERM" || code === "EBUSY" || code === "EACCES") {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1));
        continue;
      }
      throw e;
    }
  }
  try {
    writeFileSync(filePath, payload, "utf8");
  } finally {
    try { unlinkSync(tmp); } catch { /* ignore */ }
  }
}

function readJsonSafe(filePath: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

export async function runDaemonLoop(opts: DaemonRunLoopOptions): Promise<{ stoppedBy: string; pollsCompleted: number }> {
  const nowUtc = opts.nowUtc ?? (() => new Date().toISOString());
  const pollIntervalMs = opts.pollIntervalMs ?? 2000;
  mkdirSync(opts.dataDir, { recursive: true });

  const lock = acquireInstanceLock(join(opts.dataDir, "asefd.lock"));
  const db = openInboxDb(join(opts.dataDir, "inbox.db"));
  const statusPath = join(opts.dataDir, "daemon-status.json");
  const stopPath = join(opts.dataDir, "stop.request.json");
  const stopToken = randomUUID();
  const totals: DaemonTotals = {
    accepted: 0, duplicate: 0, quarantined: 0, outboxCreated: 0,
    outboxSent: 0, outboxFailed: 0, failedBatches: 0,
  };
  const startedAt = nowUtc();
  let pollsCompleted = 0;
  let lastError: string | null = null;
  let stoppedBy = "signal";

  const writeStatus = (status: "running" | "stopped", extra?: Partial<DaemonStatusSnapshot>) => {
    const snap: DaemonStatusSnapshot = {
      status,
      pid: process.pid,
      startedAt,
      updatedAt: nowUtc(),
      pollsCompleted,
      totals: { ...totals },
      ...((): { durable?: DaemonStatusSnapshot["durable"] } => {
        try { return { durable: db.getDurableSummary() }; } catch { return {}; }
      })(),
      lastError,
      stopToken,
      ...(status === "running" ? { lastPollAt: nowUtc() } : { endedAt: nowUtc(), stoppedBy }),
      ...extra,
    };
    atomicWriteJson(statusPath, snap);
  };

  // 清理陈旧停止请求，避免上一次遗留请求立即杀掉本次启动
  if (existsSync(stopPath)) {
    try { unlinkSync(stopPath); } catch { /* ignore */ }
  }

  try {
    writeStatus("running");
    while (true) {
      // 1. 停止请求（需匹配本实例 stopToken）
      if (existsSync(stopPath)) {
        const req = readJsonSafe(stopPath);
        if (req && req.token === stopToken) {
          try { unlinkSync(stopPath); } catch { /* ignore */ }
          stoppedBy = "stop_file";
          break;
        }
      }

      // 2. 拉取并入库（单批失败不影响同轮其他批）
      try {
        const batches = await opts.pollSources();
        for (const batch of batches) {
          if (!batch || !Array.isArray(batch.items)) continue;
          // 空 items 但携带游标快照/确认钩子（如稳定性窗口观测游标）也必须走同事务落库；
          // 只有完全无游标内容且无回调的纯空批才快速跳过（保持旧行为与计数不变）。
          if (batch.items.length === 0 && batch.cursorKv === undefined && typeof batch.commitCursor !== "function") continue;
          try {
            const r = db.receiveBatch(batch);
            totals.accepted += r.accepted;
            totals.duplicate += r.duplicate;
            totals.quarantined += r.quarantined;
            totals.outboxCreated += r.outboxCreated;
            try { batch.commitCursor?.(); } catch (ce) { lastError = "commitCursor failed after DB COMMIT (SQLite cursor_kv already durable): " + (ce instanceof Error ? ce.message : String(ce)); }
          } catch (e) {
            try { batch.rollbackCursor?.(); } catch { /* ignore rollback callback failure */ }
            totals.failedBatches += 1;
            lastError = e instanceof Error ? e.message : String(e);
          }
        }
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }

      // 3. 派发 outbox（T3 按键幂等 + 本地 pending 对账）
      try {
        const d = await dispatchOutbox({
          db,
          workflowName: opts.workflowName,
          startWorkflow: opts.startWorkflow,
          ...(opts.actionJournal ? { actionJournal: opts.actionJournal } : {}),
          ...(opts.daemonInstanceId ? { daemonInstanceId: opts.daemonInstanceId } : {}),
        });
        totals.outboxSent += d.delivered;
        totals.outboxFailed += d.failed;
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
      }

      pollsCompleted += 1;
      // 状态投影是可重建派生物：写投影异常绝不导致主账本循环退出
      try { writeStatus("running"); } catch { /* ignore transient projection write failure */ }

      if (opts.maxPolls !== undefined && pollsCompleted >= opts.maxPolls) {
        stoppedBy = "max_polls";
        break;
      }
      await sleep(pollIntervalMs);
    }
    writeStatus("stopped", { stoppedBy });
    return { stoppedBy, pollsCompleted };
  } finally {
    try { writeStatus("stopped", { stoppedBy }); } catch { /* ignore */ }
    try { db.close(); } catch { /* ignore */ }
    lock.release();
  }
}

export interface DaemonStatusReadout {
  running: boolean;
  pidAlive: boolean;
  staleStatusFile: boolean;
  status: DaemonStatusSnapshot | null;
  code: string;
}

export function readDaemonStatus(dataDir: string): DaemonStatusSnapshot | null {
  const p = join(dataDir, "daemon-status.json");
  return existsSync(p) ? (readJsonSafe(p) as unknown as DaemonStatusSnapshot) : null;
}

export function getDaemonReadout(dataDir: string): DaemonStatusReadout {
  const s = readDaemonStatus(dataDir);
  if (!s) {
    return { running: false, pidAlive: false, staleStatusFile: false, status: null, code: "NO_STATUS_FILE" };
  }
  const pidAlive = isPidAlive(s.pid);
  const running = s.status === "running" && pidAlive;
  return {
    running,
    pidAlive,
    staleStatusFile: s.status === "running" && !pidAlive,
    status: s,
    code: running ? "RUNNING" : s.status === "stopped" ? "STOPPED" : "STALE_NOT_RUNNING",
  };
}

export async function requestDaemonStop(
  dataDir: string,
  timeoutMs = 15000,
): Promise<{ stopped: boolean; code: string; status: DaemonStatusSnapshot | null }> {
  const s = readDaemonStatus(dataDir);
  if (!s || !s.stopToken) {
    return { stopped: false, code: "NOT_RUNNING", status: s };
  }
  if (!isPidAlive(s.pid)) {
    return { stopped: s.status === "stopped", code: s.status === "stopped" ? "ALREADY_STOPPED" : "PROCESS_NOT_RUNNING", status: s };
  }
  if (s.status === "stopped") {
    return { stopped: true, code: "ALREADY_STOPPED", status: s };
  }
  const stopPath = join(dataDir, "stop.request.json");
  atomicWriteJson(stopPath, { token: s.stopToken, requestedAt: new Date().toISOString() });

  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    await sleep(150);
    const cur = readDaemonStatus(dataDir);
    if (cur && cur.status === "stopped") {
      return { stopped: true, code: "STOP_CONFIRMED_BY_READBACK", status: cur };
    }
    if (!isPidAlive(s.pid)) {
      const after = readDaemonStatus(dataDir);
      return { stopped: after?.status === "stopped", code: after?.status === "stopped" ? "STOP_CONFIRMED_BY_READBACK" : "PROCESS_EXITED_UNCONFIRMED", status: after };
    }
  }
  return { stopped: false, code: "STOP_UNCONFIRMED", status: readDaemonStatus(dataDir) };
}
