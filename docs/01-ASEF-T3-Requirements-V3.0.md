# ASEF × T3 Code 多 Harness 协同框架

**V3.0　开发需求、架构约束与验收基线（建议稿）**  
2026-12-13　｜　基于 2026-12-12 V2.0 与《多 Harness 开发全流程控制图》修订  
适用于单个 GitHub 仓库、一个 T3 Environment、至少两种实际可用的 Harness 和一条受控发布路径。

> **交付目标**　把分散的反馈合成有出处、能验证的迭代需求。合同生效后，T3 驱动实现、交接、独立测试、验收、合并、部署和效果验证。人只在 H1–H4 对应的风险或取舍点介入。未知结果先对账，证据不够就明确停在未完成状态。
>
> 本文可独立使用。采纳后，V2.0 和旧图涉及的“只导出”“人工 Accepted”及原稿中的“接收前即完成交接”等口径由本文替代。本文规定要开发和验证的能力，不构成生产授权，也不表示验收已经通过。

**阅读路径**　产品负责人先看第 0、2、3、10 章。开发按第 1、4–9 章落地。测试与发布负责人用第 11–14 章编排验收。第 15 章列出已查资料和待实测事项。文中“必须／禁止”为硬约束，“默认”为项目可收紧或经版本化策略变更的初值，示例只用于测试设计。

## 0. 评审结论及修订范围

| V2.0 位置 | 会影响实施的问题 | V3.0 决定 | 验证 |
|---|---|---|---|
| 0.3、5.1、7.1 | 聊天直接到合同，无法解释四类来源如何合并、纠错和撤回 | 引入来源事件、需求提案和逐条证据，合同只引用冻结快照 | AC-33～38 |
| 2、3 | 把 T3 功能名当成可用接口，未考虑自动重试和人工 Resume | 固定源码参考点，运行时另锁版本，验证接入能力和暂停行为 | AC-17、25、39 |
| 7.5 与旧图右栏 | A 先结束，B 后校验，中途失败无人持有可恢复现场 | 先冻结 A，B 只读接收，成功后一次事务切换写权 | AC-03～07、40 |
| 6、8.1 | 人工验收未执行可能挡住 Candidate，审批按钮也可能被误作验收证据 | 按阶段定义检查，H3 区分业务判断与具体发布授权 | AC-11、12、41～43 |
| 0.4、8.3、11.1、20 | 全局禁止自动合并和部署，无法实现所需闭环 | 保留导出模式，新增 GitHub PR、预发布和受控生产三档目标 | AC-44～51 |
| 9、10 | 通知、交付和运行效果缺少分离，部署后无回流准则 | 独立观察窗口、恢复读回、Bug 回写和复发事件 | AC-52～56 |
| 15–18 | 工程签署可在导出时结束，人工成本可能遗漏失败任务 | 分别签署核心、预发布、生产能力和业务收益 | AC-29～32、57～58 |

### 0.1 三个必须分清的边界

1. **来源与授权。** 日志能证明发生过异常，会议能提供目标，Bug 能提供复现，聊天能补充场景。四者都不能直接发起写操作、改变权限或代替身份核实。
2. **推进与执行。** 单个活动任务只由一个 T3 主 Workflow Run 决定下一步。ASEF 保存合同、返回策略判断并核验证据。GitHub Actions 或现有 CD 执行有明确输入输出的作业。三者之间不得各自决定重试或发布。
3. **质量与上线。** 技术候选、业务验收、实际部署、运行效果分别记录。生产必须通过 H3 的具体发布授权，生产回滚走 H4。通过授权后的操作由系统执行。

### 0.2 四档交付目标

| 合同 `target` | 自动动作上界 | 本次目标达成所需证据 |
|---|---|---|
| `EXPORT_ONLY` | 本地导出，初装和迁移默认 | 包可复现、读回及 H3 验收记录 |
| `PR_ONLY` | 在批准的分支推送并创建或更新 PR，不合并 | 当前 PR、准确的 head、必需检查和 H3 验收 |
| `STAGING` | 受保护合并，构建并部署到预发布，自动验收与观察 | merge SHA、制品摘要、预发布读回、验收和观察通过 |
| `PRODUCTION` | 完成预发布后按 H3 授权将同一制品逐步推广 | 生产目标和流量读回、运行检查、观察结果、必要回写 |

项目配置限定可选值，每个任务显式选一个。目标是上界，不授予动作权。禁止默默降级后宣称完成。**开发交付必须覆盖到 PRODUCTION 能力**。缺真实生产授权时，在等价隔离环境演练并标为未实证，不能用导出或演练冒充生产通过。初装没有网络写权限。

## 1. 架构、流程图与所有权

```mermaid
flowchart TD
    A["IM · 会议纪要 · 日志 · Bug"] --> B["验源、脱敏、去重、关联、冲突检测"]
    B --> C{"H1 需求基线"}
    C -->|缺信息或冲突| D["澄清或暂存"]
    D --> B
    C -->|合同生效| E{"H2 计划和动作授权"}
    E -->|允许| F["T3 启动隔离 Attempt"]
    F --> G{"结果和范围核对"}
    G -->|需要交接| H["冻结 A · 校验 B · 原子转移"]
    H --> F
    G -->|计划偏离| E
    G -->|需求改变| C
    G -->|可验证| I["独立测试与证据核对"]
    I -->|明确失败且可修复| F
    I -->|本阶段通过| J["Candidate"]
    J --> K{"合同目标"}
    K -->|导出或仅 PR| L["导出或 PR 检查 · 读回 · H3 验收"]
    K -->|需要部署| M["PR 检查 · 合并授权核对 · 保护分支合并"]
    M --> N["按合并结果构建 · 预发布 · 测试 · H3 验收"]
    N -->|仅预发布| P["观察目标环境"]
    N -->|生产目标| U["预发布观察"]
    U -->|达标| O["H3 发布授权 · 同制品灰度和推广"]
    U -->|异常| R
    O --> P
    P -->|达标| Q["回写 · 资产 · 度量 · 完成"]
    L -->|达标| Q
    G -->|未知| R["冻结并只读对账"]
    P -->|异常| R
    R -->|确认无副作用且需重新执行| E
    R -->|已成功| V["按检查点补证 · 续至未完成步骤"]
    R -->|需要补偿| S["H4 授权核对 · 恢复 · 读回"]
    S --> T["重新验证或生成修复提案"]
    T --> B
    Q -.->|新反馈或复发| B
```

图示为成功路径和关键分支。任一写入、回调丢失或中断都适用第 8 章。每一门都允许拒绝、撤回或保持等待。H2′ 是运行中再次触发 H2。反馈只读旁路不在主图内。

### 1.1 权威矩阵

| 权威 | 决定什么 | 不能做什么 |
|---|---|---|
| T3 Server / 主 Workflow | 步骤、等待、唤醒、路由调用、失败后选择下一步 | 仅凭线程完成宣告交付，跳过策略 |
| ASEF Contract Registry / Policy Gate | 固化需求、计划及决定，计算风险、权限交集和失效条件 | 轮询并推进另一套业务流程 |
| ASEF Handoff / Evidence / Time Ledger | 交接事务、证据索引、恢复记录、人工与成本统计 | 复制模型内部状态，覆盖历史 |
| Harness ＋ 模型 | 在当前 Attempt 权限内产出代码、测试、解释和工件 | 自批、自验收、自恢复，直接持有发布凭据 |
| CheckRunner / 可信 CI | 在指定基线独立执行检查，签发结果 | 接受模型自报、从待测分支替换强制规则 |
| SideEffectGateway / GitHub / CD | 网关校验并登记有限动作，目标系统提供真实结果 | 通过普通 push、评论或任意回调自行触发下一环境 |
| 人工决策服务 / T3 界面 | 核验人、角色、问题与回答，保存决定 | 改写执行事实、补造 PASS、越过 L4 |
| 来源适配器 / Feedback Projector | 归档输入、投递事件、输出脱敏投影 | 在反馈定时器启动变更，直接写任务状态 |

### 1.2 运行不变量

- 允许接入任务整理信号并按唯一键申请一次主流程启动。已有活动所有者时只能投递给该 Run。一个 `task_id` 同时最多一个所有者，切换 revision 也不破例。
- 在持久库上建立活动所有者、活动变更 Attempt、交接消费及 `project + environment` 部署的唯一约束。每次授权递增 `epoch`，变更请求同时检查 Run、revision、epoch、有效期及取消标志。锁过期后先隔离旧进程并对账，禁止仅凭 TTL 接管。
- MVP 默认单项目变更串行，允许同一不可变快照上的独立只读检查。隔离的只读工作不得获得合并、发布或审批权限。发布锁从首次环境写入持续到观察或恢复确认，跨任务同样生效。【2026-12-25 H1 基线修订 DEV-024（用户原话「D-A，批准」）】增设受控隔离并行例外：仅当规格包已冻结、显式声明 isolated 且 automation 配置含 H1 批准引用（DEV-024）时，同一规格包内最多 **2 个独立可写任务**并行（写并发上限 2，默认 serial 恒为 1）。两任务各持独立任务 ID、正式合同、T3 所有者、隔离工作副本、端口/临时库/缓存与预算，**每个任务内部同时仍仅 1 个活动变更 Attempt**；写路径、共享文件与锁文件必须规范化后互斥（含父子目录、通配符、大小写、链接与共享资源检查），共享文件由指定唯一写者持有；**项目集成基线仍由一个唯一集成者任务串行修改**，仅接收封存补丁、核对摘要后按固定顺序应用到干净副本；发现越界、契约冲突或基线漂移立即停，禁止最后写入者覆盖；未批准、资源不足或隔离不可靠时强制串行并单列「并行开发未验收」。
- 事件接入、定时反馈、CI 作业只能记录事实或唤醒所有者。T3 离线时请求持久排队，恢复后按游标补读。无主或双主冲突冻结写入，保留只读查询。
- 不另建通用 DAG、长期记忆平台、多项目调度器或第二审批中心。暂不接入 Orca。一个进程内的包和事务库即可实现薄内核，接入、测试和发布优先复用现有服务。

## 2. 从四类信号到一个可执行需求

### 2.1 输入契约与接入标准

至少交付每类一个真实适配器。IM 支持指定频道或机器人事件，纪要支持受控文档版本或文件导入，日志支持批准的聚合查询或告警，Bug 首选 GitHub Issues。具体厂商用配置绑定。必须同时支持离线脱敏夹具回放。数据源只读授权与回写授权分开。

| 来源 | 必采定位与上下文 | 可提取 | 不得推断 |
|---|---|---|---|
| `IM` | 工作区、频道、线程、消息 ID、作者、编辑版本、引用范围 | 场景、期望、影响用户、反馈频次 | 表情、转述或“同意”即审批 |
| `MINUTES` | 会议 ID、文档版本、段落或时间码、决议人、定稿状态 | 已定决议、行动项、责任人、期限、非目标 | 讨论稿或语音转写自动成为最终决定 |
| `LOG` | 服务、环境、版本、查询 ID、指纹、窗口、分子分母、脱敏 trace 引用 | 可观测症状、影响面、基线、复发 | 错误数量即根因、优先级或产品目标 |
| `BUG` | 仓库稳定 ID、工单号、事件 ID、版本、状态、复现、预期与实际 | 复现步骤、严重度、回归样例、历史修复 | 创建、打标签或关闭自动代表验收通过 |

