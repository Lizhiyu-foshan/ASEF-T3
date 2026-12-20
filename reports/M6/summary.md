# M6 阶段汇总（试点及价值验收）

- 阶段范围：M6-01～03（docs/03）；预登记 FROZEN（2026-12-19T13:17:51Z USER 批准）；对照试点在等价环境执行；真实生产试点未获授权未执行
- 验收对象：HEAD（见交接卡；其后仅账本与审计报告）＋本报告
- 全量测试：**458 passed ＋ 3 skipped**；18 包 tsconfig＋scripts tsc 0 错

## 1. 任务与交付物

| 任务 | 状态 | 交付物 | 验证 | AC |
|---|---|---|---|---|
| M6-01 预登记＋测量语义 | DONE | 预登记书 **FROZEN v1.0**（基线 480 分钟/样本 ≥3/零安全违规）＋`@asef/meter`（时间账本＋ch.14 判定） | 20 例；freeze 语义执法（UNPROVEN/HOLD） | AC-29/30/31 |
| M6-02 对照试点 | DONE | 3 个真实遗留任务全部 ACCEPTED（①cross-audit T3 适配②乱码自检工具③scan-c 增强）；**人工 21 分钟 vs 基线 1440 分钟＝净省 1419 分钟** | 3/3＋3/3＋3/3；全量 458/3；Meter 回放证据 | AC-26/27/28/29/30/31/32/57 |
| M6-03 分层评审 | DONE（评审报告） | 工程层 PASS／生产实证层未执行（如实）／双目标层 G2 初步 ACHIEVED＋完整签署建议 HOLD | M6-03 execution.md | AC-31/32/58 |

## 2. 试点期间真实价值证据

- 任务①＝用户裁定 ADR-DEV-03 的落地：Codex 审计改经 T3 线程（审计档案入 T3 可视），真实审计跑通 CONSISTENT 7/7
- 任务②＝637f071 乱码事故的防复发工具（事故行豁免机制）
- 任务③＝磁盘治理持续监控工具（--json/--top 参数化＋symlink 安全）
- 净收益：**21 分钟实际人工 vs 1440 分钟人工基线（≈68 倍差）**——3 样本初步比较口径

## 3. 事故（如实记录）

- M6-02 委派定位错误（m501 误派）：统筹操作错误，Kimi 质检拦截，防复发措施（路径式定位）已生效并落账——该事故发生在预登记冻结**前**，不在试点采样窗口内

## 4. 分层完成定义终态

| 层级 | 状态 |
|---|---|
| CORE_DONE | ✅ |
| STAGING_DONE | ✅ |
| MVP_ENGINEERING_DONE | ✅（M5 验收签署） |
| PROD_VERIFIED | **false**（真实生产试点未获授权未执行） |
| MVP_DUAL_GOAL_DONE | **建议 HOLD**——G2 初步 ACHIEVED（FROZEN 口径），但 3 样本仅初步比较＋生产实证层缺失；签署决定权在 USER |

## 5. 证据索引

- `reports/M6/M6-01..03/execution.md`＋`pre-registration-draft.md`（FROZEN v1.0）＋`coverage-matrix`（M5 延续）＋`production-limits.md`
- `reports/M6/M6-02/evidence/`（pilot-ledger.json＋meter-replay.mts）
- 真实仓库：asef-root 项目 T3 线程（3 试点任务＋Codex-over-T3 探针）可查
