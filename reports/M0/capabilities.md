# M0 能力矩阵（P0-01～04 实测汇总）

- 任务: M0-02/M0-03/M0-04 实测汇总 ｜ 更新: 2026-12-14T02:29:51Z（UTC）
- 执行/写入者: OpenCode（GLM-5.3-Flash）统筹对话
- 环境: T3 v0.1.16（win32-x64），试验 Server @127.0.0.1:3773，`~/.t3/workflows` 定义目录
- 格式: 能力 / 锁定版本 / 实测入口 / 期望 / 观察 / 证据 / 限制 / 结论

## 1. 上游与运行时

| 能力 | 锁定版本 | 实测入口 | 期望 | 观察 | 证据 | 限制 | 结论 |
|---|---|---|---|---|---|---|---|
| T3 安装与版本 | 0.1.16（GitHub Release 归档，SHA-256 44af39d6…与官方 SHA256SUMS/Asset digest 双核对） | `t3 --version`、npm launcher 端到端 | 版本可读、命令可用 | `t3 v0.1.16`，exit=0 | commands-log CMD-06、05 §3 安装日志 | 升级通道受网络限制，`t3 update` 未测 | **PASS** |
| CLI 命令面 | 0.1.16 | `t3 --help`、`t3 workflow --help` | 子命令与文档一致 | start/list/show/resume/cancel/signal/withdraw/questions/hooks/store 全部在位；CLI 经 MCP 调 Server | 05 §3 17:48Z 日志 | 无 | **PASS** |
| Labs Workflow 开关 | 0.1.16 | settings.json `workflowsEnabled:true`＋Server 启动 | 工作流可注册可运行 | "Workflows are on"；注册清单随热重载更新 | server 日志 Workflows registered | `workflowsEnabled` 需重启前写入 | **PASS** |
| 同键去重（P0-02） | 0.1.16 | `workflow start --key` ×2 | 同键＝同一逻辑 Run，步骤仅执行一次 | 同一 runId，bump_counter attempts=1 | p0-02-execution.md §1 | 异键产生独立 Run（对照 ✓） | **PASS** |
| 提问/回答/撤回/失效答案/超时/界面身份（P0-03） | 0.1.16 | ask/signal/withdraw/timeout＋Needs-you 界面（用户） | 身份落库；失效答案无副作用；无效选项拒绝；超时→None→stop；界面回答身份=配对会话 | 全部按预期；三通道身份 distinct（signal/cli/pair＋session UUID）；角色级授权拒绝未测（归 M1+） | p0-03-execution.md §1–§10 | ask 原生 deadline 已验证（1 分钟） | **PASS** |
| 双 Harness 探针（P0-04） | 0.1.16＋OpenCode 2.5.1＋Kimi CLI 1.49.0 | `thread start --provider … --model … --wait --json` ×2 | 两种真实 Harness 各自完成同一受限夹具 | 两 thread 均 completed，reply="OK"，error=null | p0-04-execution.md §1 | 夹具为无文件访问的连通探针 | **PASS** |
| Run↔Thread 映射（P0-04） | 0.1.16 | workflow agent 步骤 ×2（按 model.instanceId 路由） | 步骤记录 threadId；thread 读回 provider/model/brief | 步骤含 threadId；thread show 显示 provider/slug/状态/系统消息 | p0-04-execution.md §2 | 无 | **PASS** |
| 停止后读回（P0-04） | 0.1.16 | 运行中 cancel → show＋thread show | 取消生效、无重试、双侧状态可读 | run=cancelled（reason 落库），step=failed/cancelled attempts=1；thread=interrupted＋provider/model 可读 | p0-04-execution.md §3 | 未测暂停（pause/resume）路径 | **PASS** |
| 重入/暂停/重启演练（P0-05） | — | 未测 | — | — | — | Server 重启、代码步重入待 M0-05 | **NOT_RUN** |

## 2. Harness 登记（02 §2 要求字段）

| 字段 | Harness A: OpenCode | Harness B: KimiCode |
|---|---|---|
| 可执行文件来源 | 桌面版捆绑：D:\OpenCode\resources\opencode-cli.exe | pip 安装：D:\kimi-code\Scripts\kimi-cli.exe（用户登录用同一二进制） |
| 版本 | v2.5.1（≥2.0.18 ✓） | 1.49.0（ACP: ACPVersionSpec v1, sdk 0.8.0, spec v0.10.8） |
| T3 接入方式 | 原生 Provider（providers-opencode.md），实例 ID `opencode` | 本地 ACP 命令（kimi-cli.exe acp），实例 ID `acpRegistry_kimicode` |
| 模型 slug | zai-coding-plan/glm-5.3 | kimi-code/kimi-for-coding |
| 权限模式 | 实测经 workflow agent：runtimeMode=approval-required，无工具调用，自报零文件访问 | 同左；取消时 thread=interrupted，无越权痕迹 |
| 配置摘要 | 认证与桌面版共享（~/.local/share/opencode/auth.json） | Provider Environment：PYTHONIOENCODING=utf-8、PYTHONUNBUFFERED=1（GBK 根因规避，必设）；kimi 侧登录 ~/.kimi/ |
| 证据引用 | p0-04-execution.md；thread `workflow:8b855af9…`＝completed | p0-04-execution.md；thread `workflow:f478651b…`＝interrupted（取消测试） |
| 实测日期 | 2026-12-14 | 2026-12-14 |

## 3. 适配事实（ADR-DEV-01 补充）

- agent 步骤签名：`agent(name, { brief, project|thread, returns?, model?:{instanceId,model}, runtimeMode?, timeout? })` → `{ value, thread }`；失败暂停运行，`agent.try` 返回失败数据
- 定义文件名正则 `^[A-Za-z0-9_][\w.-]*\.(ts|mts|js|mjs)$`；注册名＝`workflow()` 首参＋`@version`
- `Schema/Effect/Option/Duration/Schedule` 为注入全局；`T3` 对象仅含 workflow/step/agent/ask/wait/sleep/title/stop/skip/invoke/within/every/daily/webhook 等
- `workflow show` 接受 runId（run:xxx / key 不行）；`thread configure` 可读写 provider/model
- Windows shell 传 JSON 的引号剥离：适配器必须绕开 cmd 垫片（node 直调 / MCP / SDK）
- Provider 实例 ID：原生＝`opencode`；本地 ACP＝`acpRegistry_<name>`
- kimi ACP 需环境变量 PYTHONIOENCODING=utf-8（GBK 控制台根因），已配置在 Provider Environment

## 4. 未覆盖项（进入 M0-05/M0-06 的原因）

1. P0-05：代码步重入、Server 重启恢复、暂停/恢复、快照与派发计数
2. P0-03 三子项：Needs-you 界面回答（需人）、多身份拒绝路径、ask 原生 deadline
3. P0-06：干净副本复现、GitHub 只读调查、M0 汇总报告
