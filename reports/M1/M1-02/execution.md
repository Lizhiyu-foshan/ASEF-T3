# M1-02 执行记录：事务账、单写者约束、证据链、时间账、发布锁

- 任务: M1-02 ｜ 统筹/集成/审查: OpenCode（GLM-5.3-Flash）主对话（单写入者）
- **实现执行者: KimiCode v1.49.0**（经 T3 ACP 通道，跨 Harness 委派首例，DEV-005）
- 时间: 2026-12-14T14:36Z ～ 14:57Z（UTC；T3 线程 mcp:c7363fbc 14:44:00Z 创建、14:55:00Z 完成。原文误把本地时间 22:35-22:57 加上 Z 后缀，2026-12-16 据线程记录与提交 b6eae8f 更正）
- 结论: **DONE**（沙箱 17/17 → 主仓集成后 40/40 全绿；双包 tsc strict 0 错）

## 1. 委派协议（DEV-005）

- SPEC.md＋验收测试（tests/ledger.test.ts，17 断言）由统筹对话预写＝实现方的"合同"
- Kimi 只写沙箱 `D:\ASEF-T3-sandbox\`（T3 项目 70a38d44…）；主仓 `packages/ledger` 冻结至审查后由统筹对话集成
- 三回合推进（thread `mcp:c7363fbc-5208-4d03-8af0-217e0f970d63`）：
  - 回合 1: 全任务 → 请求限额失败（限额前零写入）
  - 回合 2（STAGE 1）: schema.sql 完成（7 表＋约束，自验 DDL）；并报告 vitest 无法加载 node:sqlite
  - 回合 3（STAGE 2）: ledger.ts 完成；如实报告 16/17＋我方测试缺陷

## 2. 交付物（经审查后集成）

`packages/ledger/`：src/ledger.ts（13.6KB，409 行）、src/schema.sql、tests/ledger.test.ts、package.json、tsconfig.json

## 3. 审查结论（统筹对话逐行审查）

- 全部 API 签名符合 SPEC；错误码精确（OWNERSHIP_CONFLICT / EPOCH_MISMATCH / ATTEMPT_ACTIVE_EXISTS / HANDOFF_ALREADY_CONSUMED / DELIVERY_CONFLICT / DEPLOYMENT_LOCK_HELD）
- 写操作全部 `BEGIN IMMEDIATE` 事务＋WAL＋busy_timeout=5000（跨连接原子性）
- 证据链：sequence=max+1、previous_hash 链式、键排序规范化哈希（SPEC 语义）
- handoff 消费：条件 UPDATE＋部分唯一索引双保险
- 观察项（可接受）: handoff 消费索引比 SPEC 字面更严格（consumed_utc 全局唯一——时间戳不同即不冲突）；minutes 用 REAL

## 4. 协作中的双向质量信号（本委派的关键收获）

- **Kimi 抓到统筹方测试缺陷**: ledger.test.ts `dbPath` 未声明（beforeAll 局部作用域）——按约不改测试，独立验证约束后如实报告 ✓
- 统筹方修正自身缺陷（dbPath 提升到模块作用域）后 17/17
- 环境事实: vite/vitest 无法解析 node:sqlite → createRequire(import.meta.url) 运行时加载（Kimi 的 ledger.ts 与统筹方测试均采用）

## 5. 验证汇总

| 阶段 | 结果 |
|---|---|
| 沙箱红基线（stub） | 1 file failed（预期） |
| Kimi STAGE 2 后沙箱 | 16/17（唯一失败＝统筹方测试缺陷） |
| 统筹方修复测试缺陷后沙箱 | **17/17 ＋ tsc 0 错** |
| 主仓集成后全仓 | **40/40（contracts 23＋ledger 17）＋双包 tsc 0 错** |

## 6. AC 覆盖说明（分段验证）

- AC-07（单写者）: ownership 唯一/冲突/epoch、attempt 单 ACTIVE、deploy 互斥——模块级已测；进程级双连接竞争在 M1-04 沙箱实测
- AC-18（重复投递只一次生效）: delivery_dedup 已测；Webhook 真实投递源在 M2-01 接入时续测
- AC-29（时间账分类）: 6 类别＋J0-J3 分级＋汇总已测；与人工基线对照在 M6 试点
