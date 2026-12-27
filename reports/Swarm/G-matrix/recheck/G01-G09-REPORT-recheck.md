# G01–G09 共用验收矩阵核对报告

- 整体状态：**复核重算 9/9 全 PASS（原本地试用验收签署保持有效，本报告为追加复算、不覆盖原签署绑定文件）**
- 汇总：PASS 9 项｜FAIL 0 项｜NOT_RUN 0 项
- 生成时间（UTC）：2026-12-27T17:46:17.745Z

## 一、矩阵总览

| 项 | 名称 | 判定 | 签署条件（提案原文） | 核对要点 |
|---|---|---|---|---|
| G01 | 干净环境 | **PASS** | CI 4/4，独立断言 23/23。无必需用例缺失。实时依赖单列证据 | ✅CI 4/4；✅独立评审断言 23/23；✅当前提交全量测试零失败、无必需用例缺失；✅实时依赖 |
| G02 | 真实采集 | **PASS** | 3/3 连接有真实记录。相同投递重发 100 次只产生 1 次业务效果，跨项目误并和回声开单 0 次 | ✅机器人；✅目录真实新事件＋一次变化；✅仓库；✅H2 操作可逆恢复：原 Issue 标题恢复＋仓库重新归档读回 isArchived=true；✅相同投递重发 100 次只产生 1 次业务效果；✅乱序不回退、跨项目不合并、回声开单 0 次 |
| G03 | 归并与规格 | **PASS** | 离线 24、720 种排列各自一致，六源正例得到 1 个提案、6 类引用、2 条业务 AC。缺源样例不能冒充六源。真实单来源仍可独立成案 | ✅旧四源 24 种排列离线输出逐一相同；✅六源 720 种排列离线输出逐一相同；✅六源正例 1 个提案、6 类引用、2 条业务 AC 素材；✅撤掉六源中任一类；✅真实单来源仍可独立成案；✅merge 三组测试套件全绿 |
| G04 | 合同与变更 | **PASS** | 旧两例正式校验 2/2。三次交付强制 AC 非空，100% 可查来源、任务、判定和证据。受影响旧许可生效 0 次 | ✅旧两例冻结件迁移后正式 schema 与哈希校验 2/2；✅已签 B 原始 acceptance.json 逐条 protectedDigest/suite/结果 严格证据链通过；✅A1/A2 原规格 protectedDigest 不符如实披露；✅受影响旧许可生效 0 次 |
| G05 | 测试可信度 | **PASS** | 七类均不能最终接受。每次交付至少检出 2 个指定退化，合计至少 6 个。人工项待签时只可显示技术候选 | ✅七类缺证/退化防线；✅每次交付至少检出 2 个指定退化、合计至少 6 个；✅人工项待签时只可显示技术候选；✅S02 语义判定与 strict candidate / 交付门测试套件全绿 |
| G06 | 写权与并行 | **PASS** | 未授权写入 0 次，单任务有效写者 ≤1。B 至少 2 个独立任务真实修改时段交叠，最终集成者 1 个。双向交接均有证据 | ✅旧包/错目标/双消费/旧 epoch 拒绝；✅旧写者写权失效且 toolgate 拦截、单任务有效写者 ≤1；✅B 至少 2 个独立任务真实修改时段交叠且最终集成者 1 个；✅跨 Harness 双向交接 |
| G07 | 常驻与恢复 | **PASS** | 每种场景均无丢失已确认事件和重复派工。导出 3 个中断点可对账，原始回执保留。缺件和漂移均阻断 | ✅关闭页面；✅T3 停机；✅重复启动拒绝 INSTANCE_ALREADY_RUNNING、进程中断重启后补投零重复派工；✅导出/效果 3 个中断点对账；✅缺件和漂移均阻断 |
| G08 | 控制与权限 | **PASS** | 误批准 0 次，合法决定生效 1 次。停止状态有实测读回，未知状态无新写入。导出模式远端业务写入、合并、部署均为 0 | ✅Chat 说同意误批准 0 次、正式决定生效 1 次；✅旧审批卡/过期、无权用户、并发回答只首个生效拒绝；✅暂停不谎报已停止、超预算转 H2′/拒绝；✅停止状态有实测读回；✅未知状态；✅导出 EXPORT_ONLY 模式远端业务写入/合并/部署均为 0 |
| G09 | 真实交付 | **PASS** | 3/3 交付可运行并有 H3 接受记录，正常路径门外人工动作 0 次，未决操作 0 项。夹具和演练不能冒充真实运行 | ✅A1、A2、B 三场景均有用户 H3 接受记录；✅A1、A2、B 各由独立验收人/Harness 复验通过；✅未决操作 0 项；✅业务实现代码全部由开发 Agent 写 |

