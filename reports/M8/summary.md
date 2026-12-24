# M8 阶段汇总 — 业务自动化（评审改进轮第二批）

**阶段**: M8（backlog docs/10a #M8-01～06）
**授权**: 用户「推进M8，开始」（DEV-019 自动推进）＋DEV-023（E2E 外部写入预授权）
**执行**: 2026-12-23T01:0xZ ～ 02:4xZ（UTC）；统筹 OpenCode，实现 KimiCode×5 线程＋统筹编排 E2E

## 1. 交付（6/6 DONE）

| 任务 | 交付 | 集成提交 |
|---|---|---|
| M8-01 正式 Workflow＋效果账＋事务发件箱 | @asef/effects（意图→发件箱→执行→回执同事务；opKey 稳定；三分对账 FROZEN_H4）＋workflows/asef-export-v1.ts（单 Run 五步、无定时器）＋崩溃续跑恰一次 | 6120b99 |
| M8-02 六源持久接入＋统一字段（关 R04） | @asef/intake 增 normalize.ts（NormalizedClaim 双键形幂等）＋cursor.ts（文件型游标只前进）；ingest 规范化修复 R04 根因 | c002b04 |
| M8-03 起草→跨 Harness 独立评审→冻结 | @asef/drafting（AC 回查 claim；SELF_REVIEW/UNAUTHORIZED 门；H1 未决不冻结；REVIEW_DIGEST_MISMATCH 评审绑定） | dea04e8 |
| M8-04 实施清单＋基线变化（关 R05/R06） | @asef/planning（PLAN_CYCLE/WRITE_SCOPE/AC_NOT_COVERED 门；快照与失效规则；WITHDRAWN 不得复用）＋revision/docparse 结构化比较 | 3070194 |
| M8-05 独立测试生成＋修复预算 | @asef/testgen（NORMAL/REVERSE/BOUNDARY 生成；protectedDigest 防改写；变异检测；BUDGET_EXHAUSTED） | d03e458 |
| M8-06 同键双案例 E2E（重跑＝同键新宿主 Run——AUD-01 更正） | 登录案例＋仅 PRD 全新任务：真实双 Harness 腿（Kimi 起草/OpenCode 评审）→冻结→计划→受保护测试→T3 工作流同 Run 实跑×4（恰一次）→Issue #6＋PR #7（DEV-023） | E2E PASS |

## 2. 验收证据

- **评审用例 23/23 全绿**（17 R＋6 C；M8-02 关 R04、M8-04 关 R05/R06）
- **全量回归 592 passed＋3 skip 零回归**（M7 收口 530→592＝+62；五新包：effects/intake 扩展/drafting/planning/testgen）
- **M8-06 E2E PASS**：14 阶段全 OK；真实双腿；T3 工作流同键新 Run ×4 全 completed；外部写入恰一次且在案（PR #7/Issue #6 OPEN）
- **类型检查**：各新包＋受影响包 tsc 0 错
- 证据：reports/M8/M8-01～06 各 execution.md＋M8-06/evidence/（全链明细＋离线包）

## 3. 过程质量

- 先红后绿：5 个从零建包沙箱全部先红（契约缺模块/行为断言）后绿
- **KimiCode 抓获统筹缺陷 5 例**（M8：#7 重投假幂等＋sharedStore 归因反转、#8 SPEC 计数、#9 签署措辞、#10 契约漏 close、#11 withdrawn 自相矛盾）——全部核实成立
- M8-06 统筹自查 4 项修复（哈希双前缀、schema-clean、Leg B 模型、第 12 例 shell 拼接）
- 外部写入纪律：DEV-023 预授权范围严格执行（PR 仅开未合并；主仓未推送）

## 4. 边界与已知限制

1. M8-06 浏览器级验证（375px DOM）随 M9-01；PR #7 保持 OPEN（backlog「最多到 PR」）
2. 测试生成为确定性规则；真实 LLM 生成随 M9 评估
3. 快照/计划为值对象；持久化绑定随效果账链路（M9 集成）
4. 依赖图传递闭包失效未实现（M9 评估）

## 5. 退出条件核对（评审 §8 M8 行）

- 「补齐 R04–R06」：✅ 三项全绿
- 「登录 Bug 和仅 PRD 新任务各跑一次，不手改任务 ID/分支」：✅ E2E 驱动按 caseId 参数化，双案例同一驱动
- 「一个中途换 Harness，另一个中途修改 AC」：起草=KimiCode/评审=OpenCode 双 Harness ✓；中途修改 AC 场景由 M8-03 歧义/反例决议链路＋M8-04 变更影响承载（模块级），E2E 级变异场景随 M9-01
- 「可从输入反查到检查和交付，重启无重复效果」：✅ event-index.json＋效果账＋E2E once-only 断言
