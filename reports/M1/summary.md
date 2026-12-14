# M1 阶段汇总报告（summary）

- 阶段: M1 合同到本地交付 ｜ 报告日期: 2026-12-15（UTC，补账完成版）
- 对象: 本仓库 main @ f3fa29b（M1-01～06 全 DONE）＋ T3 v0.1.16（verified 锁）
- 统筹/验收: OpenCode（GLM-5.3-Flash）主对话（单写入者）
- 实现分工: M1-01/06 统筹对话亲做；**M1-02～05 经 T3 ACP 委派 KimiCode v1.49.0 实现**（DEV-005/006/007），统筹方预写 SPEC＋验收测试、逐行审查、集成与活体验收

## 1. 仓库现状（M1 建成物）

```
asef-t3/（main @ f3fa29b，工作树干净）
├── package.json                npm workspaces
├── tsconfig.base.json          strict（moduleResolution=bundler）
├── vitest.config.ts            全仓测试入口
├── scripts/
│   ├── bake-hash.ts            夹具自哈希烘焙
│   └── e2e-m1.ts               M1 端到端联调（18 leg）
├── config/
│   ├── t3-version.lock         verified=true（SHA-256 双核对＋双 Harness 实测）
│   └── t3-version.lock.draft   渠道史
├── packages/
│   ├── contracts/              3 份 JSON Schema（draft 2020-12）＋RFC 8785 摘要＋密钥扫描（23 tests）
│   ├── ledger/                 SQLite 事务账：单写者/单 ACTIVE/消费一次/证据链/投递去重/时间账/发布锁（17 tests）
│   ├── policy/                 L0-L4 分级＋H 门判定序＋预算检查＋路由硬过滤（24 tests）
│   ├── adapters/t3/            T3 CLI 适配器：数组参数 spawn＋JSON 解析＋全调用审计链（9 tests＋3 live）
│   ├── runtime/                worktree 隔离＋路径安全（junction/ENOENT 逃逸检测）＋工具门＋文件检查点（22 tests）
│   └── checkrunner/            独立检查执行器＋候选判定（selfReport 结构性忽略）（17 tests）
├── workflows/                  T3 定义：m0-counter / m0-agent / m0-retry / m0-asktimeout
├── reports/M0|M1/              全部执行记录
└── docs/05                     交接卡＋24 条日志＋DEV-001～007＋ADR-DEV-01
```

测试总量：**118 passed＋3 live skipped**（live 需真实 Server，默认 skip）；五包 tsc strict 全 0 错。

## 2. 能力矩阵（M1 建成能力 ↔ 测试证据）

| 能力 | 包 | 关键语义（实测） | 测试 |
|---|---|---|---|
| 合同校验（缺验收/越权字段/revision 越界拒绝） | contracts | strict schema＋目标额度检查 | contract.test 7 |
| 摘要绑定（RFC 8785） | contracts | contract/event 自哈希排除＋篡改检出 | digest.test 7 |
| 密钥扫描（AC-22 前置） | contracts | 5 模式＋JSON path 定位 | secretscan.test 5 |
| 单写者/单 ACTIVE/epoch | ledger | OWNERSHIP_CONFLICT/EPOCH_MISMATCH/ATTEMPT_ACTIVE_EXISTS | ledger.test |
| 消费一次 | ledger | 条件 UPDATE＋部分唯一索引双保险 | ledger.test |
| 证据链 | ledger | sequence 顺序＋previous_hash 链＋UNIQUE | ledger.test |
| 投递去重（AC-18 前置） | ledger | created/false/DELIVERY_CONFLICT | ledger.test |
| 时间账（AC-29 前置） | ledger | 6 类别＋J0-J3 CHECK＋汇总 | ledger.test |
| 发布互斥（AC-51 前置） | ledger | 复入/异 run 冲突/释放 | ledger.test |
| 风险分级（AC-10 核心） | policy | 5 类动作表＋UNKNOWN_ACTION；L1 授权对 L2 动作无效 | policy.test 6 |
| 门判定序 | policy | L4 DENY→H4 冻结→升级 H2→预算 H2→授权 H2→L0/L1 ALLOW | policy.test 13 |
| 路由硬过滤 | policy | 健康/授权/上限过滤＋四键稳定排序 | policy.test 2 |
| T3 调用审计 | adapters/t3 | 每调用 utc/args/exitCode/durationMs/ok（finally 落痕） | adapter.test |
| T3 真实通道 | adapters/t3 | 活体验收：list/questions/审计（真实 Server） | live 3 |
| worktree 隔离 | runtime | add/remove/HEAD 校验 | runtime.test 3 |
| 路径安全（AC-20） | runtime | ..逃逸/绝对越界/UNC/junction＋ENOENT 边界 | runtime.test 6 |
| 工具门（AC-21） | runtime | 工具缺省拒绝＋逃逸拒绝＋内容字面处理＋超时 | runtime.test 9 |
| 检查点（AC-15 前置） | runtime | 快照/校验（篡改检出）/恢复（不删多余）/列表 | runtime.test 4 |
| 强制检查四态 | checkrunner | PASS/FAIL/UNKNOWN（超时与 spawn 错）/真实执行 | checkrunner.test 9 |
| 候选判定（AC-11/12/41） | checkrunner | selfReport 忽略；UNKNOWN/missing 阻断；空集拒绝 | candidate.test 8 |
| EXPORT_ONLY 包（AC-44） | export | §9.3 子集＋逐件 sha256＋零网络 API 结构自检 | exporter.test |
| 离线校验（AC-23） | export | manifest 完整性＋篡改/缺失检出 | exporter.test |
| 反馈去重（AC-14） | export | 同状态不重发 | exporter.test |