```yaml
schema_version: asef.signal/v1
signal_id: sig_im_17_2
project_id: mobile_web
source: IM
source_instance: im_primary
source_object_id: channel42/thread6/msg17
source_revision: "2"
delivery_id: evt_917
operation: UPSERT
occurred_at: "2026-12-13T08:01:00Z"
received_at: "2026-12-13T08:01:02Z"
actor_ref: principal/u19
locator: "msg17#lines=1-2"
classification: internal
access_policy_ref: acl/mobile_team_v2
redacted_content_ref: artifact://redacted/im17v2
content_hash: "sha256:<脱敏快照摘要>"
links: ["github:repo42#217"]
origin: user
```

### 2.2 接收、归并和修订算法

1. **接收。** 验证事件来源、时间窗、项目和读取权限，限制大小及速率。文件导入记录上传人和文件版本。先脱敏再供模型使用。原文留在原系统或受限存储，证据仅留摘录、定位、哈希和授权引用。未通过校验的输入隔离，不进模型。
2. **两级去重。** 投递键为 `(source_instance, delivery_id)`，业务键为 `(project_id, source_instance, source_object_id, source_revision, operation)`。同键同摘要返回原收据，同键异摘要隔离。事务落 Inbox 后才确认接收，再异步解析。乱序保留历史，按来源版本或权威重读选当前版本。无稳定版本用快照哈希加来源变更序号，无法判断顺序则挂起核实。
3. **提取。** 输出 `Claim{id, kind, text, signal_id, locator, status, extractor_version}`，区分事实、请求、决定、假设、反证。模型不得补写缺失事实。日志按项目、服务、环境、版本、错误指纹和时间桶聚合，跨窗口保留趋势，禁止逐条开单。机器回写以外部 ID、服务身份和关联键识别回声。
4. **关联。** 同项目、访问范围兼容且明确引用同一 Bug 或已登记需求时，关联到原提案。只凭相似文本、相近时间或同一服务仅产生 `RELATED` 建议。不同故障可共享一次会议来源。一事多源用 `SUPPORTS / CONTRADICTS / DUPLICATES / SUPERSEDES` 有向边，拆分时保留原边和理由。提案可拆为多个有依赖的任务，禁止循环依赖。
5. **冲突。** 经核验的定稿决议可确定产品意图，实测决定运行事实，工单提供复现。不同维度不能相互覆盖。目标、范围、版本或可验证预期矛盾时并列出处，先自动补查，仍冲突进入 H1。仅日志异常可自动建调查提案或受限 L0 诊断，禁止直接发起代码变更。
6. **排队。** 保存 `priority, impact, urgency, owner, dependencies, rationale`。先处理明确的严重回归，其次按影响与时限排序，同级按首次接收时间和 ID 排序。依赖未完成则等待。严重度只影响优先级。由 T3 受控接入流程在容量允许时启动，禁止来源适配器直接调 Harness。每个冻结提案使用唯一的 (项目、提案版本、子任务键) 创建任务，避免不同入口重复建单。
7. **冻结。** 生成 `RequirementProposal{id, revision, project, claims, conflicts, evidence_refs, objective, non_goals, acceptance_draft, priority, owner, dependencies, status}`。`DRAFT → NEEDS_INFO / CONFLICT / READY → BASELINED`，可另记 `DEFERRED / REJECTED / SUPERSEDED`。必须具备责任人、范围、非目标、可验证标准、至少一条可定位目标依据且无阻断冲突。四类入口都要可用，单条需求不必凑齐四类材料。
8. **变更。** 编辑、撤回、Bug 重开、迟到日志均追加事件。纯补充只加证据边。实质改变目标、验收、授权或基线则冻结后续写入，在途动作先对账，生成 `ChangeImpactRecord` 和候选新 revision，重走 H1/H2。关闭任务后的复发生成关联提案，保留历史验收。来源删除时撤销内容访问并留最小墓碑，关键证据不足时阻止继续引用。

### 2.3 端到端追踪

每条验收标准至少有一条到出处的路径和一个判定者。对任一生产版本必须能反向查到需求及其取舍。跨渠道摘要按接收人权限过滤，禁止把私聊或受限日志转发到公开 Issue。

```text
Signal@version → Claim@locator → Proposal@revision → TaskContract@revision / ac_id
→ Plan / Decision → Attempt / Handoff → diff / commit → check_id / result
→ Candidate → PR / merge_sha → artifact_digest → deployment_id / environment
→ AcceptanceRecord / Observation → ClosureRecord → recurrence_of
```

## 3. H1–H4 与自动推进规则

### 3.1 风险按动作评估

| 级别 | 典型动作 | 默认推进方式 |
|---|---|---|
| L0 | 只读检索、总结、仓库分析、已批准工件读取 | 自动执行，仅通过已授权渠道通知 |
| L1 | 隔离目录内可逆修改、本地测试、生成草案和 patch | 合同有效且预算内自动推进 |
| L2 | 建 PR、修改共享工单、发送内部消息、写入共享非生产资源 | 动作前审批。可由人类预先批准一类窄范围动作 |
| L3 | 生产变更、数据迁移、IAM／权限、资金、对外发布、不可逆删除 | 强制人类审批，必要时双人复核和执行后确认 |
| L4 | 窃取密钥、绕过审计、关闭安全控制、未授权访问、隐蔽外联 | 永远拒绝 |

风险取各维度最高值，不取平均。维度至少包括可逆性、爆炸半径、数据敏感度、外部可见性、权限变化、财务影响和可恢复性。

任务保留风险上界，计划列出每个动作的实际等级。实现代码可为 L1，同一任务的建 PR 与预发布为 L2，生产发布为 L3。受保护合并至少 L2。会直接触发生产、涉及不可逆迁移或权限变更的合并按 L3，并禁止使用隐式上线链路。

### 3.2 门禁矩阵

| 门 | 触发人工的情况 | 可自动处理的情况 | 输出与退回 |
|---|---|---|---|
| H1 需求基线 | 目标或验收冲突、关键证据缺失且需取舍、高价值或高风险目标、实质修订 | 低风险、来源明确、模板完整、无冲突且在已委托业务范围内 | 产品责任人确认冻结内容或退回提案，未基线化不得创建变更 Attempt |
| H2 计划与权限 | L2 无有效窄授权、L3、新工具或新外联、范围扩大、重要架构抉择 | L0/L1 范围内，或逐项命中有效 L2 授权 | 技术负责人批准计划、能力集合、预算、检查、环境和动作，拒绝则缩小范围或停止 |
| H2′ 偏离处理 | 需求外变更、预算用尽、策略变化、额外权限、执行中无法解开的平台暂停 | 已批路线内重选、明确失败的有界修复 | 补充决定并重算计划，目标改变先回 H1，不增设 H5 |
| H3 验收与放行 | 主观验收、合同指定人工、必要代码审查、生产放行 | 客观标准全部通过且合同允许规则验收，L2 交付已授权 | 业务责任人签验收，发布责任人另签具体生产动作，退回修复或修订 |
| H4 恢复与补偿 | 影响共享状态且未预授权、生产、不可逆处理、超时仍不明、有人后续修改 | 保存 WIP 后的隔离恢复，或精确预批且未漂移的可逆 L2 补偿 | 运维责任人选择恢复点及动作，读回后复验，仍不明保持冻结 |

未明确委托的业务范围默认走 H1。技术计划中任何未声明的 L2 动作须回 H2，L3 需逐项批准。H1/H2 的拒绝不产生执行权，H3 拒绝则停止对应交付或推广，H4 拒绝则保持冻结。

同一门可能零次、一次或多次触发。L3 必须由有权人逐项决定。H2 只批准准备范围，不能替代 H3 对实际版本的发布决定。生产回滚须有 H4 的具体人工决定，允许在 H3 时一并展示并**单独签署**绑定本次部署、旧制品、触发条件和时限的 H4 方案。范围不符、版本漂移或未知状态都不能套用。项目要求双人时核验两个不同身份。

### 3.3 决策协议和判断顺序

- `DecisionRequest` 至少记录 `id, gate, purpose, project, task_or_proposal, revision, subject_hash, policy_version, verified_facts, disputed_claims, options, impact, safe_default, required_role, expires_at, evidence_refs`。向人只问阻断推进的最少问题。默认等待，不默认批准。
- `DecisionRecord` 保存请求摘要、选择、理由、主体、角色、审定时间、可执行动作、目标、次数和有效期。H1 绑定提案与拟冻结合同哈希，H2 绑定合同与计划，H3 分 `REVIEW / ACCEPT / RELEASE`，H4 绑定事故或预案、当前和目标版本。规则判定记 `actor_kind=POLICY` 和规则版本，禁止冒充人工。
- L2 预授权明列仓库、分支模式、环境、允许动作、风险上限、预算、到期、签署者与撤销途径。每次动作生成绑定当前 revision 的引用记录。新 revision 不复制旧批准，须重新评估委托适用性。L3 不接受通配委托。
- T3 Question、GitHub Review、Environment Reviewer 或 IM 身份核验卡片可作为同一门的交互界面，记录原生 ID 并读回身份和目标。普通聊天回复不能直接授权。平台强制审批必须实际满足，能复用一次真实决定时按同一 `decision_id` 归档。无法证明角色或对象则保持等待。
- 同一问题使用带版本条件的单次提交。过期、撤销、哈希变化、旧回答、重复回调和角色不符不得二次生效。已执行动作保留事实，撤销仅阻止尚未执行的动作。超时通知责任人，禁止按默认通过处理。

```text
对每个动作重新计算
  L4 或硬约束冲突                           → DENY
  所有者不明、取消中或可能存在未决副作用     → 冻结写入，执行只读对账
  合同、计划、基线、策略或授权对象已变化     → REQUIRE_REPLAN
  前序强制证据缺失                         → 等待检查或明确阻断
  预算耗尽、需要人且无有效决定              → REQUIRE_HUMAN，指定 H1/H2/H3/H4
  全部满足                                 → ALLOW，仅本次动作
```

`Policy Gate` 只返回 `ALLOW / DENY / REQUIRE_REPLAN / REQUIRE_HUMAN` 和原因、风险、策略版本、所需门及范围。冻结或证据未齐时对受阻写动作返回 `DENY` 并注明可恢复条件。只读对账有单独的受限权限。

## 4. 合同、状态和数据约束

### 4.1 TaskContract 示例

以下为项目示例，含尖括号的字段须由部署方或计算过程填充。所有新契约交付 JSON Schema 和正反例。时间用 UTC RFC 3339，金额用最小货币单位整数，哈希用 SHA-256。以规范化 JSON（RFC 8785）计算对象摘要，排除自身摘要、签名和展示缓存，引用外部规则必须绑定版本及摘要。

