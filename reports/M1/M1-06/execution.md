# M1-06 执行记录：EXPORT_ONLY 导出＋反馈去重＋离线校验＋M1 端到端联调

- 任务: M1-06 ｜ **实现/验收/编排: OpenCode 主对话（统筹方亲做，DEV-007）**
- 时间: 2026-12-14T15:42Z ～ 15:53Z（UTC）
- 结论: **DONE**（8/8 包测试＋主仓 118 passed＋E2E-M1 18 leg 全绿）

## 1. 交付物

`packages/export/`：
- `src/exporter.ts`——buildExportPackage（01 §9.3 子集：manifest＋changes.patch＋verification.json＋evidence/events.jsonl＋time-ledger.json＋contract.json＋可选 handoffs/decisions/change-impact）；每 artifact sha256；manifest 自哈希与**落盘字节一致**（见 §4 缺陷修复）
- `src/verify.ts`——verifyExportPackage 离线校验（manifest 完整性＋逐 artifact 哈希比对）
- `src/feedback.ts`——reportKey（规范化状态哈希）＋shouldSendReport（同状态不重发）
- `tests/exporter.test.ts`——8 断言（构建/自哈希/完好校验/篡改检出/缺失检出/键序无关去重）

## 2. 缺陷修复（自做自修，如实记录）

manifest 自哈希在构建时用了紧凑序列化、校验时读的是 pretty-print 落盘字节 → 完好包校验失败。修正：哈希对象＝落盘字节。此类"构建/校验序列化不一致"已列入后续包交付检查清单。

## 3. AC-44 结构性保证（零远端写入）

export 源码静态自检：fetch/XMLHttpRequest/axios/http.request/net.connect/WebSocket 命中数＝**0**（测试外另跑的专项检查）。导出为纯本地 fs 操作。

## 4. M1 端到端联调（E2E-M1，18 leg 全绿）

`scripts/e2e-m1.ts`（tsx 编排，真实执行无 mock）：

```
PASS contract: schema validation / EXPORT_ONLY allowance
PASS ledger: ownership + attempt reserved（SQLite 事务账）
PASS runtime: worktree created at base（隔离副本）
PASS runtime: L1 fix applied via tool gate（受限工具门内完成修复）
PASS checkrunner: mandatory check PASS（真实 spawn 执行）
PASS policy: L1 auto-approves（预算/上限内）
PASS candidate: candidate created（强制检查全过）
PASS t3: workflow started via adapter（真实 Server，新键）
PASS t3: run reached waiting（等试点开启）
PASS t3: question answered via adapter（signal 投递）
PASS t3: run completed on real server（真实 T3 终态）
PASS t3: terminal state confirmed（二次读回）
PASS export: package built with manifest（5 artifacts）
PASS export: offline verification PASS（AC-23：manifest 完整性＋逐件哈希）
PASS feedback: 首报发送 / 未变更不重发（AC-14）
PASS ledger: attempt finished SUCCEEDED（预算结算）
```

编排语义修正（联调发现）: 信号可能在等待点开启前到达而被缓冲，等待点开启后**自动投递**使 Run 直接完成——编排器接受 waiting（主动 signal）与 completed（缓冲送达）两条到达路径，均判定通过；另每次联调用独立 --key 防止历史缓冲信号串扰。此语义已记入适配器事实。

## 5. 诚实边界（供验收判定）

- E2E 的 L1"任务"为受控夹具（一次性仓库中的文件修复），非真实业务仓库缺陷——03 退出条件"真实 L1 任务"的最终判定请验收方裁量（本轮所有 leg 均为真实执行、无 mock）
- commits.bundle 未生成（EXPORT_ONLY 以 patch 可应用为准，01 §9.3 全结构在 M4 PR 路径补全）
- 通知通道（IM 等）未接入——M1-06 的"本地反馈"以反馈去重＋报告键实现，IM 适配属 M2-01
