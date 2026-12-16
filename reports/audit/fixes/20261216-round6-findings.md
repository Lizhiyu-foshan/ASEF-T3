# 审计自动化缺陷与账实更正记录（2026-12-16）

- 记录时间: 2026-12-16T12:27Z ｜ 记录人: OpenCode（GLM-5.4）统筹对话
- 范围: 交叉审计自动化（`scripts/`）、账实核对门禁（`scripts/audit-stage.mts`）、账本与报告的更正、M2-03 归并缺陷
- 关联: `reports/M2/summary.md` §5–§6；`reports/M2/M2-03/execution.md` §5；docs/05 §3 的 2026-12-16 各行

## 1. 发现的出处（先说明证据状况）

统筹方在对话中记录了"Codex 审计指出两处自动化边缘缺陷"（交叉审计会接受上一次留下的结果文件；`0/0 PASS` 会被放行）。**那次 Codex 运行的原始输出没有落盘**——`reports/audit/` 里只有同一时段的 7/7 PASS 报告（`cross-audit-M2-20261216T064134.md`），临时目录里也没有它的输出文件。这是统筹方的失误：审计输出未保存就据此动手。

因此这两条发现在此前只是统筹方的转述，无法查账。本文件给出统筹方自己的**受控复现**（§2），作为它们的证据。

## 2. 复现：旧脚本与新脚本在同一组受控输入下的行为

方法：取提交 `4856712` 的 `scripts/cross-audit.mts`，只做 3 处测试缝替换（执行体路径、仓库根目录、`.cmd` 替身需要 shell），判定逻辑一字不动；用 3 个 `.cmd` 假执行体驱动。替身只写 `%TEMP%\opencode\codex-audit-result.txt`，真实 `reports/audit/` 不受影响。运行脚本为临时目录下的 `repro-round6.ps1`（未入库）。

旧脚本与测试缝版本的差异行（脚本自动打印）：

```
=> const repoRoot = process.env.REPO_ROOT!;
=> const codexExe = process.env.CODEX_EXE!;
=> const r = spawnSync(codexExe, args, { cwd: repoRoot, encoding: "utf8", timeout: 600_000, shell: true });
<= const repoRoot = path.resolve(import.meta.dirname, "..");
<= const codexExe = path.join(
<= process.env.USERPROFILE ?? "",
<= ".codex", "packages", "standalone", "current", "bin", "codex.exe",
<= );
<= const r = spawnSync(codexExe, args, { cwd: repoRoot, encoding: "utf8", timeout: 600_000 });
```

结果（原文）：

```
OLD  A 旧结果残留 + 本次进程失败    CROSS-AUDIT RESULT: CONSISTENT    exit=0  结果文件仍在=True
OLD  B 0/0 空审计                   CROSS-AUDIT RESULT: CONSISTENT    exit=0  结果文件仍在=True
OLD  C 对照 7/7                     CROSS-AUDIT RESULT: CONSISTENT    exit=0  结果文件仍在=True
NEW  A 旧结果残留 + 本次进程失败    CROSS-AUDIT RESULT: UNDETERMINED  exit=1  结果文件仍在=False
NEW  B 0/0 空审计                   CROSS-AUDIT RESULT: UNDETERMINED  exit=1  结果文件仍在=True
NEW  C 对照 7/7                     CROSS-AUDIT RESULT: CONSISTENT    exit=0  结果文件仍在=True

真实 reports/audit 新增文件数（应为 0）: 0
替身运行时旧脚本写出的"审计报告"数（落在临时目录）: 3
```

- 场景 A：预先放一份上一次的 7/7 成功文件，本次"Codex"进程 exit 1、不写文件。旧脚本判 **CONSISTENT、exit 0**——把旧文件当成了本次结果。新脚本 UNDETERMINED、exit 1，且旧文件在运行前已被删除。
- 场景 B：本次写 `0/0 PASS`。旧脚本判 **CONSISTENT、exit 0**。新脚本 UNDETERMINED、exit 1。
- 场景 C 为对照：证明替身确实被执行，A、B 的结果不是"替身没跑起来"造成的。（统筹方此前一次测试因 Node 24 不能直接 spawn `.cmd` 而三个场景全部无效，那次没有对照组才发现问题。）
- 附带发现：旧脚本会把替身的输出写成 3 份"审计报告"。新脚本在检测到 `CODEX_EXE` 注入时不写报告。