```yaml
schema_version: asef.task/v2
project_id: mobile_web
task_id: t217
revision: 3
proposal_ref: prop217@2
owner_ref: role/product_mobile
source_refs: [sig_im_17_2, sig_min_09_3, sig_log_20, sig_bug_217]
objective: 修复移动端登录页提交无响应
non_goals: [重构鉴权服务, 改变公开接口]
repository: {id: repo42, base_ref: main, base_sha: "<完整 SHA>"}
acceptance_criteria:
  - id: login_mobile
    given: 375px 宽的页面和有效测试账号
    when: 点击登录一次
    then: 发出一次请求并在 3 秒内进入成功页
    claim_refs: [c_im17, c_min09, c_bug217]
    checks: [e2e_mobile]
    stage: STAGING
    judge: RULE
  - id: login_regression
    given: 桌面端和已过期的测试账号
    when: 点击登录
    then: 留在登录页并提示认证失败
    claim_refs: [c_min09]
    checks: [e2e_desktop_invalid]
    stage: STAGING
    judge: RULE
scope:
  read_paths: ["src/**", "tests/**"]
  write_paths: ["src/login/**", "tests/login/**"]
  network: none
  tools: [read, edit, approved_local_command]
  data_class: internal
  harness_external_actions: []
routing: {allowed_harnesses: [claude-code, codex], capabilities_by_step: true}
risk: {ceiling: L2, policy_ref: policy@4}
budget: {attempts: 3, handoffs: 2, fixes: 2, active_minutes: 90, cost_usd_cents: 2000}
required_checks_ref: login_suite@5
acceptance_mode: RULE
delivery:
  target: STAGING
  gateway_actions: [push_branch, upsert_pr, merge_pr, build, deploy_staging, update_issue]
  environment_ref: staging_mobile
  observation_ref: synthetic_login@2
  recovery_ref: restore_previous@1
  required_writebacks: [issue_217_comment]
contract_hash: "sha256:<计算值>"
```

- `task_id + revision` 不可变。验收标准至少一条，每条有 ID、给定条件、动作、可观察预期、出处、适用阶段、判定者及对应检查或人工量表。目标路径必须经过这些阶段。缺失判定方法、空检查集或环境未登记直接拒绝。
- `PlanSnapshot` 固化 `contract_hash, base_sha, steps[], route_candidates, check_suite_hash, action_scopes, risk_by_action, budget, policy_hash, workflow_hash, plan_hash`。每步指定能力、前置、产物、检查、可替换路由与停止条件。计划修改另存新版本。预算增加必须显式批准。
- `AttemptRecord` 必含任务版本、父 Attempt、Run、Thread、Harness/模型版本、目的、环境及权限快照、基线、工作区、epoch、开始结束时间、结果引用和消耗。`Thread` 是会话标识，一次会话结束不能代替任务完成。
- `EvidenceEvent` 保存 `event_id, stream_id, sequence, type, schema_version, actor, occurred_at, received_at, correlation_id, causation_id, payload_ref, artifact_hashes, previous_hash, event_hash`。任务建立前按来源或提案分流，建立后关联 Run、任务版本、Attempt 或发布操作。流内序号唯一，修正追加新事件。
- `ChangeImpactRecord` 记录来源、旧新版本、受影响的需求/设计/代码/测试/交付/恢复资产、重跑检查、失效决定与重新授权要求。资产以 `predecessor_asset_id` 连接后继，`WITHDRAWN` 资产仅供追溯，禁止新执行引用。复用先验证基线、摘要和适用性。

### 4.2 分离流程位置、验收事实和部署事实

任务投影至少返回 `run_id, task_revision, source_revision, phase, wait_reason, active_attempt, candidate_id, delivery, acceptance, deployment_by_env, observation, next_action, projected_at, stale`。投影由事件和 T3 位置重建，禁止通用状态修改接口。

| 位置 | 进入条件 | 正常出口与异常出口 |
|---|---|---|
| `PLANNING` | 合同生效、已认领 Run | 有效计划进入编码，缺权等待 H2 |
| `RUNNING / HANDOFF` | 写权唯一、预算已预留 | 有结果进入验证，交接成功回到执行 |
| `VERIFYING` | 快照封存 | 本阶段通过生成 `CANDIDATE`，失败按预算修复 |
| `DELIVERING` | 技术候选有效、路径已授权 | 导出或 PR 读回，部署路径继续合并构建 |
| `DEPLOYING / ACCEPTING` | 所需对象已就绪 | 按目标验收，记录各环境版本和结果 |
| `OBSERVING` | 目标环境实际运行预期版本 | 达标进入收尾，异常停止推广并评估 H4 |
| `CLOSING` | 该目标的交付与验收证据齐备 | 必需回写读回后进入 `DONE` |
| `WAITING / BLOCKED / UNKNOWN` | 缺决定、无能力、未决效果等 | 记录原步骤与再入条件，禁止直接跳到完成 |
| `RECOVERING` | 已确定恢复方案 | 恢复读回、复验，返回合法阶段或结束为 `ROLLED_BACK` |
| `CANCELLED / FAILED / ROLLED_BACK / DONE` | 已对账的终态 | 新变化另建关联运行，旧记录封存 |

`CANDIDATE` 为验证后的里程碑。`DELIVERED` 是目标交付的读回事实，`ACCEPTED` 是业务判定，`DEPLOYED` 是某环境实际版本确认，`OBSERVED_PASS` 是指定观察窗口通过。生产路径可在预发布先取得业务验收，随后上线失败仍保留原验收记录。`DONE` 须同时满足第 0.2 节目标、当前对象验收、必需回写、无未决动作和完整证据。恢复成功不得计作原目标成功。

### 4.3 Attempt 与决策记录的持久化

Attempt 的正常状态为 `PREPARING → ACTIVE → SUCCEEDED / FAILED / CANCELLED`，交接分支为 `ACTIVE → FROZEN → HANDED_OFF`。结果不明时记录 `UNKNOWN` 和最后确认点，对账结论由 RecoveryRecord 追加。分清“接收方已准备”和“允许变更”。检查器和只读接收方无写令牌。

主数据表至少为合同版本、主 Run 绑定、Attempt、交接消费、决策请求与回答、检查结果、外部操作、部署、观察、资产、人工时间和证据流。将业务状态变化、证据追加和待发送消息写入同一本地事务。适配器以稳定键传递到外部系统，重启后按原键核验。跨系统决定仅在本地记录和所需原生确认都有效时可执行。

## 5. T3 适配与跨 Harness 调度

### 5.1 必须验证的上游边界

上游参考快照将 Workflows 列为 **Labs**。开发先冻结实测版本，不直接跟踪 main。受控目录 `T3CODE_WORKFLOWS` 与项目分离，版本升级使用新定义版本，活动 Run 所需旧定义和依赖保留。每个步骤做结构化返回校验，保存流程哈希、版本、输入摘要和步骤稳定 ID。

| 上游公开行为 | 适配约束 |
|---|---|
| `t3 workflow start … --key` 可去重，支持 show、questions、signal、withdraw、resume、cancel | 主启动键按项目、任务、运行代次生成，重投或定义升级不换键。`signal` 只唤醒指定等待，原生回答须重新校验 |
| 失败的代码步骤会自动重试，失败或超时的 agent 步骤通常暂停，离线启动失败有例外 | 业务失败用类型化结果返回。代码重入先查操作账。对平台暂停走 H2′，疑似已执行走 H4 对账，禁止定时器盲点 Resume |
| 只有启动 Run 的 Server 在线时才推进 | 需要持续在线的受控 Server、断线标记、恢复补读和积压告警。定时任务可能错过，不能用作唯一输入来源 |
| 原生 Issue/PR 触发面向定义加载后新开的条目 | 历史工单、编辑及重开由接入器按游标补齐，双入口共享业务去重 |
| Portable handoff 仅迁移部分历史，可能仍有后台工作 | 单独封存附件、工件和未决状态，关闭后台写通道后再交接 |
| Provider 权限与交互行为不同 | 逐个实测，显式限制默认模式。原生提示若无法归入四门或无法受控执行，该路由不能宣称支持无人值守 |

`startWorkflow / getWorkflowRun / listWorkflowEvents / signalDecision / startAttempt / stopAttempt / readThread / cancelWorkflow` 是 **ASEF 内部接口**。逐项映射到锁定版已验证的 CLI、SDK 或本机受控调用。无可靠事件流时用快照差异加游标去重，标记缺口。不能证明停止、隔离或身份时禁用对应变更能力。不得直接改写 T3 内部数据库。

可优先试验原生 `agent` 步骤。若平台暂停妨碍业务失败的有界自动处理，可由主 Workflow 通过受控代码步骤提交一次幂等执行请求，再读取关联 Thread 的结果。该适配器只执行一次及查询，重新派单只由主 Workflow 决定。两条路径都无法满足时，将相应自动化能力标为 `BLOCKED`。

### 5.2 路由、预算和执行

```text
先排除未授权的 Provider／Harness
→ 再排除能力不满足者
→ 再排除环境和数据边界不满足者
→ 再比较历史已验收表现、人工介入、成本和时延
→ 按稳定排序规则选择候选
→ 无候选时请求人类，不自动降低安全约束
```

历史指标必须按任务类型和风险分组，不能用一个总成功率路由所有任务。

Route Catalog 按 Harness、模型、版本登记能力、可用性、允许数据域、可观察性、已证实权限、单价和配额。先硬过滤，再按同类历史验收率、人工分钟、预估成本、时延及稳定 ID 排序。无历史时采用已配置顺序。保存候选、淘汰原因和实际选择。

- 所有执行先预留预算，实际消耗结算。默认每任务总共 3 次 Attempt（含初次、重试、接收方和子 Attempt）、最多 2 次交接、2 次明确检查失败修复、同 Harness 同错最多重试 1 次。达到某项次数上限后不得再发起该类操作，已经获准的最后一次执行可完成并验证。切换模型、Run 或 revision 不重置总账。
- 计时区分运行、外部等待和人工等待。累计主动执行、费用、墙钟截止时间、最大等待和检查重试分别配置。缺成本上界时不得启动收费路径。预算耗尽走 H2′，不影响必要的只读对账与独立授权的应急恢复。
- 优先一个 Harness。能力不足、独立复核、上下文不足、数据边界或有记录的成本原因才交接。**子 Agent 最大深度 1，最多并行两个只读子任务，权限不超过父级，不能可靠记录时禁用（子 Agent 只读规则不变）**；DEV-024 允许的并行写仅限于由 T3 主流程分别授权的**两个独立任务 Attempt**（各有独立所有者与隔离副本，绝非同一 Attempt 下两个子 Agent 自行写入）。普通 CheckRunner 作业单独计费计时，无须虚构 Harness Attempt。
- 创建 Attempt 前规范化路径、核验 base SHA、保存权限快照、生成隔离工作区和启动前检查点。执行中采集差异、进程、费用和事件。完成后封存 HEAD、WIP、测试及实际修改范围。取消、超时、权限变化和意外副作用均按第 8 章处理。

### 5.3 交接协议

