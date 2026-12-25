<!-- AUD-01 更正（2026-12-23，统筹对话）：本文件历史内容保留原样；其中涉及的下述声明已经
统筹回溯更正——详见 reports/M5/AUD01-addendum.md（原始声明与更正对照均在案，Git 留痕）。
涉及：AC-55 行 PASS 限定口径（同上） -->

# M5 覆盖矩阵（FR/NFR/AC 结果）与工程回归结论

- 阶段：M5（2026-12-19 收口材料）；全量测试 **429 passed ＋ 3 skipped**；17 包 tsconfig＋scripts tsc 0 错
- 演练：R8–R10 **15/15 PASS**（`scripts/e2e-m5.mts`，等价环境真实字节）

## M5 检查项结果矩阵

| AC/NFR | 定义（节选） | 覆盖证据 | 结果 |
|---|---|---|---|
| AC-09 | 无有效决定的生产行为被拒 | @asef/release requestRelease `NO_VALID_DECISION`（测试 C8/D13；演练 R8 注入） | **PASS** |
| AC-43 | 过期卡片/非授权/旧哈希/并发/撤销 | DECISION_EXPIRED/REVOKED、ARTIFACT_DRIFT、DUPLICATE_DECISION、revokeDecision（测试 C6-C9/D11/D13） | **PASS** |
| AC-47 | 构建/发布绑定真实制品（升级回退基线） | recordBuild 绑定真实 merge SHA（M4-05 真实链＋演练 R8） | **PASS** |
| AC-49 | 未登记环境/保护缺失/授权过期/换制品→零生产写入＋阻断原因 | UNREGISTERED_ENV/PROTECTION_MISSING/DECISION_EXPIRED/ARTIFACT_DRIFT 拒绝码逐一实测（测试 D10/D11/D13） | **PASS** |
| AC-50（M7-03 增补逐批读回门——AUD-01 历史注记 2026-12-23：M5 时点实现无此门，缺口已于 M7-03 闭合） | 等价环境按 H3 精确批准推广，同摘要逐批读回，未达标不扩量，末批完整观察完成 | @asef/promote start/readback/advance（测试 A/D16/D17；演练 R10） | **PASS** |
| AC-51（同上：M7-03 增补 READBACK_REQUIRED＋批次凭据） | 两任务同环境发布互斥；取消且回执丢失保持锁只读对账 | ENV_MUTEX_HELD＋markUnknown＋reconcileRelease（测试 D14/E16-E18；演练 R9/R10） | **PASS** |
| AC-52 | 样本不足/指标越限→不推广；超时转 H4 | SAMPLE_SHORTFALL HOLD、METRIC_BREACH/LATENCY_BREACH STOPPED（测试 C8/C10/C11；演练 R10） | **PASS** |
| AC-53 | 灰度复发：有效 H4 预案自动执行已签动作并复验；失效预案停止＋请求 H4，无盲目补偿 | 2026-12-25 修复后全新临时 dataDir 实跑 19/19：`requestRecovery`（H4 恢复专用，F03 后 H3 `requestRelease` 不受理 H4）获权＋服务端一次性许可真实落盘＋独立磁盘读回；撤销 `DECISION_REVOKED`、过期 `DECISION_EXPIRED` 拒绝且环境槽字节不变；绕过门禁直打 `/deploy` 被服务端 403 拦截零落盘（旧 17/17 为 F03 前＋陈旧文件残留条件下的历史跑法，2026-12-25 Codex 审计判 INCONSISTENT 的报告保留在案） | **PASS（据 2026-12-25 修复后重跑）** |
| AC-54 | 旧版本被人工更新/不可逆数据→不覆盖，两版本记录保留 | 2026-12-25 真实执行计划＋服务端原子槽位 CAS：`humanUnguardedDeploy` 带外部署 `rel-manual-human-v2` 改变环境槽后，带旧 `expectedCurrentSha256` 的计划以 `ENV_CHANGED_EXTERNALLY` 拒绝覆盖且未落盘；环境槽保持人工版，人工版与旧版文件双留（另有 TOCTOU 竞态、令牌防重放、并发互斥 7 例契约测试覆盖） | **PASS（据 2026-12-25 修复后重跑）** |
| AC-55 | 工单回执存在＋演练窗口零新增（恰一次性实证链＝M4-05 修正＋M8-02 重投精确断言——AUD-01 更正 2026-12-23） | M4-05 在 STAGE 3 真实 gh 实证；M5-03 演练引用 | **PASS**（限定口径） |
| AC-57 | ch.10 正常路径整段回放，H 门外手工 0 | M4-05 三段全链＋M5-03 演练全程驱动自动化 | **PASS** |
| AC-58 | 各档签署分离，禁止以模拟/等价证据签真实生产 | 生产限制清单（production-limits.md）PROD_VERIFIED=false | **PASS**（纪律执行） |
| AC-25 | T3 升级回归失败可回退，旧定义仍可加载 | 版本锁 0.1.16＋config 回退条目；升级回归＝全量套件 429/3 | **PASS**（等价环境） |
| NFR-17 | R1–R10 截断点恢复后重复共享写入 0／未决自动重放 0 | R1–R7：M3；R8–R10：M5-03 演练（docs/08 §6 时限矩阵） | **PASS**（R8–R10） |

## 工程回归结论

> AUD-01 注记（2026-12-23）：AC-50/51 行按 M7-03 增补的逐批读回门口径标注历史缺口闭合；AC-55 行口径限定为「存在＋零新增」（恰一次性实证链＝M4-05 修正＋M8-02 重投精确断言）。矩阵历史计数不变。

- 全量套件 429/3 全绿；tsc（17 包配置＋scripts）0 错——M0–M5 全部既有能力无回归
- 分层完成定义推进：CORE_DONE ✅ → STAGING_DONE ✅ → **MVP_ENGINEERING_DONE 达成条件齐备**（生产限制清单已出，PROD_VERIFIED=false）

## 签署证据（AC-58 分离纪律）

- 本矩阵及全部证据仅覆盖**等价环境**（DEV-021-A 本机 staging＋真实仓库测试链）
- 真实生产实证**单列**：需独立批准的生产试点（ch.14），未获授权前 `PROD_VERIFIED=false`
