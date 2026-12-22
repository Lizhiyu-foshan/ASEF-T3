# 统筹对话独立交叉审计报告（M7 阶段）— OpenCode 独立腿

- 审计方: OpenCode 统筹对话（GLM-5.3-Flash）——独立于 Codex 交叉审计腿（DEV-018 双审计）
- 审计时刻: 2026-12-22T16:51:42Z（UTC）
- 被核对对象: main @ d1b230f（工作树仅含审计报告新文件，符合审计输入约定）
- 审计范围: M7 全部 7 任务（M7-01～07）＋阶段收口材料
- 方法: 账实核对（提交↔账本↔证据文件）＋测试独立复跑＋门禁输出复核＋定向抽样

## 1. 账实核对（账本声明 vs 仓库实际）

| 核对项 | 账本声明 | 实际 | 判定 |
|---|---|---|---|
| M7-01 集成提交 | ce80b60 | git log 含 ce80b60（M7-01 candidate adjudication…） | 一致 |
| M7-02/M7-05 集成提交 | 8a8f795 | git log 含 8a8f795（M7-02 + M7-05…12 files changed） | 一致 |
| M7-04 集成提交 | 1ef50c5 | git log 含 1ef50c5（M7-04…10 files changed） | 一致 |
| M7-03/06/07 集成提交 | a3c25ac | git log 含 a3c25ac（M7-03 + M7-06 + M7-07…12 files changed） | 一致 |
| 工件入库 | docs/10＋docs/10a＋scripts/review 三件 | 三文件存在且非空 | 一致 |
| 证据报告 | reports/M7/ 五份 execution.md＋summary.md | 六文件全部存在且非空 | 一致 |
| 任务状态 | docs/05 §2 七行 DONE（含限定说明） | 七行 DONE＋各含 reports/M7/ 证据路径 | 一致 |

## 2. 测试独立复跑（本审计执行，不引用历史声明）

| 复跑项 | 命令 | 结果 |
|---|---|---|
| 四受影响包（release/promote/meter/adapters-t3） | `npx vitest run packages/release packages/promote packages/meter packages/adapters/t3` | **88 passed＋3 live skip / 0 failed** |
| 评审独立用例（M7 验收门） | `node --import tsx --test scripts/review/asef-review.test.mjs` | **pass=20 fail=3；红集恰为 {R04,R05,R06}（M8 范围，拓扑如此）** |
| 全量套件 | audit-stage 门内执行 | exit=0；530 passed＋3 skip；与卡片声明 530 一致 |
| 类型检查 | `tsc -p tsconfig.scripts.json --noEmit` | 0 错（含三份 E2E 入口——评审「扩大检查」要求即此） |
| 机械核对 | `npx tsx scripts/audit-stage.mts M7` | **ALL PASS 19/19**（报告 reports/audit/M7-20261222T165016.md） |

## 3. 定向抽样（防"测试绿但行为错"）

1. **R12 抽样**（release.ts 逐行）: `releaseMutex` 在 `active.state === "UNKNOWN"` 分支先于
   `appendHistory` 返回 `RECONCILE_REQUIRED`——无状态突变；正常 ACTIVE 解锁路径未改。
2. **R13 抽样**（promote.ts 逐行）: 凭据 `{batchIndex, digest}` 三重校验（存在性/索引匹配/摘要匹配）
   → `READBACK_REQUIRED`；advance 成功先 `delete readbackCredential` 再迁移索引——旧凭据不可跨批。
3. **R17 抽样**（staging-service.mts 逐行）: 随机同目录临时文件 → 从临时文件重算摘要 →
   registry 校验 → 成功 `rename`／拒绝 `unlink`＋409；异常路径 `unlink().catch` 清理。
   契约含逐字节磁盘核验＋`readdir === ["sample"]` 精确断言（采纳 Kimi 指出的负向过滤缺口后强化）。
4. **R16 抽样**（t3adapter.ts 逐行）: runner/spawn 收原始载荷（真实链路完整），仅 trail 副本替换为
   `redacted-payload:sha256:<16hex>`；非 signal 命令轨迹不受影响（契约断言 `["workflow","list","--json"]` 原样）。
5. **R14/R15 抽样**（meter.ts 逐行）: attempt 留档 modelWaitMinutes＋累加总量（L267-273）；
   任务级样本 `taskSamples = (accepted>0 || done>0) ? 1 : 0`（L354）；computePilot 判定链
   门槛→违约→净节省（L398-455）与 FROZEN AC-30/31 对齐。

## 4. 过程纪律核对

- 单写者: 全轮唯一写入者为统筹对话；实现 7 线程全部 KimiCode 委派（DEV-010）✓
- 先红后绿: 7 个沙箱均录得实现前红基线（7/7/5/10/9/4/10 红）并留存于 reports/M7 各 execution.md ✓
- 严禁静默删测: 5 处与基线冲突的既有用例全部文件内留裁决注释＋git 历史（prpolicy×3、promote×2、
  meter×3、checkrunner×1——其中 meter/promote 改写由 KimiCode 上报冲突触发）✓
- 验证者独立性的实证: KimiCode 六例统筹测试缺陷抓捕（第 4/5×3/6 例）＋一次拒绝谎报全绿
  （D16/D17 冲突如实上报）——实现方持续能对统筹说"不"，双角色制未被架空 ✓
- 审计盲区修复: 账本 13 行 `**DONE**` 粗体格式逃逸 findDoneRows 证据核对（M4-03/05、M6-03 等
  历史行曾因此漏检）——本轮归一为可审计纯文本格式，事实内容未变 ✓

## 5. 已知限制（如实披露）

1. R04–R06 未关闭（M8-02/M8-04 范围，backlog 拓扑如此；评审 §8 M7 退出条件不含此三项）
2. M7-06 仅 R16；按步骤授权与离线验证器随 M8-01/M8-05
3. production.sh 的 Linux 功能验证依赖 CI ubuntu 腿（本地证据＝结构断言＋bash -n）
4. e2e-m4/m5 演练脚本与 STAGING 合同的语义对齐随 M8-06 重跑
5. 进程级杀进程交接演练（M7-05 backlog"提交前后杀进程"）由 SQLite 事务原子性机制保证＋契约
   回滚用例覆盖；真实进程级演练随 M8-01 正式 Workflow E2E

## 6. 结论

**CONSISTENT（10/10 抽查全过）**: 账、实、测试、门禁、过程纪律五条线均与账本声明一致；
M7 阶段七项任务交付属实、验收证据可查账复核。统筹独立腿判定 **PASS**——待 Codex 交叉审计腿
结论汇合后（DEV-018 双审计），提交用户验收。
