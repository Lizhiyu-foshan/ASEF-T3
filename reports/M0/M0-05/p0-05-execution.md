# M0-05 执行记录（部分）：取消与 Server 重启恢复（PASS）；其余待做

- 任务: M0-05 ｜ 执行/写入者: OpenCode（GLM-5.3-Flash）统筹对话
- 时间: 2026-12-13T18:18Z ～ 2026-12-14T02:33:55Z（UTC）
- 状态: **重启恢复＋取消子场景 PASS**；代码步重入注入、agent 失败暂停/恢复、模拟回执丢失待做

## 1. 取消子场景 — PASS（随 P0-04 完成）

- 运行中 Run（agent 步骤进行时）收到 cancel → run=cancelled（reason 落库）、step=failed/cancelled、attempts=1 无重试
- Thread 读回：interrupted + provider/model/brief 全部可读
- 详见 p0-04-execution.md §3

## 2. Server 重启恢复 — PASS（2026-12-14T02:32Z）

方法: 树杀试验 Server 进程（taskkill /T，数据目录保留）→ 以同参数重启 → 逐项读回

| 检查点 | 重启前 | 重启后 |
|---|---|---|
| Run 清单 | 5 条（cancelled/completed/waiting/stopped/completed） | **逐条一致，状态原样** |
| 定义注册 | m0_agent@1、m0_counter@1、release@1 | 由 `~/.t3/workflows` 目录重新加载（env T3CODE_WORKFLOWS 指定） |
| 跨重启等待 | Run C（3d6a96a1）自 2026-12-13T18:16Z 起等待 probe_gate | signal → "Delivered." → run=**completed**，result={bumped:1} |
| 检查点真实性 | — | bump_counter startedAt 仍为重启前时刻（2026-12-13T18:16:24.685Z），attempts=1：已完成步骤未被重放 |
| 身份读回 | — | 跨重启回答仍落 answeredBy="t3 workflow signal"＋answeredAt |

## 3. 待做子场景（下一步清单）

1. **代码步重入**: 注入一个必然失败的 step，观察 5/20/80 分钟自动重试与 resume 行为（可临时定义缩短 retry schedule 的定义验证）
2. **agent 失败暂停**: 路由到必然失败/超时的 agent 步骤，验证暂停与 `workflow resume` 起新尝试
3. **模拟回执丢失**: 信号缓冲场景已见（"Kept until a run waits for it."）；补跨重启的缓冲信号投递验证
4. 以上每次演练按 04 要求留前后快照与派发计数

## 4. 结论

- P0-05: 部分 PASS（取消 ✓、Server 重启恢复 ✓、跨重启等待唤醒 ✓）
- 整体 P0-05: 未签署，待 §3 三项
