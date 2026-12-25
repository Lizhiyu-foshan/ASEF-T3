# 08 · 运行手册（Runbook）——ASEF × T3 框架运维与恢复规程

- 版本：M5-04 交付（2026-12-19）；被演练实证的恢复时限见 §6
- 适用：本机单实例部署（docs/07-Deployment-Guide.md）；生产运行手册在真实生产试点授权后另出（AC-58 签署分离）

## 1. 服务管理

| 操作 | 规程 |
|---|---|
| 启动全部环境 | `scripts\deploy\deploy.cmd`（幂等：前提检查→npm install→目录→环境变量→服务器拉起→探针） |
| T3 Server 启动 | WMI 脱钩：`Invoke-CimMethod Win32_Process Create -Arguments @{CommandLine='<launcher>.cmd'}`（launcher 内含 `T3CODE_HOME`＋`t3 serve --no-browser`）；**勿在前台会话启动**（会话中断会杀死服务器） |
| T3 Server 停止 | `netstat -ano \| findstr :3773` 找 pid → `taskkill /PID <pid> /F` |
| T3 Server 健康检查 | `t3 workflow list`（有 runs 输出即在线）；端口 3773 探活 |
| staging 服务 | `scripts/e2e-m5.mts`／e2e-m4 驱动内按需拉起（:4773，数据目录 reports/*/staging-data）；非常驻 |
| T3 终端配对 | `node <npm全局>\t3\bin\t3.mjs pair --ttl 1h --label <标签>`——**启动日志 token 默认 5 分钟过期**，用 pair 命令铸长时效 |

## 2. 发布流程（生产闸门语义，@asef/release）

```
bindArtifact(releaseId, {digest, mergeSha, builtAt})     # 制品绑定（AC-47）
grantDecision({decisionId, kind:"H3"|"H4", envId, digest, grantedTo, at, expiresAt})
requestRelease(releaseId, envId, digest, at)              # 固定短路链校验 → 获权
# … 部署＋读回（同摘要精确匹配）…
releaseMutex(envId, releaseId, at)                        # 完成后释放发布权
```

- 拒绝码即阻断原因（AC-49）：`UNREGISTERED_ENV`／`PROTECTION_MISSING`／`UNKNOWN_ARTIFACT`／`ARTIFACT_DRIFT`／`WINDOW_CLOSED`／`NO_VALID_DECISION`／`DECISION_EXPIRED`／`DECISION_REVOKED`／`ENV_MUTEX_HELD`
- **回执丢失**：`markUnknown(envId)`（保持锁）→ 只读对账 → `reconcileRelease(envId, {kind:"COMPLETED"|"ABSENT"})`——**禁止盲目重发**（AC-51）

## 3. 灰度分批推广（@asef/promote）

1. `start({promotionId, releaseId, digest, batches})`（target 严格递增）
2. 每批：`readback(promotionId, digest)`（同摘要强制）→ `recordObservation(promotionId, {samples, metricsOk, latencyOk})`
3. `samples < minSamples` → **HOLD**（缺数不扩量，补录后自动解除）
4. `metricsOk=false` → **STOPPED/METRIC_BREACH**；`latencyOk=false` → **STOPPED/LATENCY_BREACH**（转 H4 评估，§4）
5. `advance`：未观察拒绝；末批完整观察后才 `COMPLETED`（AC-50）

## 4. 回滚与 H4 预案（AC-53/54，已演练时限见 §6）

| 场景 | 规程 |
|---|---|
| 灰度指标越限 | promote 自动 STOPPED（转 H4 评估）——不盲目补偿 |
| 有效 H4 预案（已签、绑定回滚摘要、未撤销未过期） | **`requestRecovery(rollback-release)`**（H4 恢复专用接口；F03 起 H3 正向发布专用 `requestRelease` 不受理 H4）获权 → 携带服务端一次性 permit 部署回滚字节 → **独立磁盘 readback 复验**（2026-12-25 全新临时 dataDir 重跑实测：立即完成）→ `releaseMutex` |
| 失效 H4 预案（撤销/过期/未签） | `requestRecovery` 被拒（DECISION_REVOKED / DECISION_EXPIRED / NO_VALID_DECISION），且绕过执行器直打 HTTP 也被服务端 `deployGuard` 403 拒绝（`PERMIT_REQUIRED`）→ **保持现状，请求 H4 决策**——无盲目补偿（2026-12-25 实测：环境槽字节不变、零落盘） |
| 人工已更新目标版本 | **客户端预读＋服务端原子槽位 CAS 双重防线**：当前环境槽摘要 ≠ `expectedCurrentSha256` → 返回 `ENV_CHANGED_EXTERNALLY` 拒绝执行过时预案（零写入，TOCTOU 窗口内被改也由服务端同步临界区拦截），人工版与旧版文件双版本保留（AC-54，2026-12-25 实测） |

## 5. 工单回写（AC-55，@asef/observe TicketBridge）

- 回执丢失 → `markUnknown` 后**禁止重发**（RECONCILE_REQUIRED）→ `reconcile` 读回：评论已存在 → SETTLED（恰一条）；缺失 → 补发一次
- 服务重启等价：store 持久化（JSON）＋新实例继承在案状态
- 实证：M4-05 §STAGE 3（真实 gh 评论）＋M5-03 引用核验

## 6. 已演练的恢复时限（NFR-17 口径：重复共享写入 0／未决自动重放 0）

| 截断点 | 恢复动作 | 实测时限 | 重复共享写入 | 未决自动重放 |
|---|---|---|---|---|
| 合并回执丢失（R8） | UNKNOWN→真实 SHA 对账 | 即时（毫秒级） | 0 | 0 |
| 部署回执丢失（R9） | markUnknown→读回对账 | 即时 | 0 | 0 |
| 两任务争用（R9） | ENV_MUTEX_HELD 自动排队 | 即时 | 0 | 0 |
| 灰度样本不足（R10） | HOLD→补录 | 即时 | 0 | 0 |
| 灰度指标越限→H4 回滚（R10） | 有效预案自动执行＋复验 | 即时（单部署＋读回） | 0 | 0 |
| 工单回执丢失（M4-05 真实 gh） | 读回复核收尾 | 即时；恰一条 | 0 | 0 |

## 7. 故障排查速查

| 症状 | 处置 |
|---|---|
| t3/npm/npx 报"禁止运行脚本" | PowerShell 策略 Restricted：改用 `.cmd` shim 或 node 直调 t3.mjs |
| git 连不上 github.com（gh 正常） | DNS 污染：改走 gh REST/GraphQL（框架内置适配）；或查真实 IP＋hosts |
| codex/OpenAI 超时 | 同上族；系统代理＋`HTTPS_PROXY` 注入重试（M4 收口实证 127.0.0.1:10090） |
| T3 配对 token 无效 | 启动日志 token 5 分钟过期；`t3 pair --ttl 1h` 重铸 |
| SQLite 被锁 | 应用在写：复制副本查，或 `mode=ro` URI |
| 桌面应用项目列表为空 | 见 docs/07 §4：先查应用自更新换身份（B-05），勿轻信 UI |

## 8. 验证基线

- 全量：`npx vitest run`（当前 429 passed＋3 live skip）
- 类型：15→17 包 tsconfig＋scripts tsc 0 错
- 链路冒烟：`npx tsx scripts/e2e-m4.mts stage1`（9/9）；`npx tsx scripts/e2e-m5.mts`（15/15）
- 一键环境：`scripts\deploy\deploy.cmd`（DEPLOY RESULT: OK）
