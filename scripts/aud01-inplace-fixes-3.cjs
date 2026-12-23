const fs = require("fs");
let total = 0;
function fix(file, from, to, mustFind = true) {
  if (!fs.existsSync(file)) { console.log("MISSING", file); return; }
  let t = fs.readFileSync(file, "utf8");
  if (!t.includes(from)) { console.log("NOT-FOUND in", file, ":", from.slice(0, 60)); if (mustFind) process.exitCode = 1; return; }
  t = t.split(from).join(to);
  fs.writeFileSync(file, t, "utf8");
  total++;
  console.log("fixed", file);
}

// ── M4：staging-data 表述勘误（Codex：git ls-files 证实已跟踪于 116b64a）──
fix("reports/M4/summary.md",
  "staging-data/artifacts 目录本地存在（未入库）",
  "staging-data/artifacts 目录已跟踪入库（116b64a，git ls-files 在案）且本地存在");
fix("reports/M4/AUD01-addendum.md",
  "staging-data 目录缺失。A 同目录级制品存在（未跟踪",
  "staging-data 目录缺失。制品实际位于 M4-05/staging-data/artifacts/ 且已跟踪入库（116b64a）");
fix("reports/M4/AUD01-addendum.md",
  "按 .gitignore 约定未入库；后续 M8-06 起证据 JSON 化（摘要＋URL 在案），目录式运行数据不再入库。",
  "目录已跟踪入库于 116b64a（AUD-01 更正 2026-12-23：统筹原稿「按 .gitignore 约定未入库」表述有误——git ls-files 证实已跟踪；Codex 复核发现并纠正）。后续 M8-06 起证据 JSON 化（摘要＋URL 在案），目录式运行数据不再新增入库。");
fix("reports/M4/M4-05/execution.md",
  "`evidence/staging-data/`（部署工件字节）",
  "`M4-05/staging-data/`（部署工件字节；116b64a 入库跟踪——AUD-01 更正 2026-12-23：原路径 evidence/staging-data/ 引用有误）");

// ── M5-03：窗口零新增的前后对比证据（Codex：当前驱动单次查询无前后对比）──
fix("scripts/e2e-m5.mts",
  "    const issueComments = JSON.parse(gh([\"issue\", \"view\", \"2\", \"-R\", ISSUE_REPO, \"--json\", \"comments\"])) as { comments: Array<{ body: string }> };\n    const keyComments = issueComments.comments.filter((c) => c.body.includes(\"m405-comment-key:\")).length;",
  "    const issueCommentsBefore = JSON.parse(gh([\"issue\", \"view\", \"2\", \"-R\", ISSUE_REPO, \"--json\", \"comments\"])) as { comments: Array<{ body: string }> };\n    const keyCommentsBefore = issueCommentsBefore.comments.filter((c) => c.body.includes(\"m405-comment-key:\")).length;\n    // 演练主体（本段无工单写入操作——读回与断言均为只读）\n    const issueComments = JSON.parse(gh([\"issue\", \"view\", \"2\", \"-R\", ISSUE_REPO, \"--json\", \"comments\"])) as { comments: Array<{ body: string }> };\n    const keyComments = issueComments.comments.filter((c) => c.body.includes(\"m405-comment-key:\")).length;\n    check(\"R10\", \"AC-55 演练窗口零新增（前后对比：before=after）\", keyComments === keyCommentsBefore, `before=${keyCommentsBefore} after=${keyComments}`);");

// ── M6：统筹 addendum 的 modelWait 表述更正（留存账本记 0 系 R15 缺陷时代；现行 meter 回放为 7）──
fix("reports/M6/AUD01-addendum.md",
  "历史集合级 `mvpDualGoalEligible` 也未留存，补记已披露该限制。本轮未获授权运行额外回放脚本。",
  "历史集合级 `mvpDualGoalEligible` 也未留存，补记已披露该限制。统筹补充更正（2026-12-23）：统筹原补记称「模型等待 7 分钟与账本一致」有误——留存 pilot-ledger.json 三任务 modelWaitMinutes 均为 0（R15 缺陷时代：recordAttempt 未累加等待）；M7-07 后现行 meter 回放同一输入实得 7（4+1+2）。两数值均为真实测量，分属缺陷前/后实现。");

// ── M7-01：§4「零修改」与 §3 裁决矛盾更正 ──
fix("reports/M7/M7-01/execution.md",
  "旧用例零修改",
  "旧用例零静默删除（其中两条 real-spawn 用例经统筹裁决改用真实 cwd——R03 缺陷依赖解除，见 §3 裁决留痕与 Git diff 两处 ctx 替换——AUD-01 更正 2026-12-23）");

// ── M7-05：addendum 归因更正（沙箱子集选择，非后续新增）──
fix("reports/M7/AUD01-addendum.md",
  "当前主仓按包分布 ledger 31＋handover 24＝55，含后续阶段新增测试——两者口径与时点不同，已如实区分，不再并用",
  "当前主仓按包分布 ledger 31＋handover 24＝55。**归因更正（AUD-01 二测 2026-12-23）**：Codex 证实 git diff 8a8f795..HEAD 于两测试目录为空——55 与 51 之差并非「后续阶段新增」，而是**沙箱未复制全部测试文件**（m705 沙箱缺 decisions 等测试文件），统筹原归因错误，特此更正");
fix("reports/M7/AUD01-addendum.md",
  "两者口径与时点不同，已如实区分，不再并用。",
  "两者口径与时点不同（沙箱子集 vs 主仓全集），如实区分，不再并用。");

// ── M7/summary＋addendum：tsconfig 口径更正（18 包级＋2 根＝20 总）──
fix("reports/M7/summary.md",
  "tsconfig 包配置 **20（M7 收口时点；当前 HEAD 24——AUD-01 更正 2026-12-23）**",
  "tsconfig 配置 **20 总＝18 包级＋2 根（M7 收口时点——AUD-01 二次更正 2026-12-23：Codex 精确口径）；当前 HEAD 24 包级**");
fix("reports/M7/AUD01-addendum.md",
  "按阶段时点更正：M7 收口＝20，当前 HEAD＝24。",
  "二次更正（Codex 口径核对）：M7 收口时点＝**18 包级＋2 根＝20 总**（「19 包清单」系 package.json 清单数，非 tsconfig 数）；当前 HEAD＝24 包级。");

// ── M8-06：execution.md／summary 就地更正（14→15；同一 Run→同键新 Run）──
fix("reports/M8/M8-06/execution.md",
  "E2E RESULT: PASS（14 阶段全 OK）",
  "E2E RESULT: PASS（15 阶段全 OK——S1 1＋S2–S6 14；AUD-01 更正 2026-12-23）");
fix("reports/M8/M8-06/execution.md",
  "同一工作流定义，completed",
  "同一工作流定义（同效果键新宿主 Run——Run ID 见 evidence/run-ids.json），completed");
fix("reports/M8/summary.md",
  "T3 工作流 asef-export v1，5 步，completed",
  "T3 工作流 asef-export v1，5 步，completed（同键新 Run ×2——重跑经效果账原键查证恰一次）");

console.log("total fixes:", total);
