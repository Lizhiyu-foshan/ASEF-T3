# M1-05 执行记录：独立 CheckRunner＋技术候选判定（跨 Harness 委派第四例）

- 任务: M1-05 ｜ 统筹/验收: OpenCode 主对话 ｜ **实现: KimiCode v1.49.0**（T3 ACP，thread `mcp:9e186ab3-d00f-4771-9bc0-7f7ee4be1009`，DEV-007）
- 时间: 2026-12-14T15:39Z ～ 15:41Z（UTC，单回合完成两模块——实现方效率较 M1-02 显著提升；T3 线程 mcp:9e186ab3 15:39:28Z 创建、15:40:38Z 完成。原文误以本地时间 23:39 标 Z，2026-12-16 据线程记录更正）
- 结论: **DONE**（沙箱 17/17＋tsc 0 错 → 主仓集成后 112 passed＋3 skip＋六包 tsc 全 0 错）

## 1. 交付物（审查后集成）

`packages/checkrunner/`：
- `src/checkrunner.ts`——runChecks：串行执行、PASS/FAIL/UNKNOWN 判定（exitCode 匹配/超时→UNKNOWN/spawn 错误→UNKNOWN）、outputHash=sha256(stdout+NUL+stderr)、可注入 runner＋真实 spawnSync 双通道
- `src/candidate.ts`——determineCandidate：空必需集拒绝；required FAIL/UNKNOWN/missing 全部阻断并列清单；**selfReport 结构性忽略**（AC-11 核心）；非必需失败记录但不阻断
- 防御性语义：runner 异常或缺 exitCode 一律 UNKNOWN（永不误判 PASS）；workspace 不存在时真实执行回退 cwd（注入 runner 不受影响）

## 2. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线 | 2 files failed（预期） |
| Kimi 单回合交付后沙箱 | 17/17＋tsc 0 错（统筹方独立复跑确认） |
| 主仓集成后 | 112 passed＋3 live skipped＋checkrunner tsc 0 错 |

## 3. AC 覆盖（分段）

- AC-11（自报成功但强制检查失败→不得候选）: 显式测试（selfReport.success=true＋unit FAIL→candidate=false）✓
- AC-12（UNKNOWN/NOT_RUN→不得候选）: UNKNOWN 与 missing 各一测 ✓
- AC-41 前置（候选展示与人工验收分离）: 判定层不含任何人工签发逻辑，候选仅由机器结果决定 ✓

## 4. 观察项

- 真实执行测试传了不存在的 workspace（C:/tmp/wt）→ Kimi 加了 cwd 回退——审查判定为合理防御（注入 runner 不受影响），记为已知行为