## 二、逐项证据与可核实位置

### G01 干净环境 — PASS

- ✅ PASS **CI 4/4（Ubuntu/macOS/Windows vitest＋typecheck 共 4 作业全 success）** — gh run view 实时核对
- ✅ PASS **独立评审断言 23/23** — exit=0 pass=23 fail=0
- ✅ PASS **当前提交全量测试零失败、无必需用例缺失** — vitest exit=0 passed=873 failed=0 skipped=5
- ✅ PASS **实时依赖（LIVE GitHub、LIVE T3 asefd 恢复、LIVE T3 适配器）单列实测通过且零遗留待答** — g01-live-ci-results.json

### G02 真实采集 — PASS

- ✅ PASS **机器人（T3 Chat 模拟接口）真实新事件与回声过滤/游标去重** — g02-live-results.json
- ✅ PASS **目录真实新事件＋一次变化（改写后 15→10 分钟 revision 前进）** — g02-live-results.json
- ✅ PASS **仓库（GitHub Issues）真实读取与真实远端一次变化被捕获** — H2 授权临时改 T3-Test 标题，监听器/适配器读回 [G02-PROBE]
- ✅ PASS **H2 操作可逆恢复：原 Issue 标题恢复＋仓库重新归档读回 isArchived=true** — gh repo view / issue view 恢复核验
- ✅ PASS **相同投递重发 100 次只产生 1 次业务效果（0 误隔离）** — intake.ingest 实测 100 次
- ✅ PASS **乱序不回退、跨项目不合并、回声开单 0 次** — g02-live-results.json negativeMatrix

### G03 归并与规格 — PASS

- ✅ PASS **旧四源 24 种排列离线输出逐一相同** — mergeSignals 穷举 24 排列
- ✅ PASS **六源 720 种排列离线输出逐一相同** — mergeSignals 穷举 720 排列
- ✅ PASS **六源正例 1 个提案、6 类引用、2 条业务 AC 素材** — 提案数=1 引用条数=6 来源类别=6 业务AC素材=2（PRD条款1+纪要决定1）
- ✅ PASS **撤掉六源中任一类（6 种撤法）结果只剩 5 类来源，不冒充六源** — 6 种撤源逐一 mergeSignals 核验
- ✅ PASS **真实单来源仍可独立成案（B 真实 T3 Chat 单消息信封）** — mergeSignals([真实监听器信封]) 产出 1 提案
- ✅ PASS **merge 三组测试套件全绿（含 5040 排列）** — passed=20

### G04 合同与变更 — PASS

- ✅ PASS **旧两例冻结件迁移后正式 schema 与哈希校验 2/2** — migrateLegacyFreeze + validateTaskContract + verifyContractHash
- ✅ PASS **已签 B 原始 acceptance.json 逐条 protectedDigest/suite/结果 严格证据链通过** — verifyAcEvidenceChain（拒绝错误 SHA/替换测试/缺结果/空回执）
- ✅ PASS **A1/A2 原规格 protectedDigest 不符如实披露（原签署不覆盖），dated 更正记录绑定真实保护摘要并经逐条实测结果闭环** — A1/A2 更正记录（rawSpecProtectedDigestMatches=false 证明旧值不一致已被识别而非放行）
- ✅ PASS **受影响旧许可生效 0 次（改单后旧写许可 GRANT_REVOKED）** — I03 契约测试 + A2 实测写入前拦截

### G05 测试可信度 — PASS

- ✅ PASS **七类缺证/退化防线（缺SHA/缺执行数/空必需清单/空用例/零请求/清空或篡改保护测试/缺必签人）均不能最终接受** — judgeSuite + strict determineCandidate + createMultiChannelSigner 实测
- ✅ PASS **每次交付至少检出 2 个指定退化、合计至少 6 个（当场重跑注入）** — A1×2＋A2×2＋B×2 当场变异重跑全部 exit!=0（基线对照全 exit=0）
- ✅ PASS **人工项待签时只可显示技术候选（executionHold=true、finalChoice=null）** — 签署引擎待签状态实测
- ✅ PASS **S02 语义判定与 strict candidate / 交付门测试套件全绿** — passed=56

### G06 写权与并行 — PASS

