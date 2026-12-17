# M4-02 执行记录：受控合并、读回与按 merge SHA 构建（模块层）

- 任务: M4-02（前置 M4-01 已满足）｜ **实现: KimiCode v1.49.0**（T3 ACP，沙箱 D:\ASEF-T3\sandboxes\m402，T3 项目 463026d2）｜ SPEC＋验收测试: OpenCode（统筹对话执笔，16 例先红）
- 时间: 2026-12-17T15:4xZ 首回合触限额（零写入，thread mcp:8f3a08d4）～ 16:1xZ 全新线程重试交付（thread `mcp:ac6e5201-7354-4262-a3ee-f5c3f321a8de`，252 秒）～ 16:3xZ 审查＋集成
- 结论: **DONE（模块级）**——沙箱 16/16＋tsc 0 错（统筹方独立复跑）→ 集成为 `@asef/mergectl` → 全量 **346 passed＋3 skipped**；10 个 tsconfig 0 错

## 1. 交付物

`packages/mergectl/src/mergectl.ts`（新增包 @asef/mergectl，纯内存状态机，零依赖仅 node:crypto）：

| 能力 | 机制 | AC |
|---|---|---|
| 合并键 | `mergeKey`＝SHA-256（canonical JSON{prId, headSha}），确定性 | AC-16 |
| 受控合并 | `dispatch`：IDLE/FAILED→执行（SUCCESS→MERGED 记录 mergeSha；RESPONSE_LOST→MERGE_UNKNOWN）；MERGED→`ALREADY_MERGED`（合并一次）；UNKNOWN→阻断盲目重发 | AC-47 |
| 读回对账 | `reconcile`：MERGE_SHA 读回→MERGED（补证不二次合并）；ABSENT→FAILED（可重试）；PROBE_UNKNOWN→STILL_UNKNOWN | AC-47 |
| 构建追溯 | `recordBuild`：仅 MERGED 后可构建；`SHA_MISMATCH`（制品绑定真实 merge SHA）；`ALREADY_BUILT` | AC-47 |
| 发布门 | `recordRelease`：`NO_BUILD_NO_RELEASE`（无构建不发布）；`ALREADY_RELEASED` | AC-47 |

`packages/mergectl/tests/mergectl.test.ts`（16 例合同测试；沙箱与主仓逐字节一致）。

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线 | src 不存在 → 1 file failed（预期） |
| Kimi 交付后沙箱 | **16/16＋tsc 0 错**（统筹方独立复跑确认） |
| 主仓集成 | 全量 **346 passed＋3 skipped**；9 包＋脚本 tsc 0 错 |

## 3. 审查记录

- 逐行审查：状态机与错误码与 SPEC 逐字一致；无 IO、无方向分支。
- 委派前/后 SPEC、tests、配置哈希未变；仅新增 `src/mergectl.ts`。

## 4. 边界与真实证据

- 本模块为事务语义层；真实远端合并由编排器执行（M4-01 已在真实仓库演示 PR 合并与 merge SHA 读回：merge commit `2447fd6`）。
- 真实"合并丢响应"场景的端到端注入演练随 M4-05 真实 STAGING 全链验证进行。

## 5. 过程记录

- 首回合（thread mcp:8f3a08d4）触及请求限额，零写入——等待限额恢复后以全新线程重试交付（限额为滚动窗口，非任务缺陷）。
