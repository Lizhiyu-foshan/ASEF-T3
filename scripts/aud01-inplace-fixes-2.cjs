// AUD-01 就地更正（第三批）：M5/M7 断言现场行级更正。每处带日期标记，原始值见 git 历史。
const fs = require("fs");
let total = 0;
function fixLine(file, anchor, newLine) {
  if (!fs.existsSync(file)) { console.log("MISSING", file); return; }
  let t = fs.readFileSync(file, "utf8");
  const lines = t.split(/\r?\n/);
  let hit = 0;
  const out = lines.map((l) => {
    if (l.includes(anchor)) { hit++; return newLine; }
    return l;
  });
  if (hit === 0) { console.log("NOT-FOUND in", file, ":", anchor); return; }
  fs.writeFileSync(file, out.join("\n"), "utf8");
  total++;
  console.log("fixed", file, `(${anchor.slice(0, 20)}…, ${hit} line)`);
}

// M5-03：AC-55 行降级口径
fixLine("reports/M5/M5-03/execution.md",
  "| AC-55 引用 |",
  "| AC-55 引用 | 工单回执存在且演练窗口零新增（2 条＝事故轮 1＋真实腿 1；「恰一条」实证链＝M4-05 修正记录＋M8-02 重投精确断言——AUD-01 更正 2026-12-23：原表述超出 >=1 断言能力） |");

// M5/summary：M5-03 行补口径与留存注记
fixLine("reports/M5/summary.md",
  "| M5-03 R8–R10 演练 |",
  "| M5-03 R8–R10 演练 | DONE（统筹执行；15/15 PASS——AC-55 口径经 AUD-01 更正限定「存在＋零新增」；三轮仅一轮留证系保留缺口已披露——AUD01-addendum §A2） | `scripts/e2e-m5.mts`＋真实仓库字节链 | **15/15 PASS** | AC-47/51/52/53/54/55 |");

// M5-01/M5-02/M5-04：顶部历史注记（实现缺口已于 M7-03 闭合）
for (const f of ["reports/M5/M5-01/execution.md", "reports/M5/M5-02/execution.md", "reports/M5/M5-04/execution.md"]) {
  let t = fs.readFileSync(f, "utf8");
  if (t.includes("AUD-01 历史注记")) { console.log("skip", f); continue; }
  const note = f.includes("M5-01")
    ? "AUD-01 历史注记（2026-12-23）：本任务时点 releaseMutex 允许 UNKNOWN 直接解锁——缺口于 M7-03 修复（RECONCILE_REQUIRED 门，提交 a3c25ac；当前 24/24 测试含对应契约）。历史 DONE 的实现缺口已闭合。\n\n"
    : f.includes("M5-02")
      ? "AUD-01 历史注记（2026-12-23）：本任务时点 advance() 无逐批读回强制门——缺口于 M7-03 修复（READBACK_REQUIRED＋批次凭据校验，提交 a3c25ac；当前 23/23 测试含对应契约）。历史 DONE 的实现缺口已闭合。\n\n"
      : "AUD-01 历史注记（2026-12-23）：coverage-matrix 的 AC-55 行口径经 AUD-01 更正限定「存在＋零新增」（恰一次性实证链＝M4-05 修正＋M8-02 重投精确断言）；AC-50/51 历史实现缺口已于 M7-03 闭合。\n\n";
  fs.writeFileSync(f, note + t, "utf8");
  total++;
  console.log("annotated", f);
}

// coverage-matrix：AC-55 行口径
fixLine("reports/M5/coverage-matrix.md",
  "| AC-55 |",
  "| AC-55 | 工单回执存在＋演练窗口零新增（恰一次性实证链＝M4-05 修正＋M8-02 重投精确断言——AUD-01 更正 2026-12-23） | M4-05 在 STAGE 3 真实 gh 实证；M5-03 演练引用 | **PASS**（限定口径） |");

// M7-04：文件数
fixLine("reports/M7/M7-04/execution.md",
  "9 文件",
  "## 1. 交付摘要（提交 1ef50c5，10 文件 420 行——AUD-01 更正 2026-12-23：原报告漏计 m704-contract.test.mts）");

// M7-05：51 口径（两处）
fixLine("reports/M7/M7-05/execution.md",
  "（51 总）",
  "| 沙箱 m705 契约套件（实现前后） | **9 failed / 42 passed**（51 总＝沙箱口径；当前主仓按包分布 ledger 31＋handover 24＝55，含后续阶段新增——AUD-01 更正 2026-12-23） |");
fixLine("reports/M7/M7-05/execution.md",
  "**51 passed / 0 failed**",
  "| 追加轮（close() 后） | **51 passed / 0 failed**（沙箱口径；tsc 0 错） |");

// M7/summary：tsconfig 计数
fixLine("reports/M7/summary.md",
  "24 包配置",
  "- **类型图**: tsconfig 包配置 **20（M7 收口时点；当前 HEAD 24——AUD-01 更正 2026-12-23）**＋scripts（含三 E2E）tsc 0 错＋bash -n 0");

console.log("total in-place fixes:", total);