- ✅ PASS **旧包/错目标/双消费/旧 epoch 拒绝（写者权限账本与 F04 测试）** — handover/f04/m705/e02/runtime 套件 passed=73
- ✅ PASS **旧写者写权失效且 toolgate 拦截、单任务有效写者 ≤1** — A2 交接旧包写权 false＋toolgate 写拦截
- ✅ PASS **B 至少 2 个独立任务真实修改时段交叠且最终集成者 1 个** — maxConcurrent=2 overlapMs=207294 integratorCount=1
- ✅ PASS **跨 Harness 双向交接（Kimi→OpenCode 与 OpenCode→Kimi）均有真实证据** — A2 双向交接演练 evidence.json allPass=true

### G07 常驻与恢复 — PASS

- ✅ PASS **关闭页面（headless 页面进程 kill）后 Daemon 继续运行收件** — G07 业务对账重算 closePageScenario（asef-intake 工作流）
- ✅ PASS **T3 停机（隔离 T3 Server 真实 taskkill 物理停机）期间补采：零丢失已确认事件、零停机误投，事件/意图/Run/业务回执逐一匹配** — r1-g07-business-intake-drill.mts：--base-dir 全隔离 T3 物理 kill→重启→业务消费回执对账（status 列 0 读错；共享 3773 前后零变化）
- ✅ PASS **重复启动拒绝 INSTANCE_ALREADY_RUNNING、进程中断重启后补投零重复派工** — 同实例二次启动被拒且重启后 1:1 对账通过、额外观察窗口 Run 数零增长
- ✅ PASS **导出/效果 3 个中断点对账（未确认拒发、已执行未写回执重启动按 key 查证不重放、意图落库未执行重启动恰好一次）与原始回执保留** — m801 契约测试＋asef-export-v1 三真实中断点工作流测试全绿（receipt_ref 不被覆盖、写后重入无假冲突）
- ✅ PASS **缺件和漂移均阻断（交付门零例/旧 head/队列前进/制品漂移拒绝）** — m901 preDeliveryGate 14 项测试全绿（含缺件与漂移阻断）

### G08 控制与权限 — PASS

- ✅ PASS **Chat 说同意误批准 0 次、正式决定生效 1 次** — U01 控制台 Chat≠decision 测试＋正式 decide 测试
- ✅ PASS **旧审批卡/过期、无权用户、并发回答只首个生效拒绝** — U01 + 新签署引擎权限/CAS/冲突测试
- ✅ PASS **暂停不谎报已停止、超预算转 H2′/拒绝** — U01 PAUSE_PENDING_CHECKPOINT confirmed=false + I04 预算耗尽测试
- ✅ PASS **停止状态有实测读回（STOP_CONFIRMED_BY_READBACK）** — G07 重算 asefd stop 两次读回确认（STOP_CONFIRMED_BY_READBACK）
- ✅ PASS **未知状态（UNKNOWN）无盲目新写入** — gateway UNKNOWN 不盲重发 + release UNKNOWN 互斥测试全绿
- ✅ PASS **导出 EXPORT_ONLY 模式远端业务写入/合并/部署均为 0** — F03 policy+gateway 导出上限测试＋A1/A2/B 交付记录核对

### G09 真实交付 — PASS

- ✅ PASS **A1、A2、B 三场景均有用户 H3 接受记录** — 三份 acceptance-record.json 核对
- ✅ PASS **A1、A2、B 各由独立验收人/Harness 复验通过** — A1 独立 OpenCode PASS；A2 本轮补做独立 OpenCode＋干净解包 HTTP 实测；B 独立 OpenCode PASS
- ✅ PASS **未决操作 0 项（动作日志回执齐全＋无未确认 outbox＋T3 待答=[]，人类批准决定单独列示）** — 动作日志与未确认 outbox 核验（evaluateUnresolvedOperations）＋t3 实查 count=0
- ✅ PASS **业务实现代码全部由开发 Agent 写（非人工粘贴/预制冒充；协调者测试与集成职责分开记录）** — 当场解析 A1/A2 补丁 diff 文件清单与 B parallelProof.tasks.scopeOk 计算验证

## 三、边界说明

- A1/A2/B 三个业务原型是 EXPORT_ONLY 本地交付并已分别获你的 H3 签署；本矩阵通过不代表生产可用（PROD_VERIFIED=false），也不自动签署 MVP_ENGINEERING_DONE。
- 证据 JSON 目录：`D:\ASEF-T3\reports\Swarm\G-matrix`（原始命令退出码、vitest JSON、TAP 日志、GitHub 恢复回执均在 `logs/` 下）。
