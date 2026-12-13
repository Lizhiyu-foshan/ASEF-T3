# M0-01 原始命令日志（P0-01 证据）

- 执行: OpenCode（GLM-5.3-Flash）统筹对话 · 单写入者
- 窗口: 2026-12-13T14:05:41Z ～ 2026-12-13T14:08:51Z（UTC）
- 环境: LAPTOP-8VDD4TFL / Windows NT 10.0.26300 / PowerShell 5.1.26100.9818
- 性质: 全部只读命令。未安装软件、未写工作区外路径、无外部写动作。

## CMD-01 时间与系统

```
命令: Get-Date / OSVersion / PSVersion / Host
输出:
  UTC=2026-12-13T14:05:41Z
  OS=Microsoft Windows NT 10.0.26300.0
  PSVersion=5.1.26100.9818
  Host=LAPTOP-8VDD4TFL User=home
退出码: 0
```

## CMD-02 工作目录（含隐藏项）

```
命令: Get-ChildItem -Force
输出: docs\  AGENTS.md  README.md  START.md（无隐藏文件、无 .git）
退出码: 0
```

## CMD-03 相关进程扫描

```
命令: Get-Process | Where-Object ProcessName -match "t3|codex|claude|opencode|node|python" | Group
输出: node x1、OpenCode x7、opencode-cli x1、opencode-pty x1（均属本会话宿主；无 t3/codex/claude 进程）
退出码: 0
```

## CMD-04 git 状态

```
命令: git rev-parse --is-inside-work-tree / git status --porcelain / git log --oneline -1
输出: 三条均 fatal: not a git repository (or any of the parent directories): .git
退出码: 128 / 128 / 128
结论: 工作区不是 git 仓库，无分支/HEAD/WIP 可核对。
```

## CMD-05 运行时与工具链

```
命令: Get-Command + <tool> --version（node npm pnpm yarn bun deno python py git gh docker）
输出:
  node    D:\nodejs\node.exe  v24.15.0
  npm     D:\nodejs\npm.ps1  version_query_failed（.ps1 包装查询失败）
  pnpm    NOT_FOUND
  yarn    NOT_FOUND
  bun     NOT_FOUND
  deno    NOT_FOUND
  python  C:\Python314\python.exe  Python 3.14.5
  py      C:\WINDOWS\py.exe  Python 3.14.5
  git     D:\Program Files\Git\cmd\git.exe  git version 2.55.0.windows.5
  gh      C:\Program Files\GitHub CLI\gh.exe  gh version 2.97.0 (2026-07-31)
  docker  NOT_FOUND
退出码: 0
```

## CMD-06 npm 版本（CMD-05 补测）

```
命令: cmd /c "npm -v"（经 npm.cmd）
输出: version=11.12.1
退出码: 0
```

## CMD-07 T3 与 Harness CLI 存在性

```
命令: Get-Command（t3 t3code codex claude claude-code gemini cursor-agent aider opencode asef）
输出: 全部 NOT_FOUND（opencode：桌面应用进程在运行，但 CLI 不在 PATH）
退出码: 0
```

## CMD-08 相关环境变量（名称级，值未读取）

```
命令: Get-ChildItem env: 过滤 T3|GITHUB|ANTHROPIC|OPENAI|CODEX|CLAUDE|GLM|ZAI
输出: 无匹配项
退出码: 0
```

## CMD-09 网络 TCP 443 探测（只读）

```
命令: System.Net.Sockets.TcpClient BeginConnect，4 秒超时
输出: github.com reachable；api.github.com reachable；registry.npmjs.org reachable
退出码: 0
```

## CMD-10 基线文件 SHA-256（写入本轮报告之前采集）

```
命令: Get-ChildItem -Recurse -File | Get-FileHash -Algorithm SHA256（显示前 16 位）
输出:
  E2F7FF1ED0653931  AGENTS.md
  A158440BD3A39365  README.md
  F361AF5D7322E4A1  START.md
  51E6B23FB7D2A654  01-ASEF-T3-Requirements-V3.0.md
  8D4D69256F3CD5D9  02-Technical-Decisions.md
  A234E70610FFCCE0  03-Implementation-Backlog.md
  362341A95BF0C87C  04-Testing-and-Acceptance.md
  3FCD6073C4D06D75  05-Development-Progress.md
退出码: 0
注: 共 8 个文件（更正本会话早前"9 个文件"的口误）。此哈希为 M0-01 开始前的文档基线。
```

