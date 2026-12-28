# ASEF-T3 本地试用运维与独立交接手册（v1.0，DEV-034）

> 适用对象：接手本地试用的新机器 / 新目录工程师（包括未参与本仓库开发的新会话）。
> 本手册假定你**只拿到本仓库干净检出（git clone / bundle）和本文件**，未参与框架开发。按本手册只改配置文件，即可完成：安装与自检、隔离 T3 Server 启动、Daemon（`asefd`）启停与重启、从真实来源投递需求、由 T3 主流程 `asef-task-main` 推进到 H3、人工门签署（approve / reject 无意见挂起 / reject 有意见重审）、三视图控制台查看与操作、换模型/换 Harness（只改配置）、跨 Harness 并行、中断与物理停机恢复、本地交付解包独立验收。
> 版本基线说明：本手册基于 DEV-033 / DEV-034 差距修复批次编写。运行结果与历史签署以 `docs/05-Development-Progress.md` 最新卡片为准。

---

## 0. 十条不可逾越的红线（违反任意一条都不算合规运行）

1. **交付上限 `EXPORT_ONLY`**：所有产出仅写本地 bundle / patch / manifest。不推送业务远端、不合并 PR、不部署、不发外部消息。`PROD_VERIFIED` 永远保持 `false`，不签 `MVP_ENGINEERING_DONE` / `MVP_DUAL_GOAL_DONE`。
2. **绝不碰共享主 T3 实例**：本机共享主 T3 Server 默认在 `127.0.0.1:3773`（主实例进程 PID 可用 `Get-CimInstance` 核查，通常在 `apps-home\.t3` 下）。一切演练只在**隔离 `--base-dir`** 与**独立端口**上进行；只允许杀你自己启动的隔离进程树（按命令行包含你的隔离目录名精确匹配 PID），严禁 `taskkill /IM t3.exe /F` 无差别杀进程。
3. **人工 H1/H2/H3 与澄清必须由有权人作答，Agent 不代签、不自动批准**：工作流 `asef-task-main` 内没有任何自动批准开关。只有两类合法作答：
   - 正式任务：用户本人在 T3 UI / 控制台页面 / 对话 `question` 卡中亲自选择 `approve` 或 `reject`，或亲自给出修改意见；
   - 沙箱演练（仅在用户明确授权该演练由沙箱角色代演时）：演练线程扮演「受测工程师」点击，并在报告中把每次决定的 `actorKind` / 签署者身份写清楚（不得写成用户亲签）。`scripts/r4-gate-bridge.mts answer` 强制要求 `--quote`（原话引用）非空，否则拒绝投递。
4. **不开发第二套流程引擎（ADR-DEV-03）**：业务编排、澄清、H1/H2/H3 `ask`、开发/设计/测试/评审 Agent 调用全部在 **T3 工作流内**（`T3.workflow` / `step` / `agent` / `ask` / `Effect.all`）完成。不要在 T3 之外写 shell/python 循环串接模型 CLI 充当主流程。
5. **禁用 `full-access`**：T3 0.1.17 合法的 `runtimeMode` 只有四档 `approval-required` / `auto-accept-edits` / `auto` / `full-access`（**没有 `runtimeMode: "read-only"`**，写了会直接建线程失败！）。写代码用 `auto`（Kimi 必须用它）或 `auto-accept-edits`（OpenCode 可用）；**只读评审/澄清/变异检索用 `interactionMode: "plan"`** 搭配上述合法 `runtimeMode`。即使配置误写 `full-access` 或 `read-only`，工作流也会强制收敛到合法非 full-access 档位。
6. **不改受保护测试来让结果变绿**：不得修改 `d02-*`、`i01-*`、`s02-*`、`m8-gap-intake*`、`m703*`、`m704*`、`m801*`、`m802r*`、`ledger.test.mts`、`asefd-process-contract` 等受保护测试。R4 的实现者工作区守卫会拒收任何触碰 `test/` 或写域白名单之外文件的补丁；保护测试套件在集成验证时从原件重新复制到干净检查目录。
7. **不动 Git 历史、不覆盖旧签署**：A1/A2/B 与 G01–G09 的已签文件（尤其 `reports/Swarm/G-matrix/g01-g09-matrix.json` 及其绑定哈希）只读保留；更正只写 dated 附录或新文件。
8. **凭据只走环境变量，不写进仓库文件**：企业微信 `token` / `EncodingAESKey`、API key 等只经环境变量传入；不得把真实密钥写进 `config/*.json`、日志或交付包。
9. **测试与产品实现分开授权**：测试角色在专属 `testDir` 编写 `test-intents.json`；开发角色只能写 `plan.json` 中批准的 `writePaths`；保护套件放在实现写域之外。
10. **账本时间只用真实 UTC 且不得晚于提交时间**：写 `docs/05` 时首列取 `new Date().toISOString()`（本机为 UTC+8，切勿把本地时间加 `Z`），不要在正文里写未来 ISO-Z 时间字面量。

---

## 1. 新机 / 新目录准备与自检

### 1.1 前置依赖

| 依赖 | 要求 | 检查命令 |
|---|---|---|
| Node.js | **≥ 24**（推荐 v24.15.0；代码使用内置 `node:sqlite` 的 `DatabaseSync`） | `node -v` |
| Git | ≥ 2.40（支持 `git bundle`、`git apply`） | `git --version` |
| T3 Code 二进制 | 本仓库锁定 **v0.1.17** `t3.exe` | 见 `config/t3-version.lock` 与下方路径 |
| T3 Provider | 至少配好两个可用 Harness 实例（实测可用：`acpRegistry_kimicode`（Kimi Code）与 `opencode`（OpenCode）；Codex 实例在本机 T3 0.1.17 线程启动存在 `create-thread` 失败现象，建议作为回退链首项并配置 Kimi/OpenCode 回退） | 见 §3 |

### 1.2 获取代码与安装依赖

```powershell
# 方式 A：从远端 clone（只读拉取允许，但不向业务远端写）
git clone <仓库 URL> D:\work\asef-handover
cd D:\work\asef-handover
# 固定 autocrlf 不改动你后续验证克隆的字节摘要（脚本内部 git 调用已统一加 -c core.autocrlf=false）

# 方式 B：从 git bundle 离线解包
git -c core.autocrlf=false clone -b <分支名> <bundle路径> D:\work\asef-handover
cd D:\work\asef-handover

# 安装依赖（仓库含 package-lock.json）
npm ci --no-audit --no-fund
```

> **PowerShell 坑 1（重要）**：本机执行策略常拦截 `npx.ps1`（报 `PSSecurityException`）。**不要用 `npx vitest` / `npx tsc` / `npx tsx`**，改用以下直接调用方式：
> - Vitest：`node node_modules/vitest/vitest.mjs run`
> - TypeScript：`node node_modules/typescript/bin/tsc`
> - tsx 运行 TS 脚本：`node --import tsx scripts/<脚本>.mts`（或 `node node_modules/tsx/dist/cli.mjs ...`）

### 1.3 安装与类型自检

```powershell
cd D:\work\asef-handover
node scripts/validate-daemon-config.mjs --config config/automation.config.example.json --type automation
node scripts/validate-daemon-config.mjs --config config/daemon.config.example.json --type daemon
node node_modules/typescript/bin/tsc -p tsconfig.scripts.json --noEmit
node node_modules/vitest/vitest.mjs run scripts/tests/d01-config.test.mts scripts/tests/r4-task-main-contract.test.mts
```

预期：两个 config 校验输出 `PASS`；`tsc` 退出码 0（0 诊断）；vitest 输出 `Test Files ... passed`、`EXIT=0`。

---

## 2. 启动完全隔离的 T3 Server（绝不污染主实例 3773）

假设工作目录为 `D:\work\asef-handover`，在 `D:\work\t3-lab` 下建隔离 `t3home`。**千万不要覆盖 `HOME` 或 `USERPROFILE`**（覆盖后 Kimi / OpenCode 找不到自己的登录凭据）。**必须显式覆盖 `T3CODE_WORKFLOWS`**（本机宿主环境预置了指向共享目录 `apps-home\.t3\workflows` 的 `T3CODE_WORKFLOWS`，不覆盖会加载错工作流目录！）。

