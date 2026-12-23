<!-- AUD-01 更正（2026-12-23，统筹对话）：本文件历史内容保留原样；其中涉及的下述声明已经
统筹回溯更正——详见 reports/M6/AUD01-addendum.md（原始声明与更正对照均在案，Git 留痕）。
涉及：mvpDualGoalEligible=true 归因：M6 时点为推算（留存证据无该字段）；现经 computePilot 同输入回放实测验证为 true（probe-m6-pilot-eligibility.mts 在案） -->

# M6-03 执行记录：分层评审——工程／生产实证／双目标（AC-31/32/58）

- 任务：M6-03（前置 M6-02 DONE＋M5-04 DONE）；统筹对话评审（签署决定权在 USER）
- 完成条件：证据不足保持 UNPROVEN 或未验证，报告样本适用范围

## 1. 工程层评审 — **PASS（维持 MVP_ENGINEERING_DONE）**

| 项 | 证据 |
|---|---|
| M0–M5 全部阶段 USER 签署 | docs/05 §6（M1–M5 准入评审行） |
| M6 工程增量 | 3 个试点交付物（cross-audit --via-t3／check-ledger-encoding／scan-c 增强）458 passed＋3 skip 零回归；18 包＋scripts tsc 0 错 |
| 升级回退 | 版本锁 0.1.16＋config 回退条目；演练 R8 构建绑定复验 |
| 判定 | **工程层维持 MVP_ENGINEERING_DONE**（M5 签署延续＋M6 增量达标） |

## 2. 生产实证层评审 — **未执行（保持 UNPROVEN／未验证）**

- 真实生产试点**未获授权、未执行**——`PROD_VERIFIED=false` 如实保持（AC-58：禁止以模拟/预发布/等价证据签署生产实证）
- 生产限制清单（production-limits.md L1–L9）继续有效；解除路径未变（用户独立批准→预登记扩样→云端部署→R9/R10 生产演练）

## 3. 双目标层评审 — **G2 初步 ACHIEVED（冻结口径）；完整 MVP_DUAL_GOAL_DONE 建议 HOLD**

| 目标 | 证据 | 判定 |
|---|---|---|
| G1_ASSET（可追溯） | 3 个试点交付物全部入库（9abcc4b／3c93dd4），git 全程可追溯；真实需求（ADR-DEV-03／乱码事故／磁盘治理）→交付→验证链完整 | **初步达标** |
| G2_CONTROL（手工操控减少） | 3 任务统筹人工 21 分钟 vs 基线 1440 分钟；OffGateManualActions=0 | **初步达标（AC-57 延续）** |
| G2_VALUE（净收益） | 净省 **1419 分钟（≈23.7h）**／3 任务；无质量违约 | **初步 ACHIEVED**（FROZEN 口径 ≥3 达标） |
| **样本适用范围** | 3 个同类增量＝**初步比较**（ch.14 明文）；等价环境执行；**不得外推生产** | — |

**判定建议**：
- 按冻结口径：G2_VALUE=ACHIEVED／PROCEED（3 样本满足 FROZEN 阈值 ≥3，Meter 判定 mvpDualGoalEligible=true）
- 按 ch.14 保守口径：3 增量"仅构成初步比较"＋生产实证层未执行 → **完整 MVP_DUAL_GOAL_DONE 签署建议 HOLD**，待真实生产试点授权后扩样复评
- **最终签署决定权在 USER**（本评审只呈报证据与适用范围，AC-31/32/58）

## 4. 样本适用范围声明

- 3 个试点任务：本仓真实遗留项（非虚构），等价环境（本机 staging／测试链）执行
- 结论适用范围：本机单实例 Windows＋本仓工具链场景；**不外推**至生产环境/其他项目/其他规模