## NET-01 上游只读核对（公开 API，无鉴权、无写动作）

### NET-01a Commits API：pinned commit 存在性

```
URL: https://api.github.com/repos/pingdotgg/t3code/commits/bde3b7372e2f0a78a41bcf7041e8e4c277694d5b
结果: 200
  sha 存在，GitHub 签名 verification.verified=true（reason=valid）
  提交时间: 2026-12-13T11:24:09Z
  message: "fix(web): a right-to-left project name reads in order in command palette match hints (#54875)"
  tree: bea010e727e90c9b8c5ac63e8b679affd8221fab
  parent: 9734cba6cedc5bd9291a8b843dcd9d37db1b5290
```

### NET-01b raw 抓取失败记录

```
URL: https://raw.githubusercontent.com/.../docs/user/workflows.md @ pinned commit
结果: 传输错误（Transport error），未获取。
处置: 按 AGENTS.md"已确认无副作用的瞬时失败最多原样重试一次"，改走 api.github.com 通道（NET-01c/d）。
```

### NET-01c Contents API：docs/user 目录 @ pinned commit

```
URL: https://api.github.com/repos/pingdotgg/t3code/contents/docs/user?ref=bde3b7372e2f0a78a41bcf7041e8e4c277694d5b
结果: 200。01 §15 引用的文档全部存在，关键条目（blob sha1 为内容 SHA-1，非 SHA-256）:
  workflows.md          a9a7f3082e2d2feab56d533ce0c57c3d23e16250  6522 字节
  portable-handoffs.md  56a660dc85166151783b257f597acaac01b4584a  1901 字节
  permission-modes.md   7e7ab8ee6bacb742bae330544ab1c070a5684b7c  3761 字节
  managed-policy.md     5db49aabafba6f7023917c6c30c69ceb47a5d440  7941 字节
  providers-codex.md    9ba75bcdfed4f562befd795f8f3d5b756ded3d5c  4702 字节
  providers-claude.md   9f9754442936e606d64cd07fe3a95747307b254c  6253 字节
```

### NET-01d Blobs API：workflows.md 内容核对

```
URL: https://api.github.com/repos/pingdotgg/t3code/git/blobs/a9a7f3082e2d2feab56d533ce0c57c3d23e16250
结果: 200，base64 解码成功（6522 字节）。
资料级核对要点（文档能力，尚未接口实测）:
- Labs 开关: Settings → Labs → Workflows；headless 可设 ~/.t3/userdata/settings.json 的 "workflowsEnabled": true。停用时运行暂停，重新启用后恢复
- 定义: ~/.t3/workflows/ 下 .ts 文件，目录监视热重载；可用 T3CODE_WORKFLOWS 指定路径（与 01 §5.1 一致）
- 全局: T3 / Effect / Schema / Option 免 import；workflow(name, { version, payload }) 定义
- 版本化: 有未完成 Run 时保留旧版本定义；bump version 部署新步骤（与 01 §5.1 一致）
- CLI: t3 workflow start <name> --input '<json>' --key <key> / list / show / resume / cancel / questions / signal / withdraw / hooks / store list / store set
- 原文: "--key deduplicates starts across retries and version bumps"（P0-02 文档依据）
- signal 回答开放问题或唤醒 channel 等待；等待前到达的 signal 默认缓冲 7 天；withdraw 使 ask 返回 None
- 问题回答记录 answeredAt 与 answeredBy（P0-03 身份核验线索；真实身份仍须实测）
- 并发: workflow 级 concurrency 上限；within(pool, { limit }) 步骤池，limit:1 即锁
- 触发器: every/daily 调度（离线错过 >10 分钟的 daily 跳过）；webhook 经 t3 workflow hooks 取密钥路径，按投递头（如 X-GitHub-Delivery）去重、>1MiB 拒收、限流 60 runs/min；Issue/PR 触发轮询约每分钟、仅处理 workflow 首次加载后新开条目（与 01 §5.1 一致）
- 重试与暂停: 失败代码步在 5/20/80 分钟后自动重试（Resume 立即）；失败/超时 agent 步暂停等待人工 Resume；离线启动失败自动重试；取消永久停止活动 agent turn 与子 Run（P0-05、AC-39 依据）
- "Runs only advance while the server that started them is online"（P0-05、AC-17 依据）
```

**等级声明**: NET-01 全部为资料核对（存在性 + 文档能力）。不得据此宣称 T3 接口能力已验证（04 §1）。
