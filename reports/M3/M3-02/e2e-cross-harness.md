# M3-02 跨 Harness E2E 补腿记录（AC-04 实际 Harness 对调，B-04 解除）

- 执行: 2026-12-16T16:4xZ ～ 16:5xZ ｜ 编排: OpenCode（GLM-5.4）统筹对话
- 前置阻塞: B-04（OpenCode Provider API key 过期）——根因定位与解除见 §3

## 1. X1：Kimi → OpenCode（真实跨 Harness 交接）

| 腿 | 线程 | 提供方 | 交付 |
|---|---|---|---|
| A（半程：观察与疑似原因，不实施） | `mcp:b46c88e3-16eb-40e6-b407-7f1ebe4817af` | acpRegistry_kimicode | `e2e/xh-1/incident-notes.md`（653 B；含 2 条 STEP:） |
| 事务 | 统筹方以 `packages/handover` 模块执行 | — | buildPackage（digest 见 `transactions-xh-1.json`）→ receive `pkg-xh-1/opencode` ok → 消费前无写权 → commit ok → 消费后 true → 重复 commit `DUPLICATE_CONSUMED` |
| B（续程：零背景、零追问） | `mcp:06ad5a34-018c-44e1-836c-5133b20d1c10` | opencode（glm-5.3-flash） | `mitigations.md`（7395 B）＋`regression-notes.md`（7097 B） |

## 2. X2：OpenCode → Kimi（对调）

| 腿 | 线程 | 提供方 | 交付 |
|---|---|---|---|
| A（半程：发布摘要与风险） | `mcp:eed4a960-eee9-44c5-a7b4-91fe96291e6e` | opencode（glm-5.3-flash） | `e2e/xh-2/release-checklist.md`（879 B；含 2 条 STEP:） |
| 事务 | 统筹方以模块执行 | — | buildPackage → receive `pkg-xh-2/kimicode` ok → 消费前无写权 → commit ok → 消费后 true → 重复 commit `DUPLICATE_CONSUMED` |
| B（续程：零背景、零追问） | `mcp:4a26fba9-ed79-4fbf-81d2-ff6d4e9e393c` | acpRegistry_kimicode | `sign-off-checklist.md`（4723 B）＋`go-no-go-record.md`（3774 B） |

**AC-04（对调实际 Harness 再执行，无单方向特判）: PASS**——两个方向各一轮真实跨 Harness 交接，交付物齐备。

## 3. B-04 根因与解除

- 现象：OpenCode Provider 任何线程都报 `This API key has expired`（更换个人密码与服务密钥均不生效）。
- 排查：auth.json（provider 级）与 account.json（账户级）都被换新 key 后仍失败；陈旧进程与服务实例均已重启；T3 Server 与 Run 数据完好。
- **根因**：真正的凭据存储是 `opencode.db`（OpenCode CLI 的 SQLite 库）的 **`credential` 表**——`integration_id = opencode` 那行存的是 `{"type":"key","key":"<67 字符过期 key>"}`。auth.json/account.json 只是镜像文件，CLI 实际从该表读取凭据。
- 处置：在备份后把该行 `value.key` 原位更新为新的服务密钥（51 字符，oc_s…UWO_）；探针线程 `mcp:84483873` 返回 `OK`（completed）；随后 X1/X2 全部通过。
- 备份：`%TEMP%\opencode\opencode-db-backup.db`（未入库，含旧 key，不公开）。

## 4. 结论

- AC-04 跨 Harness 对调腿：已闭环。
- M3-02（交接包/写权事务）: **完整 DONE**（模块级＋真实双向线程 E2E＋真实跨 Harness E2E）。
- 探针与两腿均为真实 T3 线程；产出位于沙箱 `sandboxes/m302/e2e/`（gitignore 内），本文件为其证据索引。
