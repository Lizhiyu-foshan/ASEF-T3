# 规格包概览与导航

- 项目：formal-r4-normal-im-proj
- 版本：1

## 目标

提供一个小型 IM 需求线索原始档案服务：把群里@机器人提出的每条需求沉淀为一条可追溯的原始档案（记录@消息原文、发言人、发送时间），支持把同一话题的相关 IM 上下文对话按追加顺序归档进同一档案、登记用户上传的聊天记录附件（Excel/Pdf/Word/Md 等，本体存入服务并可下载），并能按档案ID查出完整原始档案（含上下文消息与附件清单）；支持档案合并/拆分并保留变更追溯记录。

## 非目标

- 不做群消息自动实时接入/机器人监听推送：服务只接收调用方投递的@消息与上下文消息批次
- 不做基于大模型的语义相关性筛选：上下文采集边界以确定性规则为准（@消息以上最多30条且不超过48小时、下至最新），LLM 筛选可作为后续增强
- 不做档案列表检索或按发言人/时间/群的聚合查询（仅提供按档案ID查询）
- 不做附件内容解析、正文抽取或格式转换（仅保存原始文件与元数据：文件名/类型/大小）
- 不做多租户、用户体系、权限控制与登录审计
- 持久化：档案元数据写入运行目录 ./data/archives.json（原子写：临时文件+替换），附件本体写入 ./data/attachments/<archiveId>/<attachmentId><原始扩展名>；服务重启后所有档案、上下文、附件均可完整恢复
- 幂等：POST /api/archives 以 sourceMessageId 为幂等键；同一条外部 MsgId 且请求内容完全相同时返回 200 + 既有档案，不产生重复档案；同 MsgId 但内容不同返回 409
- 上下文采集规则：上下文消息按追加顺序保存并按 msgId 去重（已采消息做标记，不再重复入库），支持后续继续接驳追加且不产生重复；采集窗口为 @消息以上最多30条且不超过48小时、下至最新（该窗口由采集方执行，服务侧保证 msgId 去重与追加顺序）
- 附件类型白名单：xlsx、xls、pdf、doc、docx、md（大小写不敏感，fileType 统一为小写扩展名）；其余扩展名返回 400
- 错误响应体统一为 {"error":"<code>","message":"<说明>"}，code 取值固定为：invalid_request / not_found / source_message_conflict / unsupported_file_type / invalid_state
- ID 规则：archiveId（arc-前缀）、attachmentId（att-前缀）、traceId（trc-前缀）由服务自动生成且全局唯一，不接受外部指定
- 顺序保证：GET 档案详情时 contextMessages 与 attachments 严格按追加顺序返回；merge/split 迁移条目时保持原相对顺序
- 追溯：merge/split 均在相关档案的 history 数组追加 {traceId, action, detail, at} 记录，action 合法取值为 "merge"、"split"；被合并档案 status 置为 "merged"，档案 status 合法取值仅 "open"、"merged"

## 页面导航

| 页面 | 导读 |
| --- | --- |
| [需求与范围](./01-requirements.md) | 查看目标范围、逐条需求及其原始依据。 |
| [验收标准](./02-acceptance.md) | 按给定、当发生、预期结果核对验收条件。 |
| [任务拆分](./03-work-items.md) | 查看开发任务、依赖关系与读写边界。 |
| [来源与原始依据](./04-sources.md) | 追溯事实、需求claim与来源原文。 |

## 核心验收标准

- [AC-1](./02-acceptance.md#AC-1)：第一次返回 201，响应为包一层 archive 的对象：archive.archiveId 非空且以 "arc-" 开头、archive.status 为 "open"、archive.messageText/speaker/sentAt 与请求一致、archive.contextMessages 为 []、archive.attachments 为 []、archive.history 为 []；第二次返回 200 且 archive.archiveId 与第一次完全相同（幂等，不产生重复档案）；用相同 sourceMessageId 但不同 messageText 再次调用返回 409 且 error 为 "source_message_conflict"
- [AC-2](./02-acceptance.md#AC-2)：建档缺参返回 400 且响应体 error 为 "invalid_request"（messageText/speaker/sentAt/sourceMessageId 必填且不得为空）；查询不存在档案返回 404 且 error 为 "not_found"；向不存在档案追加上下文返回 404 且 error 为 "not_found"
- [AC-3](./02-acceptance.md#AC-3)：第一次返回 200 且 added 为 2、duplicated 为 0；第二次返回 200 且 added 为 1、duplicated 为 1；随后 GET /api/archives/arc-A 返回 200，archive.contextMessages 长度为 3、按追加顺序 msgId 依次为 ctx-001、ctx-002、ctx-003，每项均含 msgId、speaker、messageText、sentAt、collectedAt 字段（去重标记生效，无重复入库）
- [AC-4](./02-acceptance.md#AC-4)：上传返回 201，响应为 {"attachment":{...}}：attachment.attachmentId 非空、attachment.archiveId 为 "arc-A"、attachment.fileName 为 "chat-logs.xlsx"、attachment.fileType 为 "xlsx"、attachment.fileSize 为 2048；下载返回 200，响应体字节数为 2048 且响应头 Content-Disposition 为 attachment（可按档案ID下载原始文件）；上传 .exe 返回 400 且 error 为 "unsupported_file_type"；向不存在档案上传返回 404 且 error 为 "not_found"；GET /api/archives/arc-A 中 archive.attachments 长度为 1 且 fileType 为 "xlsx"
- [AC-5](./02-acceptance.md#AC-5)：重启后 GET /api/archives/arc-A 返回 200 且档案数据与重启前一致（archiveId、status "open"、contextMessages 与 attachments 完整保留，持久化生效）；merge 返回 200，响应 archive.history 中含一条 action 为 "merge" 且 detail 含 "arc-B" 的记录，archive.contextMessages 与 archive.attachments 包含 arc-B 原有的 ctx-b1/att-b1 且位于 arc-A 原有条目之后，响应 sourceArchive.archiveId 为 "arc-B" 且 sourceArchive.status 为 "merged"；GET /api/archives/arc-B 返回 200 且 archive.status 为 "merged"、archive.history 含 action 为 "merge" 的记录；对已 merged 的档案再次 merge 返回 409 且 error 为 "invalid_state"

## 开发任务

- [t1-core 实现 IM 需求线索原始档案服务（建档/上下文/附件/详情/合并拆分 + 文件持久化）](./03-work-items.md#t1-core)
