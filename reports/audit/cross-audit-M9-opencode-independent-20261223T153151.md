# 统筹对话独立交叉审计报告（M9 阶段）— OpenCode 独立腿

- 审计方: OpenCode 统筹对话（GLM-5.3-Flash）——独立于 Codex 交叉审计腿（DEV-018 双审计）
- 审计时刻: 2026-12-23T15:31:51Z（UTC）
- 被核对对象: main @ d8ea332（工作树仅含审计报告新文件）
- 审计范围: M9 全部 3 任务（M9-01～03，含 H4 联合演练）＋阶段收口材料
- 方法: 账实核对＋测试独立复跑＋门禁输出复核＋定向抽样（两新包 24 例独立复跑已执行：全绿）

## 1. 账实核对

| 核对项 | 账本声明 | 实际 | 判定 |
|---|---|---|---|
| M9-01 集成提交 | e69dcf3（@asef/delivery，5 文件） | git log 在案 | 一致 |
| M9-02 四件套＋演练提交 | 16e0119（@asef/observation，7 文件）＋b5f0bc6（H4 演练脚本＋evidence） | git log 在案 | 一致 |
| M9-03 准入材料 | dd07541（pilot-admission-review.md） | 文件在案（三层评估＋七项准入条件＋HOLD 结论） | 一致 |
| H4 演练 | 6/6 PASS（h4-drill.json） | evidence 文件在案；六分支判定逐条与脚本一致 | 一致 |
| 任务状态 | docs/05 §2 三行 DONE（归一化后） | 三行 DONE＋各含 reports/M9/ 证据路径 | 一致 |
| 外部写入 | 无（M9 本轮零外部写入；T3-Test PR #7/Issue #6 状态未动） | gh 远端状态维持 OPEN（未合并） | 一致 |

## 2. 测试独立复跑（本审计执行）

| 复跑项 | 结果 |
|---|---|
| 两新包联测（observation/delivery） | **24 passed / 0 failed** |
| 评审独立用例 | audit-stage 门内执行：**pass=23 fail=0**（红集空） |
| 全量套件 | audit-stage 门内执行：exit=0；**616 passed＋3 skip**，与卡片声明一致 |
| 机械核对 | `npx tsx scripts/audit-stage.mts M9` → **ALL PASS 15/15**（两轮收敛：DONE 行粗体盲区第三次复发→归一化脚本常驻化 scripts/normalize-done-rows.cjs；卡片 HEAD 前移） |

## 3. 定向抽样

1. **M9-01 交付门**（delivery.ts 逐行）: 六门累加语义（CHECK_FAILED/CHECK_PUBLISHER/ZERO_CASES/
   STALE_HEAD/QUEUE_TARGET_MOVED/ARTIFACT_DRIFT）；E2E 探针期间 shell:true 拼接缺陷（第 12 例）
   由 gh/git 直连修复——args 原样传递。
2. **M9-02 恢复门序**（recovery-plan.ts 逐行）: NO_PREAUTHORIZED_H4→H4_CONDITION_MISMATCH→
   RECOVERY_PLAN_MISMATCH→INVALID_FOR_DIGEST→IRREVERSIBLE_MIGRATION→ALLOWED——与演练六分支
   一一对应；H4 联合演练（scripts/h4-drill.mts）以 M5 真模块（release/promote）×四件套联合，
   六分支全过。
3. **指标适配器**（metrics-adapter.ts 逐行）: 步进完整性（expectedSteps=(to−from)/1000/step），
   rawPoints 逐点保留——统筹演练自抓窗口倒置（负窗口恒完整）自查修正；Kimi 抓夹具点数不足
   （第 14 例）同根语义。
4. **M9-03 准入材料**: 三层独立评估（工程 PASS/生产实证未执行/净收益初步）＋七项准入条件表
   全部标注责任人；结论 HOLD 与 PROD_VERIFIED=false 纪律一致 ✓

## 4. 过程纪律核对

- 单写者: 唯一写入者统筹对话；M9-01/02 实现 2 线程 KimiCode 委派；M9-03 统筹评审 authored
  （M6-03 先例）；H4 演练统筹编排（M4-05/M6-02 先例）✓
- 先红后绿: 两沙箱均先红（契约缺模块）后绿 ✓
- 严禁静默删测: 零既有用例删除 ✓
- 验证者独立性: Kimi 第 13/14 例统筹缺陷抓捕（漂移用例漏参、完整窗口夹具点数不足）——全部
  核实成立并按 SPEC 修正测试 ✓
- 粗体 DONE 盲区**第三次复发**（M9 新行）→ 归一化逻辑常驻化（scripts/normalize-done-rows.cjs
  保留复用）并在审计轮次中留痕 ✓
- 审计工具演进: M9 正则扩展；评审门 23/23 全绿（红集空）实测 ✓

## 5. 已知限制（如实披露）

1. H4 演练为隔离注入执行器（无真实流量）；真实流量灰度随试点授权（M9-03 准入 HOLD）
2. 真实浏览器执行器注入式；试点授权后执行
3. PR #7／Issue #6 保持 OPEN（backlog「最多到 PR」）
4. M9-03 结论为 HOLD 建议——生产试点授权、项目 SLO、真实读回三项待用户层；PROD_VERIFIED=false 维持

## 6. 结论

**CONSISTENT（10/10 抽查全过）**: M9 三任务交付属实、H4 六分支联合演练属实（真模块×四件套）、
试点准入材料三层独立且结论 HOLD 与纪律一致。统筹独立腿判定 **PASS**——待 Codex 交叉审计腿
汇合后提交用户验收。
