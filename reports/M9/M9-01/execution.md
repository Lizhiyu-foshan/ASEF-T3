# M9-01 执行报告 — 受保护合并、可信构建与同制品预发布

**任务**: M9-01（backlog docs/10a #M9-01）；评审 §7.2 业务交付规则
**执行**: 2026-12-23T02:4xZ ～ 02:5xZ（UTC）
**角色**: SPEC＋契约＋裁决 = OpenCode 统筹；实现 = KimiCode（thread `mcp:c3a354b4-ffb4-41c7-aac5-bda8e04a7ecb`）

## 1. 交付摘要（集成提交 e69dcf3，新包 @asef/delivery）

| 评审 §7.2 语义 | 实现 |
|---|---|
| PR 侧「检查发布者错误…均拦截」 | preDeliveryGate 六门累加：CHECK_FAILED:name／CHECK_PUBLISHER（授权发布者集，默认 github-actions）／ZERO_CASES／STALE_HEAD／QUEUE_TARGET_MOVED／ARTIFACT_DRIFT（期望摘要提供时比对） |
| 构建侧「同一受测摘要」 | 交付门绑定 artifactDigest；漂移拒绝 |
| 发布侧「同制品预发布＋环境读回」 | createDeployAdapter：结构性 staging-registry 接口（与 @asef/staging 兼容）＋环境读回精确摘要匹配；漂移 → ARTIFACT_DRIFT 拒绝且零 deployment 记录；同制品重部署幂等；防御性副本 |
| 评审 §四 LOGIN-01～04 样例 | runBrowserAcceptance 规范：375px VIEWPORT／MAX_REQUESTS／DEADLINE(3000ms)／EXPIRED_NOT_SHOWN 逐用例判据；执行器注入——真实浏览器随本任务集成验收执行 |

## 2. 先红后绿

| 阶段 | 结果 |
|---|---|
| 沙箱 m901 基线 | 既有 mergectl 16 例绿＋契约缺 src＝红 |
| KimiCode 交付＋统筹修订 1 例后 | **30/30 全绿**＋tsc 0 |
| 主仓集成 | **606 passed＋3 skip 零回归**（592→606＝+14） |
| 评审用例 | 23/23 维持 |
| 类型检查 | delivery 包 tsc 0 错 |

## 3. 协作记录（Kimi 抓统筹缺陷第 13 例）

- 漂移用例漏传 `expectedArtifactDigest`——按统筹自己 SPEC 的门语义（期望提供才比对）应放行。
  统筹按 SPEC 修正测试（补传期望摘要）。计数勘误第 6 次（16 非 18）。

## 4. 边界

- 真实浏览器执行器随本任务集成验收（M9-01 集成层：服务制品＋浏览器跑 375px 用例）
- 业务仓 CI/CD 模板（templates/business-ci-template.yml）随集成放置主仓
- mergectl 受信构建语义（merge-sha 绑定）既有测试回归线保持