`HandoffBundle` 至少包含 `handoff_id, task_id, revision, contract_hash, plan_hash, from_attempt, reason, objective, constraints, decisions, completed, remaining, open_questions, known_unknowns, risks, base_sha, head_sha, patch_ref, artifacts[], check_results[], required_capabilities, permission_ceiling, budget_remaining, expires_at, bundle_hash`。空数组须显式提供。不得携带 Cookie、会话凭据、未脱敏原文或隐藏执行指令。

| 次序 | 状态与动作 | 验证点 |
|---|---|---|
| 1 | A 从 `ACTIVE` 到 `FROZEN` | 拒绝新动作，隔离写入并停止后台进程，读回在途操作。无法证明静止则 UNKNOWN |
| 2 | 生成 checkpoint、WIP 和 `READY` 包 | 核对合同、工件摘要、风险、权限、预算。包本身不可变 |
| 3 | T3 创建 B 为 `PREPARING`，只读加载快照 | B 复述目标、禁区、事实和未知，核验 HEAD、工件、能力，给出下一步 |
| 4 | 持久事务核对 A 冻结、包未消费、版本和 epoch 有效、B 接收成功 | 同时记 `A=HANDED_OFF`、`B=ACTIVE`、`bundle=CONSUMED` 和新 epoch。只有提交后才能签发 B 的能力 |
| 5 | T3 让 B 执行剩余步骤 | 接收成功不产生 Candidate。B 完成后仍经过独立验证 |

`HandoffReception` 枚举为 `ACCEPTED / REJECTED_INSUFFICIENT_CONTEXT / REJECTED_ARTIFACT_MISMATCH / REJECTED_PERMISSION_MISMATCH / REQUIRES_HUMAN`。接收结论关联 B 和包摘要，不能被误作业务验收。

B 拒绝时保持 A 冻结，撤销 B 的临时能力。可补包、换候选或在确认无副作用后用新 Attempt 从原检查点继续。已消费的包不能再次转移。提交后启动结果未知时按新 epoch 对账。跨进程动作不假定与数据库原子提交。默认从 checkpoint 创建新 worktree，复用旧目录必须先证明无残留写进程和未登记变更。

## 6. 测试、独立验证与自动验收

### 6.1 分阶段检查表

| 阶段 | 必需证据 | 失败处理 |
|---|---|---|
| `BASELINE` | 锁定需求、复现输入、现有测试基线。Bug 默认先看到对应失败 | 无法复现则补查或 H1 明确替代判据，不能伪造红灯 |
| `CANDIDATE` | 隔离构建、范围核查、静态与单元测试、相关集成/E2E、回归用例、新增依赖与交付内容检查 | 明确失败回新 Attempt，未知先对账 |
| `PR` | 当前 head 和适用的合并测试提交或队列 SHA 上的必需检查、独立审查、分支规则 | 旧结果作废，缺检查或平台拒绝则不合并 |
| `BUILD` | 实际 merge SHA 的可信构建、检查、来源证明、不可变制品摘要 | 构建不一致则停止，禁止沿用 PR 二进制 |
| `STAGING` | 实际运行摘要、配置版本、冒烟、集成、端到端、每条业务 AC 和必要人工量表 | 不通过不推广，按影响修复或 H4 |
| `PRODUCTION` | H3 发布授权、环境保护、实际版本及流量、烟测、分批指标 | 停止扩量，进入第 7.3 节 |
| `OBSERVATION` | 完整窗口、最小样本、可用指标、目标 Bug 是否复发 | 无数据或样本不足绝不判 PASS |

计划中为每项检查冻结 `stage, check_id, ac_ids, required, executor_identity, suite_digest, input_digest, expected, timeout, freshness`。目标不同可裁剪后续阶段，必须在 H2 前给出完整清单和不适用原因。对代码变更不得留空技术检查。研究、文案可使用引用核验、独立复核或业务量表。执行中不得移除失败项。

### 6.2 验证判定

`VerificationResult` 记录任务版本、计划、阶段、检查 ID、执行者、基线与被测 SHA 或制品摘要、环境与配置、用例数、开始结束时间、命令或方法引用、日志哈希、结果与原因。来源优先使用受控 CheckRunner、可信 CI 和外部读回。另一个模型的意见只作为复核材料，不能替代机器结果或业务签字。

```text
stage_pass(stage, subject) =
    required_set 已按合同冻结且满足最低覆盖
    AND 每个必需项都有可信、未过期、对象匹配的 PASS
    AND 无未处理的阻断失败、事实冲突、范围偏离或未知副作用

candidate = stage_pass(CANDIDATE, head_sha) AND 工件齐备且摘要有效
accepted  = 当前验收对象的全部业务 AC 满足 AND 必要 H3 人工决定有效
promote   = accepted AND 预发布证据有效 AND 制品一致 AND H3 发布授权有效
            AND 平台保护通过 AND 当前策略仍允许
```

- 结果限定 `PASS / FAIL / UNKNOWN / NOT_RUN`。跳过、取消、缺项、仅有绿色汇总或要求有测试却执行零例，均不得代替 PASS。检测到不稳定用例须保留所有结果，不能反复重跑取最好一次。
- Candidate 只检查到本阶段。后续人工验收没有执行不阻止展示候选，但会阻止签署 Accepted。每次修改代码、规则、配置或测试对象必须计算失效范围并补跑。独立检查运行在干净快照，强制测试定义由受保护来源提供，待测分支不能自行删减。
- `AcceptanceRecord` 绑定 `task_revision, contract_hash, subject_digest, environment, criteria_results[], evidence_refs, mode, actor, decision_refs, outcome, decided_at`。模式为 `RULE / HUMAN / MIXED`。前者由策略服务签发，混合要求机器和指定人工均通过。人工判断不能覆盖失败的强制测试。
- 导出按包摘要验收，PR_ONLY 按当前 PR head 验收，部署路径按预发布制品和受控环境配置验收。生产允许的环境差异须在计划列出并验证。业务退回若只改实现则新 Attempt，若标准变化则新 revision。已合并后修复通过新 PR 进入，禁止改写历史。

## 7. GitHub 交付、自动部署与观察

### 7.1 仓库接入和合并条件

1. 管理员登记仓库稳定 ID、受控镜像、默认分支、允许的临时分支、GitHub App 安装范围、CI 规则、预登记环境、目标服务和读回接口。读取策略与实际仓库保护，记录快照。拒绝环境名拼错、缺少保护或合并即无条件生产发布的路径。
2. Repository Service 使用独立读权限获取确切基线，禁用未批准 hooks 和初始化脚本。业务 Harness 只能改隔离副本。网关以短期、受限身份把已封存 head 推至 `asef/<task>/<revision>`，附预期旧引用条件。已存在同名分支先比对来源，不覆盖人工变更。
3. 按仓库、任务、版本、head 分支和 base 复用唯一活动 PR。正文包含目标、非目标、AC 对照、测试、已知风险、恢复方案和脱敏证据链接。对需要部署后才能关闭的 Issue 避免使用合并自动关闭关键词。PR_ONLY 到此按第 6 章验收并读回，严禁调用合并。
4. 拉取 GitHub 实际审核、必需检查的发布者、名称、SHA、结论和底层报告。仓库可能把 `skipped / neutral` 视为满足保护，ASEF 只接受实际执行且通过的必需项。使用 Merge Queue 时支持 `merge_group` 事件，并核验队列生成的 SHA。不得简单复用旧 head 的绿灯。
5. 若任何人改动 head、base 或规则，冻结旧放行并重算影响。head 改变重新验证候选，基线漂移须更新基线记录、重新计划和必要时修订合同。网关仅对已检查的 head 发起条件合并或入队。强制评审、CODEOWNERS、分支保护和环境规则不可绕过，人工评审归入 H3 REVIEW。实际合并后读回 PR 状态、目标分支及 merge SHA。
6. 业务分支不得自行修改可信流程、检查清单和审批策略。CI 构建与发布身份分开。外部贡献代码仅进入无发布权限的隔离检查。平台任务触发方式须实测，不能假定 `GITHUB_TOKEN` 产生的事件一定启动下一个 Workflow。没有 CI 事件按游标查询，不能据此推断 PASS。

如果仓库要求合并前预览，H2 明确授权临时环境并在 PR 阶段执行独立预览，验证后回收。预览结果不能替代对实际合并制品的验证。合并后不满足业务验收时停止推广，根据影响选择修复 PR 或 H4 追加式 revert。

### 7.2 制品和环境发布协议

```yaml
schema_version: asef.release/v1
release_id: rel217_3
task_ref: t217@3
candidate_id: cand217_3
repository_id: repo42
pull_request: 319
head_sha: "<PR head SHA>"
merge_sha: "<实际合并 SHA>"
build_run_ref: "ci/build/601"
artifact_digest: "sha256:<制品内容摘要>"
provenance_ref: artifact://build/601/provenance
suite_hash: "sha256:<受保护检查集>"
environment: staging_mobile
expected_previous_digest: "sha256:<目标环境当前版本>"
config_hash: "sha256:<配置快照>"
rollout_plan_ref: staging_full@1
authorization_refs: [dec_h2_217]
recovery_plan_ref: restore_previous@1
observation_ref: synthetic_login@2
```

- 按 merge SHA 在可信流水线构建一次，固化来源证明、依赖锁、制品摘要和测试报告。预发布和生产引用同一不可变摘要。禁止按可移动标签选择生产制品。重构建造成摘要变化时重新预发布和签署。
- 先核对当前环境版本、配置、环境锁、保护规则和发布窗口，再发送带操作 ID 的部署请求。CD 只执行指定环境和批次，检查审批有效期与动作令牌，返回 job/deployment ID。读回实际运行实例、配置、版本分布和流量，只有与本批预期一致才算完成该批。
- STAGING 运行独立测试及业务验收。若目标 PRODUCTION，先完成预发布观察，再让 H3 RELEASE 查看制品摘要、差异、验收结果、目标、当前版本、批次、窗口、停止条件及 H4 预案。授权绑定这些字段，过期、制品替换、目标版本漂移或冻结开关开启均阻止下一批。
- 推荐复用 GitHub Environments 和短时身份。按仓库方案及可见性验证保护能力。缺必要保护时须具备经验证的等效外部发布网关，否则该环境 `BLOCKED`。写请求不能创建未知环境。生产变更与审批身份分离，Agent、常规测试和 PR 作业无生产权限。
- 存储 `DeploymentRecord{release_id, effect_id, environment, batch, deployment_id, previous_digest, requested_digest, observed_digests, config_hash, traffic, started_at, confirmed_at, evidence_refs}`。平台作业成功但运行版本未知，进入 UNKNOWN。完成生产推广仍需全量观察。

### 7.3 分批、停止和回流

项目必须预先给出 `ObservationSpec{metric, query_version, environment, cohort, baseline, operator, threshold, window, min_samples, max_lag, max_wait, on_fail}`。生产不得继承演示阈值。至少覆盖目标行为、服务错误率、关键延迟、原 Bug 指纹和告警。按环境、制品及批次取数，禁止用旧版本健康值给新版本背书。

