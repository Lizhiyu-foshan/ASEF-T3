<!-- AUD-01 更正二（2026-12-23，统筹对话）：本文件历史内容保留原样。涉及：tsconfig 计数按阶段时点更正（M7 收口=20，当前=24）；裁决计数 4→5；UTC 时戳系统性误标披露（00:xxZ 等为 UTC+8 本地误标）。
详见 reports/M7/AUD01-addendum.md（Git 留痕）。 -->

# M7 阶段汇总 — 可靠性批次（外部架构评审改进轮）

**阶段**: M7（评审建议增量，backlog docs/10a-Review-Backlog-M7-M9.json）
**授权**: 用户 2026-12-22 上传外部评审三件并指令「安排开发、测试，同时同步更新进对应的文件夹」（本地隔离＋EXPORT_ONLY）
**评审对象**: main @ e82b04a（与本仓起点一致）
**执行**: 2026-12-22T15:46Z ～ 2026-12-23T00:4xZ（UTC）；统筹 OpenCode（GLM-5.3-Flash），实现 KimiCode×7 线程（DEV-010）

## 1. 交付（7/7 模块级 DONE）

| 任务 | 评审项 | 交付 | 集成提交 |
|---|---|---|---|
| M7-01 | R01/R02/R03 | 候选判定（NOT_RUN 阻断、冲突双向阻断、零例阻断、旧 SHA 阻断）＋工作区缺失不借目录＋subjectSha 落章＋CheckResult v2 | ce80b60 |
| M7-02 | R10/R11 | DeliveryMode 四档判定表（PR_ONLY 永不 MERGE_ALLOWED）；验收全称判定（人工拒绝压过规则）；MIXED/HYBRID 枚举统一 | 8a8f795 |
| M7-05 | R07/R08/R09 | startAttempt epoch/revision 复验；consumed_utc 全局唯一索引幂等迁移＋条件更新消费一次；WRONG_RECEIVER；commitHandoffTransfer 单事务（BEGIN IMMEDIATE＋全回滚＋账本算新 epoch）＋close() | 8a8f795 |
| M7-04 | 评审 §7.1 | production.sh fail() 退出＋吞错消除＋前置前置；CI 递归 tsconfig 枚举；tsconfig.scripts 全量含 E2E＋11 诊断清零；validate-config 参数化＋跨字段检查；schema allowed_targets 四档 | 1ef50c5 |
| M7-03 | R12/R13/R17 | UNKNOWN 期间 RECONCILE_REQUIRED；advance 凭据门控（索引＋摘要双匹配、推进消费）；部署原子切换（拒绝零残留） | a3c25ac |
| M7-06 | R16 | signal 载荷轨迹脱敏（redacted-payload:sha256:<16hex>，受限原文零保留，CLI 实参不变） | a3c25ac |
| M7-07 | R14/R15 | modelWait 双入口单列（不进人工分钟/分母）；任务级样本＝任务贡献 1；computePilot() 去重任务试点判定 | a3c25ac |

## 2. 验收证据

- **红灯基线**: scripts/review/asef-review.test.mjs 23 例＝6 通过/17 失败（2026-12-22T15:4xZ，与评审报告完全一致）
- **收口时点**: **20 通过/3 失败**——R01–R03、R07–R17 十四项全绿；余红 R04/R05/R06 属 M8 范围（backlog 拓扑：M8-02 补 R04，M8-04 补 R05/R06；评审 §8「M8 · 业务自动化…补齐 R04–R06」原文如此）
- **全量回归**: 530 passed＋3 skip，零回归（起点 458→530＝新增 72 契约例；无既有用例被静默删除，裁决全部文件内留痕＋git 历史——2026-12-25 再核准口径：按「裁决涉及文件/资产类别」计 5 个位置（4 个测试文件＋1 个覆盖矩阵文件 AC-55 行），非按断言条数计；旧括号内数字系各文件 grep 注释行数，单位混杂已消歧，见 §3 明细）
- **类型图**: tsconfig 配置 **20 总＝18 包级＋2 根（M7 收口时点——AUD-01 二次更正 2026-12-23：Codex 精确口径）；当前 HEAD 24 包级**＋scripts（含三 E2E）tsc 0 错＋bash -n 0
- **证据目录**: reports/M7/M7-01、M7-02、M7-04、M7-05、M7-03-06-07 各 execution.md

## 3. 过程质量

- 先红后绿：每个沙箱先录红基线再委派（m701 7 红/m702 7 红/m703 5 红/m704 10 红/m705 9 红/m706 4 红/m707 10 红），实现后全绿
- 角色分工：统筹 SPEC＋契约测试＋审查＋集成；实现全部 KimiCode 委派（7 线程，其中 m705 两轮）
- **KimiCode 抓获统筹测试缺陷 6 例**（M1-04、m403、M6-01 历史之外本轮 3 起新增：EPERM 清理、轨迹选择器、argv/cwd 拼接＋harness.roles 路径＋18/19 计数），全部核实成立、修订留痕——验证者独立性持续有效
- **KimiCode 拒绝谎报全绿 1 次**（m703 D16/D17 语义冲突，如实上报等待裁决）——诚实优先于绿
- 与基线冲突的既有测试裁决改写——按文件/资产类别计 5 个位置（2026-12-25 Codex M7 审计指出「5 处」与「3+2+3+1=9」口径不一致后核准更正）：① `prpolicy.test.ts`（PR_ONLY 合并权限改 STAGING 合同，涉合法 PR `it` 与合并队列 `describe`，文件内行 33/131/158 注释）② `promote.test.ts`（D16、D17 两用例补首批评回）③ `meter.test.ts`（D17、D18、D19 三用例改去重任务样本口径）④ `checkrunner.test.ts`（real-spawn 用例 cwd 回退修正，M7-01 execution.md §3 记两处 `ctx` 替换）⑤ `coverage-matrix.md` 的 AC-55 行更正（属矩阵文本非测试断言）。原括号 `prpolicy×3` 等数字是各文件 grep「裁决」命中的行数（含文件头注与 describe 行），与「处/用例数」非同一单位，故不作求和。

## 4. 边界与已知限制

1. R04–R06 未在本阶段关闭（M8 范围：六源规范化映射、修订影响、文档结构化差异）
2. M7-06 仅 R16 数据保留行为；按步骤授权/离线验证器随 M8-01/M8-05
3. M7-07 阶段卡片随收口评估；reports/M6 历史账本按评审明示保持原样
4. e2e-m4/m5 演练脚本与 STAGING 合同的语义对齐随 M8-06 E2E 重跑（类型层已无损）
5. production.sh 完整 Linux 功能验证随 CI ubuntu 腿；本地证据＝结构断言＋bash -n
6. 评审 §7.1 的「状态视图」（卡片自动生成）未在本阶段实现——卡片仍为手工维护，本轮已更新至最新

## 5. 退出条件核对（评审 §8 M7 行）

- 「R01–R03、R07–R17 经确认后全部满足或由等效契约测试替代」：✅ 14/14 全绿（契约＋评审双覆盖）
- 「原有测试与基线冲突的条目按变更决定更新，严禁静默删测」：✅ 5 个文件/资产类别位置的裁决全部留痕（明细见 §3，单位口径已于 2026-12-25 核准）
- 「扩大后的类型检查零错误」：✅ tsconfig.scripts 含 E2E 后 0 错
- 「拒绝分支零非预期外部效果」：✅ R03 不 spawn、R12 不解锁、R13 不扩量、R17 磁盘不变、R10 零合并许可（各由契约断言）
