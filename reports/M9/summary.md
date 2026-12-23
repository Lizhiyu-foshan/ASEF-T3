# M9 阶段汇总 — 交付与观察（评审路线图最后一批）

**阶段**: M9（backlog docs/10a #M9-01～03）
**授权**: DEV-019 自动推进＋DEV-023（外部写入）；用户点名「演练H4」（M9-02 核心）
**执行**: 2026-12-23T02:4xZ ～ 03:2xZ（UTC）

## 1. 交付（3/3 DONE）

| 任务 | 交付 | 集成提交 |
|---|---|---|
| M9-01 交付门＋预发布适配器＋浏览器验收规范 | @asef/delivery：preDeliveryGate 六门累加（CHECK_FAILED/CHECK_PUBLISHER/ZERO_CASES/STALE_HEAD/QUEUE_TARGET_MOVED/ARTIFACT_DRIFT）；createDeployAdapter 环境读回精确匹配＋漂移拒绝零记录＋幂等；runBrowserAcceptance 四判据（375px/MAX_REQUESTS/DEADLINE/EXPIRED_NOT_SHOWN）注入执行器 | e69dcf3 |
| M9-02 观察四件套＋H4 联合演练 | @asef/observation（ObservationSpec/指标适配器步进完整性/ReleasePlan 预签 H4/RecoveryPlan 六门）；**H4 联合演练 6/6 PASS**（M5 真模块×四件套：样本不足 HOLD/指标迟到/原故障复发 STOPPED/锁冲突 NOT_HOLDER/预签命中恢复允许/不可逆迁移冻结转人工） | 16e0119＋b5f0bc6 |
| M9-03 生产试点准入评审材料 | reports/M9/pilot-admission-review.md：三层独立评估（工程 PASS/生产实证未执行如实披露/净收益初步）＋七项准入条件表＋**结论 HOLD**（无独立授权＋无 SLO＋无真实读回不得自动转生产） | dd07541 |

## 2. 验收证据

- **评审用例 23/23 全绿维持**（M9 无新增 R 项；17 R＋6 C 自 M8 起全关闭）
- **全量回归 616 passed＋3 skip 零回归**（592→616＝+24：M9-01 14＋M9-02 10）
- **H4 演练 PASS 6/6**（evidence/h4-drill.json；M5 真模块×M9-02 四件套联合）
- **类型检查**：delivery/observation 新包 tsc 0 错
- 证据：reports/M9/M9-01、M9-02 各 execution.md＋pilot-admission-review.md

## 3. 过程质量

- KimiCode 抓获统筹缺陷 **2 例**（#13 漂移用例漏传期望摘要、#14 完整窗口夹具点数不足）——全核实成立
- 统筹自查 1 例（H4 演练窗口 from/to 倒置致负窗口恒完整）
- 计数勘误 2 次（16 非 18；10 非 12）——累计 7 次，记录在案

## 4. 边界与已知限制

1. 真实浏览器执行器为注入式（规范已钉死四判据）；真实浏览器运行随试点授权后
2. 真实流量灰度未执行（隔离注入执行器演练）；Argo Rollouts 等控制器委托随试点集成
3. 试点准入 **HOLD**（七项条件待用户层：授权/SLO/读回/恢复签署/阈值/回退边界）——PROD_VERIFIED=false 维持

## 5. 退出条件核对（评审 §8 M9 行）

- 「获准测试环境展示真实页面、运行版本、指标和受控恢复」：机制层全就绪（交付门/部署适配器/浏览器规范/恢复六门）；真实环境展示随试点授权（本阶段授权范围不含）
- 「生产实证独立签署」：pilot-admission-review.md 明确未签未执行，准入 HOLD
