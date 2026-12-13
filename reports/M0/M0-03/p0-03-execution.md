# M0-03 执行记录：P0-03 提问、回答、撤回与失效答案（CLI 侧 PASS）

- 任务: M0-03 ｜ 执行/写入者: OpenCode（GLM-5.3-Flash）统筹对话
- 时间: 2026-12-13T18:13Z ～ 18:18:55Z（UTC）
- 环境: 同 M0-02（T3 v0.1.16，试验 Server @127.0.0.1:3773，定义 m0_counter@1）
- 状态: **CLI 侧子场景全过**；Needs-you 界面回答、多身份路径、真超时过期三项待补（见 §5）

## 0. 测试 Run 清单

| Run ID | 键 | 终态 | 事件链 |
|---|---|---|---|
| 988d9964ceaee005f511c4ca378d299d | asef-m0-p0-02a | completed | signal 正面回答 |
| 192d9af41afe281045789f8a578699be | asef-m0-p0-02b | stopped | withdraw 撤回 |
| 3d6a96a1d1cde187dd792c4aa7a6d237 | asef-m0-p0-03a | waiting | 保留作后续测试 |

## 1. 回答（signal）与身份 — PASS

```
t3 workflow signal '{"choice":"Continue"}' --run 988d9964… --wait probe_gate
→ "Delivered."（exit=0）
→ show: run.status=completed, run.result={"bumped":1}
→ probe_gate 步骤 result={"choice":"Continue",
    "answeredBy":"t3 workflow signal",
    "answeredAt":"2026-12-13T18:18:21.780Z"}
```
身份与时间戳随回答落库并可读回 ✓（P0-03 "问答与 Run、身份关联"）

## 2. 撤回（withdraw）— PASS

```
t3 workflow withdraw --run 192d9af4… --wait probe_gate --json
→ run.status=stopped, detail="held back by probe gate"
→ probe_gate 步骤 result={"withdrawn":{"by":"t3 thread cli","reason":null}}
→ 工作流按 Option.isNone 分支走 stop()，与定义一致
```
撤回身份（"t3 thread cli"）同样落库 ✓

## 3. 失效答案 — PASS

| 场景 | 命令 | 观察 | 判定 |
|---|---|---|---|
| 已回答问题重复提交 | signal → Run A（已完成） | "Kept until a run waits for it."（缓冲，不执行）；Run A 终态不变 | 不二次生效 ✓ |
| 撤回后提交旧答案 | signal → Run B（已 stopped） | 同上缓冲；Run B 保持 stopped | 不推进 ✓ |
| 无效选项 | signal '{"choice":"Bogus"}' → Run C | **Schema 拒绝**: `Expected "Continue" \| "Hold" at ["choice"]`，exit=1 | 无效输入无副作用 ✓ |

缓冲语义记录: 对 (run, wait) 的信号在无等待时会保留（文档称 channel 信号默认缓冲 7 天）；被保留信号在后续观察中未对其他 Run 产生影响。

## 4. 状态机全景（list）

```
3d6a96a1…  waiting    m0_counter  M0 probe run  probe_gate
192d9af4…  stopped    m0_counter  M0 probe run  held back by probe gate
988d9964…  completed  m0_counter  M0 probe run
```

## 5. 待补子场景（ honest gaps）

1. **Needs-you 界面回答**: 需要桌面/Web 客户端配对后由人回答，验证 UI 侧 answeredBy 身份（预计需用户参与配对与点击）
2. **未授权身份路径**: 当前 Server 为单用户 headless（本地控制面）。多身份/角色拒绝路径需 `t3 auth` 控制面或多设备配对环境
3. **真超时过期**: withdraw 语义即"as if the question timed out"（文档原文），等效覆盖；ask 原生 deadline 参数未验证（需核对 ask 选项签名后补测）

## 6. 工具链事实（供 adapters/t3）

- `t3 workflow signal` 不支持 `--json`；回答/撤回身份以 CLI 通道名记录（"t3 thread cli" / "t3 workflow signal"）
- Windows 下经 cmd/.cmd 垫片传 JSON 参数会丢失内层引号（PS 5.1 + CommandLineToArgvW 双重剥离）；ASEF 适配器应经 node 直调 mjs 或以 SDK/MCP 通道传参，避免 shell 垫片
- 缓冲信号在 Run 终态后仍保留（不报错、不生效）——适配层去重逻辑需考虑该语义

## 7. 结论

- P0-03 CLI 侧子场景: PASS（回答/撤回/身份/失效答案×3）
- 整体 P0-03: 未签署（待 §5 三项补齐后完整结论）
