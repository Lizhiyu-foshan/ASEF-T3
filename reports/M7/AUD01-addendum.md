# M7 回溯性补记（AUD-01 二测触发，2026-12-23，统筹对话）

针对 cross-audit-M7-20261223T160858.md 三项 FAIL。本补记不改动历史内容。

## A1. M7-04「报告称九文件，Git 实为十」

统筹报告笔误：1ef50c5 实改 10 文件（.github/workflows/test.yml、config×2、production.sh、
e2e×3、validate-config.mjs、tsconfig.scripts.json、m704-contract.test.mts）——报告漏计
m704-contract.test.mts 本身。Git 为准，报告计数更正为 10。

## A2. M7-05「51 vs 55」

51/51 为**集成时点 m705 沙箱总数**（既有 ledger.test 8＋handover.test 2＋既有 handover
契约例 29＋新增契约 12＝51）；Codex 数的 31＋24＝55 为**当前主仓按包分布**。**归因二次更正（AUD-01 二测 2026-12-23）**：Codex 证实 git diff 8a8f795..HEAD 于两测试目录为空——55 在 8a8f795 时点即已成立，与 51 之差并非「后续阶段新增」，而是**沙箱未复制主仓全部测试选择**（统筹原归因错误，特此更正）；两计数均为真实测量（沙箱子集 vs 主仓全集）。

## A3. Stage summary「24 包配置计数＋UTC 时戳」

1. tsconfig 计数：M7 收口时点实际为 **20**（18 既有＋effects＋drafting）；「24」为统筹将
   后续阶段（planning/testgen/delivery/observation）的计数误提前引用——第三次同源计数错误
   （前两次：19 包清单误作 tsconfig 数、18/19）。二次更正（Codex 口径核对）：M7 收口时点＝**18 包级＋2 根＝20 总**（「19 包清单」系 package.json 清单数，非 tsconfig 数）；当前 HEAD＝24 包级。
2. **UTC 时戳系统性误标披露**：M7/M8/M9 账本行与报告中「00:xxZ／01:xxZ／02:xxZ／03:xxZ」
   实为本地时间（UTC+8）误标 Z——真实 UTC 为该值减 8 小时（如 00:45Z 实为前日 16:45Z，
   与 Git 提交时刻一致）。账本已有「一律取 UTC」规则，M7–M9 行违反；自本补记起新行一律
   以 Date ISO 实测记录，历史行不改动（原始值保留＋本披露为准）。
