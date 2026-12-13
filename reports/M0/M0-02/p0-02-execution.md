# M0-02 执行记录：P0-02 同键去重实测（PASS）

- 任务: M0-02 ｜ 执行/写入者: OpenCode（GLM-5.3-Flash）统筹对话
- 时间: 2026-12-13T18:13:13Z ～ 18:14:01Z（UTC）｜ 状态: **P0-02 PASS**（a/b/c 子场景全过）
- 环境: 本机专用试验 Server（`t3 serve --no-browser`，127.0.0.1:3773），T3 v0.1.16，Labs 经 `T3CODE_WORKFLOWS` 环境变量＋settings.json 双通道确认

## 0. 被测对象与定义摘要

| 项 | 值 |
|---|---|
| 定义文件 | `~/.t3\workflows\m0-counter.ts`（与仓库 `workflows/m0-counter.ts` 副本 SHA-256 一致） |
| 定义摘要 | SHA-256 `29615f15d644121d9b04fa6f3996a5ac62ac3f785858938aa5a2ff23432abb6b` |
| 注册记录 | server 日志: `Workflows registered { directory: 'C:\\Users\\home\\.t3\\workflows', workflows: ['m0_counter@1', 'release@1'] }` |
| 注册语义 | `name@version`（workflow() 第一参数＋version 字段），与文件名无关 |
| 业务副作用 | 无。唯一状态为工作流内部计数；无外部写动作 |

## 1. P0-02a 同键去重 — PASS

同一 `--key asef-m0-p0-02a` 连续两次 `t3 workflow start m0_counter --json`：

- 启动 #1（18:13:13.185Z）: runId `988d9964ceaee005f511c4ca378d299d`，status running，steps []
- 启动 #2（数秒后）: **同一 runId** `988d9964ceaee005f511c4ca378d299d`，status waiting（probe_gate），steps:
  - `bump_counter`（kind=step）: completed，**attempts: 1**，result: 1 —— 结构化步骤恰好执行一次
  - `probe_gate`（kind=ask）: running —— 按设计停在等待问题
- `t3 workflow list`: 该键仅对应一条 Run 记录

判定: 原键重复提交只有一次有效执行 ✓（CLI 帮助原文承诺 "starting again with the same key is the same run, not a second one"，实测一致）

## 2. P0-02b 异键对照 — PASS

- 新键 `asef-m0-p0-02b`: 新 runId `192d9af41afe281045789f8a578699be`，独立 Run
- `t3 workflow list`: 两条 Run 并存，互不影响

## 3. P0-02c 定义摘要记录 — PASS

- server 启动/热重载日志输出注册清单（name@version），上表已记录
- 定义文件 SHA-256 已固定；仓库副本与部署副本哈希一致

## 4. P0-03 前置观察（非本轮检查项）

- `t3 workflow questions` 列出两个 Run 的 probe_gate 问题，含 title 与 choices JSON
- 问题与 runId 关联清晰；身份字段（answeredBy/answeredAt）待 P0-03 正式实测

## 5. 调试过程关键事实（供 ADR 与后续适配参考）

1. `~/.t3/workflows/` 为默认定义目录（server 日志确认）；`T3CODE_WORKFLOWS` 环境变量可覆盖
2. 定义文件名须匹配 `^[A-Za-z0-9_][\w.-]*\.(ts|mts|js|mjs)$`（二进制内正则）
3. `T3` 全局对象仅含 `workflow / step / ask / stop / title`（及 agent 相关）；**`Schema / Effect / Option` 是环境全局，不可从 T3 解构**（解构得 undefined → 加载失败 "Cannot read properties of undefined (reading 'Struct')"）
4. 加载失败文件被跳过并在 server 输出 WARN（file/line/message）；全部失败时 start 报 "This server defines no workflows yet."（注册表空）；部分成功时对未注册名报 "No workflow named X is registered."
5. UTF-8 BOM 文件（PS5.1 `Set-Content -Encoding UTF8` 产生）的处理未单独验证；统一以无 BOM UTF-8 写入
6. settings.json（`~/.t3/userdata/settings.json`）的 `workflowsEnabled: true` 生效（server 日志 "Workflows are on"）
7. CLI 与 Server 经 MCP（`mcp.tool.t3_workflow`）通信；Server 监听 127.0.0.1:3773
8. pypi/npm 镜像源可达而 GitHub 归档限速——影响后续 `t3 update` 策略，须在升级回归中验证离线/镜像升级路径

## 6. 敏感信息声明

- Server 配对 Token（stdout 启动横幅）未录入本报告；日志文件位于工作区外的临时目录
- 本轮无密钥、无业务数据、无外部写动作

## 7. 结论

- **P0-02: PASS**（含 a/b/c 子场景与计数证据）
- M0-02 任务完成条件（03）: 同键→同一逻辑 Run ✓；异键→独立对照 ✓；定义摘要已记录 ✓
- 遗留: agent 步骤与能力矩阵留待 M0-04（需已认证 Provider / 第二 Harness）
