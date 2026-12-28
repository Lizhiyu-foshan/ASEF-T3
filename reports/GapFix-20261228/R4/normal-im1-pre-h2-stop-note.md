# 记录：IM 归档第一次 Run 在 H2 前工程停下的原因与处置（保留全部已签记录、不隐藏）

- 记录时间（UTC）：2026-12-28T09:32:00Z 前后（取消与停机命令在同一分钟内执行）
- 实验台：`D:/ASEF-T3/sandboxes/formal-r4-normal-im`（隔离 T3 端口 38941；进程已停，`t3home` 数据库与日志完整保留在磁盘）
- Run：`6d382e3aaf2e1006e8220343c865d330`（任务 `task-c59176dc2b12b009`，业务键 `bk:BK-IM-ARCH-100`）
- 已完成并保留的用户亲签记录（在 `t3home/formal-human-decisions-audit.jsonl`）：
  - 3 条澄清问题：第 1 条用户自定义规则原话（`reason` 完整携带）、第 2 条附件本体存入（用户原选）、第 3 条自动生成+可后置合并（用户原选）；
  - H1 `h1_gate_r1`：用户本人选择 `approve`（投递 `Delivered.`）。规格发布在 `specs/r4-formal/task-c59176dc2-dfb06cd3/r1/`。
- 在 H2 处停下（未向用户发 H2 卡、H2 未签、从未进 H3）的原因（统筹 H2 前质量预检发现）：
  1. 测试角色生成的 `expect.jsonSubset` 里写了 `{{step0.archive.archiveId}}` 模板引用，而 `packages/testgen/src/structured-compiler.ts` 编译时只对 `path`/`body` 调用了 `substitute`，`expect` 未调用——会把模板字面字符串与真实随机 ID 做相等比较，导致测试**不可通过**。
  2. 规格附件接口用了 `multipart/form-data`，而 R5 测试 `http` 步骤只发 JSON，测试角色退化为只传文件名 `{"file":"chat-logs.xlsx"}` 却断言文件类型/大小，无法真实验证文件本体。
- 处置（TDD 与最小修改）：
  - 修复 `structured-compiler.ts`：对 `st.expect` 同样经 `substitute(st.expect, results)` 替换后再断言（`http` 与 `http_concurrent` 两处）；新增 `packages/testgen/tests/r5-expect-substitution.test.ts`（正例通过、反例不匹配仍判 FAIL，证明未放松判错）。
  - 真实 RED→GREEN 证据：`reports/GapFix-20261228/r5-expect-sub-true-red-green.json`（旧编译器跑同一测试 `exit=1 / fail=1`，修后 `exit=0 / pass=1`）；相关回归 `r5-expect-substitution`＋`r5-testgen-alignment`＋`s02` 共 **27/27 PASS**（`r5-expect-sub-green2.log.txt`）。
  - 工作流设计模板明确附件用 JSON `fileName`+`contentBase64` 契约（不用 multipart），测试模板明确 `expect` 支持 `{{stepN...}}` 模板引用且禁止写死占位 ID。
  - 随后干净取消本 Run（读回 `cancelled`、`activeRunId: null`）并停止本实验台所有进程，重新起全新干净实验台开展用户亲签正式 R4 正常任务。旧目录与 `specs/r4-formal/task-c59176dc2-dfb06cd3/r1` 原样保留不覆盖。