## 3. 修复内容

| 文件 | 变更 |
|---|---|
| `scripts/lib/verdict.mts`（新） | 判定门纯函数：进程非 exit 0 → UNDETERMINED；出现 INCONSISTENT → INCONSISTENT；无比例行或 X、Y 任一为 0 → UNDETERMINED；X≠Y → PARTIAL；X=Y 且出现 CONSISTENT → CONSISTENT；取最后一个 `AUDIT RESULT` 行 |
| `scripts/lib/ledger.mts`（新） | 账实核对纯函数：限定说明的 DONE 行、卡片之后的路径、工作树脏路径、blame 解析、"时间不得晚于写入它的提交" |
| `scripts/cross-audit.mts` | 运行前删旧结果；仅 exit 0 读结果；改用 `computeVerdict`；替身注入时不写报告；报告记录被审计提交与进程错误码 |
| `scripts/stage-close.mts` | 以 cross-audit 打印的判定行为准（此前自行子串匹配，PARTIAL 会被标成 UNDETERMINED）；报告记录被核对提交、工作树状态、交叉审计报告路径与权限模式 |
| `scripts/audit-stage.mts` | 新增 `git.clean`、`git.card-fresh`、`time.future`；限定说明的 DONE 行入核对；报告记录被核对对象 |
| `scripts/tests/verdict.test.mts` | 15 例，含三份真实历史报告结尾原文 |
| `scripts/tests/ledger.test.mts` | 19 例 |
| `vitest.config.ts` | 把 `scripts/tests/**/*.test.mts` 纳入全量 |
| `tsconfig.scripts.json`、`package.json` | 新增 `npm run typecheck:scripts` |

受控回归中的"真实历史报告"用例（原文摘自对应报告的结尾）：

| 报告 | Codex 正文结尾 | 当时脚本的判定 | 现在的判定 |
|---|---|---|---|
| `cross-audit-M2-20261216T041737.md` | `AUDIT RESULT: 5/7 PASS`／`INCONSISTENT` | 报告头写 CONSISTENT | INCONSISTENT |
| `cross-audit-M2-20261216T045749.md` | `AUDIT RESULT: 0/7 PASS`／`UNDETERMINED` | 报告头写 PARTIAL | UNDETERMINED |
| `cross-audit-M2-20261216T064134.md` | `AUDIT RESULT: 7/7 PASS`／`CONSISTENT` | CONSISTENT | CONSISTENT |

## 4. 新检查的红基线

在更正前的仓库状态上单跑 `npx tsx scripts/audit-stage.mts M2`，报告 `reports/audit/M2-20261216T114955.md`：**4 DRIFT（16/20）**。

| 检查 | 结果 | 含义 |
|---|---|---|
| `git.clean` | DRIFT | 12 个未提交路径（当时正在修改，属预期） |
| `git.card-fresh` | DRIFT | 卡片 HEAD 0239c36 之后有 `AGENTS.md`、`packages/intake/tests/prototype.test.ts`、`packages/policy/src/policy.ts` 等内容变更——此前两份 ALL PASS 报告（`…T062738.md`、`…T063641.md`）都没发现 |
| `time.future` | DRIFT | 8 处时间晚于写入它的提交，见 §5 |
| `tests.count` | DRIFT | 实测 224，卡片写 190 |

## 5. 账本与报告的时间更正

本机时区 UTC+8。下列各处的"Z"时间实际是本地时间，或日期写错。依据取自 T3 服务端的线程记录（`t3 thread show`）与 git 提交历史。