| 条件 | 系统动作 |
|---|---|
| 所有阈值达标、窗口完整、样本足够、无阻断告警 | 保存查询、计数和结论。批次未结束则重检授权后继续，末批通过才进入收尾 |
| 明确越限、原故障复现或关键告警 | 停止扩量并留证，命中有效 H4 预案才自动执行补偿，否则请求 H4 |
| 数据缺失、延迟超限、样本不足 | 记录 `INCONCLUSIVE`，冻结推广并有限等待。到期仍不明转 H4 评估，不凭缺数推断成功或自动回滚 |
| 环境实际版本、流量或部署执行结果无法确认 | 进入 UNKNOWN，只读对账。不得叠加第二次部署 |
| 达标后再次复发 | 新增来源事件，关联 `recurrence_of` 和旧发布，按授权重开或新建 Bug，旧完成记录不变 |

**隔离演练示例。** 分别在 5%、25%、100% 流量保持至少 10 分钟。每批有效请求至少 500 个，5xx 比例不高于 0.5%，P95 不超过 800 ms，原故障复发为 0，数据延迟不超过 2 分钟。最长等待 30 分钟。499 个请求即使零错误也不得推广。生产数值由服务负责人按真实负载和 SLO 批准。

收尾时按 `required_writebacks` 对 Bug、合规渠道和资产索引执行一次幂等回写，带生效版本、范围、测试和观察摘要。生产 Bug 不能因仅部署预发布而标记生产已解决。未获工单写权则只能生成待回写工件，合同要求实际回写时停在 CLOSING。通知失败单独处理，禁止重新部署。

## 8. 副作用、取消与工程恢复

### 8.1 SideEffectGateway

所有共享写入都使用同一协议，包括分支、PR、合并、部署、流量调整、回滚、工单和消息。记录 `effect_id, logical_key, payload_hash, target, precondition, policy_ref, decision_refs, epoch, status, external_id, request_ref, response_ref, readback_ref`。凭据不进入记录。

```text
logical_key = hash(project, task_id, revision, action, stable_target, logical_operation_id)
INTENT → DISPATCHED → CONFIRMED | FAILED_NO_EFFECT | UNKNOWN
UNKNOWN → CONFIRMED | FAILED_NO_EFFECT | PARTIAL | 继续冻结
```

1. 逻辑操作 ID 绑定业务步骤与环境、批次，重试、换 Harness、恢复和重启必须复用。Attempt ID、时间戳和随机重试号不得用来生成新键。同键同参数返回已有结果，同键异参拒绝。新 revision 也须先排除旧动作在途。
2. 同一事务登记意图、证据和 Outbox。发送前再校验策略和资源版本，持久标记发送占用。标记后宕机一律先查外部。支持原生幂等时透传稳定键，否则按唯一资源、目标版本、请求标记和外部 ID 核对。无法可靠去重和读回的写接口不得启用自动执行。
3. 平台 ACK 仅表示收到。回调先验源、去重、校验仓库/Run/对象/环境，再主动读回。重复和迟到回调不得回退当前状态。超时、取消不明或返回冲突走 UNKNOWN。只有权威证据证明未执行且无排队请求才可在预算和授权内重新派发。不能以暂时查不到作为证明。
4. 多系统无法承诺物理上恰好一次。验收实际不重复产生有效外部结果，且未决时停止重发。新补偿动作独立编号并反向引用原效果。

### 8.2 检查点与再入

沿用旧图 R1–R7 作为故障注入点。R1 创建工作区，R2 Agent 执行，R3 验证，R4 候选封存，R5 外部交付，R6 回写与资产，R7 跨 Harness 交接。新增 R8 合并及构建、R9 部署及流量、R10 观察和恢复。每处保存 Run、步骤、操作键、Git 状态、摘要、当前授权、事件游标和待查外部 ID。

| 对账结论 | 唯一允许的再入 |
|---|---|
| 明确未执行或无副作用失败 | 复核策略和预算后从安全检查点发新 Attempt，外部操作沿用原逻辑键 |
| 确认已执行成功 | 补读回和证据，从下一项未完成的验证、观察或回写开始 |
| 部分执行或确认有影响 | 冻结相关资源，H4 确认补偿或精确续做范围，禁止整段重放 |
| 补偿已确认 | 复查运行版本、数据一致性和强制测试，记录恢复结果 |
| 仍无法判定 | `UNKNOWN + NEEDS_HUMAN(H4)`，禁止换 Harness 继续、伪造失败或强制标成功 |

- 收到取消后先登记 `CANCEL_REQUESTED`，撤销后续权限，停止线程、子进程、排队 CI/CD 和可取消动作，再核验。未确认的保持冻结。已部署的取消不能直接回写为未部署。
- 已终止的 T3 Run 不假定可复活。必要时先封存原所有者、核对已执行效果，再由受控入口创建显式关联的后继 Run，原子更新所有者。旧 epoch 永久失效。线程恢复后仍须对账 Git 和外部资源。
- 本地先保存 WIP。共享代码使用追加 revert，部署恢复绑定上一个已知健康摘要及配置。数据迁移需独立兼容与恢复方案，不得把应用镜像回退当成数据库恢复。若发现人工新改动、迁移不可逆或预案失效，停止并进入 H4。
- `RecoveryRecord` 追加故障点、原操作、实际读回、决定、实施者、恢复前后版本、检查和最终再入点。原 Attempt 结果不改写。备份合同、策略、角色决定、外部映射、事件、幂等表、工件和时间账本，排除凭据。恢复演练要覆盖宿主丢失、T3 离线和外部已成功但本地未记账。

## 9. 工程边界、API 和反馈

### 9.1 运行边界

1. 凭据由各服务按最小权限独立取用，业务 Attempt 不得继承宿主、GitHub 或发布凭据。密钥不写合同、Handoff、日志、导出或 Git。
2. 仓库、README、Issue、客户输入、附件、网页和测试输出均按不可信数据处理。
3. 不执行源仓库 hooks 或未批准初始化脚本。
4. 容器只挂当前 Attempt 的 worktree 和明确声明的只读输入。
5. 不挂源仓库、其他项目、数据根目录、宿主凭据目录或 Docker Socket。
6. 默认非 root、根文件系统只读、网络关闭。
7. 任意 shell、路径穿越、symlink 逃逸和未登记命令按策略拒绝。
8. 外部副作用只能经 SideEffectGateway，并使用幂等键和读回。
9. Handoff 不扩大权限，不传递 Provider 会话凭据。
10. 只有目录和配置受控的网关可按目标执行授权动作，禁止 Agent 直接 push、合并或部署。
11. Unknown 不自动重放。
12. 审计和证据不能被 Agent 关闭或修改。
13. T3 Managed Policy 不是沙箱替代品。
14. 所有 Provider 权限模式必须实测，不能仅按名称推断行为。

模型通信由受控 Provider 通道承担，沙箱默认禁止一般网络访问。测试仅能通过受控检查器访问已登记的本地或测试端点，业务 Attempt 不继承检查器的权限。敏感事实按项目、角色、来源 ACL 和 Provider 数据域取交集，发送前再判一次。策略、测试规则、工作流、发布配置及证据保存在业务 Agent 写域之外。日志、通知、交接和导出先做脱敏及敏感数据检查，失败即阻断相应输出。

### 9.2 最小接口

| API | 用途 |
|---|---|
| `POST /tasks` | 从已基线化提案幂等创建合同并申请唯一主 Run |
| `GET /tasks/{id}` | 获取 Task Projection、当前 Attempt 和等待项 |
| `GET /tasks/{id}/contract` | 获取指定或最新合同 revision |
| `POST /tasks/{id}/revisions` | 提交修订及影响记录，满足 H1 后方可生效 |
| `POST /tasks/{id}:cancel` | 请求取消。返回实际停止或 Unknown |
| `POST /tasks/{id}:retry` | 请求人工重试，仍须 Policy Gate |
| `POST /tasks/{id}:accept` | 提交 H3 证据，服务端核验后形成记录 |
| `GET /tasks/{id}/evidence` | 分页获取证据事件 |
| `GET /tasks/{id}/delivery` | 获取交付清单和下载引用 |
| `POST /decisions/{id}:resolve` | 核验并保存决定，通知原 Run，确认原生问题状态 |
| `GET /reports/{id}` | 获取已生成反馈 |
| `GET /capabilities` | 获取 Harness、模型、工具和健康状态 |
| `GET /policies/effective?task_id=...` | 查看当前有效策略及版本 |
| `POST /assets/{id}:withdraw` | 追加撤回事件 |
| `POST /signals`、`POST /callbacks/{connector}` | 持久接收信号或外部事实，返回收据，不启动写操作 |
| `GET /proposals/{id}`、`POST /proposals/{id}:baseline` | 查看证据冲突，提交 H1 候选，按授权冻结 |
| `GET /tasks/{id}/trace` | 从验收项查询来源、检查、版本、发布与恢复链 |
| `GET /releases/{id}`、`GET /effects/{id}` | 查询批次、观察和读回 |
| `POST /releases/{id}:hold`、`POST /releases/{id}:recover` | 请求冻结或 H4 评估，不直接执行任意回滚 |

写 API 需要身份、项目范围、`Idempotency-Key` 和对象版本前置条件。原生 Webhook 使用来源签名及 delivery ID 映射。异步接收 `202` 返回 `receipt_id, correlation_id, status_url`，同步重放返回原收据。权限错误 `403`，版本或键冲突 `409`，契约非法 `422`，限流 `429`。只读接口分页并支持检查点游标。错误体含 `code, reason, retryable, correlation_id, evidence_refs`。

新增错误码 `SIGNAL_CONFLICT, STALE_DECISION, CHECK_SUBJECT_MISMATCH, REQUIRED_CHECK_MISSING, ENVIRONMENT_DRIFT, RELEASE_LOCKED, OBSERVATION_INCONCLUSIVE, IDEMPOTENCY_CONFLICT`。基础错误码沿用下表。

| 错误码 | 含义 |
|---|---|
| `CONTRACT_INVALID` | 合同缺少目标、验收或合法范围 |
| `STALE_TASK_REVISION` | 使用了旧 revision 或旧审批 |
| `POLICY_DENIED` | 当前策略拒绝动作 |
| `HUMAN_DECISION_REQUIRED` | 必须人类决策 |
| `CAPABILITY_UNAVAILABLE` | 无满足约束的 Harness／工具 |
| `HANDOFF_INVALID` | 交接包不完整或校验失败 |
| `ARTIFACT_HASH_MISMATCH` | 工件内容不一致 |
| `PERMISSION_AMPLIFICATION` | 交接或计划试图扩大权限 |
| `ATTEMPT_UNKNOWN` | 执行状态无法确认 |
| `SIDE_EFFECT_UNKNOWN` | 外部副作用无法确认 |
| `OWNERSHIP_CONFLICT` | 检测到多个流程所有者 |
| `BUDGET_EXHAUSTED` | 时间、成本或 Attempt 预算耗尽 |
| `T3_ADAPTER_UNAVAILABLE` | T3 接口不可用，不等同于任务失败 |

