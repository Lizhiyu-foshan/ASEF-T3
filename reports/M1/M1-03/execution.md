# M1-03 执行记录：T3 接入、L0/L1 路由及预算策略（跨 Harness 委派第二例）

- 任务: M1-03 ｜ 统筹/验收: OpenCode（GLM-5.3-Flash）主对话
- **实现执行者: KimiCode v1.49.0**（T3 ACP，thread `mcp:b76a2384-e099-4361-9992-42837dc98d5a`，DEV-006）
- 时间: 2026-12-14T15:05Z ～ 15:10:56Z（UTC，两回合；T3 线程 mcp:b76a2384 15:05:53Z 创建、15:08:34Z 完成。原文误以本地时间 23:05 标 Z，2026-12-16 据线程记录更正）
- 结论: **DONE**（沙箱 33/33＋live 3/3 → 主仓集成 73 passed＋3 skipped＋四包 tsc 0 错）

## 1. 交付物

```
packages/policy/        纯函数策略引擎（零 IO，零依赖）
  src/policy.ts         classifyAction（L0-L4 动作表）、evaluate（01 §3.3 判定序）、
                        checkBudget、route（硬过滤＋稳定排序）、levelRank
packages/adapters/t3/   T3 CLI 适配器（spawnSync 数组参数，零 shell）
  src/t3adapter.ts      workflow list/show/start/cancel/signal/withdraw/questions
                        ＋审计链（每次调用含 utc/args/exitCode/durationMs/ok）
  tests/t3adapter.live.test.ts   活体验收（ASEF_T3_LIVE=1 门控）
tests/                  policy 24 断言＋adapter 9 断言＋live 3 断言
```

## 2. 委派回合（分段防限额）

| 回合 | 范围 | 结果 |
|---|---|---|
| STAGE 1 | src/policy.ts | 24/24 policy 测试＋tsc 干净（适配器缺失错误为预期） |
| STAGE 2 | src/t3adapter.ts | 9/9＋全量 33＋3 skip＋tsc 0 错 |

Kimi 报告要点：判定序严格按 SPEC（L4→H4 冻结→升级→预算→授权→放行）；classifyAction 用 null-prototype 安全查找防原型键误匹配；route 排序不突变调用方数组；审计在 finally 块记录（失败调用也留痕）；questions 解析处理 \r\n 与多空格分隔。

## 3. 统筹方验收

| 验证 | 结果 |
|---|---|
| 独立复跑全量 | 33/33＋3 skip ✓ |
| tsc | 0 错 ✓ |
| **活体验收**（ASEF_T3_LIVE=1，真实 Server 127.0.0.1:3773） | 3/3：workflowList 返回 ≥5 个真实 Run、questions 数组、审计链 ≥2 条全 ok ✓ |
| 主仓集成后全量 | 73 passed＋3 skipped（live），exit=0 ✓ |
| 四包 typecheck | 全 0 错 ✓ |

## 4. M1-03 完成条件核对（03：只读任务有引用、权限扩张被拦、实际调用可追踪）

| 条件 | 实现/测试 |
|---|---|
| 只读任务有引用 | L0 自动 ALLOW（AC-01）＋适配器审计链逐调用可追溯 ✓ |
| 权限扩张被拦 | 升级路径（AC-10）：L1 计划→L2 动作＝REQUIRE_HUMAN/H2＋escalated；旧 L1 授权不复用（level L1 授权对 L2 动作无效）✓ |
| 实际调用可追踪 | 活体验收：真实 workflowList/questions 调用全记录审计链 ✓ |

## 5. 观察项与遗留

- m0_agent 式审批流（runtimeMode）与路由联动在 M1-04 沙箱续测
- 路由的"历史成功率"输入当前为静态字段，真实历史指标接入在 M3-01（能力目录）
- 审计链目前内存＋调用方可选持久化；JSONL 落盘在 M1-06 导出路径接入
- 适配器 questions 解析绑定实测文本格式——T3 升级若改格式，升级回归（NFR-20）须重验