用以下 PowerShell 脚本启动隔离 T3（可先写为 `start-isolated-t3.ps1` 后执行）：

```powershell
$ErrorActionPreference = "Stop"
$repo = "D:\work\asef-handover"
$t3exe = "$repo\apps-home\.t3\runtime\versions\0.1.17\t3.exe"
$t3home = "D:\work\t3-lab\t3home"
$port = 38910   # 选一个空闲端口；不要与 3773 冲突

New-Item -ItemType Directory -Force -Path "$t3home\userdata", "$t3home\workflows" | Out-Null

# 复制真实 providerInstances 到隔离 settings，开启 workflowsEnabled
$real = Get-Content "C:\Users\home\.t3\userdata\settings.json" -Raw | ConvertFrom-Json
$settings = @{ workflowsEnabled = $true; providerInstances = $real.providerInstances }
if ($real.defaultModelSelection) { $settings.defaultModelSelection = $real.defaultModelSelection }
$settings | ConvertTo-Json -Depth 20 | Set-Content "$t3home\userdata\settings.json" -Encoding UTF8

# 安装共享工作流脚本到隔离目录（按需两个都放）
Copy-Item "$repo\workflows\asef-intake-v1.ts" "$t3home\workflows\" -Force
Copy-Item "$repo\workflows\asef-task-main-v1.ts" "$t3home\workflows\" -Force

# 环境：T3CODE_HOME 与 T3CODE_WORKFLOWS 都指向隔离目录，不碰 HOME / USERPROFILE
$env:T3CODE_HOME = $t3home
$env:T3CODE_WORKFLOWS = "$t3home\workflows"

# 后台启动隔离 Server，日志落盘便于诊断
$p = Start-Process -FilePath $t3exe `
  -ArgumentList @("serve", "--base-dir", $t3home, "--port", "$port", "--no-browser") `
  -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput "D:\work\t3-lab\server.out.log" `
  -RedirectStandardError "D:\work\t3-lab\server.err.log"
