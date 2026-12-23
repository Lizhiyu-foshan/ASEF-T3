AUD-01 历史注记（2026-12-23）：本任务时点 advance() 无逐批读回强制门——缺口于 M7-03 修复（READBACK_REQUIRED＋批次凭据校验，提交 a3c25ac；当前 23/23 测试含对应契约）。历史 DONE 的实现缺口已闭合。

# M5-02 执行记录：同制品分批推广（灰度）——逐批读回／观察门／停止条件

- 任务：M5-02（前置 M5-01 DONE）；完成条件：等价环境分批推进，缺数、越限和锁冲突时停下
- AC：AC-50（H3 精确批准、同一摘要逐批读回、未达标不扩量、末批完整观察才完成）、AC-52（样本不足/指标越限→不推广，超时转 H4）

## 1. 交付物

`packages/promote/src/promote.ts`（新增包 @asef/promote，纯内存语义层）：`createPromotion({minSamples=500})` 四方法——start（批次表校验：非空/batchId 唯一/target 严格递增正整数/digest 格式；DUPLICATE 最后短路）/readback（同摘要逐批读回，不一致 → STOPPED＋READBACK_MISMATCH，终态照常允许一致读回）/recordObservation（只作用当前批：**samples<minSamples → HOLD 保持 PENDING 可补录**；metricsOk=false → METRIC_BREACH＋STOPPED；latencyOk=false → LATENCY_BREACH＋STOPPED 转 H4；达标 → OBSERVED 回 RUNNING；终态 TERMINAL）/advance（未观察 NOT_OBSERVED；终态 TERMINAL；末批完成才 COMPLETED）/state（只读副本）。

## 2. 委派事故与修正（如实记录）

- **统筹委派定位错误**：M5-02 线程误开在 m501 项目（thread start 参数沿用旧模板项目 ID）→Kimi 依 m501 SPEC 如实报告合同错位并拒绝虚报，按消息语义交付 promote.ts 初稿（17/18 红）。
- 补救：初稿移入 m502 沙箱 → **修正线程 `mcp:4a451576`**（开在正确项目 544d28e3，SPEC/tests 可见）→ 按 SPEC 重建接口/校验顺序/HOLD 语义/终态拒绝/副本快照。
- 防复发：`t3 thread start` 此后一律**路径式项目定位**（消灭 ID 转写）；"工作区不一致"申诉按派发错误信号处理。见 docs/05 §3 事故行。

## 3. 验证

| 阶段 | 结果 |
|---|---|
| 红基线 | src 缺失 → 18 例红（预期） |
| 修正线程交付 | **18/18＋tsc 0 错**（统筹独立复跑确认） |
| 审查 | 逐行对照 SPEC：校验顺序/HOLD 补录/终态拒绝/副本快照逐字一致；SAMPLE_SHORTFALL 变体附批状态为合理精化；保护文件哈希未变 |
| 集成 | 新包 @asef/promote（SHA256 与沙箱一致）；全量 **429 passed＋3 skipped**；17 包 tsconfig＋scripts tsc 0 错 |

## 4. AC 映射

- AC-50：逐批同摘要读回（B.2）＋观察达标才推进（B.4 未观察 NOT_OBSERVED）＋末批完整观察才 COMPLETED ✓
- AC-52：样本不足 HOLD 不扩量（B.3.5）＋指标/延迟越限 STOPPED 不推广（B.3.6-7，转 H4 属 M5-03）✓
- 锁冲突拒新批属 M5-01 release 互斥（ENV_MUTEX_HELD），两模块组合覆盖 AC-51 全景。

## 5. 边界与后续

- H4 预案分流与 R9 部署/流量故障注入＝M5-03；运行手册与覆盖矩阵＝M5-04。