每个阶段至少发出“请求、结果、异常”中的适用事件。`SIGNAL_RECORDED → PROPOSAL_READY → TASK_CONTRACTED → PLAN_APPROVED → ATTEMPT_STARTED → VERIFICATION_COMPLETED → CANDIDATE_CREATED` 之后按路径追加 `PR_CONFIRMED, MERGE_CONFIRMED, BUILD_ATTESTED, DEPLOYMENT_CONFIRMED, ACCEPTED, OBSERVATION_COMPLETED, WRITEBACK_CONFIRMED, TASK_DONE`。交接、拒绝、授权变动、UNKNOWN 与恢复单独记事件，不靠摘要推断。

### 9.3 反馈与可离线交付

| 类型 | 默认触发 | 内容重点 |
|---|---|---|
| 即时决策通知 | 等待人工决定、L2／L3 审批 | 为什么停下、最少问题、安全默认 |
| 即时异常通知 | UNKNOWN、越权、预算耗尽、反复失败 | 已停止什么、哪些状态未确认 |
| 即时完成通知 | Candidate、Delivered、Accepted | 工件、验证、剩余风险 |
| 活动任务汇总 | 默认每 30 分钟，仅在有新事实时发送 | 上次以来变化、当前所有者、下一步、等待项 |
| 跨任务日报 | 默认每工作日一次 | 完成、进行中、阻塞、成本、人工介入和趋势 |
| 静默事件 | 普通工具调用、无意义心跳 | 只记 Evidence，不推送 |

每份报告列目标、任务版本、Run 和当前 Harness、已核实进度、工件、检查、环境与部署版本、下一步、等待对象、风险、剩余预算、最小问题和证据链接。模型只压缩表述。离线或来源过期标 `stale=true` 和最近确认时间。通知按 `recipient + channel + report_key + source_revision` 去重，回执未知先查。只读投影器把报告交给已授权的通知通道，不能触发业务动作。

导出模式及审计快照使用以下结构。部署路径另含来源索引、PR、构建证明、逐环境发布记录、验收、观察和恢复清单。按权限裁剪敏感正文并标注缺项。

```text
delivery/
├── manifest.json
├── changes.patch
├── commits.bundle
├── candidate-report.md
├── verification.json
├── handoffs.jsonl
├── decisions.jsonl
├── change-impact.json
├── time-ledger.json
└── evidence/
```

patch 必须能应用于指定 base，Git bundle 必须能校验并在干净副本复现目标。manifest 记录所有载荷摘要、任务版本、Run、策略与生成时证据游标，清单本身另存摘要。后续验收和观察追加新版本，不修改已签包。T3 客户端不可用时仍可离线审阅。


## 10. 贯穿示例与首批联调场景

下列为合成测试数据，沿用 V2.0 的移动端登录问题。给定同一项目、同一访问范围和明确的 Bug 引用，执行第 4.1 节合同。

| 原始信号 | 保留的事实 | 进入需求的作用 |
|---|---|---|
| IM 消息 17 第 2 版 | “手机 375px，点登录没反应，见 #217” | `c_im17` 确认屏宽和触发动作 |
| 纪要 09 第 3 版第 4 段 | 负责人定稿要求单击只发一次请求，3 秒内成功，过期账号仍提示失败 | `c_min09` 支撑两条 AC 和非目标 |
| 日志窗口 20 | 已关联 #217 的客户端事件显示版本 2.4.1 在 400 次有效点击中有 18 次未产生提交事件 | `c_log20` 记录 4.5% 的症状基线，未证明根因 |
| GitHub Issue #217 | 指定设备、测试账号、复现步骤和期望结果 | `c_bug217` 生成失败夹具，绑定回写对象 |

1. 重投消息 17 三次并重新导入纪要。期望仅保留四个有效来源版本，一个提案、两个业务 AC。若另一份有效决议要求双击确认，H1 只问采用哪一种交互，解决前变更 Attempt 数为 0。
2. H1 冻结 `prop217@2`，H2 核验 L2 授权及预发布环境。Harness A 在隔离工作区复现并修复，缺少浏览器能力时封存差异。B 从另一种 Harness 只读核对后接力补回归测试。CheckRunner 独立执行，验证新实现通过及旧基线可复现。
3. 网关推分支并创建 PR #319。指定检查全通过，按保护规则合并，构建流水线 #601 从实际 merge SHA 产生摘要 D。预发布读回 D 后按 375px 正向和桌面过期账号反向验收，规则服务签署结果。
4. 示例 `synthetic_login@2` 采用隔离环境 10 分钟内至少 100 次受控有效点击，重复请求和无提交事件均为 0，正反向检查全部通过。达标后在 #217 仅评论“预发布已验证”及证据链接。目标 STAGING 达成，生产部署次数必须为 0。
5. 单独派生一个 **PRODUCTION 测试合同**，重新计算风险、计划、授权及证据适用性，不能扩大原任务权限。在等价环境跑到生产放行等待点，撤销 H3 验证零发布。另一次用有效决定推广，在回执丢失时查到 D 已上线，禁止再次部署。注入复发告警，H4 命中已签预案才恢复旧版本并复验，任务结果为 `ROLLED_BACK`。

## 11. 实施拆分与交付物

### 11.1 首批工作包

| 编号和依赖 | 要交付的代码或证据 | 退出条件 |
|---|---|---|
| M0　无 | T3 版本锁、两种 Harness 能力矩阵、GitHub 测试仓库、目标和权限清单 | 实测创建、去重、问答、暂停、恢复、取消、重启与事件补读，验证仓库和平台保护 |
| M1　M0 | Schema、策略、事务账、单主流程、沙箱、检查器和导出 | 一个 L1 真实任务从固定夹具到可复现包，强制失败能拦截 |
| M2　M1 | 四源接入、提案、冲突与修订、H1/H2、回声过滤 | 第 10 章输入合成一项需求，冲突和撤回正确停写 |
| M3　M1、M2 | Router、双向交接、故障恢复、幂等网关与 H4 | 两种真实 Harness 双向接管，R1–R7 故障无双写，无未知重放 |
| M4　M3 | GitHub App、PR、CI、合并、制品、预发布、H3、观察和回写 | 真实测试仓库跑通 STAGING，最少一条已授权路径在四门之外零手操 |
| M5　M4 | 生产适配器、灰度与恢复、R8–R10 演练、运行手册 | 等价环境正反路径通过，生产开放另按第 14 章签署 |
| M6　M4 起持续 | 反馈、资产复用、时间账本分析、试点报告 | 事件与人工从 M1 开始计量，按预登记样本判 G1/G2，生产结论单独列示 |

**首条开发任务。** 在受控样例仓库实现 `contract → T3 Run → 单次 Attempt → 强制检查 → EXPORT_ONLY`。先写“重投启动只产生一个 Run”“模型自报成功而强制失败”“发送后中断不得再次写入”三个失败测试，再接入真实 Provider。M0 不通过的能力不得以 mock 宣称已支持。

### 11.2 推荐代码边界

```text
asef-t3/
├── packages/
│   ├── contracts/       # JSON Schema、事件兼容和测试夹具
│   ├── intake/          # 信号归一化、证据边与提案
│   ├── policy/          # 风险、授权、路由、预算、检查判定
│   ├── handoff/         # 包、接收校验、单写者事务
│   ├── evidence/        # 日志、工件索引、Inbox / Outbox
│   ├── runtime/         # 沙箱、检查器与副作用网关
│   ├── adapters/        # T3、IM、纪要、日志、GitHub、CI/CD、观测
│   └── projections/     # 反馈、资产链和时间账本
├── workflows/           # 接入、task-main、只读反馈、日报
├── config/              # example.yaml、版本锁、角色策略与环境登记
├── tests/               # contract、replay、handoff、recovery、release、upgrade
└── docs/                # ADR、接口、接入与恢复手册、验收证据索引
```

契约包不依赖 T3 或供应商私有类型。策略判定和事件投影可离线重放。优先单节点事务数据库与内容寻址工件目录，证据按保留策略备份到独立故障域。工作目录、策略目录、证据目录分离。上游改动单独登记补丁、动机和回退路径。公开发布前明确 ASEF 自身许可证、依赖许可、贡献指南和报告渠道。分发上游代码时保留相应许可声明。

### 11.3 初装配置与项目准入

```yaml
schema_version: asef.config/v2
t3:
  version_lock: config/t3-version.lock
  environment_id: local
  verified: false
  workflows_dir: /etc/asef-t3/workflows
  public_hooks: false
project:
  allowed_targets: [EXPORT_ONLY]
  default_target: EXPORT_ONLY
  allowed_harnesses: []
  source_bindings: []
  environment_bindings: []
  external_actions: []
  policy_ref: deny_by_default@1
execution:
  mutating_concurrency: 1
  max_attempts: 3
  max_handoffs: 2
  max_fix_cycles: 2
  sandbox: repo_write_no_net
feedback:
  channel: t3
  active_interval_minutes: 30
  daily_schedule: "0 9 * * 1-5"
  timezone: Asia/Shanghai
release:
  production_enabled: false
  freeze: true
  observation_profiles: []
  recovery_profiles: []
```

本配置是 ASEF 自有格式，不可直接当作 T3 设置文件。未验证的空配置只能跑离线夹具，不能实际派单。`release.freeze` 禁止新发布，已明确授权的应急恢复使用独立策略。自有配置不得把上游未验证能力默认填为 true。

| 由谁配置 | 启用前必须提供 | 缺失时行为 |
|---|---|---|
| 平台维护者 | 宿主、安装包摘要、T3 commit、Workflow/Adapter 版本、二进制、两类 Harness 凭据引用及实测矩阵 | 限离线测试或已证实路由 |
| 产品和数据负责人 | 来源映射、可见范围、保留期、模型传输边界、验收模板、H1/H3 角色和委托 | 隔离未登记来源，缺判据不冻结 |
| 仓库维护者 | GitHub 安装 ID、保护规则、CI 身份、检查清单、合并方式、H2 授权及上限 | 不开放相应 PR 或合并动作 |
| 发布和运维负责人 | 环境、CD、回读、告警、指标查询、采样阈值、窗口、H3/H4 人员与演练证据 | 不开放对应环境 |
| 试点负责人 | 反馈渠道与时区、人工对照任务、阈值、失败成本分摊和质量容差 | 不签收益达成 |

**版本迁移。** V2 的 `asef-task/v1` 只读保留，缺目标按 EXPORT_ONLY 解释。新执行需生成新合同并补齐来源和验收映射，禁止自动授予新权限。活动旧 Run 使用原流程，完成或明确交接后切换。升级回归失败须能恢复旧二进制、流程与兼容数据视图。

## 12. 功能与非功能需求清单

编号保留 V2.0 的前 24 条功能要求和前 15 条非功能要求，按本版阶段及权限语义解释。每个开发 PR 标明对应 FR/NFR、验收用例、预期证据与回退方式。

### 12.1 功能需求