$p.Id | Set-Content "D:\work\t3-lab\server.pid"
Write-Host "Isolated T3 started pid=$($p.Id) port=$port"
```

**就绪判据（踩坑提醒）**：
- 不要只看 `t3.exe workflow list` 退出码 0 就以为工作流加载了——`workflow list` 列的是 **Run 实例列表**，刚起时为空 `[]`。
- 正确判据：`server.out.log` 里出现 `Workflows registered`（含 `asef-task-main`）以及 `T3 Code server is ready`（冷目录首次跑数据库迁移可能需 35–45 秒，请耐心等到日志出现）。
- `project add` 子命令**不支持 `--json`**，输出形如 `Added project <uuid> (标题) at <路径>.`，UUID 在正则的第一个捕获组。不过在 R4 主流程内，工作流会自动用异步 `spawn` 调 `t3 project add` 注册它的隔离工作区，你通常不需要手工 `project add`。
- CLI 查看工作流：`& $t3exe workflow list --json --base-dir $t3home`（`--base-dir` 放在子命令参数末尾最稳）。

---

## 3. 配置文件说明与「只改配置换模型 / 换 Harness」

R4 用到三类配置 JSON（都放在你的实验目录，例如 `D:\work\t3-lab\configs\`，不要覆盖仓库受保护示例）：

1. `automation.config.json`（`asef.automation/v1`）：定义来源 `sources`、`route_by_step`、`extra_profiles`、`parallel`、`delivery_cap`。
2. `daemon.config.json`（`asef.daemon/v1`）：定义 `asefd` 守护进程数据目录、`poll_defaults`、T3 接入参数。
3. `task-main.config.json`（R4 主流程参数，非 `asef.automation/v1` schema）：定义角色模型路由、`baseSource`/`baseSha`、`candidateServer`、`checks`、预算与重试次数。`asefd` 通过环境变量 `ASEF_TASK_CONFIG_PATH` 把它传给 `asef-task-main`。

### 3.1 `task-main.config.json` 完整模板（开发用 Kimi、独立评审用 OpenCode）

> **目录选址硬要求（实测教训）**：`t3home`、`workRoot`、`stateDir`、daemon `data_dir` 与目录来源 `root_ref` 请一律放在**宿主代码 git 仓库之外的独立目录**（例如临时目录下的独立实验台文件夹），**不要放在本仓库子目录（含 `sandboxes/`）内**——否则 T3 对你注册的 `spec/r*` 等项目目录跑 git 状态检查时会向上命中宿主仓库 `.git`，触发对宿主仓库全树（含大量嵌套克隆/依赖目录）的 git 扫描，拖慢甚至卡死 T3 步骤推进。

```json
{
  "nodeExe": "C:/Program Files/nodejs/node.exe",
  "programRoot": "D:/work/asef-handover",
  "t3Exe": "D:/work/asef-handover/apps-home/.t3/runtime/versions/0.1.17/t3.exe",
  "t3BaseDir": "D:/work/t3-lab/t3home",
  "workRoot": "D:/work/t3-lab/r4-work",
  "specPublishRoot": "D:/work/asef-handover/specs/r4-live",
  "baseSource": "D:/work/t3-lab/source-repo",
  "baseSha": "填40位基线提交SHA",
  "candidateServer": {
    "appCommand": "C:/Program Files/nodejs/node.exe",
    "appArgs": ["src/server.js"],
    "readyPath": ""
  },
  "checks": [
    { "checkId": "protected-suite", "args": ["--test", "--test-reporter=tap", "__PROTECTED_SUITE__"] }
  ],
  "supportedStepKinds": ["http", "http_concurrent", "restart_process"],
  "minMutants": 2,
  "maxClarifyQuestions": 3,
  "skipClarify": false,
  "maxRevisionRounds": 3,
  "maxDevAttempts": 2,
  "maxTestFixAttempts": 2,
  "maxMutantAttempts": 2,
  "requireBaselineRed": true,
  "authRef": "DEV-034",
  "automation": {
    "route_by_step": {
      "clarify": "clarifier",
      "design": "designer",
      "test": "test_author",
      "develop": "implementer",
      "review": "reviewer",
      "mutate": "mutator"
    },
    "extra_profiles": {
      "clarifier": {
        "providerInstance": "opencode",
        "model": "opencode/glm-5.3-flash",
        "runtimeMode": "auto-accept-edits",
        "interactionMode": "plan",
        "timeout": "5 minutes"
      },
      "designer": {
        "providerInstance": "acpRegistry_kimicode",
        "model": "kimi-code/k3.1-pro,thinking",
        "runtimeMode": "auto",
        "timeout": "12 minutes",
        "fallbackChain": ["designer_fb"]
      },
      "designer_fb": {
        "providerInstance": "opencode",
        "model": "opencode/glm-5.3-flash",
        "runtimeMode": "auto-accept-edits",
        "timeout": "12 minutes"
      },
      "test_author": {
        "providerInstance": "acpRegistry_kimicode",
        "model": "kimi-code/k3.1-pro,thinking",
        "runtimeMode": "auto",
        "timeout": "10 minutes",
        "fallbackChain": ["test_fb"]
      },
      "test_fb": {
        "providerInstance": "opencode",
        "model": "opencode/glm-5.3-flash",
        "runtimeMode": "auto-accept-edits",
        "timeout": "10 minutes"
      },
      "implementer": {
        "providerInstance": "acpRegistry_kimicode",
        "model": "kimi-code/k3.1-pro,thinking",
        "runtimeMode": "auto",
        "timeout": "15 minutes",
        "fallbackChain": ["implementer_fb"]
      },
      "implementer_fb": {
        "providerInstance": "opencode",
        "model": "opencode/glm-5.3-flash",
        "runtimeMode": "auto-accept-edits",
        "timeout": "12 minutes"
      },
      "reviewer": {
        "providerInstance": "opencode",
        "model": "opencode/glm-5.3-flash",
        "runtimeMode": "auto-accept-edits",
        "interactionMode": "plan",
        "timeout": "8 minutes"
      },
      "mutator": {
        "providerInstance": "opencode",
        "model": "opencode/glm-5.3-flash",
        "runtimeMode": "auto-accept-edits",
        "interactionMode": "plan",
        "timeout": "8 minutes"
      }
    },
    "parallel": { "mode": "serial", "max_isolated_writers": 1 }
  },
  "roleProfiles": {}
}
```

字段要点：
- `nodeExe`：写 `where.exe node` 查到的真实 `node.exe` 绝对路径。**不要省略**——T3 工作流沙箱内的 `process.execPath` 是 `t3.exe` 而不是 `node.exe`！
- `baseSource` / `baseSha`：源项目仓库路径（或 `.git` bundle 文件路径）与 40 位提交 SHA。主流程只会从它克隆隔离副本（去 `origin`、固定 `baseSha`、`autocrlf=false`），**绝不修改源仓**；每个关键检查点会比对源仓 HEAD 与 `git status --porcelain` 快照，一旦源仓被改动即判 `SOURCE_REPO_CONTAINMENT_VIOLATION`。
- `candidateServer`：告诉验证器「怎么把候选服务的 HTTP 进程起起来」。监督器（`scripts/lib/candidate-supervisor.mjs`）会把 `PORT` 环境变量设为分配的空闲端口（也可在 `appArgs` 或 `env` 里写 `{{PORT}}` 占位符），并等端口返回 `< 500` 的 HTTP 响应视为就绪（404 也算服务已起来）。测试中的 `restart_process` 步骤经监督器 `/restart` 真实杀掉并重启候选 OS 进程。
- `readyPath` 不需要时请写 `""` 或直接删掉该字段。
- `checks` 里的 `__PROTECTED_SUITE__` 会被替换为保护测试文件绝对路径。套件由 `packages/testgen/src/structured-compiler.ts` 编译成原生 `node:test` 文件，基地址经 `BASE_URL` 环境变量注入。
- `minMutants`：要求针对性代码退化（变异）至少被抓出多少个（报告 R5 要求新题至少 2 个）。变异由 `mutate` 角色阅读当前候选源码生成标准 unified diff（`patchText`），程序在干净候选克隆上 `git apply`（先检查没碰 `test/` 与保护套件），再把保护套件复制进去运行：只有**成功打补丁 + 测试真实执行 + 目标 AC 的用例失败（`not ok` 测试名含 AC id）**才计为抓住。
- `roleProfiles` 与 `automation.extra_profiles`：角色档定义在两处任一位置即可，工作流合并查找（同名时 `extra_profiles` 优先）。`provider` 与 `providerInstance` 两种键名都兼容（都指 T3 的 `providerInstance.instanceId`）。
- `fallbackChain`：数组元素是 **`extra_profiles` 里的角色档名**（不是步骤名）。主档调用失败（模型/实例启动失败、超时、turn 被截断）或产出不合程序规范时，按 `fallbackChain` 顺序换 Harness/模型重试，`attemptsLog` 与 `routeAuditLog` 如实记录每次尝试的 `providerInstance`、`model`、`outcome`、`reason`、`threadId`。

### 3.2 只改配置换执行者 / 跨 Harness 评审

默认模板是「开发用 Kimi（`auto`）、独立评审用 OpenCode（`plan`）」形成跨 Harness。例如把开发换成 OpenCode、独立评审换成 Kimi，**只改 `extra_profiles` 两段**（其他代码一行不动）：

```json
"implementer": {
  "providerInstance": "opencode",
  "model": "opencode/glm-5.3-flash",
  "runtimeMode": "auto-accept-edits",
  "timeout": "12 minutes"
},
"reviewer": {
  "providerInstance": "acpRegistry_kimicode",
  "model": "kimi-code/k3.1-pro,thinking",
  "runtimeMode": "auto",
  "interactionMode": "plan",
  "timeout": "8 minutes"
}
```

已实测确认的各 Harness 权限特性（**严禁为省事去开 `full-access`**）：
- **Kimi（`acpRegistry_kimicode`）**：写代码/写文件且可能要跑 shell 验证的角色，`runtimeMode` **必须**用 `"auto"`。实测 `auto` 下 Kimi 能自主写文件并运行 shell 命令验证而**不弹审批卡顿**（且不开宿主全权限）；而 Kimi 用 `auto-accept-edits` 反而会在 ACP 线程上留下 `pendingRequestCount: 1` 的审批卡住（这类审批不在 `workflow questions` 里，要用 `t3 thread show` 看）。
- **OpenCode（`opencode`）**：在 T3 0.1.17 中，非 `full-access` 模式下 `shell`（命令执行）权限规则恒为 `ask`——`auto-accept-edits` 只自动批 cwd 内文件编辑，`auto` 连 edit 都可能弹审批。因此：
  - 用 OpenCode 做**写代码角色**时，主流程会自动在 brief 中注入「当前为 OpenCode 档，**严禁执行任何 shell/命令**（含 `node --check`），只写代码文件后直接 `t3_submit_output`」的规则，让它纯靠文件编辑干活，把测试交给独立验证器跑（若代码有语法/逻辑错误，验证器会把真实失败日志带回修复轮或回退链）。
  - 用 OpenCode 做**只读角色**（`reviewer`、`mutator`、`clarifier`）时，配 `"interactionMode": "plan"`（实测快速返回），主流程 brief 也已加入「严禁执行任何 shell/命令行命令，只用读取/搜索工具并直接 `t3_submit_output`」。
  - 无论用哪家 Harness，所有写文件角色都只在**自己的 T3 项目 cwd** 内读写（设计 cwd=`specDir`、测试 cwd=`testDir`、开发 cwd=任务隔离工作区、评审/变异 cwd=各自只读克隆），提示已明令禁止写 cwd 外任何文件，不会触发 `external_directory` 审批。

**结构化结果提交通道（`attemptsLog` 中的 `submissionMode` 字段含义）**：T3 的 `t3_submit_output` 工具签名是 `{ json: string }`（参数 `json` 是 JSON.stringify 后的文本，返回 `{ runId }`）。实测 OpenCode 在 Code Mode 下经 `execute` 调用 `tools[<t3-code实例键>].t3_submit_output({ json: JSON.stringify(obj) })` 100% 可靠且快（几十秒完成）；而 Kimi CLI 在延迟加载工具模式下用自带 `tool_search` / `tool_call` 包装桥请求 T3 MCP 会返回 `HTTP 400`。因此主流程按 Harness 自动分流：
- `submissionMode: "returns_tool"`（OpenCode 等）：传 `returns` schema 并用 `execute` 提交（值在 `r.value`）；
- `submissionMode: "text_reply"`（Kimi）：不传 `returns`，让模型直接把结果文本（或约定的 JSON 文本）写在最终回复里返回（值在 `r.value` 字符串中），工作流程序侧解析抽取（JSON 抽不到视作本次尝试失败并走回退链；写文件的开发/设计/测试产物仍以磁盘真实文件经程序校验为准，不信任模型自报）。

### 3.3 并行模式（DEV-024 规则）

`parallel.mode`：
- `"serial"`：按任务依赖拓扑波次串行执行（默认，最稳）。
- `"isolated"`：只有同时满足 **①配置里有 `h1_baseline_approval_ref`（主流程在未配置时自动填入本次真实 H1 `ask` approve 的引用）** 且 **②各任务 `writePaths` 互不重叠** 时才真正并行（T3 `Effect.all` 并发跑多个 `agent.try`）；若 `writePaths` 有重叠或缺 H1 引用，自动降级为串行并在 `parallelFallbackReason` 写明理由，绝不谎报并行。多任务并行完成后仍由**唯一集成器**在干净 `baseSha` 上逐个 `git apply` 集成并提交。

**跨 Harness 并行（只改配置）**：除设 `parallel.mode="isolated"`、`max_isolated_writers: 2` 外，配置 `parallel.worker_roles` 把不同并行槽位绑定到不同的 `extra_profiles` 角色（按 `plan.json` `tasks` 顺序依次分配，第 i 个任务用 `worker_roles[i % length]`）。例如让两个并行任务分别由 Kimi 与 OpenCode 开发：
1. 在 `task-main.config.json` 的 `automation.extra_profiles` 增加两个角色（名字自取，与 `worker_roles` 对应）：
   - `impl_kimi`：`{ "providerInstance": "acpRegistry_kimicode", "model": "kimi-code/k3.1-pro,thinking", "runtimeMode": "auto", "timeout": "12 minutes" }`（Kimi `auto` 可运行 shell 自测）；
   - `impl_oc`：`{ "providerInstance": "opencode", "model": "opencode/glm-5.3-flash", "runtimeMode": "auto-accept-edits", "timeout": "8 minutes" }`（OpenCode 档工作流自动施加「禁 shell、只写白名单写域」约束，避免审批卡死）。
2. 设 `automation.parallel` 为 `{ "mode": "isolated", "max_isolated_writers": 2, "worker_roles": ["impl_kimi", "impl_oc"] }`。
3. 需求本身自然包含两个独立模块（例如后端 HTTP 接口写 `src/`，前端 HTML/JS 页面写 `web/`），使设计产出的 `plan.json` 拆为 2 个 `writePaths` 互不重叠的任务。并行执行后，`implementerRoutesLog`（见交付摘要「角色路由」与 `acceptance-record.json` 的 `implementerHarnesses`）会同时包含 `acpRegistry_kimicode` 与 `opencode` 两个不同 Harness；只设 `isolated` 而不配 `worker_roles` 时两个任务默认走 `route_by_step.develop`（同一 Harness）。

---

## 4. 来源配置与投递真实需求（目录 PRD / 企业微信离线回调 / GitHub）

### 4.1 `automation.config.json` 与 `daemon.config.json`

**目录 PRD 源 + 企业微信离线回调源示例 `automation.config.json`**（注意所有非内建角色的名字都必须在 `extra_profiles` 或内建四角色 `implementer/reviewer/auditor/coordinator` 内定义，否则官方校验器 `validate-daemon-config.mjs` 会报错）：

```json
{
  "schema_version": "asef.automation/v1",
  "project_id": "r4-live-project",
  "project_config_digest": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
  "sources": [
    {
      "id": "approved-docs",
      "kind": "directory",
      "root_ref": "D:/work/t3-lab/inbox-approved",
      "include": ["**/*.md"],
      "poll_interval_ms": 2000
    },
    {
      "id": "wecom-offline-1",
      "kind": "wecom",
      "root_ref": "D:/work/t3-lab/wecom-callback-spool",
      "bot_name": "ASEF助手",
      "group_id": "g-pilot-1",
      "wecom_corp_id": "ww-your-local-test-corpid",
      "wecom_token_env": "ASEF_WECOM_TOKEN",
      "wecom_aes_key_env": "ASEF_WECOM_AES_KEY",
      "poll_interval_ms": 2000
    }
  ],
  "route_by_step": {
    "clarify": "clarifier",
    "design": "designer",
    "test": "test_author",
    "develop": "implementer",
    "review": "reviewer",
    "mutate": "mutator"
  },
  "extra_profiles": {
    "clarifier": { "providerInstance": "opencode", "model": "opencode/glm-5.3-flash", "runtimeMode": "auto-accept-edits", "interactionMode": "plan" },
    "designer": { "providerInstance": "acpRegistry_kimicode", "model": "kimi-code/k3.1-pro,thinking", "runtimeMode": "auto" },
    "test_author": { "providerInstance": "acpRegistry_kimicode", "model": "kimi-code/k3.1-pro,thinking", "runtimeMode": "auto" },
    "implementer": { "providerInstance": "acpRegistry_kimicode", "model": "kimi-code/k3.1-pro,thinking", "runtimeMode": "auto" },
    "reviewer": { "providerInstance": "opencode", "model": "opencode/glm-5.3-flash", "runtimeMode": "auto-accept-edits", "interactionMode": "plan" },
    "mutator": { "providerInstance": "opencode", "model": "opencode/glm-5.3-flash", "runtimeMode": "auto-accept-edits", "interactionMode": "plan" }
  },
  "parallel": { "mode": "serial", "max_isolated_writers": 1 },
  "delivery_cap": "EXPORT_ONLY"
}
```

> 若把 `automation.config` 与 `task-main.config` 分开维护：只需让两处 `route_by_step` / `extra_profiles` 一致（也可在 `task-main.config` 里写一份供主流程角色路由用；`asefd` 只读 `automation.config` 的 `sources` 等收件字段）。

**`daemon.config.json`**：

```json
{
  "schema_version": "asef.daemon/v1",
  "instance_id": "r4-local-daemon",
  "data_dir": "D:/work/t3-lab/daemon-data",
  "host": "127.0.0.1",
  "port": 48791,
  "project_config_path": "D:/work/t3-lab/configs/project.json",
  "automation_config_path": "D:/work/t3-lab/configs/automation.config.json",
  "t3": {
    "server_port": 38910,
    "intake_workflow": "asef-task-main",
    "version_lock_path": "D:/work/asef-handover/config/t3-version.lock",
    "launcher_path": "D:/work/asef-handover/apps-home/.t3/runtime/versions/0.1.17/t3.exe"
  },
  "poll_defaults": {
    "directory_stability_ms": 500,
    "directory_rescan_ms": 10000,
    "github_poll_ms": 10000,
    "bot_poll_ms": 2000,
    "prd_default_status": "APPROVED"
  },
  "delivery_cap": "EXPORT_ONLY",
  "parallel_mode": "serial"
}
```

`project.json`（`project_config_path` 指向的文件）：

```json
{ "project": { "paths": { "workspace": "D:/work/t3-lab", "inbox": "D:/work/t3-lab/inbox-approved" } } }
```

改好后先跑官方校验：
```powershell
node scripts/validate-daemon-config.mjs --config D:\work\t3-lab\configs\automation.config.json --type automation
node scripts/validate-daemon-config.mjs --config D:\work\t3-lab\configs\daemon.config.json --type daemon
```

### 4.2 PRD 默认状态策略（DEV-034 用户 H1 裁定，重要）

- 用户已裁定：**运行入口（asefd）统一 `poll_defaults.prd_default_status`（默认 `DRAFT`），DRAFT 不进提案**；库直调 `createPrdAdapter(fp)` 的默认 `APPROVED` 因受保护 M8 契约保留不动，不改受保护测试。
- 守护进程已落实为机械行为：当目录文件被标记为 `DRAFT` 时，`asefd` 只产生 **`SUPPLEMENT`（补充证据）** 意图，绝不产生 `NEW_VERSION` 新任务派工。对已有活动任务它只把草稿追加为证据；没有活动任务也只留痕消费，不会触发设计/开发。
- 想让批准收件目录里的 `.md` PRD 正式触发主流程，请在该守护配置的 `poll_defaults.prd_default_status` 设为 `"APPROVED"`（表示这是受控的「已批准收件目录」）。
- 文件落盘后需稳定超过 `directory_stability_ms`（且不低于内置最小窗口）才会被扫描确认，避免文件写到一半就被读取。

### 4.3 跨源同一需求只形成一个提案（业务键规则）

跨源合并的键是 `JSON.stringify([project_id, "biz", explicitBizKey])`：
- 各来源在 `automation.config` 里的顶层 `project_id` 必须相同（上面的示例都是 `"r4-live-project"`）；
- 不同渠道消息/文件里带上同一个显式业务键标签即可被 `extractExplicitBusinessKey` 识别（优先匹配 `业务键: XXX` 或 `business_key=XXX`，其次 `#BK-xxxx` / `BK-xxxx` 标签）。

