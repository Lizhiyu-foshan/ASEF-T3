# A1 本地交付正式验收记录（用户真人签署 · 双端同步）

- **结论**：**A1 本地交付验收通过（ACCEPT）**（`a1LocalDeliveryAccepted = true`）
- **签署范围**：仅本地导出交付（`EXPORT_ONLY`），未推远端、未合并、未部署；原演练仓 HEAD 现为 `10bb2cf31c92b3002dbe85895f84346419ddae06`（clean=true，已恢复并实测基线测试 通过）
- **纪律维持**：`PROD_VERIFIED = false`；不签 `MVP_ENGINEERING_DONE`/`MVP_DUAL_GOAL_DONE`；Codex 交叉审计挂 **`PENDING_CODEX_QUOTA`（待补审）**

## 三道真人决定链（均可凭 recordDigest 查 dual-sign-state.json）

| 门 | 决定 | 签署端（双端已同步） | 原话/通道记录 | 时间（UTC） | recordDigest |
|---|---|---|---|---|---|
| H1 范围 | APPROVE | T3 Needs you（origin: t3-needs-you） | t3 pair | 2026-12-25T14:05:28.877Z | `sha256:b37f8ef8b70f0831e9e832091ddca5206174d61f0f86a315652ecb40be56d544` |
| H2 计划权限 | APPROVE | OpenCode CLI（origin: opencode-cli） | 「APPROVE（批准 H2，本端签并同步）」 | 2026-12-25T14:08:22.696Z | `sha256:f0b4b999c566e5ac5f5fcbe2a02999d2ea45751334610dca56875914f67170c9` |
| H3 验收 | **ACCEPT** | OpenCode CLI（origin: opencode-cli） | 「接受 H3（ACCEPT / APPROVE，本端签并同步 T3）」 | 2026-12-25T14:40:02.200Z | `sha256:59395a04e193b2a7cc7ace418279770a00d966a9d9083a6e6f3e128c8044158a` |

## 交付物与验收证据

- **导出补丁**：`reports/Swarm/A1-formal/delivery/repair-demo-a1.patch`（sha256 `sha256:068cd00d18795db8c89e47d552798971f6f4074b7af237e241f5e9f304a10693`）
- **受保护测试＋回归**：独立干净克隆 **5 pass / 0 fail**；导出补丁应用到新克隆读回 **5 pass / 0 fail**
- **独立 Harness（OpenCode）评审**：模型 `opencode/glm-5.3-flash`，结论 `PASS`，认为只改 `web/app.js`、无作弊（thread `mcp:1c5665a5-46bb-4027-9a08-c345135ac09d`）
- **真实 Edge 浏览器 375×812 移动视口**（CDP 网络计数）：
  - 有效账号：网络请求 **1** 次，`hash = "#success"`，提示「登录成功」（截图 `evidence/browser-375-valid.png`）
  - 过期账号：网络请求 **1** 次，留在登录页，提示「账号已失效，请联系管理员续期」（截图 `evidence/browser-375-expired.png`）
  - 期限边界表：2999ms PASS、3000ms PASS、3001ms FAIL

## 框架机制沉淀（按用户本次三条新指令）

本次已将双通道签署**抽象为框架正式模块** `packages/policy/src/signing/`：
- `HumanSignChannel` 通道接口＋`SignChannelRegistry` 自动匹配（主控按当前环境 provider 自动匹配，bot 入口 adapter 可换企微不改引擎）；
- `createMultiChannelSigner` 支持任意 N 通道、CAS 乐观锁首签、`DECIDED_CONVERGING` 窗口期异票 → `CONFLICT_REVIEW`（立即 `executionHold=true`，即便先签 APPROVE 也冻结）→ 作废旧卡＋弹冲突仲裁卡＋授权仲裁解封收敛；窗口收敛完成后的异票判 `STALE_POST_CONVERGENCE` 不翻案只留审计；
- 配置入口：`automation.config.schema.json` 新增可选 `signing` 块（`botChannelId`、`controlHarnessProvider`、`channels`、`syncWindowMs`）。


## 附加披露：源仓写域隔离突破事件（已留证并恢复）

自检发现原演练仓工作区在 **2026-12-25T11:34:22Z**（早期机器链第 2 轮执行窗口）被 Kimi 执行代理从隔离副本越界修改（`web/app.js` 被改＋新增 `test/login-page.test.js`），违反写域与禁改测试约束。已把未授权 diff 与原文件**完整移入 `containment-incident/` 留证**并将演练仓恢复干净的 `10bb2cf31c92b3002dbe85895f84346419ddae06` 基线（实测基线测试通过）。正式 A1 交付补丁本身在全新独立克隆内受保护测试 5/5 通过。**框架教训**：仅靠 prompt 写权限约束不能构成物理隔离——后续执行器必须结合 F04 `toolgate` 写域拦截／独立进程沙箱权限与源仓只读保护（已记入 docs/12 风险）。
