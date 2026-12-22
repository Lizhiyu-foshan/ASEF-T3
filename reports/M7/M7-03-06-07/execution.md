# M7-03 / M7-06 / M7-07 执行报告（批次 2 合并）

**任务**: M7-03（R12/R13/R17）＋M7-06（R16）＋M7-07（R14/R15）
**执行**: 2026-12-23T00:3xZ ～ 2026-12-23T00:4xZ（UTC）
**角色**: SPEC＋契约＋裁决＋审查＋集成 = OpenCode 统筹；实现 = KimiCode 三线程并行（DEV-010）：
- M7-03: `mcp:4bef739b-3acc-464c-aa2a-f21e1e0ab324`（部分树沙箱 m703：release＋promote＋staging 依赖＋HTTP 服务）
- M7-06: `mcp:2f605db8-9e56-4f6a-9423-c07a6ddbd79f`（单包沙箱 m706：t3adapter）
- M7-07: `mcp:52ba8859-fa00-48b1-8c40-cdb1610bb68b`（单包沙箱 m707：meter）

## 1. 交付摘要（集成提交 a3c25ac）

| 任务 | 评审项 | 修复 |
|---|---|---|
| M7-03 | R12 · AC-51 | `releaseMutex` 在 `active.state === "UNKNOWN"` 时拒绝（`RECONCILE_REQUIRED`），不解锁不清状态——只能经 `reconcileRelease(COMPLETED/FAILED)` 解除；正常 ACTIVE 持有人解锁不回归 |
| M7-03 | R13 · AC-50 | `readback` 成功为本批落凭据 `{batchIndex, digest}`；`advance` 校验索引＋摘要双匹配，缺凭据 → `READBACK_REQUIRED` 不动 currentIndex；推进即消费凭据（旧读回不放行新批）；摘要不符 STOPPED 且不留凭据 |
| M7-03 | R17 | staging 服务部署改为：随机同目录临时文件 → 从临时文件重算摘要 → registry 校验通过后原子 `rename`；拒绝路径删临时文件返回 409——**最终文件字节不变、零临时残留**（契约含逐字节核验＋目录精确断言）；同字节重部署幂等保留 |
| M7-06 | R16 · AC-22/69 | signal 载荷在审计轨迹中以确定性受控引用 `redacted-payload:sha256:<16hex>` 存储受限原文永不保留；**CLI 实参不变**（真实链路完整）；其余命令轨迹不受影响 |
| M7-07 | R15 · AC-29 | `recordAttempt` 的 `modelWaitMinutes` 入账：attempt 留档＋累加任务总量（与 `recordModelWait` 合计）；等待不进人工分钟、不进收益分母 |
| M7-07 | R14 · AC-30/31 | 任务级判定样本＝任务贡献 1（有 ACCEPTED/DONE 尝试），不再按尝试次数凑数——单任务 3 次 ACCEPTED → UNPROVEN；新增 `computePilot()`：去重 acceptedTasks/doneTasks＋试点级判定链（门槛→违约→净节省） |

## 2. 先红后绿

| 沙箱 | 基线（实现前） | 交付后（统筹独立复跑） |
|---|---|---|
| m703 | 5 failed / 44 passed（49） | 裁决后 **49/49**＋tsc 0 |
| m706 | 4 failed / 1 passed（5；旧套 14 例中） | 测试修正后 **14/14**＋tsc 0 |
| m707 | 10 failed / 17 passed（27） | **27/27**＋tsc 0 |
| 主仓全量 | — | **530 passed＋3 skip 零回归**（507→530＝+23 契约例） |
| 评审用例 | 14/23 | **20/23**（R12–R17 六项转绿；余红 R04–R06＝M8 范围，拓扑如此） |
| 类型检查 | — | release/promote/meter/t3adapter/scripts 五目标 tsc 0 错 |

## 3. 裁决与协作记录

1. **promote D16/D17 语义冲突（KimiCode 按红线正确上报，拒绝静默满足）**：两例旧流程缺首批评回，
   与 R13「每批 advance 前须本批有效读回」直接冲突。裁决：补读回（保留用例原意「全流程可完成」），
   文件内留注。KimiCode 如实拒绝谎报 0 failed——**诚实优先于绿**，符合框架纪律。
2. **meter D17/D18/D19 统筹预先裁决改写**：单任务多次尝试→去重任务口径＋试点接口（R14 正是评审
   指控场景）。文件内留注，历史见 git。
3. **Kimi 抓统筹测试缺陷第 6 例**（m706）：轨迹参数选择器漏 `workflow` 首参 → 误取。修正为受控
   引用形态直接选择（对参数顺序稳健）。
4. **Kimi 指出统筹 R17 残留断言覆盖缺口**：负向过滤 `!startsWith("sample")` 会漏检
   `sample.tmp-*` 泄漏——采纳，改正向精确断言 `listing === ["sample"]`。

## 4. 边界

- M7-06 backlog 的其余交付（按步骤授权、离线验证器）为 M8-01/M8-05 链路范围，本轮按评审 R16
  只做数据保留行为（SPEC 明示）。
- M7-07 backlog 的阶段卡片/证据绑定随阶段收口由统筹评估；meter 口径已与 FROZEN 对齐，
  reports/M6 历史账本按评审明示保持原样（更正列不改人工分钟差额）。
- staging-service 为验收基础设施（统筹维护件），本轮经 KimiCode 委派修复并在主仓回归
  （e2e-m5 重跑时随 STAGING 合同对齐，见 M7-02 报告边界）。
