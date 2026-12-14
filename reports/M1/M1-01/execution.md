# M1-01 执行记录：最小工作区、版本化合同和事件 Schema

- 任务: M1-01 ｜ 执行/写入者: OpenCode（GLM-5.3-Flash）统筹对话
- 时间: 2026-12-14T14:20Z ～ 14:33Z（UTC）
- 授权: DEV-004（本地隔离＋EXPORT_ONLY；npm 本地依赖安装属项目内动作，无全局写入）
- 结论: **DONE**（typecheck exit=0；vitest 23/23；TDD 红基线留证）

## 1. 交付物

```
package.json / tsconfig.base.json / vitest.config.ts   npm workspaces（packages/*）
packages/contracts/
  src/schemas/asef.task.v2.schema.json                 TaskContract（01 §4.1 字段全集，strict）
  src/schemas/asef.evidence-event.v1.schema.json       EvidenceEvent（01 §4.3，含 previous_hash 链）
  src/schemas/asef.signal.v1.schema.json               Signal（01 §2.1，投递/业务键字段）
  src/validate.ts                                      Ajv draft 2020-12 编译封装＋checkTargetAllowance
  src/digest.ts                                        RFC 8785 canonical JSON＋SHA-256；contract/event 自哈希排除
  src/secretscan.ts                                    5 类启发式模式（AC-22），报告 JSON path
  src/index.ts
  fixtures/valid|invalid/*                             有效×3＋无效×2（含密钥夹具）
  tests/contract|digest|secretscan.test.ts             23 tests
scripts/bake-hash.ts                                   夹具自哈希烘焙（tsx）
```

## 2. TDD 过程（红→绿，留证）

1. 先写 3 个测试文件（23 断言）→ `npx vitest run`：**3 failed / no tests**（`Failed to load url ../src/index`，exit=1）——实现不存在，红基线成立
2. 实现 src/＋`tsx scripts/bake-hash.ts`（bake 出 contract_hash=6e6fe18b…、event_hash=8750cb8b…）→ 22/23（1 失败：夹具本应缺 acceptance_criteria 而实现时残留一条——夹具缺陷，非实现缺陷；已真正移除字段）
3. **23/23 全绿，exit=0**；`tsc --noEmit`（strict）修复 3 轮后 exit=0（NodeNext→bundler 模块解析；显式参数注解）

## 3. 完成条件核对（03 M1-01：有效夹具可读，缺验收、超出目标或摘要变化被识别）

| 条件 | 测试 |
|---|---|
| 有效夹具可读 | contract.test "accepts the valid EXPORT_ONLY fixture" ✓ |
| 缺验收被识别 | "rejects missing acceptance_criteria" ✓（fixture invalid/missing-acceptance.json） |
| 超出目标被识别 | "rejects PRODUCTION beyond M1 allowance" ✓（checkTargetAllowance） |
| 摘要变化被识别 | "detects digest change when tampered" ✓；unknown 字段拒绝 ✓；revision 越界拒绝 ✓ |

## 4. AC 覆盖说明（分段验证）

- AC-22（密钥扫描）: 扫描器＋路径报告＋5 模式已测；"阻止交付"的集成点在 M1-06 导出路径接入
- AC-13（旧审批/旧 Handoff 失效）: 本任务完成 schema+digest 基础（task_id+revision 不可变、contract_hash 绑定）；决策失效判定在 M1-02 事务账中续做
- 事件链: genesis 事件 event_hash/previous_hash 计算与篡改检测已测；流式追加剧 M1-02

## 5. 工程选择（ADR-DEV-02）

- npm workspaces（而非 pnpm）：避免额外全局安装，npm 通道实测畅通；ADR-02 原为建议项
- moduleResolution=bundler：适配 vitest/tsx/esbuild 工具链（运行经 tsx/vite，非裸 node ESM）
- Vitest 2.1＋TS 5.7 strict；依赖全部项目本地（ajv、canonicalize、57 包，npmmirror 通道 47s）