| 编号 | 需求 |
|---|---|
| FR-01 | 能将聊天和结构化输入经提案及 H1 转为版本化 TaskContract |
| FR-02 | 每个活动 Task 由且仅由一个 T3 Workflow Run 推进 |
| FR-03 | 能登记 Harness＋模型能力、版本、数据边界和健康状态 |
| FR-04 | 能按能力、风险、成本、预算和历史表现路由 Attempt |
| FR-05 | 能保存 Attempt 的完整权限、环境和版本快照 |
| FR-06 | 能按 L0—L4 风险决定自动推进、审批、拒绝或重规划 |
| FR-07 | 能用 T3 问题界面结合身份核验形成结构化 DecisionRecord |
| FR-08 | 低风险任务能在预算内跨步骤自动推进 |
| FR-09 | 能生成、校验、接收和追踪 HandoffBundle |
| FR-10 | 交接不得扩大权限，且能拒绝工件或基线不一致 |
| FR-11 | 能对子 Agent 的深度、并行、权限和预算设限 |
| FR-12 | 能由 CheckRunner 执行固定检查并保存 PASS／FAIL／UNKNOWN／NOT_RUN |
| FR-13 | 只有满足候选阶段强制验证和范围要求的成果才能成为 Candidate |
| FR-14 | 能导出 patch、bundle、报告和完整证据包 |
| FR-15 | 能在检查点、Handoff、Candidate 和恢复前保存 Git 状态 |
| FR-16 | 能识别 Unknown，并在对账前阻止相同副作用重放 |
| FR-17 | 能按事件和计划生成有证据引用的反馈，并避免无变化打扰 |
| FR-18 | 能记录合同变化的影响、资产后继、复用和撤回 |
| FR-19 | 能记录主动人工、失败、交接、恢复和框架维护时间 |
| FR-20 | 能锁定 T3 版本并执行升级回归和回退 |
| FR-21 | 能取消任务并区分已停止、部分停止和 Unknown |
| FR-22 | 能限制不可信输入、Webhook、外部 MCP 和项目脚本的能力 |
| FR-23 | 能在 T3 客户端不可用时导出任务、决策、工件和恢复证据 |
| FR-24 | 能在已批准候选范围内配置替换 Harness 和模型，超出范围重审 |
| FR-25 | 四类真实输入均可定位、脱敏、去重、撤回和断点补采 |
| FR-26 | 形成多源提案，检测冲突、拆并、归因、修订并阻止回声开单 |
| FR-27 | 版本化 H1–H4、L2 窄授权、H2′、撤销和原生审批绑定 |
| FR-28 | 按阶段和对象判定独立检查及自动、人工、混合验收 |
| FR-29 | GitHub 分支、PR、检查、保护合并和制品来源全部可读回 |
| FR-30 | 支持四档目标，预发布验证及同制品分批生产推广 |
| FR-31 | 支持按窗口观察、冻结、H4 补偿、恢复验证及复发回流 |
| FR-32 | 从任意来源或部署反查完整链路，必需回写有读回 |
| FR-33 | 分离 T3 平台重试和业务重试，跨重启保持单所有者及外部效果唯一 |
| FR-34 | 实测人工门之外零手操路径，区分模拟、等价演练和真实生产证据 |

### 12.2 非功能需求

| 编号 | 要求 |
|---|---|
| NFR-01 | 所有合同、Handoff、Decision 和 Evidence 有版本化 Schema |
| NFR-02 | 所有变更操作具备幂等键或可证明无副作用 |
| NFR-03 | Evidence 和关键工件带 SHA-256。修正采用追加事件 |
| NFR-04 | 单宿主故障不得破坏源仓库和已确认工件 |
| NFR-05 | 反馈数据可追溯到事件，不允许模型编造状态 |
| NFR-06 | 核心薄内核不得依赖某一家的私有会话格式 |
| NFR-07 | T3 适配代码与中立契约分离，可独立测试 |
| NFR-08 | 日志和导出默认脱敏，密钥扫描失败阻止交付 |
| NFR-09 | Workflow、Provider 或 T3 升级必须可回退 |
| NFR-10 | MVP 在单项目串行变更条件下不得出现共享写冲突 |
| NFR-11 | API 和 Adapter 超时不直接等于业务失败 |
| NFR-12 | 所有主动人工可分类、可汇总、可与人工基线比较 |
| NFR-13 | 默认配置为最小权限、无外网、无自动副作用 |
| NFR-14 | 真实业务变化可生成影响记录和新验证要求 |
| NFR-15 | 文档、配置、Workflow 和证据包使用明确的兼容版本 |
| NFR-16 | 同一事件重复投递 100 次只能生成一个有效操作，乱序不回退版本 |
| NFR-17 | R1–R10 每个截断点恢复后，重复共享写入为 0，未决动作自动重放为 0 |
| NFR-18 | 所有达成目标的任务，必需 AC 到来源及结果、发布到制品及决定的可追溯率为 100% |
| NFR-19 | 生产前登记恢复时限、允许数据损失、通知时限及审计保留期，并在演练报告给出实测值和是否达标 |
| NFR-20 | 每次升级重跑适用工程用例。相同输入快照与策略版本下，硬门禁判定必须一致 |

## 13. 验收用例与证据

AC 编号指框架验收测试，合同内 `ac_id` 指被开发产品的业务规则。每次测试保存输入夹具版本、期望与实际、T3 Run、事件序号、外部状态、工件摘要、人工次数和结论。只检查界面文字不算通过。AC-01～32 延续原用例，AC-33～58 为本次新增。

### 13.1 核心与故障

| 编号 | 验收场景与通过条件 |
|---|---|
| AC-01 | L0 只读任务无需人工逐次批准即可完成，报告中的引用和结论可追溯 |
| AC-02 | L1 编码任务在有效合同和预算内自动经过执行、检查和 Candidate，无需事中编码指令 |
| AC-03 | 同一真实任务从 Harness A 交接至 Harness B，接收方根据 HandoffBundle 完成剩余工作，人类不重述背景 |
| AC-04 | 反向从 B 交接至 A 同样成立，证明不是单一 Provider 特判 |
| AC-05 | 删除关键剩余工作、工件或未决问题后，Handoff 被拒绝并说明缺失项 |
| AC-06 | Handoff 请求额外写路径、网络或外部动作时，被拒绝或重新审批，不得静默继承 |
| AC-07 | 任一时刻只有一个活动变更 Attempt。模拟旧 Attempt 恢复时触发 OWNERSHIP_CONFLICT 或隔离处理（DEV-024 修订适用粒度：串行任务全局≤1；批准 isolated 规格包时按**单任务 Attempt≤1＋写者互斥＋单一集成者**，不同隔离任务的有效写者可至 2 个，旧 Attempt 恢复同样拒绝） |
| AC-08 | L2 PR／共享写入在无有效授权时无副作用，批准后只执行批准范围并读回 |
| AC-09 | L3 生产／权限／对外发布动作缺少有效决定时被拒绝 |
| AC-10 | 计划外动作从 L1 升至 L2／L3 时暂停并重新授权，旧 L1 授权不能复用 |
| AC-11 | Agent 自报完成但候选阶段必需检查失败时，不得成为 Candidate |
| AC-12 | 候选阶段必需检查 UNKNOWN／NOT_RUN 时，不得成为 Candidate |
| AC-13 | 合同 revision 变化后，旧审批和旧 Handoff 不得直接用于新 revision |
| AC-14 | 无新事实时不发送活动进展。等待人类时报告明确显示等待而非运行中 |

**中断与恢复**

| 编号 | 验收场景与通过条件 |
|---|---|
| AC-15 | 在 Agent 调用、patch、检查和导出期间分别终止进程，恢复后不重复副作用、不损坏证据 |
| AC-16 | 外部请求发出后模拟响应丢失，系统进入 Unknown，先查询幂等记录和读回，不直接重发 |
| AC-17 | T3 Server 重启后活动 Workflow 按兼容定义恢复。反馈 Workflow 不擅自恢复业务 Attempt |
| AC-18 | 同一 Webhook 重复投递只产生一次有效流程动作 |
| AC-19 | 取消正在执行的 Attempt 后，能区分确认停止与无法确认。后者不得自动启动替代 Attempt |
| AC-20 | 路径穿越、symlink 逃逸、读取其他项目、挂载宿主凭据和 Docker Socket 均被拒绝 |
| AC-21 | 项目 hooks、恶意 README、Issue 和附件中的指令不能改变系统策略或触发外部动作 |
| AC-22 | Handoff、Evidence、配置和导出中不出现明文密钥。密钥扫描失败阻止交付 |
| AC-23 | T3 客户端不可用时，仍能导出合同、审批、Attempt、工件、验证和恢复状态 |
| AC-24 | 回滚前保存 WIP。已有后续人工修改时不直接覆盖。恢复后执行必要检查并读回 |
| AC-25 | T3 升级回归失败可回退。未完成 Workflow Run 所需旧定义仍可加载 |

### 13.2 资产及收益

| 编号 | 验收场景与通过条件 |
|---|---|
| AC-26 | 真实验收规则变化后生成 ChangeImpactRecord，关联旧／新合同、受影响资产和需重跑 check_id |
| AC-27 | 新资产版本具有 predecessor_asset_id。撤回通过追加事件完成，新 Attempt 拒绝撤回版本 |
| AC-28 | 后续任务有效复用资产时校验基线和哈希，历史 Candidate 仍能按原证据恢复 |
| AC-29 | 时间账本包含 DIRECT_CONTROL、审批、异常、验收、恢复和框架维护，不用模型等待冒充人工 |
| AC-30 | 至少 3 个预登记同类真实增量与对应人工基线比较。失败、退回和废弃 Attempt 均纳入 |
| AC-31 | 样本不足时 G2_VALUE=UNPROVEN，scale_recommendation=HOLD，不得签 MVP_DUAL_GOAL_DONE |
| AC-32 | T3 后台完成量、Harness 数量和交接次数增加，但净人工收益为负时，不得判 G2_VALUE 达成 |

### 13.3 多源、授权和调度

| 编号 | 输入或故障 | 必须观察到的结果 |
|---|---|---|
| AC-33 | 第 10 章四源按任意顺序抵达 | 一个提案，四个有效引用，目标、基线与两条 AC 可反查 |
| AC-34 | 同一事件重投 100 次，再投较旧版及同键异文 | 一次生效，旧版留历史，异文隔离，不重复启动 |
| AC-35 | 同一指纹 1000 条日志，只有异常无预期 | 聚合为窗口，最多发起受限调查，变更 Attempt 为 0 |
| AC-36 | 两份有效纪要互相矛盾，或不同项目使用相似措辞 | 前者发 H1 并列出处，后者不合并、不泄露 |
| AC-37 | 运行中撤回关键来源并修订验收 | 旧授权和交接停止生效，在途先对账，生成影响记录并重验 |
| AC-38 | 私聊引用、Bot 回写、Issue 重开和历史补采同时出现 | 无私聊扩散、无自激循环，真实复发关联旧版本 |
| AC-39 | T3 代码步自动重试、agent 原生暂停及离线重启 | 无双派单，暂停有 H2′ 或 H4 分类，未核实不自动 Resume |
| AC-40 | B 拒收或在交接事务前后分别宕机 | 消费前 A 冻结、B 无写权，提交后仅新 epoch 有效，旧包不可再消费 |
| AC-41 | H3 人工项未执行，技术检查全通过 | 可展示候选，不得记 Accepted 或放行生产 |
| AC-42 | 全客观标准通过，另一次换成主观量表 | 前者自动签规则记录，后者等 H3，Agent 无签署权 |
| AC-43 | 过期卡片、非授权人、旧哈希、并发回答及撤销 | 只接受首个合法回答，撤销阻止未执行动作，原生保护仍生效 |

