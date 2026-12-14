# M0-04 执行记录：P0-04 双 Harness 受限夹具（PASS）

- 任务: M0-04 ｜ 执行/写入者: OpenCode（GLM-5.3-Flash）统筹对话
- 时间: 2026-12-14T02:19Z ～ 02:29:51Z（UTC）
- 前置: 用户完成 Provider 接入（B-02 解除，见 05 §4）
- 状态: **P0-04 PASS**（双探针＋映射＋停止读回；暂停/恢复路径留待 M0-05）

## 0. 夹具定义

- 工作流: `workflows/m0-agent.ts`（部署副本 SHA-256 `0960f009da5e7edaefd098d068a6b7b7d42e48a32e3d082cbbe86bc3e0fa6809`，与仓库一致）
- 受限要点: `runtimeMode:"approval-required"`＋brief 禁止文件读写＋returns Schema＋单次尝试 timeout 5 分钟
- 夹具项目: `2bc6fb81-2aee-458e-8088-b5775b055cde`（m0-fixture，Temp 下一次性目录）

## 1. 直连 Thread 探针（同一受限夹具，两种 Harness）

| Harness | 命令要点 | threadId | 状态 | reply | error |
|---|---|---|---|---|---|
| OpenCode | `--provider opencode --model zai-coding-plan/glm-5.3 --wait --json` | `mcp:9aea9669-6636-4a13-8c28-15a8326753cb` | completed | "OK" | null |
| KimiCode | `--provider acpRegistry_kimicode --model kimi-code/kimi-for-coding --wait --json` | `mcp:4b4e9248-3eba-420d-956e-7126d4c576be` | completed | "OK" | null |

两者 exit=0，同一 brief，零文件访问。

## 2. 工作流 agent 步骤 ↔ Thread 映射

### M0-04a OpenCode 路由（key asef-m0-04a）

- runId `957c2150c8f1c5505dac029df0b5e4be`，9 秒完成
- step `probe`（kind=agent）completed，attempts=1
- **threadId=`workflow:8b855af9697f7b877a41ffe8d134c799e9601167015938a5616560a1fdfdd2c6`（步骤内落库）**
- result `{echoed:"M0-OK"}`；said: "…accepted by `t3_submit_output` (no files were read or changed)"
- thread 读回: `completed · opencode/zai-coding-plan/glm-5.3`＋原始 brief＋assistant 回复

### M0-04b KimiCode 路由（key asef-m0-04b）

- runId `2f479e433ff78224ed5de3ddb00f226d`
- step `probe`（kind=agent）**threadId=`workflow:f478651b59b4399ce1628c6fdea55fdc19a608a01dbd8e6f433f3ba69fb40e3a`（步骤内落库）**

## 3. 停止后读回（运行中取消）

```
t3 workflow cancel 2f479e43… --reason "P0-04 stop-and-readback test"
→ run.status=cancelled（reason 落库），endedAt 设置
→ step=failed/cancelled，attempts=1（无重试、无替代尝试，pauses=0）
→ thread 读回: workflow:f478651b… interrupted · acpRegistry_kimicode/kimi-code/kimi-for-coding
              （provider 实例＋模型 slug＋原始 brief 全部可读）
```
未决动作无重复执行 ✓；双侧（Run/Thread）状态均可读回 ✓

## 4. 权限证据

- 两 Runs 均以 `runtimeMode:"approval-required"` 启动——agent 任何工具调用都需人工批准
- 完成的探针无工具调用、无文件访问（assistant 自报＋夹具目录空）
- 被取消的探针在提交前被中断，无副作用

## 5. 遗留

- 暂停/恢复（pause/resume）路径归入 M0-05（代码步重入与 Server 重启同场演练）
- agent 步骤的 worktree workspace、linked environment 未测（M0 范围外，M3 交接协议前置时再测）
