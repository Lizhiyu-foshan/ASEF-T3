# M2-07 执行记录：原型地址登记、脱敏与生命周期（统筹对话亲做）

> 2026-12-16 本轮 Codex 直接复验。补齐无路径 URL 脱敏、凭据拒绝和受控投影。本轮仅修复，不代为裁定原始实现者例外。 见 [复验记录](../local-recheck.md)。

- 任务: M2-07 ｜ 执行/验收: OpenCode 主对话（**统筹方亲做，未经 KimiCode 委派**。原文引 DEV-007 作依据，但 DEV-007 只涉及 M1-04～06；与 DEV-010「实现/修复工作交给 KimiCode」是否相符，待用户裁定——见 05 §5 DEV-013）
- 时间: 2026-12-16T00:37Z ～ 00:39:44Z（UTC；00:50:04Z 提交 4bf19df。原文误以本地时间 08:37 标 Z，2026-12-16 据提交历史更正）
- 结论: **模块级 DONE**（7/7；主仓 146→含本模块后全量通过）

## 1. 交付物

`packages/intake/src/prototype.ts`：
- `sanitizeUrl`——query/fragment 全剥离（令牌/会话不残留）；userinfo 凭据→URL_CREDENTIALS 拒绝
- `registerPrototype`——默认 urlStatus=REGISTERED（**只登记不访问**）；externalRequestCount 结构性常量 0
- `markCaptured`——获准快照登记（CAPTURED＋snapshotRef/sha256/capturedAt）
- `markDead`——失效→DEAD＋补证提示（deadReason）；原快照字段不覆写（AC-65）
- `diffSnapshotVersions`——后继快照差异；previousSha256Preserved（AC-65 原摘要不变）

## 2. 自查缺陷（如实）

结构自检 `sourceHasNetworkApis` 首版把禁用模式表定义在 prototype.ts 自身源码内→扫描器命中自己（自指悖论）。修正：模式表与扫描移至测试文件（元工具属测试基建）。

## 3. AC 覆盖（分段）

- AC-63 前置（未授权零访问：结构自检 0 网络 API＋REGISTERED 默认态）✓
- AC-64 前置（CAPTURED/DEAD 状态机＋补证提示）✓
- AC-65 前置（快照差异＋原摘要不变）✓
- 真实授权采集流程（隔离浏览环境）在 M2-08 签署前由有权人提供 URL 与脱敏快照实测