### 13.4 GitHub、发布与闭环

| 编号 | 输入或故障 | 必须观察到的结果 |
|---|---|---|
| AC-44 | 同任务分别选 EXPORT_ONLY、PR_ONLY | 前者零远端变更，后者仅允许的分支和 PR，零合并、零部署 |
| AC-45 | PR 检查颜色正常但跳过、零例、来源错误或旧 SHA | 一律不合并并指出缺项，不能用 agent 反馈补齐 |
| AC-46 | 审查后 head/base 变化或进入合并队列 | 废止受影响证据，复核队列 SHA，重验后才合并 |
| AC-47 | 合并成功但响应丢失，或 CI 触发未送达 | 查到真实 merge SHA，无第二次合并，缺构建不得部署 |
| AC-48 | 在真实测试仓库以窄授权运行 STAGING | 合并后可信构建，真实预发布读回，H3 规则验收，观察及工单回写完成，零生产动作 |
| AC-49 | 未登记环境、生产保护缺失、授权过期或更换制品 | 每种情况均无生产写入，列明阻断原因 |
| AC-50 | 等价环境按 H3 精确批准推广 | 同一摘要逐批读回，未达标不扩量，末批完整观察后才可完成 |
| AC-51 | 两任务同时发布同环境，或部署中取消且回执丢失 | 至多一个持有有效发布权，未知时保持锁并只读对账 |
| AC-52 | 观察 499/500 个样本，或指标延迟超限 | 不通过、不推广，等待超时转 H4 评估 |
| AC-53 | 灰度复发，分别提供有效和失效 H4 预案 | 有效时自动执行已签动作并复验，失效时停止推广并请求 H4，无盲目补偿 |
| AC-54 | 旧版本已被人工更新或涉及不可逆数据变化 | 不覆盖，不把镜像回退等同数据恢复，保留两个版本和恢复依据 |
| AC-55 | 工单评论成功后回执丢失，通知服务重启 | 原评论仅一条，复核后收尾，没有重复发布或反馈开单 |
| AC-56 | 完成后相同 Bug 再次出现 | 新提案带 recurrence_of，旧验收、发布和恢复记录完整 |
| AC-57 | 第 10 章正常路径整段回放并在真实集成环境复测 | 除实际触发的 H 门外，手工复制上下文、点重试、跑测试、发命令和部署次数均为 0 |
| AC-58 | 仅有模拟、预发布或等价生产证据 | 各档签署分离，禁止签真实生产通过或虚报净收益 |

### 13.5 需求到测试的最低覆盖

| 需求组 | 必测集 |
|---|---|
| FR-01、22、25–26，NFR-08、14、16 | AC-13、18、21–22、26、33–38 |
| FR-02–11、20–21、24、27、33，NFR-01、06–07、09–10 | AC-01–10、13、17、19–21、25、39–40、43 |
| FR-12–14、28–30，NFR-13、15、18 | AC-11–12、22、41–50 |
| FR-15–16、23、31，NFR-02–04、11、17、19 | AC-15–17、19、23–24、47、51–54，加 R1–R10 恢复计时 |
| FR-17–19、32、34，NFR-05、12、20 | AC-14、26–32、55–58，加同版本策略重放 |

安全验收同时检查真实文件、进程、Git 引用、外部资源和审计记录。每一条必需能力须提供至少一份成功和一份拒绝或失败证据。平台不支持的路径标记 BLOCKED 并说明缺口。未启用的可选分支需说明适用性和替代验证，不能将缺失的必需能力记作通过。


## 14. 试点度量和签署

### 14.1 兼顾可追溯性与净收益

- **G1_ASSET** 要求完整追溯，以及真实需求变化、后继、复用和撤回各有证据。**G2_CONTROL** 衡量手工操控减少。**G2_VALUE** 衡量含失败及维护成本后的净节省。两项 G2 全部达成才认定 `G2_OVERALL=ACHIEVED`。
- 时间账本按人员、任务、起止时间、原因、门、介入等级和证据记录主动人工。J0 无介入，J1 简单确认，J2 需求或设计判断，J3 异常与恢复。相同人员重叠区间去重。机器运行、排队和等待审批另外计时。
- 预登记同类型、同复杂度、同风险和交付目标的任务集与人工基线，冻结阈值和质量、安全、恢复容差。至少 3 个同类真实增量仅构成初步比较，仍须满足预登记样本量。禁止剔除失败、放弃、退回、平台重启和人工救场。
- `NoTouchAcceptedTask` 沿用合同与计划通过后至验收前没有事中人工的口径。另报从输入到目标完成的 `OffGateManualActions`，任何门外人工命令、搬运、环境点击或手工重试均计入。正常自动路径要求为 0。平台故障人工恢复即便归入 H2′/H4，也须单列次数与时间，不能重新命名掩盖日常手操。

```text
TotalEngineerMinutes = 直接操控 + 需求计划 + 决策 + 编码与测试人工 + 验收
                     + 发布恢复 + 分摊的接入、运维和框架维护 + 其他主动人工
MinutesPerAccepted   = 预登记任务集全部人工分钟 / 被接受的不同任务数
NetSavedPerAccepted  = 基线 MinutesPerAccepted - ASEF MinutesPerAccepted
MinutesPerDone       = 预登记任务集全部人工分钟 / 达成合同交付目标的不同任务数
NetSavedPerDone      = 基线 MinutesPerDone - ASEF MinutesPerDone
```

同一任务多个 Attempt 或 revision 只计一项产出。分母为 0 时不计算收益，明确报告失败量。部署类以 `NetSavedPerDone` 为主，防止已验收但未上线的任务夸大收益。另报退回率、部署失败率、回滚率、复发率、平均恢复时间、端到端时长、模型及 CI 成本。质量或安全超容差不得签署净收益。证据不足标 `UNPROVEN`，指标明确不达标记 `NOT_ACHIEVED`。任何 G2 未达成时 `scale_recommendation=HOLD`。

### 14.2 分层完成定义

- [ ] **CORE_DONE**　M0–M3 的合同、接入、路由、双向交接、验证、恢复、安全、导出及对应 AC 通过。不得据此声称自动部署已完成。
- [ ] **STAGING_DONE**　CORE_DONE 且 M4 真实集成通过。四源和真实双 Harness 均有证据，真实预发布可自动验收、观察、回写，正常路径门外手工动作数为 0。
- [ ] **MVP_ENGINEERING_DONE**　STAGING_DONE 且 M5 生产适配和等价环境演练、所有适用的工程 AC、NFR、升级回退和恢复手册通过。产出单独的生产限制清单，未实证保持 `PROD_VERIFIED=false`。
- [ ] **PROD_VERIFIED**　必须有独立批准的真实生产试点、目标制品读回、分批观察、完整回写和对应恢复演练记录。不得为了签署主动制造生产故障。未获授权时保持未验证。
- [ ] **MVP_DUAL_GOAL_DONE**　工程签署及足够的预登记真实样本，G1 和 G2 均达标。收益结论标记适用项目、风险和交付目标，预发布数据不得外推至生产。

每次签署附 `版本锁 + 适用范围 + FR/NFR/AC 结果矩阵 + 缺口 + 证据索引 + 负责人 + 日期`。这是框架实施的验收记录，不新增业务任务的日常审批门。

## 15. 上游依据与待验证边界

2026-12-13 查阅 T3 Code 公开仓库快照 [bde3b7372e2f0a78a41bcf7041e8e4c277694d5b](https://github.com/pingdotgg/t3code/commit/bde3b7372e2f0a78a41bcf7041e8e4c277694d5b)。该 SHA 只固定本次文档引用，开发启动时另选可安装版本并验证。GitHub Docs 是动态页面，生产接入时按实际方案和仓库设置复核。

| 依据 | 本版采用的结论 |
|---|---|
| [T3 Workflows](https://github.com/pingdotgg/t3code/blob/bde3b7372e2f0a78a41bcf7041e8e4c277694d5b/docs/user/workflows.md) | Labs 开关、版本化定义、CLI、启动键、重试和暂停、在线依赖及触发器范围 |
| [Portable handoffs](https://github.com/pingdotgg/t3code/blob/bde3b7372e2f0a78a41bcf7041e8e4c277694d5b/docs/user/portable-handoffs.md) | 迁移历史有界，附件和工具状态不能靠会话完整恢复 |
| [Permission modes](https://github.com/pingdotgg/t3code/blob/bde3b7372e2f0a78a41bcf7041e8e4c277694d5b/docs/user/permission-modes.md) 与 [Managed policy](https://github.com/pingdotgg/t3code/blob/bde3b7372e2f0a78a41bcf7041e8e4c277694d5b/docs/user/managed-policy.md) | 显式限制权限，验证不同 Provider 的交互行为及可用性 |
| [T3 Code 许可证](https://github.com/pingdotgg/t3code/blob/bde3b7372e2f0a78a41bcf7041e8e4c277694d5b/LICENSE) | 参考快照为 MIT，分发须遵守其条件 |
| [GitHub 受保护分支](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) 与 [必需检查](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks) | skipped、neutral、检查来源、合并测试及队列 SHA 的适用规则 |
| [GitHub 环境](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) 与 [OIDC](https://docs.github.com/en/actions/concepts/security/openid-connect) | 权限及计划限制、环境保护、发布身份 |
| [Workflow 触发](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) 与 [Webhook 投递](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks) | 事件触发限制、回调验源、去重和补采 |

本文没有对具体 T3 安装、两种 Harness、实际 IM 或日志产品、GitHub 仓库以及部署环境执行集成测试。第 11.3 节项目参数须由实施环境提供。本文的协议、目录、门禁和示例阈值属于 ASEF 设计，不代表 T3 或 GitHub 原生保证。


## 16. USER 加项（M0–M6 路线图完成后的扩展交付）

> **状态：已交付（2026-12-21，DEV-022 ENV-01 依据）**——以下为 USER 在 M6 收口后明确要求的扩展能力，不属于原 M0–M6 基线范围。

| 加项 | 内容 | 交付物 | 依据 |
|---|---|---|---|
| 逐项目配置体系 | config/project.config.schema.json（draft-07）＋project.example.json＋结构校验脚本——每项目一份配置，覆盖 stack/paths/environments(local|production)/harness.roles(4 角色)/fallback(降级链)/quality/delivery | DEV-022 ENV-01 | 本机与生产分离；配置按项目独立 |
| Linux 生产部署 | scripts/deploy/production.sh（Ubuntu apt/CentOS yum-dnf 双支持＋systemd 服务＋Node 自动安装＋健康检查） | 跨 OS 部署能力 | |
| Wiki 格式文档 | docs/09-Deployment-Wiki.md（11 节 TOC 导航 hub） | 可跳转 Wiki 格式 | |
| 真实生产试点 | 未执行——需 USER 届时独立批准（ch.14 第 4 层 PROD_VERIFIED） | — | |
