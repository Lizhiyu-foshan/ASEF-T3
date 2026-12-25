<!-- AUD-01 更正（2026-12-23，统筹对话）：本文件历史内容保留原样；其中涉及的下述声明已经
统筹回溯更正——详见 reports/M5/AUD01-addendum.md（原始声明与更正对照均在案，Git 留痕）。
涉及：AC-55 恰一条表述降级（历史 >=1 仅证存在，现行断言起止均为 2，AUD-01 2026-12-24）；三轮演练留存声明更正（仅一轮入库，前两轮失败证据未留——保留缺口已披露） -->

# M5-03 执行记录：R8–R10 故障注入演练、预案校验、恢复与再入

- 任务：M5-03（前置 M5-02 DONE）；统筹对话亲做（M0-05/e2e 先例）；等价环境＝DEV-021-A 本机 staging＋真实仓库链续用（PR #4 merge 23ee37fc／D=674f469a1…／旧版 5ce495361… 字节均来自已入库证据）
- 完成条件：有效授权恢复后复验，失效或新变更时不覆盖，保留真实结果
- 驱动：`scripts/e2e-m5.mts`；证据：`evidence/r8-r10-drills.json`；**17/17（含 M7-03 读回门——AUD-01 更正 2026-12-24） PASS（exit=0）**

## R8 合并及构建

| 注入/验证 | 结果 |
|---|---|
| 合并回执丢失 → UNKNOWN → 真实 SHA 读回对账 | state=MERGED，sha=23ee37fc（mergectl 语义在真实 mergeCommit 上复验） |
| 构建绑定真实合并 SHA（AC-47） | recordBuild ok |
| 注入：漂移摘要请求 | **ARTIFACT_DRIFT 拒绝，零写入**（首版演练注入顺序有误被模块 UNKNOWN_ARTIFACT 拦截——模块行为正确的负证，已修注入构造） |

## R9 部署及流量

| 注入/验证 | 结果 |
|---|---|
| 真实部署＋独立磁盘读回 | D=674f469a1… 精确一致 |
| 授权链 | H3 决策（dec-cur）→ 发布获权 |
| 注入：两任务争用同环境 | **ENV_MUTEX_HELD**（至多一个发布权，AC-51） |
| 注入：回执丢失 → UNKNOWN 保持锁 | 期间 B 仍被挡；读回对账 COMPLETED 解锁 |

## R10 观察和恢复

| 注入/验证 | 结果 |
|---|---|
| 样本 499<500 | **HOLD 不扩量**（批保持 PENDING 可补录，AC-52） |
| 补录 600 达标 | OBSERVED → 推进 rollout 批 |
| 指标越限 | **METRIC_BREACH → STOPPED 转 H4**（AC-52） |
| AC-53 有效 H4 预案 | H4 决策（user:Lizhiyu 签，绑定回滚摘要 5ce495361…）→ **自动执行已签回滚（真实字节部署）并复验读回一致** |
| AC-53 失效 H4 预案 | 决策被撤销 → **DECISION_REVOKED 拒绝＋无盲目补偿**（环境字节保持回滚后状态不变） |
| AC-54 人工已更新 | 带外人工部署（manual-latest）后执行过时预案 → **先读回再动作：当前≠预案目标 → 拒绝覆盖**；两版本记录＋依据保留 |
| AC-55 引用 | 现行演练窗口起止同键回执均为 2，净增 0（2 条＝事故轮 1＋真实腿 1；「恰一条」实证链＝M4-05 修正记录＋M8-02 重投精确断言——AUD-01 更正 2026-12-23：原表述超出 >=1 断言能力） |

## 演练构造修正（如实记录）

首版演练 2 处注入顺序错误（未 bind 即请求、失效预案 digest 被既有锁/决策遮蔽）被模块以 UNKNOWN_ARTIFACT／ENV_MUTEX_HELD 正确拦截——**模块行为正确的负证**；修正注入构造后 17/17（含 M7-03 读回门——AUD-01 更正 2026-12-24）。全程 3 轮运行证据均保留于 git 历史。

## 边界与后续

- H4 预案的"真实生产执行"随真实生产试点（需用户单独授权）；本演练在等价环境以真实字节/真实模块完成。
- 运行手册与覆盖矩阵＝M5-04。

---

## 补记（2026-12-25 UTC 2026-12-25T15:37:11.631Z）：Codex M5 交叉审计后真实根因修复与全新目录重跑

