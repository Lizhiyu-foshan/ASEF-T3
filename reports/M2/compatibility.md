# M2-00 兼容性盘点与隔离副本回归报告

- 任务: M2-00（前置 M1-06 ✓）｜ 执行: OpenCode（GLM-5.3-Flash）主对话
- 时间: 2026-12-15T00:15Z 前后｜ 依据: docs/06-M2-Input-Channels-V3.2.md §3（只读核对＋隔离副本回归）
- 基线: main @ 39e74bc（M1 验收冻结点，用户 2026-12-15 指示进入 M2）
- 沙箱登记: m104（e068154a）、m105（7bbd33ad）、m103（7138c168）保留未动；新沙箱将按任务另建
- 证据位置: 本文件＋git 历史＋隔离副本 `C:\Users\home\AppData\Local\Temp\asef-m200-replay`（回归后保留供复核）

## 1. 逐项影响核对（docs/06 §3 表 → 实测结论）

| 已完成部分 | docs/06 设计判断 | 实测核对（代码路径＋命令） | 结论 |
|---|---|---|---|
| M0 版本锁/主 Run/Thread/暂停恢复/双 Harness | 原则上无变更 | `config/t3-version.lock` verified=true release_version=0.1.16＝实际 `t3 --version`；Server @127.0.0.1:3773 在线；不新增 T3 步骤权限 | **兼容** |
| M1-01 合同、来源和校验 | 最可能遇到兼容性缺口 | `packages/contracts/src/schemas/asef.signal.v1.schema.json`：`"source": {enum: [IM, MINUTES, LOG, BUG]}` **封闭枚举实测确认**；合同层 `source_refs/claim_refs` 为自由字符串引用，不含来源类型耦合 | **需增量适配**（最小补丁见 §2-P1） |
| M1-02 事务、证据和数据存储 | 需要核对 | `packages/ledger/src/schema.sql`：7 表无来源类型 CHECK；evidence 表 `type` 自由文本＋UNIQUE(stream_id,sequence)＋UNIQUE(event_hash)；delivery_dedup 仅 PK | **兼容**（零迁移；六源经 evidence 流与 delivery_id 命名空间自然容纳） |
| M1-03 路由 / M1-04 沙箱 | 原则上不扩权 | `packages/policy/src/policy.ts` 全文检索 IM/MINUTES/LOG/BUG 仅 3 处子串误报（activeMinutes 等），**零真实耦合**；runtime 无来源耦合；业务 Attempt 沙箱与原型采集分属不同通道，权限快照不变 | **兼容** |
| M1-05 独立检查 | 保留判定器 | `packages/checkrunner/src/candidate.ts` 判定只依赖 CheckResult[].status 与 requiredChecks，无来源耦合；"文档条款定位＋已采纳决定"属提案/合同层新增，判定器不动 | **兼容** |
| M1-06 导出与反馈 | 可能需小改 | `packages/export/src/exporter.ts` 为通用 artifact 集合（任意 JSON 事件/摘要透传）；新来源的脱敏引用/快照摘要/撤回标记作为 evidence 事件与关联对象自然进入 | **兼容（可选小增量）**：v2 信号的 snapshot_sha256/撤回标记字段透传—增量适配项 P2 |

## 2. 受影响代码与最小补丁

| 编号 | 代码路径 | 影响 | 最小补丁（非破坏性） | 状态 |
|---|---|---|---|---|
| P1 | `packages/contracts/src/schemas/asef.signal.v1.schema.json` | source 封闭枚举拒收新来源 | **保留 v1 原样**（旧回放不变）；新增 `asef.signal.v2.schema.json`（枚举扩至 6 源＋可选 `document`/`prototype` 详情对象，字段按 docs/06 §4.3 示例）；validate.ts 双读（v1/v2 均可验） | 待 M2-01 前实施 |
| P2 | `packages/export/src/exporter.ts` | 无必改；快照摘要/撤回标记字段自然透传 | 无（可选：manifest 备注字段） | 不实施 |
| P3 | 数据库 | 无迁移：ledger 7 表零来源耦合 | 无迁移、无备份/回退动作（01 §4.3 旧事件/旧哈希保持原值天然满足） | 不实施 |

权限差异：**零**。原型采集与解析属 M2 受控接入通道（M2-07 范围），不经业务 Attempt 沙箱；业务沙箱 network=none、权限快照不变（M1-04 实测基线）。

## 3. 隔离副本回归（AC-59 证据）

| 项 | 主仓（main @ 39e74bc） | 隔离副本（clone 后全新 install） | 一致 |
|---|---|---|---|
| HEAD | 39e74bc | 39e74bc | ✓ |
| 全仓 blob SHA（90 条目，除 lockfile） | — | — | **逐条一致（True）** |
| vitest 全量 | 118 passed＋3 skipped | 118 passed＋3 skipped，exit=0 | ✓ |
| 合同夹具 blob SHA | bcfffe8945e99230… | bcfffe8945e99230… | ✓ |
| 副本内 contract_hash 字段（EOL 无关） | sha256:6e6fe18b… | 同左（canonical JSON 不含 EOL） | ✓ |

工作树字节级哈希差异纯系 clone 检出 CRLF 转换（已记录的既有现象）；提交内容（blob SHA）逐字节一致。**AC-59：PASS**（旧合同哈希、语义结果、权限一致；证据链经 118 tests 复核；新增记录不覆盖历史）。

## 4. 兼容性结论与准入

| 维度 | 结论 |
|---|---|
| 唯一兼容性缺口 | signal source 封闭枚举（P1，非破坏性 v2 双读适配） |
| 需人工决定 | 无（v2 双读属最小适配，不触新合同版本评审线） |
| 未核实 | 真实 DOCX/PDF 解析（M2-06 实测）、原型授权采集流程（M2-07 实测）、六源真实接入证据（M2-08 签署） |

**结论：兼容性检查通过（1 项需增量适配＋3 项兼容＋未核实项转入对应任务实测）。M2-01 可启动。**
回退步骤：若 v2 双读引入回归，删除 v2 schema 与 validate.ts 双读分支即回退（v1 单文件回滚，git 可溯）。
