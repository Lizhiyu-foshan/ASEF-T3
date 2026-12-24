# Codex CLI Fix Delegation — AUD-01 M3–M9 final remediation
# 授权: 用户 2026-12-23「如果三轮还没能修复的，可以提交codex cli直接修复」（AGENTS.md §2.7a）
# 任务: 修复交叉审计发现的全部「无需用户决策」项（16 项分诊后剩余的可执行项）

## 修复清单（按阶段）

### M4
1. reports/M4/summary.md 行 22：STAGE 2 计数改「10 执行／7 留证（3 项未录——AUD-01 更正）」
2. reports/M4/summary.md 行 54：staging-data 路径改 M4-05/staging-data/（116b64a 已跟踪）
3. reports/M4/AUD01-addendum.md §A2.2：「未入库」→「已跟踪入库于 116b64a」
4. reports/M4/M4-05/execution.md STAGE 3 标题：移除误贴的「7 留证」注记（该注记属 Stage 2；Stage 3 实际 JSON 保存 10/10）

### M5
5. scripts/e2e-m5.mts：已修复（读回门＋窗口采样）——验证 16/16 PASS 保持
6. reports/M5/M5-03/execution.md：AC-55 行口径已更正——验证一致性
7. reports/M5/coverage-matrix.md：AC-50/51 行历史缺口闭合注记——验证

### M7
8. reports/M7/M7-04/execution.md：文件计数 9→10 已更正——验证
9. reports/M7/M7-05/execution.md：51 例＝沙箱子集口径已更正——验证
10. reports/M7/AUD01-addendum.md §A2：归因二次更正已入库——验证

### M8
11. docs/05 §3 M8 收口行：「同一 Run」→「同键新宿主 Run」；「14 阶段」→「15 阶段」
12. reports/M8/summary.md §1/§4：残留「同 Run」「14 阶段」清零
13. reports/M8/M8-06/execution.md：残留旧声明清零
14. gh 只读核实 PR #7 (OPEN) + Issue #6 (OPEN) 当前远端状态 → 结果写入 external-writes.json

### M6
15. reports/M6/AUD01-addendum.md：「与账本一致」→「现行 meter 回放实测 7；留存账本记 0（R15 缺陷时代）——两数值分属缺陷前/后实现」
16. reports/M6/M6-02/evidence/meter-replay.mts：pre-freeze 尝试注释已在案——验证

## 验收标准
- 修改后各阶段交叉审计重跑：目标 ALL PASS 或仅剩「已披露限制」dated 注记
- 全量 Vitest 保持 626+/3 skip 零回归
- 不改动任何 tests/ 文件；不加依赖；不伪造历史证据

## 输出
逐项修复清单＋验证结果＋剩余（如有）不可修项清单
