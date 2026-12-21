# 09 · 部署与配置 Wiki

> **导航 hub**——所有部署、配置、运维相关的入口文档。点击目录链接跳转。

## 目录

| # | 章节 | 内容 |
|---|---|---|
| 1 | [快速开始](#1-快速开始) | 3 步部署到本机/服务器 |
| 2 | [项目配置](#2-项目配置projectconfigjson) | 每项目一份配置文件：语言/框架/Harness 角色/模型/Fallback |
| 3 | [Harness 角色与分工](#3-harness-角色与分工) | implementer/reviewer/auditor/coordinator 四角色定义 |
| 4 | [模型与思考强度](#4-模型与思考强度) | 每角色的模型选择＋thinking effort 设定 |
| 5 | [Fallback 链](#5-fallback-链) | 主备切换策略（配额/网络/模型错误自动降级） |
| 6 | [本地 vs 生产](#6-本地-vs-生产环境) | 双环境差异对照表 |
| 7 | [Linux 部署](#7-linux-部署ubuntucentos) | Ubuntu/CentOS 一键脚本 |
| 8 | [Windows 部署](#8-windows-部署) | 本机开发环境 |
| 9 | [故障排查](#9-故障排查) | 常见问题与解决 |
| 10 | [安全与密钥](#10-安全与密钥) | 密钥管理/gitignore 纪律 |
| 11 | [相关文档](#11-相关文档) | 全部文档索引 |

---

## 1. 快速开始

### Linux (Ubuntu / CentOS)

```bash
# 克隆仓库
git clone https://github.com/Lizhiyu-foshan/ASEF-T3.git
cd ASEF-T3

# 一键部署（自动安装 Node.js if missing + npm ci + typecheck + tests + systemd）
sudo bash scripts/deploy/production.sh

# 复制项目配置模板
cp config/project.example.json config/project.config.json
# 编辑 config/project.config.json（按 §2 修改）
```

### Windows (本机开发)

```powershell
git clone https://github.com/Lizhiyu-foshan/ASEF-T3.git
cd ASEF-T3
npm install --no-audit --no-fund
# 复制 config/project.example.json -> config/project.config.json
# 按 §2 修改
scripts\deploy\deploy.cmd   # 本机环境（含 WMI 脱钩 + 探针）
```

### 验证

```bash
curl http://127.0.0.1:3773   # T3 Server 健康检查
npx vitest run               # 全量测试（当前基线 458/3）
npx tsc -p packages/config/tsconfig.json --noEmit   # 配置 schema 校验
```

---

## 2. 项目配置（project.config.json）

**每个项目一份** `config/project.config.json`，互不干扰。JSON Schema 见 `config/project.config.schema.json`（draft-07）。

### 完整结构

```json
{
  "project": {
    "name": "my-project",
    "stack": {
      "language": "TypeScript",
      "framework": "React",
      "testFramework": "vitest",
      "packageManager": "pnpm",
      "runtime": "node>=22"
    },
    "paths": {
      "workspace": "D:/projects/my-project",
      "sandbox": "...",
      "delivery": "...",
      "reports": "..."
    }
  },
  "environments": {
    "local":      { "host": "local-windows", "dataDir": "...", "proxy": "http://..." },
    "production": { "host": "ubuntu-server", "dataDir": "/opt/...", "serviceMode": "systemd" }
  },
  "harness": {
    "roles": {
      "implementer": { "provider": "...", "model": "...", "reasoningEffort": "high" },
      "reviewer":    { "provider": "...", "model": "...", "reasoningEffort": "medium" },
      "auditor":     { "provider": "...", "model": "...", "reasoningEffort": "high" },
      "coordinator": { "provider": "...", "model": "...", "reasoningEffort": "high" }
    },
    "fallback": {
      "implementer": { "chain": [{ "provider": "...", "model": "..." }], "maxRetries": 2 },
      "auditor":     { "chain": [{ "provider": "...", "model": "..." }] }
    },
    "modelWaitExcluded": true,
    "offGateTolerance": 0
  },
  "quality": {
    "minSamples": 3,
    "zeroSafetyViolations": true,
    "testsMustPass": true,
    "recoveryToleranceMinutes": 5
  },
  "delivery": {
    "mode": "PR_ONLY",
    "targetEnv": "STAGING",
    "autoRollback": true
  }
}
```

### 关键规则

| 规则 | 说明 |
|---|---|
| **一项目一文件** | 每个项目独立 `project.config.json`，互不干扰 |
| **本地/生产分离** | `environments.local` 与 `environments.production` 独立配置，切换=改 `serviceMode`＋`dataDir` |
| **角色分工可配** | `harness.roles` 四角色各自的 provider/model/reasoningEffort 全部可配 |
| **Fallback 链可配** | `harness.fallback.<role>.chain[]` 按触发条件降级（配额/网络/模型错误） |
| **质量阈值可配** | `quality.minSamples`（对照试点最少样本）、`zeroSafetyViolations`、`recoveryToleranceMinutes` |
| **交付模式可配** | `delivery.mode`（EXPORT_ONLY 初始／PR_ONLY 保护分支）＋`targetEnv`＋`autoRollback` |

---

## 3. Harness 角色与分工

| 角色 | 职责 | 本地默认 |
|---|---|---|
| **coordinator** | 统筹编排、SPEC 起草、测试用例、审查集成、决策呈报 | OpenCode（GLM-5.3-Flash） |
| **implementer** | 模块实现、代码修复、脚本编写 | KimiCode（K3.1-Pro thinking） |
| **reviewer** | 只读审查（交叉审阅实现方交付） | OpenCode（GLM-5.3-Flash） |
| **auditor** | 阶段收口交叉审计、账实一致性核验 | Codex（GPT-6.3-Astra thinking-HIGH） |

### 生产环境差异

| 维度 | 本地（开发） | 生产（部署后） |
|---|---|---|
| implementer | KimiCode（本地 ACP） | 可替换为远程 API（Claude/GPT/GLM 等） |
| reviewer | OpenCode（本地） | 同上或独立审查服务 |
| auditor | Codex（经 T3） | 同上 |
| coordinator | OpenCode（本机） | 服务器端 OpenCode/API |
| 数据目录 | D:\ASEF-T3\apps-home | /opt/asef-t3/data（systemd 监管） |
| 交付模式 | PR_ONLY（测试仓库） | PR_ONLY（真实生产仓库——需独立授权） |

---

## 4. 模型与思考强度

### reasoningEffort 级别

| 级别 | 适用场景 | 成本 |
|---|---|---|
| `low` | 简单工具脚本、文档格式化 | 低 |
| `medium` | 标准实现/审查 | 中 |
| `high` | 生产审计、复杂逻辑、安全敏感 | 高 |

### 设定方式

```json
"harness": {
  "roles": {
    "implementer": { "reasoningEffort": "high", ... }
  }
}
```

- T3 路径：写入 `apps-home/.t3/userdata/settings.json` 的 `defaultModelSelection.options`
- Codex 直连路径：`-c model_reasoning_effort=high` 旗标

### 经验法则

| 角色 | 建议 effort | 原因 |
|---|---|---|
| implementer | high | 生产实现需要深思熟虑（M6-02 实证：High 思考强度下审计 7/7 全通过） |
| reviewer | medium | 审查复杂度低于实现 |
| auditor | high | 收口审计必须最高审慎 |

---

## 5. Fallback 链

### 结构

```json
"harness": {
  "fallback": {
    "implementer": {
      "chain": [
        { "provider": "acpRegistry_kimicode", "model": "kimi-code/k3.1-pro", "triggerOn": ["quota_exhausted"] },
        { "provider": "opencode", "model": "opencode/glm-5.3-flash", "triggerOn": ["quota_exhausted", "model_error"] }
      ],
      "maxRetries": 2,
      "retryGapMinutes": 20
    }
  }
}
```

### 触发条件

| 触发 | 含义 | 动作 |
|---|---|---|
| `quota_exhausted` | 平台配额用尽（如 Codex 5h window） | 按链降级到下一 provider/model |
| `network_error` | 网络不可达（DNS 污染/防火墙） | 代理重试→降级 |
| `timeout` | 委派超时 | 重试→降级 |
| `model_error` | 模型输出异常/格式不符 | 重试→降级 |

### M6-02 实证

- KimiCode 主力（quota hit）→ fallback 自动降级至 OpenCode → 交付质量无衰减
- Codex 配额重置 → 恢复主力（审计 HIGH 通过）

---

## 6. 本地 vs 生产环境

| 维度 | 本地（开发） | 生产（部署后） |
|---|---|---|
| **OS** | Windows 10/11（WSL 可选） | Ubuntu 22.04 LTS / CentOS Stream 9 |
| **进程监管** | WMI 脱钩（launcher.cmd） | systemd（asef-t3.service） |
| **数据目录** | D:\ASEF-T3\apps-home | /opt/asef-t3/data |
| **代理** | 按需（DNS 污染环境） | 按需（云服务器通常直连） |
| **Harness provider** | 本地 ACP（KimiCode）＋OpenCode 桌面 | 远程 API（OpenAI/Anthropic/GLM API） |
| **交付模式** | PR_ONLY（测试仓库） | PR_ONLY（生产仓库，需保护分支） |
| **审计工具** | cross-audit --via-t3 | 同（T3 在服务器上运行） |

### production-limits.md（不可签署项）

- 真实生产试点未获授权：`PROD_VERIFIED=false`
- 预发布/等价环境数据不得外推至生产
- 3 个同类增量仅构成初步比较

---

## 7. Linux 部署（Ubuntu/CentOS）

```bash
# 前提
sudo apt update && sudo apt install -y curl git   # Ubuntu
sudo yum install -y curl git                      # CentOS

# Node.js 22（如未安装）
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt install -y nodejs

# 部署
git clone https://github.com/Lizhiyu-foshan/ASEF-T3.git
cd ASEF-T3
sudo bash scripts/deploy/production.sh

# 或指定数据目录
sudo ASEF_DATA_DIR=/data/asef bash scripts/deploy/production.sh
```

脚本自动：检测 OS → 安装 Node.js（if missing）→ npm ci → typecheck → 创建 systemd 服务 → 健康检查。

---

## 8. Windows 部署

```powershell
git clone https://github.com/Lizhiyu-foshan/ASEF-T3.git
cd ASEF-T3
npm install --no-audit --no-fund
scripts\deploy\deploy.cmd
```

详见 `docs/07-Deployment-Guide.md`（含 WMI 脱钩、junction、GBK 编码规避等 Windows 特有事项）。

---

## 9. 故障排查

| 症状 | 根因 | 处置 |
|---|---|---|
| t3/npm/npx 报"禁止运行脚本" | PowerShell 策略 Restricted | 改用 `.cmd` shim 或 node 直调 |
| git push 连不上 github.com | DNS 污染 | 配置 `git config http.proxy http://<代理>` |
| codex/OpenAI 超时 | 同上族 DNS 污染 | 系统代理＋`HTTPS_PROXY` 注入 |
| 配对 token 无效 | 启动日志 token 5 分钟过期 | `t3 pair --ttl 1h` 重铸 |
| SQLite 被锁 | 应用在写 | 复制副本查 |
| 桌面应用项目列表空 | 应用自更新换身份 | 查数据目录（B-05 教训） |
| JSON 里数字变 null | NaN（undefined × number） | 检查字段名拼写（perDone vs baselineMinutesPerDone） |
| 中文 .ps1 乱码 | GBK 解析 UTF-8 无 BOM | 用 node .mjs 替代（本仓全部运维脚本已遵守） |

---

## 10. 安全与密钥

- `apps-home/`、`backups/` 已 gitignore（含凭据/DB 永不入库）
- 推送/公开前**必须**跑 `node scripts/secret-scan.mjs`（全历史扫描，12 模式覆盖 AWS/GitHub/OpenAI/T3 pairing 等）
- 密钥通过环境变量注入，**严禁**写死在代码/配置/文档中
- production-limits.md 的 `PROD_VERIFIED=false` 在真实生产试点获得独立批准前不可移除

## 11. 相关文档

| 文档 | 内容 |
|---|---|
| `docs/01-Requirements` | 需求基线（含 §14 分层完成定义） |
| `docs/03-Backlog` | M0–M6 任务分解（20 任务全部 USER 签署） |
| `docs/05-Development-Progress` | 开发进度账本（含 §3 运行日志、§5 决定、§6 签署表） |
| `docs/07-Deployment-Guide` | 本机部署指南（Windows 详解） |
| `docs/08-Runbook` | 运行手册（恢复时限矩阵、故障排查、验证基线） |
| `config/project.config.schema.json` | 配置 JSON Schema |
| `config/project.example.json` | 配置示例 |
| `scripts/deploy/production.sh` | Linux 一键部署脚本 |
| `scripts/deploy/deploy.cmd` | Windows 一键部署入口 |
