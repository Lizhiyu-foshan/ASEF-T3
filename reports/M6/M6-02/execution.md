# M6-02 执行记录：对照试点执行——资产演进与净收益复核

- 任务：M6-02（前置 M6-01 DONE：预登记 FROZEN 2026-12-19T13:17:51Z）；统筹对话记账（Meter 回放证据脚本入库）
- 完成条件：真实变化可追，含失败成本的分母正确，报告门外干预次数
- 试点任务集（USER 确认 2026-12-19）：①cross-audit T3 适配（ADR-DEV-03 落地）②账本乱码自检工具③scan-c.mjs 增强——均为真实遗留项

## 1. 执行记录（真实时间戳）

| 任务 | 线程 | 轮次 | 交付 | 统筹人工（如实） | MODEL_WAIT（单列） |
|---|---|---|---|---|---|
| ①cross-audit T3 适配 | mcp:71d803d6 | **2 轮**（第 1 轮 FAILED：统筹消息含 ASCII 引号被 cmd 垫片截断——统筹缺陷如实纳入） | cross-audit.mts --via-t3/--audit-project＋parseThreadAudit 纯函数＋3 例测试 | 10 分钟 | ≈4 分钟 |
| ②账本乱码自检 | mcp:290feaa3 | 1 轮 | check-ledger-encoding.mts（scanMojibake＋事故行豁免）＋3 例测试 | 5 分钟 | ≈1 分钟 |
| ③scan-c.mjs 增强 | mcp:6ea22dda | 1 轮 | 导出纯函数＋lstatSync 防 junction 跟随＋--json/--top＋3 例测试 | 6 分钟 | ≈2 分钟 |

## 2. 验证（统筹独立复跑）

- 任务①：3/3＋全量无回归＋**真实 --via-t3 审计 CONSISTENT 7/7**（Codex-over-T3 通道首战实测，审计档案入 T3 线程——ADR-DEV-03 落地）
- 任务②：3/3＋docs/05 实跑 **0 命中**（事故行豁免正确）＋typecheck 净
- 任务③：3/3＋CLI --json/--top 正常＋symlink 不跟随实证
- 全量：**458 passed＋3 skipped**（452＋3＋3）

## 3. Meter 记账判定（回放证据：evidence/meter-replay.mts＋pilot-ledger.json）

| 层级 | 判定 |
|---|---|
| 逐任务 | 各 1 样本 < 任务级阈值 3 → UNPROVEN/HOLD（任务级语义，如实报告） |
| **任务集级**（AC-30 口径：≥3 同类增量） | samples=3 ✓ 零质量违约 ✓ 零门外干预 ✓ → **G2_VALUE=ACHIEVED，PROCEED** |
| 净收益（集合级） | 人工基线 3×480=1440 分钟 − 实际 **21 分钟** ＝ **净省 1419 分钟（≈23.7 小时）** |
| 失败成本纳入 | 第 1 轮 FAILED 纳入分母与统计（未剔除），未影响判定方向 |

## 4. AC 映射

- AC-26/27/28：资产演进——3 个试点交付物为真实入库资产（9abcc4b 等），git 全程可追溯 ✓
- AC-29：类别账本＋MODEL_WAIT 单列 ✓；AC-30：≥3 同类增量＋失败纳入 ✓；AC-31：FROZEN 阈值执法 ✓（逐任务 UNPROVEN 即执法证据）
- AC-32：报告样本适用范围＝**初步比较**（ch.14：3 增量仅构成初步比较）；AC-57：门外干预 0 ✓

## 5. 边界与后续

- 试点在测试/等价环境执行（用户已批准范围）；**真实生产试点未执行**（PROD_VERIFIED=false 维持）
- 3 样本仅构成初步比较——M6-03 评审按此口径报告
