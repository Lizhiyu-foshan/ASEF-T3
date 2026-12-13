# M0-02 测试计划（P0-02：同键去重与对照）

- 任务: M0-02 ｜ 前置: M0-01（DONE）、T3 安装（DEV-001 批准，进行中）
- 被测对象: `workflows/m0-counter.ts`（DRAFT，须对照 v0.1.16 校正后投入使用）
- 环境: 本机专用试验 Server（`t3 serve` 或 `t3 service install`），不触碰任何共享环境
- 预算: 试验调用仅本机 Provider；无外部写入动作

## 通过 / 失败条件（先定义可观察结果）

| 检查 | 观察项 | PASS 判据 | FAIL/UNKNOWN 处置 |
|---|---|---|---|
| P0-02a 同键启动 | 相同输入 + 相同 `--key` 提交两次 | 第二次不产生新逻辑 Run；`t3 workflow list`/`show` 只有一个 Run；计数只增 1 | 若产生两个 Run：记录实际行为，标 FAIL 并分析键语义 |
| P0-02b 异键对照 | 相同输入 + 新 `--key` | 产生独立 Run，互不影响 | — |
| P0-02c 定义摘要 | `show` 输出与定义文件 | 能记录 workflow 定义版本与摘要（workflows.md 声称 version 字段） | 若无摘要可得，记录实际返回结构，评估"记录定义摘要"的替代证据 |
| P0-03 前置 | probe_gate 问题出现于 Needs you；`t3 workflow questions` 可见 | 问题与 Run 关联，含可读的问题 ID | — |

## 探测步骤（T3 安装完成后按序执行）

1. `t3 --version` / `t3 --help` — 记录实际版本与命令面（P0-01 余项）
2. `t3 workflow --help` — 核对 start/list/show/questions/signal/withdraw/cancel 子命令实际存在性
3. 校正 `workflows/m0-counter.ts` 的 TODO（store/agent 签名、Schema 用法）
4. 将文件置于 T3CODE_WORKFLOWS 目录，确认 server 热重载与定义加载
5. Settings → Labs → Workflows 启用（或 settings.json `workflowsEnabled: true`）——**此步在 T3 界面进行，可能需要用户操作**
6. 按 P0-02a/b/c 逐项执行并按 04 证据模板记录到 `reports/M0/M0-02/`

## 阻塞与依赖（预登记）

- 需要至少一个已认证 Provider 才能运行 agent 步骤（install.md Requirements）
  - OpenCode：T3 原生 Provider（providers-opencode.md）；本机已有桌面应用，CLI/认证状态待查
  - 登录动作（`opencode auth login` 或 API key）涉及凭据，由用户在 T3 界面完成，Agent 不经手密钥
- Labs 开关与界面操作可能需要用户参与；Agent 只做 CLI 侧与读回验证

## 证据归档

- 执行记录: `reports/M0/M0-02/<执行ID>/`（按 04 §2 模板，result 仅取 PASS/FAIL/UNKNOWN/NOT_RUN）
- 版本锁: 探测完成后更新 `config/t3-version.lock`（真实字段）并保留 draft 对照
