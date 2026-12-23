AUD-01 历史注记（2026-12-23）：本任务时点 releaseMutex 允许 UNKNOWN 直接解锁——缺口于 M7-03 修复（RECONCILE_REQUIRED 门，提交 a3c25ac；当前 24/24 测试含对应契约）。历史 DONE 的实现缺口已闭合。

# M5-01 执行记录：生产发布闸门（生产授权／制品绑定／窗口／环境互斥）

- 任务：M5-01（前置 M4-05 DONE）；完成条件：等价环境拒绝所有过期、未登记、漂移或无决定动作
- AC：AC-09（无有效决定的生产动作被拒）、AC-43（过期/非授权/旧哈希/并发/撤销）、AC-49（未登记环境/保护缺失/换制品→零写入）、AC-51（发布权互斥＋UNKNOWN 只读对账）

## 1. 交付物

`packages/release/src/release.ts`（新增包 @asef/release，纯内存语义层）：`createProductionGate()` 九方法——registerEnvironment（窗口 ISO-Z＋开<关校验）/bindArtifact（sha256 绑定）/grantDecision（绑定 envId+digest，decisionId 首个合法）/revokeDecision（撤销阻止未执行）/requestRelease（**固定短路链**：INVALID→UNREGISTERED_ENV→PROTECTION_MISSING→UNKNOWN_ARTIFACT→ARTIFACT_DRIFT→WINDOW_CLOSED→决策校验（NO_VALID_DECISION/EXPIRED/REVOKED，取 expiresAt 最大合法者，平局取先授）→ENV_MUTEX_HELD（同 releaseId 幂等））/markUnknown（保持锁）/reconcileRelease（COMPLETED|ABSENT 解锁记 history）/releaseMutex（NOT_HOLDER）/envState（只读副本）。

## 2. 委派与验证

| 阶段 | 结果 |
|---|---|
| 红基线 | src 不存在 → 1 file failed（预期） |
| Kimi 交付 | thread `mcp:b81a73b1`（k3.1-pro,thinking）；交付 src/release.ts＋**如实报告 13/20 并指出统筹测试 4 处缺陷**（未虚报全绿） |
| 缺陷裁定 | 统筹复核确认**全部 4 处为统筹测试缺陷**（实现与 SPEC 一致）：①C8 忽略 ARTIFACT_DRIFT 固定前置；②C9/E17/E19 双决策同 expiresAt 造成 SPEC 未定义的选择歧义；③D12/E20 对同环境双重登记（DUPLICATE_ENV 短路致窗口未设）；④D13 授予即违反 B.3（expiresAt<at 被拒不会记录，不可能出现 DECISION_EXPIRED）——**测试已修**（修正预期与构造，不改数量 20） |
| 沙箱复跑 | **20/20＋tsc 0 错** |
| 集成 | 新包 @asef/release（src/test 与沙箱 SHA256 一致）；全量 **411 passed＋3 skipped**；16 包 tsconfig＋scripts tsc 0 错 |

## 3. 环境事件（本阶段）

- PowerShell 执行策略变为 Restricted（.ps1 shim 全被拦）：工具链切换 npx.cmd/t3.cmd/node 直调（audit-stage 等脚本不受影响——其内部本就走 node 直调）；用户终端用 t3 需注意同款问题。

## 4. 边界与后续

- 灰度分批推广（AC-50/52）＝M5-02 `@asef/promote`（SPEC＋18 例已备，红基线就绪）；R8–R10 演练＝M5-03；真实生产试点需用户另行授权（ch.14）。
