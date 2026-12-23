// M8-06 S4 探针：asef-export 工作流在真实 T3 Server 上单 Run 实跑＋重跑恰一次验证。
import { createT3Adapter } from "../packages/adapters/t3/src/t3adapter";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const launcherPath = "C:/Users/home/AppData/Roaming/npm/node_modules/t3/bin/t3.mjs";
const adapter = createT3Adapter({ launcherPath, nodePath: process.execPath });

const storePath = resolve("reports/M8/M8-06/evidence/wf-effects.db");
const exportDir = resolve("reports/M8/M8-06/evidence/exports");
mkdirSync(resolve("reports/M8/M8-06/evidence"), { recursive: true });
if (existsSync(storePath)) {
  // 探针可重复：清掉上次的效果账与导出
  for (const f of [storePath, storePath + "-wal", storePath + "-shm"]) if (existsSync(f)) require("node:fs").rmSync(f);
}
mkdirSync(exportDir, { recursive: true });
const contractId = "login-case";
const digest = "sha256:" + createHash("sha256").update("login-case-v1").digest("hex");

// Run 1
const run1 = adapter.workflowStart("asef-export", "m86-probe-1", { storePath, exportDir, contractId, digest });
console.log("run1:", JSON.stringify(run1));
let shown = adapter.workflowShow(run1.runId);
let tries = 0;
while (shown.run.status !== "completed" && shown.run.status !== "failed" && tries < 30) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  shown = adapter.workflowShow(run1.runId);
  tries++;
}
console.log("run1 status:", shown.run.status, "steps:", shown.steps.length);
const result1 = shown.run.result ?? shown.run;
console.log("run1 result:", JSON.stringify(result1).slice(0, 300));

// Run 2（同 payload 重跑）：效果账已 EXECUTED → resumed，导出文件不变
const file = resolve(exportDir, `${contractId}.export.json`);
const before = readFileSync(file, "utf8");
const run2 = adapter.workflowStart("asef-export", "m86-probe-2", { storePath, exportDir, contractId, digest });
let shown2 = adapter.workflowShow(run2.runId);
tries = 0;
while (shown2.run.status !== "completed" && shown2.run.status !== "failed" && tries < 30) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  shown2 = adapter.workflowShow(run2.runId);
  tries++;
}
console.log("run2 status:", shown2.run.status);
const after = readFileSync(file, "utf8");
console.log("VERDICT:", JSON.stringify({
  run1Completed: shown.run.status === "completed",
  run2Completed: shown2.run.status === "completed",
  fileStable: before === after,
  onceOnly: before === after && shown.run.status === "completed" && shown2.run.status === "completed",
}));