1. **Codex 审计结论保留**：`reports/audit/cross-audit-M5-20261225T151814.md`（INCONSISTENT 5/7）指出 AC-53/54 证据不足。统筹深挖确认其判断正确，且发现比原报告更严重的**两处回归＋一处陈旧文件假阳性**：
   - **F03（`844e239`）回归**：F03 将 `ProductionGate.requestRelease` 收窄为只接受 `kind==="H3"`（契约测试 F03-B 要求「H4 决定不得正向发布 RELEASE」），未同步 H4 恢复路径，导致 H4 回滚预案调用 `requestRelease` 返回 `NO_VALID_DECISION`。
   - **R17（`a3c25ac`）后驱动未适配**：`staging-service.mts` 的 `/deploy` 走 `registry.stage` 必须先 `/candidates` 注册；旧 `e2e-m5.mts` R10 的 `rel-rollback`/`manual-latest` 未注册直接 POST，得到 `409 UNKNOWN_ARTIFACT`。
   - **陈旧磁盘文件假阳性**：旧驱动复用固定 `reports/M5/staging-data` 且对 `fetch('/deploy')` 只 `.text()` 不检查 HTTP 状态码——2026-12-24 13:45Z 那份 17/17 JSON 实际读到了早先在磁盘上残留的同路径旧文件。统筹在**全新空临时目录**实测 HEAD 上的旧驱动：**R10 在 AC-53 处因 `rbAfterValid.sha256` 为 undefined 抛 TypeError 崩溃退出（exit=1）**，完整日志见 `reports/Swarm/codex-remediation/m5-e2e-at-head-clean-dir.log.txt`。
2. **真实机制修复（不修改 F03 契约测试、不降低 AC-53/54 标准）**：
   - `packages/release/src/release.ts` 新增 `requestRecovery`（仅受理 `kind==="H4"`、校验绑定摘要/窗口/未撤销/未过期/非未来签署/互斥幂等）；`requestRelease` 保持 H3 专属（正向发布），双向防权限混用。
   - `scripts/staging-service.mts` 增加可选 `deployGuard` 与 `slotArtifactId`（默认不传＝旧行为逐字节不变，R17 测试全绿）：配置后部署在**零 await 同步临界区**内执行一次性许可核验、环境槽磁盘 sha256 CAS、候选登记、临时文件读回与 `renameSync` 原子切换，拒绝路径零落盘零 registry 写入。
   - 新增 `scripts/lib/strict-recovery.mts`（`startStrictRecoveryEnvironment`）：封装 `executeRecovery`（预读→`requestRecovery`→许可→HTTP 状态与 body.ok 强校验→artifact 与槽双读回复验→释放锁）、`issueRecoveryPermit`、`rawHttpDeploy`、以及同 `dataDir` 无守卫的 `humanUnguardedDeploy` 带外模拟端。
3. **新增测试与重跑证据**：
   - `packages/release/tests/recovery-h4-contract.test.ts` 6/6；`scripts/tests/m5-recovery-strict-contract.test.mts` 7/7（含 TOCTOU 窗口改环境被服务端 CAS 拦截、令牌单次消费防重放、并发恰好 1 胜且正常单发必成功）。修复前红基线见 `reports/Swarm/codex-remediation/strict-recovery-red-baseline.txt`（协调者夹具初版将两条不同处置决定绑同一摘要致 gate 正确选中有效项，已修正为独立摘要并留注）。
   - 官方驱动 `scripts/e2e-m5.mts` 已改为每次全新 `mkdtemp` 临时 `dataDir`（不触碰历史 `reports/M5/staging-data`）、AC-53/54 全部走真实严格恢复执行器并断言 HTTP 状态：**实跑 19/19 PASS，EXIT=0**，日志 `reports/Swarm/codex-remediation/m5-e2e-rerun-fixed.log.txt`，证据 JSON 已刷新（旧 JSON 在 git 历史 `527fdeb`/`5fa639e` 永久保留）。
4. **边界**：本次仍为 `EXPORT_ONLY` 本机等价环境演练（AC-53/54 的 STAGING 等价证明），不签发 `PROD_VERIFIED`，也不改写 M5 在 2026-12-18 的历史用户签署记录。今日 Codex 报告的 `INCONSISTENT` 判定保持原样入账。
