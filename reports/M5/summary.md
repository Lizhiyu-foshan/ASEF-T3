<!-- AUD-01 更正二（2026-12-23，统筹对话）：本文件历史内容保留原样。涉及：§2「三轮运行证据全部留存」声明更正：仅第三轮入库，前两轮失败证据未留（AUD01-addendum §A2）；AC-55 限定口径。
详见 reports/M5/AUD01-addendum.md（Git 留痕）。 -->

# M5 阶段汇总（生产适配、灰度与恢复、R8–R10 演练、运行手册）

- 阶段范围：M5-01～04（docs/03）；授权：DEV-019 自动推进；**生产试点未获授权不在范围**（一切验证在等价环境，AC-58 签署分离）
- 验收对象：HEAD（见交接卡；其后仅账本与审计报告）＋本报告
- 全量测试：**429 passed ＋ 3 skipped**（packages 380 ＋ scripts/tests 49）；17 包 tsconfig＋scripts tsc 0 错

## 1. 任务与交付物

| 任务 | 状态 | 交付物 | 测试/演练 | AC |
|---|---|---|---|---|
| M5-01 生产授权/制品绑定/窗口/互斥 | DONE（模块级） | `@asef/release`（`createProductionGate`：固定短路拒绝链＋UNKNOWN 只读对账＋发布权互斥） | 20 例 | AC-09/43/49/51 |
| M5-02 同制品分批推广 | DONE（模块级） | `@asef/promote`（逐批同摘要读回＋观察门 HOLD/STOPPED＋末批完整观察完成） | 18 例 | AC-50/52 |
| M5-03 R8–R10 演练 | DONE（统筹执行；15/15 PASS——AC-55 口径经 AUD-01 更正限定「存在＋零新增」；三轮仅一轮留证系保留缺口已披露——AUD01-addendum §A2） | `scripts/e2e-m5.mts`＋真实仓库字节链 | **17/17 PASS**（含 M7-03 读回门＋窗口采样——AUD-01 更正 2026-12-24） | AC-47/51/52/53/54/55 |
| M5-04 工程回归/运行手册/限制/签署 | DONE | `docs/08-Runbook.md`＋`reports/M5/coverage-matrix.md`（13/13）＋`reports/M5/production-limits.md` | 回归 429/3 | AC-25/50/53/57/58 |

集成卫生：新包均带 package.json＋tsconfig（17 包 tsc＋scripts 0 错）。

## 2. 演练实证摘要（等价环境，真实链字节）

- **R8**：合并回执丢失→UNKNOWN→真实 SHA（23ee37fc）对账 MERGED；构建绑定真实 merge SHA（AC-47）；漂移摘要注入 → ARTIFACT_DRIFT 零写入
- **R9**：真实部署＋独立读回精确匹配；H3 授权链获权；两任务争用 → ENV_MUTEX_HELD；回执丢失 UNKNOWN 保持锁→对账 COMPLETED
- **R10**：样本 499<500 → HOLD 不扩量→补录达标推进；指标越限 → STOPPED 转 H4；**有效 H4 预案自动执行真实字节回滚并复验**；失效预案（撤销）拒绝且无盲目补偿；AC-54 人工已更新→先读回拒绝覆盖；AC-55 引用 M4-05 真实腿
- 演练注入顺序错误 2 处被模块以 UNKNOWN_ARTIFACT／ENV_MUTEX_HELD 正确拦截（模块行为正确负证），已修构造；**第三轮（成功轮）证据全留 git——前两轮失败轮证据未留存（AUD-01 披露，AUD01-addendum §A2；历史无法补录）**

## 3. 事故与防复发（如实记录）

1. **委派定位错误**（统筹操作错误）：M5-02 线程误开在 m501 项目（旧模板 ID 沿用）→Kimi 依 m501 SPEC 如实报告错位拒绝虚报→草稿移位＋修正线程（正确项目）补救。**防复发**：`t3 thread start` 此后一律路径式项目定位（自校验，消灭 ID 转写）。
2. **M5-01 统筹测试缺陷**：Kimi 如实报告 13/20 并指出统筹测试 4 处缺陷（ARTIFACT_DRIFT 前置/expiresAt 平局/双重登记/授予即违反 B.3）——统筹修测试后 20/20。两次实现方质检奏效。

## 4. 判定与限制

- **MVP_ENGINEERING_DONE 判定材料齐备**：STAGING_DONE ✅＋生产适配与等价环境演练 ✅＋工程 AC/NFR/升级回退/恢复手册 ✅＋生产限制清单 ✅
- **`PROD_VERIFIED=false`**：真实生产试点需用户独立批准（ch.14）；限制清单 `reports/M5/production-limits.md`（L1–L9＋解除路径）
- AC-58 签署分离：本阶段全部证据仅覆盖等价环境，禁止外推生产

## 5. 证据索引

- 任务记录：`reports/M5/M5-01..04/execution.md`
- 覆盖矩阵：`reports/M5/coverage-matrix.md`（13/13 PASS）
- 生产限制：`reports/M5/production-limits.md`
- 演练证据：`reports/M5/M5-03/evidence/r8-r10-drills.json`＋staging-data 工件字节
- 账本：docs/05 §3（M5 各行＋事故行）＋§5.2（DEV-022）
