# A2 正式本地验收报告（用户双通道签署 H3 ACCEPT）

- 场景：A2 执行中途需求变更（重置密码链接有效期 15 分钟 → 10 分钟）
- 签署完成时间（UTC）：2026-12-25T15:17:05.603Z
- 交付上限：EXPORT_ONLY（仅本地隔离副本生成补丁，不推远端、不合并、不部署；PROD_VERIFIED=false）
- 机器验收结论：a2LocalDeliveryAccepted = true（A2 本地交付验收通过）

## 1. 用户双通道签署记录（全部 syncedBoth / SYNCED_BOTH）

| 门 | decisionId | 首发端 | 选项 | T3 Run | 记录摘要 |
|---|---|---|---|---|---|
| H1 | A2-FORMAL-H1-20261225 | OpenCode | APPROVE（同步 T3） | 7cf805b74701b003409d741a5aba21e8 | sha256:a3042be354f68785fac4df14e4b8eed9bf69c926ba8f700a5933954ed199c124 |
| H2 | A2-FORMAL-H2-20261225 | OpenCode | APPROVE（同步 T3） | c6ca3c52043d2b249a5fbdf542a7f4f5 | sha256:d11da678091a87833a2690945d0e94a40b0e9bbec6a12ecb987915a10af75f2c |
| H3 | A2-FORMAL-H3-20261225-01 | OpenCode | APPROVE（语义 ACCEPT，同步 T3） | bc76c1ab9bd0e5a6c3c5b93f93636b55 | sha256:b070bf5302c96b687cacbe497c562853eb64165bce6901d6b7f834338967bd4b |

## 2. 关键实测证据

1. **起点集成**：基线 10bb2cf + A1 已验收补丁 → 本地集成提交 f000647a630041c87fe4f0f93c5bca9b8ddc2e9b（原演练仓未动）。
2. **基线 RED**：A2 受保护测试（10 分钟规则）在 15 分钟代码上 3 过 2 败（600000ms 与 600001ms 未失效）。
3. **中途改单与旧许可阻断**：目录文件由 15 分钟改为 10 分钟 → 监听器 revision 递增 → I03 判 BUSINESS 变更 → 旧 WRITE/H2/HANDOVER 三项许可全部撤销 → 拿旧写许可再试写返回 GRANT_REVOKED 阻断；复用清单正确区分「未变的登录契约资产可复用」与「TTL 测试不可复用」。
4. **隔离实现**：Kimi 1 次通过，仅改 src/server.js（RESET_TOKEN_TTL_MS=600000，保留 >= 恰到期失效与一次性/并发互斥）。
5. **独立验证**：干净克隆注入受保护测试 5/5 通过；导出补丁（sha256 sha256:c75b78ec832…，444B）应用到另一新克隆读回 5/5；strictPin 交付门通过。
6. **两退化全抓**：旧 15 分钟 TTL 变体 exit=1（3 过 2 败）；允许重复兑换变体 exit=1（3 过 2 败）。
7. **A2 里重跑 A1 登录回归（按用户放宽指令本地执行）**：在 A2 候选上跑 A1 受保护测试 2/2 + 登录 API 子集 2/2 = 4/4 PASS（零 Codex、零模型 token）。旧 server.test.js 中硬编码 15 分钟 TTL 的断言属于本次被修改对象，不属 A1 登录回归。
8. **跨 Harness 双向交接**：Kimi→OpenCode→Kimi 只凭 handover.json 接力完成 add→sub→mul（无需人工重述），每次交接旧写权立即失效且 toolgate 实测拦截旧写者写文件。

## 3. 用户指出的「OpenCode 只有 1 个选项、T3 有 2 个选项」问题与框架级修复

- 根因：OpenCode 端 options 由手工传参（首次 H3 漏传 REJECT 且曾混入非投票按钮），而 T3 工作流把 choices 写死成 ["APPROVE","REJECT"]，两端各填各的导致分叉。
- 修复（框架内置，非硬编码产品）：
  - 引擎源头强制 >=2 个不重复选项（单选项橡皮图章卡抛 INVALID_OPTIONS，任何通道都不会收到呈现）；
  - 通道呈现后读回 presentedOptions，凡与规范不一致立即作废卡片并排除（保持 executionHold=true）；strictOptionParity=true 时未回报读回的通道同样拒收；冲突仲裁卡同规则；
  - buildHostQuestionFromRequest / resolveHostChoice 保证主控提问选项与规范选项同源 1:1；
  - T3 工作流改为动态 choices（payload.options），已热加载并在真实 T3 服务端验证：3 选项卡 HOLD 投票成功、2 选项卡 HOLD/BOGUS 被 Schema 拒绝、无 options 旧卡兼容。
- 验证：新增契约测试 6/6（修复前红基线 6/6 失败），全量 vitest 813 passed / 5 skipped EXIT=0。

## 4. Codex 交叉审计状态（如实记录，不标全过）

详见 acceptance-record.json 的 codexCrossAuditStatus 与 docs/05 账本 Codex 批次小节。本轮实跑阶段均为 INCONSISTENT（差异分诊见汇总），配额未报超额不标 PENDING_CODEX_QUOTA；A2 的 H3 是「A2 本地交付」验收，不等同于 M3–M9 历史审计结论改绿，也不签署生产实证（PROD_VERIFIED=false）或整个 Swarm 最终目标（MVP_ENGINEERING_DONE / MVP_DUAL_GOAL_DONE 待 B 场景与剩余任务完成后另行申请）。