| 位置 | 原记 | 更正为 | 依据 |
|---|---|---|---|
| docs/05 §2 M2-07 行 | 2026-12-16T08:39Z | 2026-12-16T00:39Z | 提交 4bf19df 于 00:50:04Z |
| docs/05 §3「补账说明」 | 2026-12-15T00:00Z | 2026-12-14T16:00Z | 引入该行的提交 85dd953 于 16:22:06Z |
| docs/05 §3「M1 验收＋骨架冻结」 | 2026-12-15T00:30Z | 2026-12-14T16:30Z | 引入该行的提交 39e74bc 于 16:44:25Z；817ecf3 于 16:30:36Z |
| `reports/M1/M1-02/execution.md` | 2026-12-14T22:35Z～22:57Z | 14:36Z～14:57Z | 线程 `mcp:c7363fbc` 14:44:00Z 创建、14:55:00Z 完成；提交 b6eae8f 于 14:58:41Z |
| `reports/M1/M1-03/execution.md` | 2026-12-14T23:05Z～23:10:56Z | 15:05Z～15:10:56Z | 线程 `mcp:b76a2384` 15:05:53Z 创建；提交 c1ca73c 于 15:11:49Z |
| `reports/M1/M1-05/execution.md` | 2026-12-14T23:39Z～23:41Z | 15:39Z～15:41Z | 线程 `mcp:9e186ab3` 15:39:28Z 创建；提交 86f0945 于 15:54:58Z |
| `reports/M2/M2-03/execution.md` | 2026-12-16T10:05Z～10:12:46Z | 02:05Z～02:12:46Z | 线程 `mcp:b7fdf68e` 02:10:15Z 创建、02:12:17Z 完成；提交 5d9b538 于 02:13:44Z |
| `reports/M2/M2-07/execution.md` | 2026-12-16T08:37Z～08:39:44Z | 00:37Z～00:39:44Z | 提交 4bf19df 于 00:50:04Z |
| `reports/M2/M2-01/execution.md`；docs/05 §2 M2-01 行 | 2026-12-14T23:37Z～23:47Z | 2026-12-15T15:35Z～15:48Z | 线程 `mcp:0035825b` 15:35:20Z 创建、15:38:43Z 完成；提交 758df1e 于 15:48:10Z。这一处是本地时间且日期错了一天，"时间不晚于提交"的检查查不出来，靠线程记录发现 |
| `reports/M2/M2-04/execution.md` §4 | 补写时间 2026-12-15T23:47Z | 2026-12-16T04:08Z | 提交 0002a60 于 04:08:34Z |

核对无误的（未改）：M1-01、M1-04、M1-06、M2-02、M2-04 头部、M2-06；docs/05 §2 的 M1 各行与 M2-00、M2-02、M2-03、M2-04、M2-05、M2-06 各行。

## 6. 其他账实更正

| 项 | 原状 | 更正 |
|---|---|---|
| docs/05 §2 M2-01 证据单元格 | "reports/M2/M2-01 误植—实为 …"——一次路径更正把说明文字也替换掉了，成了乱码 | 只留真实路径 |
| docs/05 §2 M2-05 | DONE（由 M1-03 policy 引擎覆盖） | WAITING：完成条件后半句无实现、无用例 |
| docs/05 §3 | 一行与 M0-02 安装完成行完全重复 | 删除重复行，信息无损失 |
| docs/05 §5 | DEV-007 行重复；6 行 7 列的执行日志落在决定表里；6 列表头被挤到表中间，DEV-001～003 掉在后面 | §5 拆为 5.1 ADR 与 5.2 DEV 两张表；6 行日志归位 §3；去重 |
| docs/05 §5 | 日志提到 ADR-DEV-02，表里无此行 | 补索引行（内容在 `reports/M1/M1-01/execution.md` §5） |
| docs/05 §4 | M0-03 与 M2-05 两处写"05 §4 已记录"角色级授权拒绝，实际没有这一条 | 补 B-03；docs/02 ADR-08 指定由 M2-05 核验角色 |
| docs/05 §1 交接卡 | HEAD 落后 5 个提交；授权行写"M2 未授权"；Server PID 是两代之前的；最近证据指向 `audit/M1-*`；一行单元格残缺 | 重写 |
| `reports/M2/summary.md` | 实为 M2-08 的任务记录，标题却是阶段总结位置，无真正的阶段总结 | 另立阶段总结；原文件归位为 `M2-08/execution.md` |
| `reports/M2/M2-08/execution.md` | 结论曾标 DONE；"真实接入证据"一列填的是模块级测试方法；交付物一律打 ✓；引用的 M1 summary §1 并不含六源清单；"fixtures/valid＋invalid（contracts＋intake＋docparse）"不属实 | 结论 BLOCKED；逐行 NOT_RUN；按 docs/06 §7 逐项 PASS／NOT_RUN；改指真实出处；如实区分合成夹具与六源脱敏样例 |
| `reports/M2/M2-04/execution.md` | "188 passed（M2 全部完成后）" | 190 passed（授权交叉审计实测） |
| `reports/M2/M2-05/execution.md` | 覆盖映射表称已覆盖 | 逐条标覆盖程度 |