例如三源同送「印章借用登记」：
1. **群聊（WeCom 离线加密回调）**：`@ASEF助手 印章借用要能登记和查状态 业务键: BK-7001`
2. **目录 PRD**（`inbox-approved/seal-7001.md`，在 `prd_default_status=APPROVED` 下）正文含 `业务键: BK-7001`
3. **Issue / 其他来源**（如 GitHub poller 或同类带来源标识的输入）正文同样含 `业务键: BK-7001`

结果：三者在 `inbox_event` 与 `outbox` 中 `business_key` 完全相同 → 在 T3 `asef-task-main` 内**只有第 1 个到达的事件 `dispatchedNewWork=true`** 起主流程，后两个 `dispatchedNewWork=false` 只把各自来源登记进 `task_source_ref`、证据追加进 `task_evidence` 并立即返回 `mergedIntoExisting: true`，**绝不重复派工、不重复起设计开发 Run**。`active_task` 表中该 `business_key` 只有 **1 行**。
同源撤回（回调 `DELETE`/撤回事件或目录删除）只撤回对应来源（`SOURCE_WITHDRAWAL_RECORDED`），保留其他未撤回来源；同源同一对象版本号前进（需求真实变更）才记 `permit_revocations`、撤销该业务键全部未撤写许可并转 `AWAITING_DECISION`。