## 3. M1 任务与检查核对

| 任务 | 状态 | 报告 |
|---|---|---|
| M1-01 工作区/合同/事件 Schema | DONE | reports/M1/M1-01/execution.md |
| M1-02 事务账/单主 Run/证据索引/计时 | DONE（Kimi 实现） | reports/M1/M1-02/execution.md |
| M1-03 T3 接入/L0-L1 路由/预算 | DONE（Kimi 实现） | reports/M1/M1-03/execution.md |
| M1-04 隔离副本/受限工具/检查点 | DONE（Kimi 实现） | reports/M1/M1-04/execution.md |
| M1-05 CheckRunner/候选判定 | DONE（Kimi 实现） | reports/M1/M1-05/execution.md |
| M1-06 EXPORT_ONLY/反馈/离线 | DONE（统筹亲做） | reports/M1/M1-06/execution.md |

## 4. E2E 端到端联调（M1 退出条件演练）

18 leg 全绿（scripts/e2e-m1.ts，真实执行无 mock）：
contract 校验 → 目标额度 → ledger 所有权/Attempt 预留 → worktree 隔离 → 工具门 L1 修复 → 强制检查 PASS → 策略 ALLOW → 候选成立 → **真实 T3 Run（启动/等待/信号/完成，经适配器）** → EXPORT_ONLY 包（5 artifacts）→ 离线校验 → 反馈去重（首发/不重发）→ Attempt SUCCEEDED

编排语义发现（已固化）：信号可能在等待点开启前到达而缓冲，等待点开启后自动投递使 Run 完成——编排器接受 waiting（主动 signal）与 completed（缓冲送达）两条路径；每次联调使用独立 --key。

## 5. 工程决策与教训（详见 05 §5/§3）

- 工具链：npm workspaces＋Vitest＋tsx（ADR-DEV-02）；moduleResolution=bundler
- 跨 Harness 委派协议：统筹预写 SPEC＋验收测试 → Kimi 沙箱实现 → 统筹逐行审查＋集成＋活体验收（三次委派全部成功）
- 环境坑沉淀：PS5.1/cmd 引号剥离→spawn 数组参数＋node 直调；vite 不解析 node:sqlite→createRequire；git clone autocrlf→统一 false；PS 记账块必须回读验证（本轮补账教训）
- Kimi 请求限额→分段回合＋优先级指令（checkrunner 先行）

## 6. 诚实边界（供验收裁量）

1. E2E 的 L1 任务为**受控夹具**（一次性仓库文件修复，全 leg 真实执行无 mock）；"真实业务仓库 L1 缺陷修复"需在真实样例仓库演练——是否本轮补做请验收裁量
2. AC-13/AC-18/AC-29/AC-44/AC-02 为分段验证（schema/模块级已测），全链闭环判定在 M1 验收＋M2 续测
3. 角色级授权拒绝（P0-03 遗留）与进程级 kill 注入（M3-04 范围）未测
4. commits.bundle 与 §9.3 全结构（含 evidence/ 分流、报告引用）在 M4 PR 路径补全

## 7. M2 准入建议

**建议：准入 M2-01（四源接入）**，条件与 DEV-004 一致（本地隔离＋EXPORT_ONLY）。四源接入需要用户提供：源实例（IM/纪要/日志/Bug 入口各一）＋授权范围＋负责人＋数据域与留存期配置（01 §11.3 准入表）。真实业务仓库 L1 全链建议并入 M2-01 验收或单独排期。
