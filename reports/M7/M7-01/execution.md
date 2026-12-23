# M7-01 执行报告 — 修复候选判定与被测版本绑定

**任务**: M7-01（外部架构评审改进路线，backlog docs/10a #M7-01）
**评审依据**: R01/R02/R03（评审对象 main @ e82b04a）
**执行**: 2026-12-22T15:46Z ～ 2026-12-22T16:0xZ（UTC）
**角色**: SPEC＋契约测试＋审查＋集成 = OpenCode 统筹（DEV-010）；实现 = KimiCode（T3 ACP thread `mcp:b74fe34a-3cfa-4ae5-8327-7e6950211579`，kimi-code/k3.1-pro,thinking）

## 1. 交付摘要

| 评审项 | 修复 | 实现（集成提交 ce80b60） |
|---|---|---|
| R01 · AC-12 | 必需检查显式 NOT_RUN 必须阻断候选 | candidate.ts：非 PASS 状态（含 NOT_RUN）一律进入 failed |
| R02 | 同一 checkId 结果冲突时禁止择优放行 | candidate.ts：保留全部尝试、按 checkId 分组，状态集合 >1 → conflict 阻断（与顺序无关） |
| R03 | 工作区缺失不得借用调用者目录返回 PASS；结果绑定受测版本 | checkrunner.ts：realRunner 缺失工作区 → 不 spawn、返回 UNKNOWN（errorDetail 含 workspace 与路径）；每条结果落 `subjectSha` |
| M7-01 附加 | 零例阻断／旧 SHA 阻断／CheckResult v2 | testCounts.executed===0 的 PASS 无效；期望 SHA 与结果 SHA 不一致阻断；新增可选字段 round/source/reportRef/testCounts |

## 2. 先红后绿（TDD 证据）

| 阶段 | 命令 | 结果 |
|---|---|---|
| 契约基线（沙箱 m701，实现前） | `npx vitest run` | **7 failed / 22 passed**（12 条新契约中 7 条暴露缺陷，5 条兼容性用例天然绿） |
| KimiCode 交付后（沙箱复跑，统筹独立执行） | `npx vitest run` ＋ `npx tsc -p tsconfig.json` | **29 passed / 0 failed**；tsc 0 错 |
| 主仓集成（ce80b60） | `npx vitest run packages/checkrunner` | 29 passed / 0 failed |
| 主仓全量回归 | `npx vitest run` | **470 passed ＋ 3 skip / 0 failed**（458→470＝新增 12 契约例，零回归） |
| 类型检查 | `tsc -p packages/checkrunner/tsconfig.json`；`tsc -p tsconfig.scripts.json` | 均 0 错 |
| 评审用例（独立验收） | `node --import tsx --test scripts/review/asef-review.test.mjs` | **9/23 通过**（基线 6/23；R01/R02/R03 转绿，C01–C06 不回归） |

## 3. 测试裁决记录（不静默改测）

1. **checkrunner.test.ts「real spawn: node exit 0 passes」**：原用例以不存在的 `C:/tmp/wt` 为工作区，
   依赖 realRunner 的 `process.cwd()` 回退缺陷才通过——正是 R03 指控的行为。裁决：改用真实存在的
   `process.cwd()`，保留用例本意（真实 spawn 可跑通）；文件内留裁决注释；历史版本见 git。
2. 新增契约 12 条全部标注「统筹执笔，实现方不得修改」；KimiCode 答复「未发现契约缺陷」（本轮统筹
   测试无缺陷，与 M1-04/m403/M6-01 三次被抓到缺陷的历史不同，如实记录）。

## 4. 委派过程记录

- 第 1、2 次 `t3 thread start --provider kimi-code` 失败：Provider 实例 ID 应为
  `acpRegistry_kimicode`（settings.json providerInstances 键名），模型 slug
  `kimi-code/k3.1-pro,thinking`（fallbackModelSelection 原文）；且主仓内路径解析进主项目
  （该项目 kimi 禁用）——沙箱须先 `t3 project add` 注册。第 3 次成功。教训入 05 §3。
- KimiCode 交付自述与统筹逐行审查一致：candidate.ts 全尝试分组＋全称判定；checkrunner.ts
  no-fallback＋subjectSha 全路径落章；旧用例零静默删除（其中两条 real-spawn 用例经统筹裁决改用真实 cwd——R03 缺陷依赖解除；见 §3 裁决留痕与 Git diff 两处 ctx 替换——AUD-01 更正 2026-12-23）。

## 5. 范围与边界

- 模块级 DONE：本报告证明包级行为修复＋评审用例转绿；阶段收口（M7 全部任务后）另走
  audit-stage＋双交叉审计（DEV-018）。
- M7-01 backlog 验收中的「来源/轮次/报告可查」以 CheckResult v2 可选字段（source/round/reportRef）
  类型落地；生产者侧填充属 M8-05（测试生成）范围，此处只保证判定器消费语义。
