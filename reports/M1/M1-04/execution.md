# M1-04 执行记录：隔离工作副本、受限工具、检查点（跨 Harness 委派第三例）

- 任务: M1-04 ｜ 统筹/验收: OpenCode 主对话 ｜ **实现: KimiCode v1.49.0**（T3 ACP，thread `mcp:052dc2f7-cb66-4c62-bd59-d481a0e87785`，DEV-007）
- 时间: 2026-12-14T15:25Z ～ 15:36Z（UTC，两阶段回合＋一次统筹方测试修正）
- 结论: **DONE**（沙箱 22/22＋tsc 0 错 → 主仓集成 95 passed＋3 live skipped＋五文件 tsc 0 错）

## 1. 交付物（审查后集成）

`packages/runtime/`：
- `src/paths.ts`——isInside／resolveSafePath（词法归一→UNC 拒绝→**最近存在祖先 realpath** 检测 junction/symlink 逃逸，含"叶文件不存在"的 ENOENT 边界）
- `src/worktree.ts`——createWorktree（git worktree add＋rev-parse HEAD）／removeWorktree（--force）；git 失败 code=GIT_FAILED
- `src/toolgate.ts`——read/edit/runLocal 工具门：TOOL_NOT_ALLOWED／PATH_ESCAPED／COMMAND_NOT_ALLOWED／TOOL_TIMEOUT（spawnSync timeout＋signal 判定）；**文件内容严格按数据处理**（AC-21）
- `src/checkpoint.ts`——快照复制＋逐文件 SHA-256 manifest＋verify（missing/hash mismatch）＋restore（不删多余文件）＋list
- `tests/runtime.test.ts`（统筹方合同，22 断言）

## 2. 协作质量信号（第二次实现方抓到统筹方缺陷）

1. **回合 1**：Kimi 在探查 junction＋不存在叶文件的 realpathSync 行为时触发内部循环保护，零写入停下并请求确认——未盲目乱写 ✓
2. **回合 2 报告**：正确指出 Stage 1 验证被我方测试的静态导入阻塞（toolgate/checkpoint 尚不存在），且未越权创建 stub——统筹方补 stub 后门禁通过
3. **STAGE 2 报告**：抓到统筹方夹具矛盾（名为 readonly 的门却授权 read）——按约不改测试，给出修正建议（tools:[]），统筹方修正后 22/22
4. 测试侧 CRLF 教训再现：测试自建 git 仓库必须 core.autocrlf=false（已修）

## 3. 验证汇总

| 阶段 | 结果 |
|---|---|
| 红基线（无 src） | 1 file failed（预期） |
| STAGE 1 门禁 | path safety 6/6 ✓；worktree lifecycle 修 CRLF 后 3/3 ✓ |
| STAGE 2（替换 stub） | 21/22（唯一失败＝统筹方夹具缺陷）→ 修后 **22/22＋tsc 0 错** |
| 主仓集成 | **95 passed＋3 live skipped**＋runtime tsc 0 错 |

## 4. AC 覆盖说明（分段验证）

- AC-20（路径穿越/symlink 逃逸/宿主资源拒绝）: paths 6 断言含 junction 逃逸边界 ✓；挂载宿主目录/Docker Socket 的 OS 级隔离在 M1-04 完成条件之外（容器化属后续里程碑），已记录
- AC-21（不可信内容按数据处理）: 工具门字面处理＋恶意内容写入测试 ✓
- AC-15（中断恢复）: 检查点 save/verify/restore 已测；进程级 kill 中断注入归 M3-04
- AC-22（脱敏）: secretscan（M1-01）＋工具门组合；交付包级集成在 M1-06
- AC-02/AC-15 全链: 待 M1-05 CheckRunner＋M1-06 导出就位后端到端联调
