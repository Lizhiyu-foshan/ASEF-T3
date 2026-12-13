# M0-01 环境与仓库盘点（P0-01）

- 任务: M0-01 ｜ 执行/写入者: OpenCode（GLM-5.3-Flash）统筹对话
- 时间: 2026-12-13T14:05:41Z ～ 14:08:51Z（UTC）｜ 方法: 全部只读命令，原始输出见 [commands-log.md](M0-01/commands-log.md)
- 基线: 写入本报告前，工作区为 8 个文档文件（SHA-256 见 commands-log CMD-10），非 git 仓库

## 1. 实测快照

| 项 | 实测值 | 证据 |
|---|---|---|
| 宿主 | LAPTOP-8VDD4TFL，Windows NT 10.0.26300，PowerShell 5.1 | CMD-01 |
| 工作区 | D:\ASEF-T3，8 个文档文件，无隐藏文件，非 git 仓库（git exit=128） | CMD-02/04/10 |
| 相关进程 | node×1、OpenCode×7、opencode-cli、opencode-pty（均属本会话宿主）；无 t3/codex/claude 进程 | CMD-03 |
| 工具链 | node v24.15.0、npm 11.12.1、git 2.55.0.windows.5、gh 2.97.0、Python 3.14.5 | CMD-05/06 |
| 工具链缺口 | pnpm / yarn / bun / deno / docker 未安装 | CMD-05 |
| T3 | t3 / t3code CLI 均不存在；无 T3 Server、Labs、Workflow 任何证据 | CMD-07 |
| Harness | codex / claude / gemini / cursor-agent / aider CLI 均不存在；当前仅 OpenCode 宿主一种执行环境 | CMD-07 |
| 网络 | github.com、api.github.com、registry.npmjs.org TCP 443 可达 | CMD-09 |
| 环境变量 | 无 T3/GITHUB/ANTHROPIC/OPENAI 等相关变量（名称级扫描，值未读取） | CMD-08 |

## 2. 上游核对（资料级，非接口实测）

- pinned commit `bde3b7372e2f0a78a41bcf7041e8e4c277694d5b`：存在，GitHub 签名 verified=true，提交于 2026-12-13T11:24:09Z（NET-01a）。01 §15 的引用有效。
- 01 §15 引用的上游文档在该 commit 全部存在（NET-01c）；`docs/user/workflows.md` 内容已核对（NET-01d）：
  - Labs 开关、`T3CODE_WORKFLOWS` 受控目录、定义版本化与热重载
  - `--key` 对重试与版本升级去重（P0-02 的文档依据）
  - ask / signal / withdraw 问题机制；回答记录 answeredAt / answeredBy（P0-03 身份核验线索）
  - 失败代码步自动重试（5/20/80 分钟），失败/超时 agent 步暂停待人工 Resume（P0-05、AC-39 依据）
  - 仅启动 Run 的 Server 在线才推进；Issue/PR 触发仅面向定义加载后新开条目（与 01 §5.1 预期一致）
- 结论等级：**资料核对**。文档能力 ≠ 接口实测，不得据此签署任何 P0。

## 3. 缺口与对 M0 的影响

| 缺口 | 影响 | 最小补充 |
|---|---|---|
| T3 未安装，无试验 Server/Labs 环境 | P0-01 余项、P0-02/03/05、任务 M0-02/03/05/06 | 批准安装 T3；准备启用 Labs 的专用测试 Server/Environment |
| 无任何 Harness CLI，仅一种宿主执行环境 | P0-04、M0-04（要求两种真实 Harness） | 至少两种独立 Harness 的安装授权与凭据引用；模型不充当 Harness 身份 |
| 非 git 仓库，无版本控制基线 | 全部任务的基线固定与回退能力 | 批准 `git init` + 初始提交（本地，无远端推送） |
| 无测试预算登记 | P0-02 起的付费调用无上界 | 登记试验预算（模型调用、GitHub 资源） |

## 4. 本次授权内的允许与禁止动作

- **允许**：本地只读检查；写 `reports/`、`config/`、`docs/05`；只读访问公开上游资料
- **禁止（未授权）**：安装任何软件；`git init`；外部写动作（push / PR / issue / 部署）；重启共享服务；保存密钥或未脱敏日志

## 5. 未知项

1. 用户是否已持有 T3 可安装版本/订阅，及偏好的安装通道（包名、发行物）
2. 两种 Harness 的可得形态与授权（订阅类型、登录方式）
3. 是否有可用的 GitHub 测试仓库与预算上限
4. T3 试验 Server 是否可由本机承担——workflows.md 明确 "runs only advance while the server that started them is online"，对无人值守的影响须安装后实测

## 6. 结论与 P0-01 状态

- M0-01 交付：本文件 + [commands-log.md](M0-01/commands-log.md) + `config/t3-version.lock.draft`（M0-02 的独立部分，任务整体 BLOCKED）
- **P0-01：部分完成，不签署完整结论。** 环境侧（宿主、工作区、工具链、网络、缺口）已实测记录；"实际安装版本、Workflow 开关、CLI 帮助、可用权限"因 T3 未安装为 NOT_RUN（04 §1：没有真实版本不能签署）
- M0 其余任务：M0-02 BLOCKED（§4 B-01），M0-04 BLOCKED（§4 B-02）；M0-03/05/06 依赖 M0-02 保持 TODO
- M1 准入：不适用（M0 未完成）