## 7. M2-03 归并缺陷（对照 AC 原文时发现）

详见 `reports/M2/M2-03/execution.md` §5。要点：`mergeSignals` 只按 `linkRef` 分组，另一项目指向同一链接的信号被并入本项目提案（违反 AC-36）；所有无链接信号被并成一组。根因是统筹方的 SPEC 没写项目维度。处置：验收测试先红（5 红 2 绿）→ KimiCode 修复（thread `mcp:ba755f24-210d-4c2a-afb1-1ea00f3c2d27`）→ 统筹方审查 diff 并独立复跑 → 集成。

探针输出（未入库的一次性脚本）：

```
P1 cross-project same link: proposals=1 projectIds=[mobile_web] sourceRefsPerProposal=[2]
P1b same project different links: proposals=2
P2 redeliver x100: {"ACCEPTED":1,"DUPLICATE":99} history=0
P3 two unrelated link-less docs (same project): proposals=1 linkRefs=[""] clausesPerProposal=[2]
P4 two clauses of one link-less doc: proposals=1 clauses=[REQ-217-A+REQ-217-B]
P5 two projects x three sources, same link: proposals=1 -> alpha:6
six-source #217 (AC-67): signals=6 permutations=720 distinctRawOutputs=1
four-source subset (AC-33): signals=4 permutations=24 distinctRawOutputs=1
multi-instance batch: signals=7 permutations=5040 distinctRawOutputs=1
```

## 8. 试验 T3 Server 停止与恢复

- 现象：2026-12-16T12:07Z 前后发现 3773 无监听、无 `t3.exe` 进程。11:49:55Z 的机械核对里 `t3.server` 还是 PASS。
- 线索：`server.trace.ndjson` 最后一条为 12:02:33Z 的常规 VCS 状态轮询，其后无任何停机、致命错误记录；`statev2.sqlite` 最后写入 12:06:40Z。进程是被外部终止的。
- **原因未查明。** 该时间窗内统筹方没有执行过任何针对它的操作。
- 恢复：12:10:02Z 经 `Invoke-CimMethod Win32_Process Create` 启动 `%TEMP%\opencode\t3-serve6.cmd`（与工具进程树脱钩），12:10:04Z 监听恢复，pid 23440。`t3 workflow list` 返回 21 条历史 Run，全部终态。
- 停止方法：`taskkill /PID 23440 /F`（pid 以 `netstat -ano | findstr :3773` 为准）。

## 9. 本次运行过的检查

| 检查 | 结果 |
|---|---|
| `npx vitest run`（全量） | 236 passed／3 skipped，exit 0 |
| `npx tsc -p packages/<pkg>/tsconfig.json --noEmit`（9 个）＋`npm run typecheck:scripts` | 全部 exit 0、0 错 |
| `npx vitest run scripts/tests` | 34 passed |
| 沙箱 m203 `npx vitest run`／`npx tsc --noEmit`（Kimi 修复后，统筹方独立复跑） | 20 passed／exit 0 |
| 主仓 `packages/intake` | 49 passed |
| `npx tsx scripts/audit-stage.mts M2`（更正前） | 4 DRIFT，见 §4 |

阶段收口验证（stage-close）的结果在它运行之后追加到 docs/05 §3。