### 4.4 企业微信：离线加密回调投递 vs 真实公网群（H2 边界）

- `kind: "wecom"` 源从本地目录读取**标准企业微信加密回调 XML 文件**（`<xml><Encrypt><![CDATA[...]]></Encrypt><MsgSignature>...</MsgSignature><TimeStamp>...</TimeStamp><Nonce>...</Nonce></xml>`），走的是与线上一模一样的 `packages/intake/src/wecom-channel.ts` 协议栈：
  - `SHA1(token, timestamp, nonce, encrypt)` 签名 `timingSafeEqual` 校验；
  - `AES-256-CBC`（IV = key 前 16 字节，PKCS#7 block=32 填充）解密并校验 `receiveid == corpId`；
  - `@<bot_name>` 提及过滤并剥离前缀；
  - `MsgId` 内容哈希去重（回调重推幂等）；
  - 撤回事件（`Event` 含 recall/revoke 或 `RecalledMsgId`）映射为对原消息的 `DELETE`；
  - 验签失败/密文损坏的文件被隔离标记（不产信封、不反复重放毒文件）；
  - 授权撤回（`revoked-sources/<id>.json` 文件存在，或源配置 `enabled:false` / `authorization_revoked:true`）后立即停用且不偷跑游标。
- 构造本地测试用加密回调 XML 可直接调用 `wecom-channel.ts` 导出的 `encryptWeComPlaintext(plainXml, corpId, encodingAESKey)` 与 `buildEncryptedWeComXml(encryptB64, token, timestamp, nonce)`（43 位 `encodingAESKey` 对应解码后 32 字节 key）。
- **真实企业微信群公网接入（尚未授权，标 `NOT_RUN/BLOCKED`）**：群机器人 webhook 只能发不能收，接收群成员 `@机器人` 必须企业微信自建应用的「接收消息服务器配置」（`corpId` + `token` + `EncodingAESKey` + 公网可达回调 URL 或内网穿透通道）。按 DEV-034 用户裁定，本轮不索取、不使用真实企业微信外部凭据与公网回调，真实群部分保持 `NOT_RUN/BLOCKED`，绝不伪造线上回执。

---

## 5. 启动、查看、停止与重启 Daemon（asefd）

### 5.1 启动 asefd

在仓库根目录执行（PowerShell）：

```powershell
$env:ASEF_T3_BASE_DIR = "D:\work\t3-lab\t3home"
$env:T3CODE_HOME = "D:\work\t3-lab\t3home"
$env:T3CODE_WORKFLOWS = "D:\work\t3-lab\t3home\workflows"
$env:ASEF_TASK_CONFIG_PATH = "D:\work\t3-lab\configs\task-main.config.json"
# 若启用 wecom 离线源，注入对应环境变量（名字与 automation.config 里 wecom_token_env / wecom_aes_key_env 对应）：
$env:ASEF_WECOM_TOKEN = "你的本地测试token"
$env:ASEF_WECOM_AES_KEY = "43位EncodingAESKey"

node --import tsx scripts/asefd.mts run --config D:\work\t3-lab\configs\daemon.config.json --data-dir D:\work\t3-lab\daemon-data
```

参数与环境变量说明：
- `--data-dir` 优先于配置里的 `data_dir`（也可直接一致）。
- `ASEF_T3_BASE_DIR`：告诉 `asefd` 用 `--base-dir <该目录>` 并把 `T3CODE_HOME` / `T3CODE_WORKFLOWS` 传给 T3 子进程，确保 Run 建在隔离 T3 而不是主 3773！
- `ASEF_TASK_CONFIG_PATH`：`asefd` 派发给 `asef-task-main` 的载荷里会自动带 `configPath=<该路径>` 与 `stateDir=<dataDir>/task-state`。`--key` 用 outbox 的业务幂等键 `intentKey`（`notify:...`），同一 `intentKey` 在 T3 侧也只起一个 Run。
- `doctor` 自检：`node --import tsx scripts/asefd.mts doctor --config <daemon.config路径>`（检查配置、双 Harness 二进制等）。

### 5.2 状态与优雅停止 / 重启

```powershell
# 状态读回（运行中 exit 0；未运行 exit 1）
node --import tsx scripts/asefd.mts status --config <daemon.config路径> --data-dir D:\work\t3-lab\daemon-data

# 受控停止（读取 daemon-status.json 里的 stopToken，写带 token 的 stop.request.json，等进程退出）
node --import tsx scripts/asefd.mts stop --config <daemon.config路径> --data-dir D:\work\t3-lab\daemon-data
```

**Daemon 重启持久性保证**：
- `asefd` 启动时会先从 SQLite `inbox.db` 的 `listener_kv` 表读回**上次与收件同事务提交的游标**，覆盖可能还未来得及刷盘的文件游标；
- 因此停机期间新投递的需求文件/回调在重启后会全部收进来；停机前已收过的文件不会重复入库，已派发的 `intentKey` 不会重复起 Run；
- 重复启动同一个 `--data-dir` 会被实例锁拒绝（退出码 4，`INSTANCE_ALREADY_RUNNING`），不会起两个守护抢同一收件箱。

### 5.3 业务回执与持久汇总读回

```powershell
node --import tsx scripts/r4-gate-bridge.mts readback --db D:\work\t3-lab\daemon-data\inbox.db
```

输出包含：
- `outbox`（状态 `PENDING`/`SENT` 与 `run_id`）；
- `businessReceipts`（业务阶段 `QUEUED → DISPATCHED → BUSINESS_CONSUMED → AWAITING_DECISION → DELIVERED → ACCEPTED`，阶段单调不倒退，重入保留首个 `run_id` 与首次导出时间 `exportedAtUtc`）；
- `activeTasks`（每个业务键一行：`task_id`、`current_revision`、`state`）；
- `writePermits` 与 `permitRevocations`（写许可授予/撤销时间、原因）。

---

## 6. 人工门（H1 / H2 / H3 与澄清）操作与规则

### 6.1 主流程会问你什么（顺序）

1. **澄清 `clarify_0_r0`、`clarify_1_r0`…**（若 `skipClarify=false`）：澄清模型阅读需求原文提出若干关键问题，每个问题带 2–4 个候选答案外加「按你推荐的合理默认处理并写入规格」。**注意：澄清问题是自定义选项，在 T3 UI（Needs you）或 CLI 作答，控制台正式门按钮只处理 `approve`/`reject` 门**。
2. **H1 `h1_gate_r1`**：设计 Agent 产出 Spec-Package（`spec.json` / `acceptance.json` / `plan.json`）经程序校验后，发布到扁平短目录 `specPublishRoot/<slug>/r<round>/`，并生成互链 MD Wiki（`index.md`、`01-requirements.md`、`02-acceptance.md`、`03-work-items.md`、`04-sources.md`）和 `spec-review.md`。H1 卡片标题直接给出决策点、Spec-Package 目录与 `file:///` Wiki 链接。
3. **H2 `h2_gate_r1`**：测试角色独立编写 `test-intents.json` → 编译为受保护 `node:test` 套件 → 在**未实现基线代码上判红**（证明测试非空非恒真）→ 程序计算真实套件 sha256 覆盖 `protectedDigest` 并冻结 v2 合同（存于 `frozen/`，不改写草稿原件）后，请你授权开发。
4. **H3 `h3_gate_r1`**：隔离开发 → 写域与许可核验 → 单点集成 → 真实套件与逐 AC 证据链 100% → 至少 `minMutants` 个针对性退化被抓红 → 跨 Harness 只读独立评审 `APPROVE` → 本地 `EXPORT_ONLY` 导出 bundle/patch/manifest 并把业务阶段推进到 `DELIVERED` 后，请你验收。

