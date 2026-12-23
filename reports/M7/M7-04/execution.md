<!-- AUD-01 更正二（2026-12-23，统筹对话）：本文件历史内容保留原样。涉及：变更文件计数 9→10（漏计 m704-contract.test.mts；Git 为准）。
详见 reports/M7/AUD01-addendum.md（Git 留痕）。 -->

# M7-04 执行报告 — 使 CI 和安装入口如实报告失败

**任务**: M7-04（backlog docs/10a #M7-04）；评审 §7.1「框架工程优先修复」
**执行**: 2026-12-23T00:0xZ ～ 2026-12-23T00:2xZ（UTC）
**角色**: SPEC＋契约测试＋裁决＋审查＋集成 = OpenCode 统筹；实现 = KimiCode（thread `mcp:b253d105-97ac-44e7-a17a-fd52bdaa1181`，全量克隆沙箱 m704——本任务横跨 .github/scripts/config 仓库级文件，单包沙箱不适用）

## 1. 交付摘要（提交 1ef50c5，10 文件 420 行——AUD-01 更正 2026-12-23：原报告漏计 m704-contract.test.mts）

| # | 缺陷 | 修复 |
|---|---|---|
| 1 | production.sh `vitest \|\| true` 吞错 → `fail()` 打印＋`exit 1`，测试行不再吞错 | scripts/deploy/production.sh |
| 2 | typecheck/安装失败继续跑 | 同上（任一步失败立即非零退出） |
| 3 | 服务先启动后断言 | 前置断言（node/git 可用性）移至 systemd unit 写入之前 |
| 4 | CI 只枚举一层 tsconfig（adapters/t3 漏检） | `.github/workflows/test.yml`：`shopt -s globstar nullglob`＋`packages/**/tsconfig.json` |
| 5 | tsconfig.scripts.json 缺三份 E2E＋包含后 11 条诊断 | include 补 e2e-m1.ts/e2e-m4.mts/e2e-m5.mts；11 条诊断全修（见 §3） |
| 6 | validate-config.mjs 硬编码 D 盘＋浅检查 | 参数化（--schema/--config，仓库根解析）、跨字段校验（target∈allowed_targets、roles 完整、四档子集）、非零退出逐条报字段 |
| 7 | schema mode 两档 vs 合同四档 | delivery 增 `allowed_targets`（四档 enum，minItems 1）；mode/autoRollback 描述注记（autoRollback 仅功能可用，不构成 H4 授权）；example 补 allowed_targets |

## 2. 先红后绿

| 阶段 | 结果 |
|---|---|
| 契约基线（克隆沙箱） | **10 failed / 4 passed**（14 例） |
| KimiCode 交付后（统筹复跑） | 11 passed / 3 failed——**3 例全为统筹测试缺陷（第 5 例，一次三个）**，见 §4 |
| 统筹修订测试后 | **14 passed / 0 failed** |
| 全量（沙箱→主仓） | 沙箱 46 文件 0 失败；主仓 **507 passed＋3 skip 零回归**（493→507＝+14 契约例） |
| 类型检查 | `tsc -p tsconfig.scripts.json` 0 错；bash -n 语法 0 |

## 3. E2E 诊断修复明细（类型层，行为不变——统筹逐行核对 diff）

| 文件 | 诊断 | 修法 |
|---|---|---|
| e2e-m1.ts L80 | 1×TS2353 幽灵 cwd | 删除 CheckSpec.cwd（执行仍经 context.workspace，语义不变） |
| e2e-m4.mts L660 | 1×TS2554 close 回调 | `await new Promise(resolve => svc.close(cb))` → `await svc.close()`（该方法返回 Promise 且忽略回调） |
| e2e-m4.mts L760–768 | 6×TS2339 联合类型 | echo/backfill/priv 按 .ok 收窄后读 .action；失败变体诊断输出保持 undefined 语义 |
| e2e-m5.mts L66/L106–107 | 3×TS2339 | envState 存量一次＋ok 收窄；short 按 ok/code 收窄（断言布尔表达式等价） |

远端写入型 E2E 未执行（评审红线：仅类型检查）。

## 4. KimiCode 抓到统筹测试缺陷（第 5 例，一次 3 处，全部核实成立）

1. 任意 cwd 用例：子进程 cwd=scripts＋argv 相对 `scripts/validate-config.mjs` → 拼成
   `scripts/scripts/…`，模块未加载即失败。修正：入口绝对路径（"任意 cwd"语义不变）。
2. 角色夹具读 `bad.roles`：实际 roles 在 `harness.roles`（顶层无 roles）→ Object.keys(undefined) 抛错。
   修正夹具路径。
3. 断言 tsconfig ≥19：评审「19 个包清单」指 package.json 数（19），统筹误作 tsconfig 数——实际 18
   （含嵌套 adapters/t3）。修正阈值；嵌套覆盖断言保留。

三处均以独立探针核实后修订（文件内留裁决注释）。KimiCode 在不修改测试的红线内完成全部实现，
实现本身一次通过。

## 5. 边界

- production.sh 的完整 Linux 功能验证随 CI ubuntu 腿与阶段收口 E2E；本轮本地证据＝结构断言＋bash -n＋
  评审方法（步骤级行为已在契约中固化）。
- e2e-m4/m5 语义对齐（R10 后 STAGING 合同）随 M8-06 E2E 重跑，本轮仅类型层。
