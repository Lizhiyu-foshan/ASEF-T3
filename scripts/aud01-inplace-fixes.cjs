const fs = require("fs");
let total = 0;
function fix(file, from, to) {
  if (!fs.existsSync(file)) { console.log("MISSING", file); return; }
  let t = fs.readFileSync(file, "utf8");
  if (!t.includes(from)) { console.log("NOT-FOUND in", file, ":", from.slice(0, 50)); return; }
  t = t.split(from).join(to);
  fs.writeFileSync(file, t, "utf8");
  total++;
  console.log("fixed", file);
}

// ── M4：数字就地更正（AUD-01，2026-12-23）──
fix("reports/M4/summary.md",
  "STAGE 2：10 PASS",
  "STAGE 2：10 执行／7 留证（3 项未录——AUD-01 更正 2026-12-23，原声明按当时全绿口径，证据 JSON 仅含 7 项）");
fix("reports/M4/summary.md",
  "`staging-data/`",
  "`M4-05/staging-data/`（含 PR #4 制品，SHA-256 与部署摘要一致——Codex 复核；116b64a 入库跟踪，非未跟踪——AUD-01 更正 2026-12-23）");
fix("reports/M4/M4-05/execution.md",
  "10 PASS",
  "10 执行／7 留证（3 项未录——AUD-01 更正 2026-12-23）");

// ── M5：AC-55 口径降级＋三轮留存更正＋历史实现缺口闭合注记 ──
fix("reports/M5/M5-03/execution.md",
  "| AC-55 引用 | 工单回执丢失恰一条通知（M4-05 在 STAGE 3 真实腿实证过；Issue #2 工单留痕） |",
  "| AC-55 引用 | 工单回执存在且演练窗口零新增（2 条＝事故轮 1＋真实腿 1；「恰一条」以 M4-05 修正记录＋M8-02 重投精确断言为最终实证链——AUD-01 更正 2026-12-23：原表述超出 >=1 断言能力） |");
fix("reports/M5/summary.md",
  "| M5-03 R8–R10 演练 | DONE（统筹执行） | `scripts/e2e-m5.mts`＋真实仓库字节链 | **15/15 PASS** | AC-47/51/52/53/54/55 |",
  "| M5-03 R8–R10 演练 | DONE（统筹执行；15/15 PASS——AC-55 口径经 AUD-01 更正限定为「存在＋零新增」；三轮仅一轮留证系保留缺口已披露——AUD01-addendum §A2） | `scripts/e2e-m5.mts`＋真实仓库字节链 | **15/15 PASS** | AC-47/51/52/53/54/55 |");
fix("reports/M5/M5-01/execution.md",
  "## 1. 交付摘要",
  "## 1. 交付摘要\n\n> AUD-01 历史注记（2026-12-23）：本任务时点的 releaseMutex 允许 UNKNOWN 状态直接解锁——该缺口于 **M7-03 修复**（RECONCILE_REQUIRED 门，提交 a3c25ac，当前 24/24 测试含对应契约）。历史 DONE 声明的实现缺口已闭合。\n\n## 1. 交付摘要");
fix("reports/M5/M5-02/execution.md",
  "## 1. 交付摘要",
  "## 1. 交付摘要\n\n> AUD-01 历史注记（2026-12-23）：本任务时点的 advance() 无逐批读回强制门——该缺口于 **M7-03 修复**（READBACK_REQUIRED＋批次凭据校验，提交 a3c25ac，当前 23/23 测试含对应契约）。历史 DONE 声明的实现缺口已闭合。\n\n## 1. 交付摘要");
fix("reports/M5/M5-04/execution.md",
  "## 1. 交付摘要",
  "## 1. 交付摘要\n\n> AUD-01 历史注记（2026-12-23）：coverage-matrix 的 AC-55 行口径经 AUD-01 更正限定为「存在＋零新增」（恰一次性实证链＝M4-05 修正＋M8-02 重投精确断言）；AC-50/51 历史实现缺口已于 M7-03 闭合（见 M5-01/M5-02 注记）。\n\n## 1. 交付摘要");
fix("reports/M5/coverage-matrix.md",
  "| AC-55 | 工单回执丢失后通知恰一条 | M4-05 在 STAGE 3 真实 gh 实证；M5-03 演练引用 | **PASS**（实质） |",
  "| AC-55 | 工单回执存在＋演练窗口零新增（恰一次性实证链＝M4-05 修正＋M8-02 重投精确断言——AUD-01 更正 2026-12-23） | M4-05 在 STAGE 3 真实 gh 实证；M5-03 演练引用 | **PASS**（限定口径） |");

// ── M7：数字就地更正 ──
fix("reports/M7/M7-04/execution.md",
  "## 1. 交付摘要（提交 1ef50c5，9 文件 420 行）",
  "## 1. 交付摘要（提交 1ef50c5，10 文件 420 行——AUD-01 更正 2026-12-23：原报告漏计 m704-contract.test.mts）");
fix("reports/M7/M7-05/execution.md",
  "| 沙箱 m705 契约套件（实现前后） | **9 failed / 42 passed**（51 总） |",
  "| 沙箱 m705 契约套件（实现前后） | **9 failed / 42 passed**（51 总＝沙箱口径；当前主仓按包分布 ledger 31＋handover 24＝55，含后续阶段新增——AUD-01 更正 2026-12-23） |");
fix("reports/M7/M7-05/execution.md",
  "| 追加轮（close() 后） | **51 passed / 0 failed**（tsc 0 错） |",
  "| 追加轮（close() 后） | **51 passed / 0 failed**（沙箱口径；tsc 0 错） |");
fix("reports/M7/summary.md",
  "- **类型图**: 24 包配置＋scripts（含三 E2E）tsc 0 错＋bash -n 0",
  "- **类型图**: tsconfig 包配置 **20（M7 收口时点；当前 HEAD 24——AUD-01 更正 2026-12-23）**＋scripts（含三 E2E）tsc 0 错＋bash -n 0");

// ── M6：冻结边界解释（零分钟≠算术影响）──
fix("reports/M6/M6-02/evidence/meter-replay.mts",
  "g.recordAttempt({ taskId: \"pilot-1-cross-audit-t3\", outcome: \"FAILED\", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: \"2026-12-18T13:26:11Z\" });",
  "// AUD-01 注记（2026-12-23）：此 FAILED 尝试时点早于冻结边界（FROZEN 2026-12-19T13:17:51Z）——\n  // 属 pilot-1 生命周期（冻结前委派、冻结后验收）；AC-30 失败纳入且零分钟（manual 0/wait 0），\n  // 计入与否不改变任何算术与判定（总人工分钟全部来自冻结后 recordManual 条目）。\n  g.recordAttempt({ taskId: \"pilot-1-cross-audit-t3\", outcome: \"FAILED\", noTouch: true, offGateManualMinutes: 0, modelWaitMinutes: 0, at: \"2026-12-18T13:26:11Z\" });");

console.log("total in-place fixes:", total);