### 6.2 三种作答途径（任选其一）

**途径 A：T3 UI 浏览器**
打开隔离 Server 启动日志里打印的地址（如 `http://127.0.0.1:38910`，或日志给出的带 `?token=` / `/pair#token=` 链接），在 Needs you / Workflow 面板中点击问题选项；若选 `reject`，在输入框填修改意见（无修改意见留空）。

**途径 B：命令行（最底层、可脚本核对）**

```powershell
$t3exe = "D:\work\asef-handover\apps-home\.t3\runtime\versions\0.1.17\t3.exe"
$t3home = "D:\work\t3-lab\t3home"

# 1) 查看当前所有待答问题（返回数组，每项含 runId, name, request）
& $t3exe workflow questions --json --base-dir $t3home

# 2) approve（--id 是投递幂等键，重发同 --id 返回 Already delivered. 不会重复生效）
& $t3exe workflow signal '{"choice":"approve"}' --run <runId> --wait h1_gate_r1 --id sig-h1-r1-001 --base-dir $t3home

# 3) reject 无修改意见（不带 reason → 主流程挂起 SUSPENDED_AWAITING_REVISION_NOTES，绝不推进）
& $t3exe workflow signal '{"choice":"reject"}' --run <runId> --wait h1_gate_r1 --id sig-h1-r1-002 --base-dir $t3home

# 4) reject 有修改意见（带非空 reason → 回设计角色修订 Spec-Package 并重新发起 H1）
& $t3exe workflow signal '{"choice":"reject","reason":"请把取消规则改为允许在开始前30分钟内取消"}' --run <runId> --wait h1_gate_r1 --id sig-h1-r1-003 --base-dir $t3home
```

**途径 C：三视图控制台页面（对接真实 T3 ask 时加 `--t3home` 启动，见 §7）**
在「收件评审」视图找到 H1/H2/H3 卡片，点按钮或在修改意见框填写后点 reject。页面与 T3 的信号 parity 有专门测试保证（`scripts/tests/r4-console-t3-bridge.test.mts`）：
- `approve` → 立即投 `{choice:"approve"}`；
- `reject` 无意见 → 投 `{choice:"reject"}`（**不带 reason**，绝不把占位提示语当修改意见）；
- `reject` 有意见 → **只投一次** `{choice:"reject", reason: notes}`，T3 主流程收到后回设计修订。

若经 OpenCode 对话由统筹转交用户作答，统筹调用 `scripts/r4-gate-bridge.mts answer --t3home <t3home> --run <runId> --wait <askName> --choice approve|reject [--reason "..."] --quote "<用户原话逐字引用>" --id <幂等键>`。缺 `--quote` 桥会报错拒绝（防代签）。

### 6.3 状态真值表（DEV-032，永不偏离）

| 你在门上的输入 | T3 Run 行为 | 业务状态 / 回执 | 后续如何继续 |
|---|---|---|---|
| `approve` | 通过本门，进入下一阶段 | `H1_APPROVED` / `H2_APPROVED_CONTRACT_FROZEN` / H3 后 `ACCEPTED` | 自动推进，无需人工搬运 |
| `reject` **无修改意见**（或 72h 超时无人答） | 终止本轮推进，Run 正常结束在挂起结果 | `outcome="SUSPENDED_AWAITING_REVISION_NOTES"`，`stage="AWAITING_DECISION"`，`active_task.state="AWAITING_DECISION"`，撤销写许可 | 准备好修改意见后，由新来源版本/补证事件或新 Run 重新发起（历史未获批绝不改标 `ACCEPTED`） |
| `reject` **有非空修改意见** | 撤销写许可，携带意见回到设计角色修订 Spec-Package（`round+1`），重新发起 H1 → 新测试/合同 → H2 → H3 | 新 `packageHash` / 新 `contractHash`；旧写许可在 `write_permits` 与 `permit_revocations` 有撤销记录 | 只需在新弹出的 `r2` 门上继续审批 |

---

## 7. 三视图持久控制台

### 7.1 启动

```powershell
node --import tsx scripts/start-console.mts `
  --data-dir D:\work\t3-lab\console-data `
  --port 38920 `
  --task-state-dir D:\work\t3-lab\daemon-data\task-state `
  --task-runs-root D:\work\t3-lab\r4-work\runs `
  --t3home D:\work\t3-lab\t3home
```

- 启动成功后第一行 stdout 是 JSON：`{"ready":true,"port":...,"url":"http://127.0.0.1:...","pid":...,"mode":"t3-ask-bridge"}`，同时写 `<data-dir>/console-ready.json`。
- 加 `--t3home` 时 `mode` 为 `t3-ask-bridge`：页面上的 H1/H2/H3 卡片就是隔离 T3 Server 里真实的 `ask` 问题镜像，点按钮直接投递 T3 `workflow signal`。
- 不加 `--t3home` 时 `mode` 为 `local-signer-engine`：页面走本地 `createConsoleSignerGatePort`（`createMultiChannelSigner` 真签署引擎＋文件落盘），可用于纯控制台功能演练（新建卡片、拒绝→修改→重开卡）。
- 可选附加参数：`--inbox-db <inbox.db路径>`、`--daemon-data-dir <daemonData>`、`--wiki-dir <MD Wiki目录>`。

### 7.2 使用与鉴权

- 浏览器直接打开打印的 `url`：访问 `/` 会自动种下 `HttpOnly; SameSite=Strict` 的会话 Cookie，前端脚本自动请求 `/api/session` 获取 CSRF token。
- 所有 `POST` 接口都要求：**会话 Cookie + `x-csrf-token` 请求头 + 同源 `Origin`（`http://127.0.0.1:<port>`）** 三者齐备，缺一返回 403。
- 安全行为：
  - 项目配置视图：改配置落 SQLite 持久化（重启不丢）；尝试把权限档位上调（例如改为 `full-access` 或越权档位）会被拒绝。
  - 收件评审视图：显示规格提案的版本列表与 `v(n)` → `v(n+1)` 的 JSON diff、Wiki 链接；Chat 输入「我批准 / approve」等字样会被拦截提示**聊天不代签，必须走正式门**；新决定标题若以 `H1` 开头不会重复显示成 `H1 H1`。
  - 运行验收视图：自动显示 R4 同步来的任务阶段（`DEV_RUNNING`、`VERIFYING`、`AWAITING_H1`、`EXPORTED`、`ACCEPTED` 等）、模型/Harness、写域、AC 证据与交付读回（bundle 路径与 `candidateSha`）。
  - 暂停/取消诚实读回：只有执行端确认停写（心跳 450ms 内零增长且停写回执存在）才显示「已暂停（已读回确认停写）」，否则如实显示「暂停未确认」。
- **停止控制台**：向 `<data-dir>` 写入文件 `stop-console.request.json`（内容 `{}` 即可），进程 1 秒内优雅关闭；或在前台窗口按 `Ctrl+C`。直接关窗口/强杀后重新运行同一 `--data-dir` 命令，SQLite 状态完整恢复。

---

## 8. 中断、变更与物理停机恢复（标准操作步骤）

### 8.1 运行中收到变更 / 换执行者时如何停旧执行者

