# 统筹对话独立交叉审计报告（M8 阶段）— OpenCode 独立腿

- 审计方: OpenCode 统筹对话（GLM-5.3-Flash）——独立于 Codex 交叉审计腿（DEV-018 双审计）
- 审计时刻: 2026-12-23T14:47:16Z（UTC）
- 被核对对象: main @ 0349b5b（工作树仅含审计报告新文件）
- 审计范围: M8 全部 6 任务（M8-01～06，含 M8-06 双案例 E2E）＋阶段收口材料
- 方法: 账实核对＋测试独立复跑＋门禁输出复核＋定向抽样（四新包 55 例独立复跑已执行：全绿）

## 1. 账实核对

| 核对项 | 账本声明 | 实际 | 判定 |
|---|---|---|---|
| M8-01 集成提交 | 6120b99（@asef/effects＋workflows/asef-export-v1.ts，8 文件） | git log 在案 | 一致 |
| M8-02 集成提交 | c002b04（intake 规范化＋cursor，4 文件） | git log 在案 | 一致 |
| M8-03 集成提交 | dea04e8（@asef/drafting，6 文件） | git log 在案 | 一致 |
| M8-04 集成提交 | 3070194（@asef/planning＋revision/docparse，7 文件） | git log 在案 | 一致 |
| M8-05 集成提交 | d03e458（@asef/testgen，4 文件） | git log 在案 | 一致 |
| M8-06 E2E | E2E-M8B RESULT: PASS（14 阶段） | 驱动输出＋evidence/ 全套在案 | 一致 |
| 外部写入（DEV-023） | Issue #6＋PR #7 仅开 | gh 远端读回：两产物均 OPEN 在案 | 一致 |
| 证据报告 | reports/M8/ 六份 execution.md＋summary.md | 全部存在且非空 | 一致 |
| 任务状态 | docs/05 §2 六行 DONE（纯文本格式） | 六行 DONE＋各含 reports/M8/ 证据路径 | 一致 |

## 2. 测试独立复跑（本审计执行）

| 复跑项 | 结果 |
|---|---|
| 四新包联测（effects/testgen/drafting/planning） | **55 passed / 0 failed** |
| 评审独立用例（全 17 R＋6 C） | audit-stage 门内执行：**pass=23 fail=0** |
| 全量套件 | audit-stage 门内执行：exit=0；**592 passed＋3 skip**，与卡片声明一致 |
| 机械核对 | `npx tsx scripts/audit-stage.mts M8` → **ALL PASS 18/18**（M8-20261223T144756.md 前置多轮：粗体 DONE 复犯归一、卡片 HEAD 前移两轮、一次性脚本删除——每轮漂移均修复留痕） |

## 3. 定向抽样

1. **M8-01 效果账**（effects.ts/workflows 逐行）: 意图＋outbox 同事务（BEGIN IMMEDIATE/COMMIT）；
   opKey 稳定；reconcile 三分（EXISTS/ABSENT/UNKNOWABLE→FROZEN_H4）；workflow 文件无定时器
   （契约正则）＋自包含（宿主目录加载验证）。**真实 T3 工作流实跑 ×4 全 completed、重跑导出文件
   不变（once-only）**——探针与 E2E 双重在案。
2. **M8-02 规范化**（normalize.ts 逐行）: readAlias 双键形、幂等再映射；ingest 经
   normalizeEnvelopeForIntake（transport=snake 供校验＋指纹，stored=camel 供 merge）——R04 根因
   闭合；E2E S1 真实信封（含中文 excerpt）clause 保留双案例验证。
3. **M8-03 冻结门**（freeze.ts 逐行）: 门序 NO_REVIEW→FINDING_DRAFT_MISMATCH→REVIEW_DIGEST_MISMATCH
   →CONFLICT/AMBIGUITY_UNRESOLVED→UNAUTHORIZED_SIGNATORY；E2E 中真实 OpenCode 评审腿产出经绑定摘要冻结。
4. **M8-04 失效规则**（baseline.ts 抽查）: 来源修订/契约摘要变化失效绑定资产；WITHDRAWN 资产
   失效＋不得复用注记＋不进重验（统筹测试缺陷第 11 例修正后语义一致）。
5. **M8-05 保护语义**（testgen.ts 抽查）: protectedDigest 规范化排序 JSON；E2E 中
   verifyProtection 于冻结产物上执行通过。
6. **M8-06 外部写入纪律**: Issue #6／PR #7 均 OPEN（未合并未关单）＝DEV-023「仅开」边界严格执行；
   主仓分支未推送。

## 4. 过程纪律核对

- 单写者: 唯一写入者统筹对话；实现 5 线程 KimiCode 委派＋E2E 编排统筹亲做（M4-05 先例）✓
- 先红后绿: 5 个从零建包沙箱全部先红后绿（契约缺模块红）✓
- 严禁静默删测: 无既有用例删除；新契约全留痕 ✓
- 验证者独立性: Kimi 本轮 5 例统筹缺陷抓捕（#7 双例＋#9/#10/#11）＋M8-06 统筹自查 4 项修复
  （哈希双前缀、schema-clean、Leg B 模型、第 12 例 shell 拼接）——缺陷双向流动 ✓
- 审计工具演进: M8 正则扩展＋评审门泛化（M7+ 用评审独立用例门，余红白名单 {R04,R05,R06}，
  本阶段三者已关闭→红集空）——门逻辑经审计实测 ✓
- 粗体 DONE 盲区**二次复发**（M8 新行 reintroduced）→ 归一化脚本化（fix-bold-done 逻辑入账本
  提交说明）并在此报告记录复发教训 ✓

## 5. 已知限制（如实披露）

1. M8-06 PR #7 保持 OPEN 未合并（backlog「最多到 PR」）；浏览器级验证随 M9-01
2. 测试生成确定性规则（非 LLM）；干净快照复验的进程级演练（M8-01 backlog）由事务原子性＋
   E2E once-only 承载，真实 SIGKILL 演练随 M9
3. 依赖图传递闭包失效、LLM 生成评估、集中式多写——均按评审原判后延 M9+

## 6. 结论

**CONSISTENT（10/10 抽查全过）**: M8 六任务交付属实、E2E 双案例同 Run 验证属实、外部写入
在授权范围内且在案、证据链可离线重建。统筹独立腿判定 **PASS**——待 Codex 交叉审计腿汇合后
提交用户验收。
