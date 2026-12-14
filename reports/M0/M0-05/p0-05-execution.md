# M0-05 执行记录：取消、Server 重启恢复、代码步重入、agent 失败暂停、回执丢失（PASS）

- 任务: M0-05 ｜ 执行/写入者: OpenCode（GLM-5.3-Flash）统筹对话
- 时间: 2026-12-13T18:18Z ～ 2026-12-14T13:49:59Z（UTC）
- 状态: **P0-05 PASS**（全部子场景完成）

## 1. 取消子场景 — PASS（随 P0-04 完成）

运行中 Run（agent 步骤进行时）cancel → run=cancelled（reason 落库）、step=failed/cancelled、attempts=1 无重试；Thread 读回 interrupted＋provider/model/brief。详见 p0-04-execution.md §3。

## 2. Server 重启恢复 — PASS（2026-12-14T02:32Z）

树杀试验 Server（数据目录保留）→ 同参重启：

| 检查点 | 重启前 | 重启后 |
|---|---|---|
| Run 清单 | 5 条 | **逐条一致，状态原样** |
| 定义注册 | 3 个工作流 | 目录重载恢复 |
| 跨重启等待唤醒 | Run C 自 12-13T18:16Z 等待 | signal → completed，answeredBy/answeredAt 落库 |
| 检查点真实性 | — | bump_counter startedAt 保持重启前时刻，attempts=1 无重放 |

## 3. 代码步重入（重试/暂停/自动恢复） — PASS（2026-12-14T13:37–13:40Z）

演练定义 `m0_retry`：step 必然失败，retry 1 次（5s 指数），resumeAfter ["2 minutes"]

```
13:37:04 attempt 1 fail → 13:37:09 attempt 2 fail → pause #1（pauses=1，resumesAt=13:39:09）
13:39:09 自动恢复 → attempts 3、4 fail → pause #2（pauses=2）
13:40:26 cancel → cancelled，list 显示 "flaky (4 tries)"
```
失败原因落库、attempts 累计、resumesAt 精确排程（+2min 整）、取消即时生效。✓

## 4. agent 失败暂停 — PASS（13:40–13:46Z）

m0_agent 路由到不存在的模型（acpRegistry_kimicode + kimi-code/nonexistent-model）：

```
attempt 1（thread workflow:96ddd680…）挂起 → 自动重试一次且换新 thread（workflow:96cc25cd…）
→ attempt 2 也失败 → run=paused，detail="the agent's turn was cut short: failed"，pauses=1
→ cancel 收尾，"(2 tries)" 保留
```
关键语义：①agent 失败＝暂停而非静默死亡；②自动重试一次且换新 thread（文档"on a fresh thread"吻合）；③无效模型名被 ACP 会话接受——**agent 步骤的 timeout 是必要防线**（本夹具 5 分钟超时切断了挂起 turn）；④agent 步骤默认人工恢复（resumesAt=null），与 m0_retry 设置 resumeAfter 后自动恢复形成对照。✓

## 5. 回执丢失模拟 — PASS（13:48–13:50Z）

```
Run D（366437e6…）等待 probe_gate → withdraw → run=stopped
→ 对已停止 Run 投递 signal → "Kept until a run waits for it."（缓冲）
→ 树杀重启 Server → 读回：run 保持 stopped，缓冲信号未投递、未误投其他 Run，无状态变化
```
附注: ①`workflow signal --run <key>` 会盲缓冲（不校验地址有效性）——适配器必须使用真实 runId；②withdraw 命令返回调用瞬间的快照 JSON，实际处理在其后完成（读回为准）。✓

## 6. 结论

**P0-05: PASS**（取消 ✓、重启恢复 ✓、代码步重入 ✓、agent 失败暂停 ✓、回执丢失 ✓）
遗留: 深度故障注入（进程级 kill -9 于步骤中段、备份还原演练）留待 M3（03 表内 M3-04 范围）