```powershell
# 一条命令完成：workflow cancel + 读回 run status 与相关 thread 的 activeRunId
node --import tsx scripts/r4-gate-bridge.mts cancel --t3home D:\work\t3-lab\t3home --run <旧runId> --reason "需求版本前进/切换执行者"
```

判据：`allStopped === true` 且每个 thread 的 `activeRunId === null`（`thread.status` 通常为 `interrupted`）。只有读回 `activeRunId === null` 才算确认旧执行者线程已停写（磁盘文件数随后不再增长）。普通 `t3 thread send` 对忙碌线程只是排队，**不会**中断旧执行者！

### 8.2 如何诊断「Agent 步骤很久不动、workflow questions 却是空的」

T3 在 watch 正在运行的 `agent` 步骤时，`run.status` 会显示为 `waiting`（`detail` 为 `agent <步骤名>`）——这本身是正常的「模型工作中」状态。但如果长时间（比如超过 5–7 分钟）没有任何新步骤或文件产出，且 `workflow questions` 是空的，可能是**线程级工具权限审批**在等人工点击（这类审批不会出现在 `workflow questions` 里）：

1. 在 `t3 workflow show <runId> --json` 中找到 `status` 为 `running` 的步骤的 `threadId`（形如 `workflow:...`）。
2. 执行 `& $t3exe thread show <threadId> --json --base-dir <t3home>`：查看返回 JSON（顶层或 `thread` 字段下）的 `status`、`activeRunId` 与 `pendingRequestCount`——若 `pendingRequestCount > 0` 且 `activeRunId` 非空，就是卡在工具权限审批上了（常见于 Agent 试图写工作目录外的文件触发 `external_directory` 审批）。
3. 处置：不要代它乱批越权写。用 `scripts/r4-gate-bridge.mts cancel --t3home <t3home> --run <runId>` 停掉这次执行并确认 `activeRunId === null`，修正配置（例如模型换成不尝试越界写 cwd 外文件的档、或把输出目录作为它的 T3 项目 cwd）后重跑。`agent` 步骤自身也配置了 `timeout`，T3 到点会 interrupt 该 turn 并让 `agent.try` 走配置的回退链。

### 8.3 T3 Server 被强杀（物理崩溃）后的恢复（已实测验证）

已实测确认：在 T3 Server 步骤执行中途用 `taskkill /PID <隔离t3Pid> /T /F` 强杀整个进程树后，用**同一 `--base-dir` 与同一 `--port`、同一环境变量**重新启动 `t3.exe serve`：
- 处于 `running`（步骤执行中）或 `waiting`（等待 `ask`/`wait`）的 Run **会自动恢复**，不需要手工 `resume`；被中断的那一步会重新执行或接续，已完成的步骤不重跑（重放由 T3 持久存储保证幂等）；
- 之后照常投递 `ask` 答案即可跑到 `completed`；
- 若 Run 因某步骤自身报错变成 **`paused`**（不是 `failed`！轮询时要把 `paused` 当终态立即读 `run.detail` 与各 `step.detail`），排除故障原因后执行：

```powershell
& $t3exe workflow resume <runId> --json --base-dir D:\work\t3-lab\t3home
```

### 8.4 超时与未知回执纪律

- 对**确认无副作用的瞬时失败**最多原样重试一次（例如 CI runner 撞保留端口 `EACCES`，可 `gh run rerun --failed` 一次）。
- 对超时或回执丢失（不知道远端/引擎到底执行没有）：**先查既有 `intentKey` / `actionId` / T3 Run 状态与真实磁盘资源**，严禁换 Run、换模型或重新生成幂等键盲目重发未知操作。

---

## 9. 本地交付制品独立解包与验收核对

R4 导出目录（`<workRoot>/runs/<taskId>-<tag>/export/`）包含：
- `<taskId>.delivery-manifest.json`（含 `candidateSha`、`baseSha`、`bundlePath`、`patchPath`、文件 sha256、`exportedAtUtc`、`target: "EXPORT_ONLY"`、`remoteWrites: 0`）；
- `<taskId>-<sha10>.bundle` 与 `<taskId>-<sha10>.patch`。

独立验收步骤（在新目录做）：

```powershell
$v = Get-Content <manifest路径> -Raw | ConvertFrom-Json
# 1) 校验 bundle 与 patch 文件哈希与 manifest 一致
(Get-FileHash $v.bundlePath -Algorithm SHA256).Hash.ToLower()
# 与 v.bundleSha256（去掉 "sha256:" 前缀）比对一致

# 2) 干净克隆 bundle 到全新目录（分支名固定为 asef-delivery）
git -c core.autocrlf=false clone -b asef-delivery $v.bundlePath D:\work\unpack-check
cd D:\work\unpack-check
git rev-parse HEAD   # 必须等于 manifest.candidateSha

# 3) 独立安装与复验（业务代码是否含依赖决定 npm ci 或 node --test）
npm ci --no-audit --no-fund
# 若交付仓有自己的测试，运行 npm test；再把本次受保护测试套件复制到 test/ 下独立跑：
# node --test test/r5-protected-suite.test.mjs（起服务后 BASE_URL=http://127.0.0.1:<port>）
```

`workRoot/action-journal.db`（SQLite 动作日志）记录了每个 Agent 设计/导出动作和每个人工决策（`actorKind: "human"`、`action` 含 `DECISION`），每条都有非空 `authorizationRef`、`receiptRef` 与落盘回执 JSON。可用 `evaluateUnresolvedOperations` 核对未决项为 0、人类决策单独成列（P1-c 报告必查项）。

---

## 10. 常见坑排错速查表（全部来自本仓库真实踩坑）

