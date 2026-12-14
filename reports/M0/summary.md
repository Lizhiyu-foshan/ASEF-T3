# M0 汇总报告（summary）

- 阶段: M0 上游与运行环境验证 ｜ 报告日期: 2026-12-14（UTC）
- 对象: 本仓库 main @ a41a961（含本轮收尾提交）＋ T3 v0.1.16（win32-x64）
- 统筹/写入者: OpenCode（GLM-5.3-Flash）主对话（单写入者）
- 授权依据: DEV-001～003（2026-12-13 用户批准，见 docs/05 §5 原始引用）

## 1. P0 检查逐项结论

| 检查 | 结论 | 报告 |
|---|---|---|
| P0-01 盘点/版本/缺口 | **PASS**（环境侧全部实测；"Workflow 开关"项已在 02:32 重启演练中以 settings.json＋server 日志实证） | reports/M0/inventory.md＋commands-log.md；reports/M0/capabilities.md §1 |
| P0-02 同键去重/异键对照 | **PASS** | reports/M0/M0-02/p0-02-execution.md |
| P0-03 提问/回答/过期/撤回 | **PASS**（2026-12-14 界面补测收口：Needs-you 界面回答身份=t3 pair＋session UUID；原生超时 stopped"timed out as expected"；角色级授权拒绝归 M1+） | reports/M0/M0-03/p0-03-execution.md（§7–§10 补充） |
| P0-04 双 Harness 夹具 | **PASS** | reports/M0/M0-04/p0-04-execution.md |
| P0-05 重入/暂停/取消/重启 | **PASS** | reports/M0/M0-05/p0-05-execution.md |
| P0-06 干净副本复现/差距汇总 | **PASS**（本报告 §3–§5） | 本文件 |

规则遵循声明: 待办（NOT_RUN）未与通过项抵消；P0-03 的未覆盖子项如实单列（04 §2.5）。

## 2. 交付物清单（04 §1 要求核对）

| 交付物 | 路径 | 状态 |
|---|---|---|
| 环境盘点 | reports/M0/inventory.md | ✓ |
| 能力矩阵 | reports/M0/capabilities.md | ✓ |
| M0 汇总 | reports/M0/summary.md（本文件） | ✓ |
| 版本锁 | config/t3-version.lock（verified=true）＋draft（渠道史） | ✓ |
| 原型 | workflows/m0-counter.ts、m0-agent.ts、m0-retry.ts（部署副本哈希一致，见 §3） | ✓ |
| 证据索引 | 各 P0 报告内嵌；05 §3 执行日志 14 条 | ✓ |

## 3. 干净副本复现（P0-06）

- 方法: `git clone D:\ASEF-T3 → Temp\opencode\asef-clean`（21 文件）→ 修正克隆库 autocrlf→false 并重检出 → 从副本部署全部 4 个定义 → server 热重载注册 `m0_agent@1, m0_counter@1, m0_retry@1, release@1` → 新键运行 m0_counter → signal → completed
- 哈希核对: 修正 EOL 后副本定义与原始部署逐字节一致（m0-agent=0960f009…、m0-counter=29615f15…）；首次克隆曾因全局 autocrlf 产生 CRLF 漂移，已在流程中修正并记录——**后续克隆/分发须统一 autocrlf=false**
- 复现结论: 原型可从干净副本按记录复现 ✓

## 4. GitHub 只读调查（受限计划，M4 前置）

已验证（全部只读、api.github.com 通道）:
- pinned commit `bde3b7372…` 存在、GitHub 签名 verified（NET-01a）；01 §15 引用的 docs/user/*.md 全部存在（NET-01c）；workflows.md 内容与 01 §5.1 预期一致（NET-01d）
- 本轮实测同时暴露: raw.githubusercontent.com 与 Release 归档 CDN 在本网络不稳定（curl 可续传绕行）；npm/镜像通道畅通

受限计划（M4 前不做、届时需明确授权）:
- 测试仓库创建、分支保护/必需检查/环境规则配置、GitHub App 安装、PR/合并/部署链路实测
- 依据: 03"测试仓库创建、实际写入均须具备对应权限"；01 第 0.2 节初装无网络写权限

## 5. 工程选择、回退与阻塞

工程选择（证据见 capabilities.md §3 与 05 §5 ADR-DEV-01）:
1. T3 以 npm 官方包＋官方归档校验安装（GitHub 直下不稳）；锁定 0.1.16，`t3 update` 未启用
2. 定义加载/注册语义按实测固化（globals 注入、name@version、目录与文件名正则、--key 语义）
3. 适配器通道: node 直调 mjs / MCP，绕开 Windows shell 垫片；Kimi ACP 必设 PYTHONIOENCODING=utf-8
4. 试验 Server 以分离进程运行（非服务安装），数据目录 ~/.t3 专用本试验

回退方式:
- T3: 删除 ~\.t3\runtime\versions\0.1.16＋`npm uninstall -g t3`；数据目录整体可弃（无业务数据）
- 仓库: git main 逐提交回退（c6256a4→d68ef57→本轮）
- 试验 Run: 全部为试验键（asef-m0-*），可随时 cancel，无外部效果

阻塞: 无硬阻塞。两项依赖用户的配合项（非阻塞）:
- P0-03 界面子项（Needs-you 回答、多身份、原生超时）需配对桌面/Web 客户端
- P0-05 深度注入（步骤中段进程级 kill、备份还原演练）按 03 归入 M3-04

## 6. M1 准入判定（建议）

- **建议: 准入 M1，范围限本地隔离与 EXPORT_ONLY**（01 §11.3 默认配置），生产与外部写入继续关闭
- 依据: P0-01/02/04/05/06 全过；P0-03 CLI 侧过——M1 的任务范围（合同/账本/路由/沙箱/CheckRunner/导出）不依赖未覆盖子项
- 条件: ①用户验收本报告（04 §1 检查表）；②P0-03 界面子项在 M1 期间补齐或由用户明确豁免；③M1-03 起使用本锁（0.1.16）并保持升级回归义务
- 风险提示: `t3 update` 升级通道与网络受限环境尚未验证（M1-06 前补）；kimi/OpenCode 逐个受控结论仅覆盖"连通＋受限返回"，权限矩阵的细粒度证据在 M1-04 沙箱实测

## 7. FR/NFR 覆盖说明

本轮为环境验证阶段，对应 FR-02/03/20/33、NFR-06/07/09/10/20 的可达性已由 P0 实测间接支撑；逐条 FR/NFR 的正式覆盖自 M1 起（03 表每任务已标注对应 AC）。最低覆盖复核按 01 §13.5 在 M1 验收时执行。
