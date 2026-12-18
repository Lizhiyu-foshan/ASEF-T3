# 07 · 部署指引（ENV-01 交付）

一键部署 ASEF × T3 框架到本机，并给出未来云端迁移要点。适用：全新机器复建，或本机环境损坏后重建。

## 1. 前提（脚本只检查不代装）

| 组件 | 要求 | 用途 | 安装方式（自行执行） |
|---|---|---|---|
| Node.js | ≥ 22.x | npm workspaces／tsx／vitest | nodejs.org 或 nvm-windows |
| npm | 随 Node | 依赖安装 | 随 Node |
| git | 任意近期版 | 仓库操作 | git-scm.com |
| gh CLI | 已登录（repo scope） | GitHub 远程操作 | cli.github.com＋`gh auth login` |
| T3 CLI | 与 `config/t3-version.lock` 的 release_version 一致（当前 0.1.16） | 工作流引擎 | `npm i -g t3` 后核对 `t3 --version` |
| 仓库本体 | D:\ASEF-T3（含本脚本） | 部署对象 | git clone 或整目录拷贝 |

可选 Harness（实现委派用，不影响部署探针）：OpenCode 桌面版、KimiCode（kimi-cli）。

## 2. 一键部署

```bat
cd /d D:\ASEF-T3
scripts\deploy\deploy.cmd
```

可选开关：
- `-Junctions`：为 OpenCode 用户数据建 C:→D: junction（**仅在 C: 侧目录不存在时创建**；C: 侧已有真实数据目录时脚本只警告不动作，先手工迁移数据——见 §6）
- `-Tests`：末尾跑全量 vitest
- `-SkipServer`：不动 T3 服务器

脚本**幂等**：已存在的目录/环境变量/服务一律跳过，可反复执行。

## 3. 脚本各步骤（做了什么／绝不做什么）

| 步骤 | 做了什么 | 绝不做什么 |
|---|---|---|
| 前提检查 | node/npm/git/gh/t3 版本探测；缺失只报 FAIL 与指引 | 不自动安装任何系统级软件 |
| npm install | 仓库根 `npm install`（workspaces＋devDependencies） | 不升级已有依赖版本 |
| 数据目录 | 创建 `apps-home\opencode\{.local-share,.config,roaming}` 与 `apps-home\.t3` | 不搬移已有用户数据 |
| junction（opt-in） | 仅当 C: 侧不存在时创建；是 junction 则跳过；是真实目录则 **WARN 跳过** | 不覆盖/不删除任何真实数据 |
| 环境变量 | 用户级 `T3CODE_HOME`／`T3CODE_WORKFLOWS` 指向 apps-home | 不改系统级变量 |
| T3 服务器 | 端口 3773 不在线时经 **WMI 脱钩**启动（独立于部署会话，launcher 写入 apps-home） | 在线则跳过；不杀已有进程 |
| 探针 | `t3 workflow list`＋workflows 目录检查（`-Tests` 加跑全量 vitest） | — |

## 4. 数据目录与 junction（B-05 教训）

- 本框架数据在 `D:\ASEF-T3\apps-home\`（已被 .gitignore，含凭据永不入库）。
- OpenCode 用户数据（`.local\share\opencode`、`.config\opencode`、`Roaming\opencode`）通过 **junction** 把 C: 原路径指到 D:，软件零配置无感。
- **B-05 教训（必读）**：桌面应用会**自更新并更换数据目录身份**（实例：ai.opencode.desktop→co.anomaly.opencode），更新后首启创建全新 profile，表现为"项目列表为空"——**先查数据目录是否换了身份，再怀疑迁移**。核验方法：对比 `opencode.db` 字节数＋`project` 表行数（SQLite 只读查询），不要只看 UI。
- **迁移后全目录核对清单**（本次教训）：不只核对三个关键文件，应对迁移前后各做一次顶层条目计数＋关键文件字节数对比，并留双份完整 DB 备份（`opencode-db-backup.db`）。

## 5. 验证清单

1. `scripts\deploy\deploy.cmd` 末行 `DEPLOY RESULT: OK`
2. `t3 workflow list` 有输出（Server 在线，127.0.0.1:3773）
3. `npx vitest run` 全绿（当前基线 391 passed＋3 live skip）
4. OpenCode 桌面版打开任一历史项目，会话可见（数据库连通）
5. `npx tsx scripts/e2e-m4.mts stage1` 9/9（可选，链路冒烟）

## 6. 故障排查

| 症状 | 根因 | 处置 |
|---|---|---|
| .cmd 中文乱码／"不是内部或外部命令" | cmd.exe 按 GBK 解析 UTF-8 中文 | 部署脚本一律**纯 ASCII**（本套已遵守；自写脚本同样遵守），中文说明放 .md |
| git push/fetch 连不上 github.com，但 gh 正常 | github.com DNS 污染 | 改走 gh REST/GraphQL（仓库已内置该适配）；或 `dns.alidns.com/resolve` 查真实 IP＋hosts（需管理员）；恢复后切回原生 git |
| codex／OpenAI 端点超时 | 同上族 DNS 污染 | 开系统代理后以 `HTTPS_PROXY` 注入重试（M4 收口即此法，127.0.0.1:10090 实证） |
| `t3 workflow list` 报 No running server | T3 服务器掉线 | 重跑部署脚本（WMI 脱钩自动拉起）或手工 `t3 serve --no-browser`（带 T3CODE_HOME） |
| 桌面应用项目列表为空 | 见 §4 B-05 教训 | 查数据目录身份变更与 DB 行数，勿轻信 UI |
| SQLite 文件被锁无法读 | 应用正在写 | 复制后查副本，或 Python `mode=ro` URI |

## 7. 云端迁移要点（ENV-01 后续，M5 前规划）

- **进程监督**：本机 WMI 脱钩 → 云端改服务管理器（Windows Service／systemd／容器 supervisor），崩溃自拉起＋开机自启。
- **数据持久化**：apps-home 对齐到云盘卷/对象存储快照；**每日自动备份 DB**（SQLite `backup` API 或文件快照，保留 N 份）——本机现为手工双备份，云端必须自动化。
- **网络与密钥**：出口白名单（github.com/api.openai.com/api.kimi.com/阿里 Zai）；密钥入密管（env 注入），**严禁入库**（apps-home 已 gitignore 的纪律延续）。
- **DNS 稳定性**：云上解析干净，git 原生传输可直接用；仍保留 gh 适配作为降级路径。
- **staging 服务**：:4773 改为常驻服务＋独立数据卷（DEV-021-A 语义不变）；AC-55 的"通知服务重启"真实腿在云端补测。
- **回退**：每步迁移前留快照；应用包回退前核对 DB schema（版本锁纪律沿用）。

## 8. 本交付的边界

- 本脚本面向**本机单实例部署**；多实例/集群/HTTPS 入口不在范围（M5 生产化另行设计授权）。
- 脚本不搬运既有用户数据（junction 步骤仅建链不搬数据）——数据迁移走 §4 清单的手工流程，避免自动化误删。
