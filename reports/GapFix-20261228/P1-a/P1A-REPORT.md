# P1-a 存量项目换执行者演练报告（沙箱角色代演，非用户亲签）

- 结论：**全部断言 PASS**（17/17）
- 签署身份声明：全部 H1/H2/H3 由沙箱角色代演器投递（`signerIdentity=SANDBOX_ROLE_PLAY_ENGINEER`，`isUserPersonalSignature=false`）。用户本人亲签次数 = **0**，沙箱代演次数 = **5**。
- 业务键与任务：全程同一个 taskId（task-fda0449f12e0e9e1），跨修订未拆单、未重复派工；完成后 `active_task.state = ACCEPTED`、`current_revision = 2`，首末业务回执均推进至 `ACCEPTED`（首 run_id 保留）。

## 关键连续证据
1. 基线：仓内 bundle（sha256 sha256:87ec2e54ebfdc335458f5f59610af1704ad0a7eaa08e9b5bf2b90b3ccc30fbb4）+ A1 补丁恢复至真实提交 97316f7f1691d9681d4ae1f2616d006192f1f328，基线测试 exit=0。
2. 真实来源：目录源 `reset-req.md` 由运行中的 asefd 监听（PRD 状态配置 APPROVED）自动采集并经 outbox 自动启动主 Run（runId=0d02389b172b37898c7395b80a8eb30d）。
3. 旧执行者运行中改版：OpenCode 开发步骤 `dev_t_t1-reset-account-validation_r1_a1_w0_p0` 处于 running 时写入 revision 2；asefd 采到修订 2 后，主流程原子撤销旧许可 permit-9d84ff739dcd10a3（revoked_at_ms=1798472398019），修订前进只登记 CHANGE_RECORDED_AWAITING_DECISION 不另派开发。
4. 迟到旧结果强交拒收：撤权后完成的真实子进程时间戳 1798472404458 强交旧 permit/旧 revision，守卫返回 code=STALE_REVISION_RESULT，reasons=["STALE_REVISION_RESULT: candidate revision 1 != current approved 2","PERMIT_REVOKED: write permit already revoked","LATE_RESULT_AFTER_REVOCATION: finished at 1798472404458 after permit revoked at 1798472398019"]。
5. 跨目录与保护测试写拦截：越界 diff 在 integrateAndVerify 返回 INTEGRATION_OR_SCOPE_REJECTED（boundaryOk=false），集成目录 porcelain 为空（未污染）。
6. 旧进程停写读回：t3 workflow cancel 后 Run 状态=cancelled，线程 activeRunId 读回全部=null（3 条线程读回）。
7. 只改配置换 Harness 接管：r1 implementer=opencode → r2 implementer=acpRegistry_kimicode，配置除 implementer 外逐字一致；新 Run 经 continueFromRun 三道硬护栏（旧 Run 已终态、修订=2、未撤许可=0）接管。
8. 新修订机器验收：Kimi 开发 + OpenCode 只读评审（crossHarnessVerified=true），独立解包 bundle 后受保护测试 5 项通过、存量回归 test/server.test.js + a1-protected.test.js exit=0。

## 复验命令
- `node --import tsx scripts/init-repair-demo-baseline.mts --target <新目录> --with-a1`
- `node --import tsx scripts/p1a-switch-harness-drill.mts`
- `git clone "C:\Users\home\AppData\Local\Temp\opencode\p1a-runs\p1a-my7fttuu\r4-work\runs\task-fda0449f12e0e9e1-e06e210d\export\task-fda0449f12e0e9e1-f111a8d56d.bundle" <干净解包目录> && git -C <干净解包目录> checkout --detach f111a8d56d1d47b73e93f88dccc36b9cbf414ed6`
