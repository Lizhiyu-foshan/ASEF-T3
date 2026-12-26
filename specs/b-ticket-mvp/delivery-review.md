# B 场景原型交付验收报告（待 H3 决策）

- 原型：「故障处理小工具」单页工作台（单团队模拟成员，无登录）。
- 交付方式：**EXPORT_ONLY 本地交付**（本地 git bundle 包、源码目录与补丁；不推业务远端、不合并、不部署）。

## 你可以怎么亲手试
1. 打开交付说明（README 里有安装/启动/停止/重置数据完整步骤）：
   - 本地路径：`D:\ASEF-T3\reports\Swarm\B-run\delivery\b-ticket-mvp-repo\README.md`
   - 或从 bundle 解包：在新目录执行 `git clone D:\ASEF-T3\reports\Swarm\B-run\delivery\b-ticket-mvp.bundle`，进入后 `npm ci`、`npm start`，浏览器打开 `http://127.0.0.1:4173`。
2. 页面截图（真实 Edge 浏览器自动实测拍摄）：
   - 冲突提示截图：`D:\ASEF-T3\reports\Swarm\B-run\e2e-shots\candidate\b-e2e-2-claim-conflict.png`
   - 重启后仍保留截图：`D:\ASEF-T3\reports\Swarm\B-run\e2e-shots\candidate\b-e2e-3-after-restart.png`

## 实测证据汇总（全部真实跑过）
- **规格来源**：OpenCode 调度 Agent 甄別 → Codex 正式设计 Agent 出 Spec-Package（确认非 Kimi 替代，包哈希与批准 H1 一致）；受保护测试哈希在 H2 绑定。
- **隔离并发开发（DEV-024）**：两个 Kimi Code 在各自独立 git clone（已移除远端 origin）分别写 `src/` 与 `web/`——实测同时活跃开发数 **2**，真实时间交叠 **207.3 秒**，文件改动互不越界，**唯一集成者（1 个）**串行合并。
- **独立测试**：协调者独立注入受保护测试（实现阶段实现方看不到），`npm test` **6 pass / 0 fail**（含空标题拒收、唯一单号、并发认领 1 胜 1 冲突、仅认领人可完成、重启持久化与正常路径对照）；`npm run test:e2e` **通过**（真实浏览器完成登记→认领→冲突→完成→重启服务后刷新页面核对仍在）。
- **两退化抓出**：移除并发保护（SQL 去掉原子守卫）→ 并发测试被抓红（exit=1）；服务改用 `:memory:` 内存库 → **只有重启持久化测试失败**（exit=1，精准对应）。
- **干净目录解包**：用 bundle 在全新空目录 clone → `npm ci`（exit 0）→ `npm start` 启动页面与接口均 HTTP 200 → 停止 → `npm test` 6/6 → `npm run test:e2e` 通过。
- **独立复验**：独立 OpenCode 线程（线程 mcp:f089c08e-579d-4d49-8668-0b80bd3b5564，独立于设计方 Codex 和开发方 Kimi）只读审查并实跑测试，结论 **PASS（6 pass / 0 fail）**。非阻塞观察：请求体未设大小上限、无鉴权（均属原型非目标范围）。

## 如实披露的协调过程注记（不影响最终结果，但不隐瞒）
- 首轮 Kimi 并发开发就通过了全部 6 项 API 测试；第 2、3 轮重试是因为协调者验证脚本误把 Node 24 默认 `ℹ pass` 计数读成 0，误判失败触发（已修正脚本并在日志中保留全部记录，无掩盖）。
- 两退化第一轮泛化注入打偏了目标（只删一半守卫 / 只改了重置脚本），未被抓出；改为精确变异后如预期被抓红（首轮无效注入日志已改名留档）。
- 决策卡有效期已由 30 分钟改为 24 小时（此前多卡因你隔数小时回来处理被 30 分钟超时拒签，过期票均未放行）。

## 边界声明
- 本次 H3 若批准，仅代表 **B 场景本地原型交付验收通过**（与已签的 A1、A2 构成本地三场景交付）。
- **不代表**：`PROD_VERIFIED`（保持 false）、生产部署授权、或框架自身 `MVP_ENGINEERING_DONE` / `MVP_DUAL_GOAL_DONE`（保持未签，按提案第 8 节整体 G01–G09 矩阵另行核验签署）。