| 现象 | 根因 | 解决办法 |
|---|---|---|
| PowerShell 跑 `npx` 报 `PSSecurityException`（禁止运行脚本） | `npx.ps1` 被执行策略拦截 | 用 `node node_modules/vitest/vitest.mjs` / `node node_modules/typescript/bin/tsc` / `node --import tsx ...` |
| 隔离 T3 加载了别的目录的工作流，或项目串到 3773 | 宿主预置 `T3CODE_WORKFLOWS` 指向共享目录；未设 `ASEF_T3_BASE_DIR` | 覆盖 `T3CODE_WORKFLOWS` 和 `T3CODE_HOME` 为隔离 `t3home`，并给 `asefd` 设 `ASEF_T3_BASE_DIR` |
| 隔离 T3 里 Kimi / OpenCode 报未登录或找不到配置 | 启动脚本覆盖了 `HOME` / `USERPROFILE` | **不要覆盖 `HOME` / `USERPROFILE`**，保留真实用户目录 |
| `t3 workflow list` 返回 `[]` 就以为工作流没加载 | `workflow list` 列 Run 不列定义 | 看 Server 日志 `Workflows registered` 与 `T3 Code server is ready` |
| `t3 project add ... --json` 报错 | `project add` 不支持 `--json` | 去掉 `--json`，从文本输出第一个 UUID 捕获组提取（`match[1]`） |
| Kimi `agent` 一直 `run.status = "waiting"`，但 `workflow questions` 为空 | `runtimeMode: "auto-accept-edits"` 触发 Kimi ACP 线程级权限审批（`pendingRequestCount > 0`） | Kimi 改用 `runtimeMode: "auto"`；用 `t3 thread show <tid> --json` 查 `pendingRequestCount` |
| `ask` 步骤失败导致 Run 变 `paused` | `ask` 漏传 `choices`（`choices` 必填） | 所有 `ask` 都传非空 `choices`（`approve`/`reject` 或自定义选项） |
| `ask` 的 `links` 报错 | `links` 只接受 `http://` / `https://` URL | 本地 MD / Wiki 路径与 `file:///` 链接写进 `title` 或 `data` |
| Run 失败状态显示 `paused` 而不是 `failed` | T3 设计：步骤失败把 Run 置为 `paused`（`run.detail` 有原因） | 轮询终态集合包含 `paused` 并立即打印 `run.detail` 和 steps 诊断；排障后用 `workflow resume` |
| T3 工作流内 `spawnSync` 调 `t3` CLI 卡死超时 | CLI 要回调当前 T3 Server，同步调用把 Server 自己的事件循环卡死 | 调 T3 CLI 一律用**异步 `spawn`**（主流程 `registerProjectStep` 已这么写） |
| T3 工作流步骤里 `Effect.sync` 跑 `spawnSync` 拿到 `status: null` | 同步 Effect 上下文执行外部子进程异常 | 程序步骤用 `Effect.promise(async () => ...)` |
| 比较许可撤权时间与完成时间结果乱判 | T3 工作流 VM 内 `Date.now()` 是**虚拟时钟**（不是真实纪元毫秒） | 时间戳比较放在沙箱外 Node 子进程（`r4-pipeline-program`）里取 `Date.now()` |
| 模型产出文件 sha256 与 git blob 摘要不一致 | Windows `core.autocrlf=true` 把 LF checkout 成 CRLF | 验证克隆/解包一律加 `git -c core.autocrlf=false ...` |
| `git bundle create x.bundle <40位sha>` 报 `Refusing to create empty bundle` | bundle 参数需要 ref 名 | 先建本地分支（如 `asef-delivery`）再 `git bundle create x.bundle asef-delivery`，解包用 `-b asef-delivery` |
| 父进程 `spawnSync` 跑子进程时，子进程回调父进程 HTTP 服务死锁 | 父进程事件循环被 `spawnSync` 阻塞 | 改异步 `spawn` 并 `await` 其完成；候选服务托管统一用独立监督器 OS 进程 |
| `git status --porcelain` 首行路径少了一个首字符（`rc/...`） | 对整段输出 `.trim()` 削掉了首行状态位前导空格，再 `slice(3)` 错位 | 对 porcelain/diff 保留原始 stdout 不 `trim()`（主流程程序库已用 `gitRaw`） |
| Agent 写完代码后 Run 长时间停在 `waiting` 不动，SQLite `turn_items` 有 `approval_request status=waiting`、`title=external_directory` | 模型把自测临时脚本写到工作目录（cwd）之外（如系统 Temp），OpenCode 对工作区外写入强制要人工审批，而 T3 `ask` 列表不显示这类线程级权限审批 | 开发提示已明令严禁写 cwd 外文件（自测脚本只能放 cwd 内用完删或只做 `node --check`）；设计上让每个 Agent 的 T3 project cwd 就是它要写/读的目标目录。若仍卡住，用 `workflow cancel` 取消该 Run 并读回 thread `activeRunId=null`，调整配置/提示后重跑 |
| 配 `runtimeMode: "read-only"` 导致 `agent could not be started / create-thread failed` | T3 0.1.17 的 `runtimeMode` 枚举只有 `approval-required/auto-accept-edits/auto/full-access` 四档，不含 `read-only` | 只读改用 `interactionMode: "plan"`（主流程已自动处理；只读角色 `t3_submit_output` 实测正常返回） |
| 用 `node -e` 在 PowerShell 里写复杂双引号/正则脚本反复报语法错 | PowerShell 引号与反引号转义吞字符 | 先用编辑器把脚本写成 `.cjs` / `.mjs` 文件，再执行该文件 |
| `doctor` 的 `t3_version_lock_match` / `t3_server_reachable` 用 `.exe` 启动器必 FAIL | 旧版 doctor 对 launcher 一律套 `process.execPath` 变成 `node t3.exe`（已修复：`buildT3Command` 对 `.exe` 直接执行） | 升级到含 `launcher-command.ts` 的版本；`launcher_path` 配 `t3.exe` 或 `t3.mjs` 均可正确探测 |
| `doctor` 在高负载机器上探测 T3 超时（`--version`/`workflow list` 冷启动慢） | 默认探测超时 8s/10s 在磁盘/内存满载机器偏短（CI 不存在路径是瞬时失败，不调默认不影响 CI） | 显式传 `node --import tsx scripts/asefd.mts doctor --config <cfg> --timeout-ms 60000` 或设环境变量 `ASEF_DOCTOR_TIMEOUT_MS=60000` |
| `git apply` 仓内 `.patch` 补丁失配，但源文件内容看起来一样 | 新机全局 `core.autocrlf=true` 使 `.patch` 文件本身在工作区被 checkout 成 CRLF，补丁里多出的 `\r` 导致上下文匹配失败 | 克隆时 `git -c core.autocrlf=false clone ...`；已检出的 `.patch` 先用编辑器/`git add --renormalize` 或脚本把 `\r\n` 归一为 `\n` 后再 `git apply` |
| 脚本里启动的 T3 Server 或 asefd 在脚本退出后被外层 shell 回收 | 宿主 harness 的 Job Object 或进程树清理杀掉了未脱离的子进程（Windows 上 Job 会随句柄关闭回收子树） | 用 `spawn(..., { detached: true, stdio: ["ignore", fd, fd] })` 后立刻 `child.unref()` 并关闭父侧 fd，且脚本须**正常 exit 0** 结束（未捕获异常退出曾触发外层异常清理连坐杀子树）；隔离运行时目录放在主 git 仓库之外 |
| PowerShell 里中文输出乱码 | 控制台输出编码非 UTF-8 | 执行前 `[Console]::OutputEncoding=[Text.Encoding]::UTF8` |
| 企业微信真实群显示 `NOT_RUN/BLOCKED` | 缺 H2 外部凭据与公网回调授权（DEV-034 裁定本轮保持离线协议证据） | 非故障。需要上线时请用户单独做 H2 授权并提供凭据/公网回调 URL；在此之前用离线加密回调源验证完整协议 |

---

## 11. P1-c 独立交接自检清单（交接给另一位工程师时逐项打勾）

1. 新目录 `git clone` / bundle 解包后 `npm ci` 成功，`tsc -p tsconfig.scripts.json` 0 诊断。
2. 隔离 `t3home` 启动在独立端口，`server.out.log` 确认注册 `asef-task-main@1` 且 `T3 Code server is ready`。
3. `automation.config.json` 与 `daemon.config.json` 经 `validate-daemon-config.mjs` 校验 PASS。
4. `asefd` 启动后 `status` 显示 `running: true`，投递一份 `APPROVED` PRD 文件后 `inbox.db` 出现 outbox 且 T3 中出现对应 `asef-task-main` Run。
5. 打开三视图控制台（带 `--t3home`），在页面或 CLI 完成一次：
   - `reject` **无意见** → 确认页面显示 `SUSPENDED_AWAITING_REVISION_NOTES` 且业务回执 `AWAITING_DECISION`、未进入开发；
   - 重新发起后 `reject` **有意见** → 确认设计角色修订出新 `round` 的 Spec-Package 与新版 `packageHash`，`write_permits` 旧许可有撤销记录；
   - 重新发起后 `approve` → 进入下一阶段。
6. 完成一次 `asefd` 受控 `stop` → 往收件目录放文件 → `asefd` 重启 → 确认停机期间文件全部收到且重启后未重复派 Run。
7. 只改 `task-main.config.json` 的 `extra_profiles`（例如对调 `implementer` 与 `reviewer` 的 `providerInstance`/`model`）完成换 Harness 验证；若演示**跨 Harness 并行**，按 §3.3 设 `parallel.mode="isolated"`、`max_isolated_writers: 2`、`worker_roles`（例如 `["impl_kimi","impl_oc"]` 分别指向 Kimi 与 OpenCode 的 profile）且规格任务 `writePaths` 互不重叠，并在交付摘要或日志中核实两个任务的实际 `providerInstance` 不同。
8. 导出 bundle 在另一个全新目录克隆，核对 `git rev-parse HEAD === manifest.candidateSha`、哈希一致，独立运行测试通过。
9. 输出一份总结报告，逐项列出：**授权依据、每次人工决定的签署人身份与原话/回执路径、操作日志对账结果、测试与退化抓红结果、bundle/补丁 sha256 与独立解包复验结果**；并声明 `EXPORT_ONLY`、`PROD_VERIFIED=false` 未改变。
