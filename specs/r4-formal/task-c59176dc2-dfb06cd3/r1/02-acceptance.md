[← 返回 Wiki 首页](./index.md)

# 验收标准

每条验收标准均按「给定 → 当发生 → 预期结果」阅读。

<a id="AC-1"></a>
## AC-1

- 给定：服务中不存在 sourceMessageId 为 "ext-msg-001" 的档案
- 当：以相同请求体 {"sourceMessageId":"ext-msg-001","groupId":"g-1001","messageText":"@bot 需要支持导出报表","speaker":"张三","sentAt":"2026-12-28T08:00:00.000Z"} 连续调用两次 POST /api/archives
- 预期：第一次返回 201，响应为包一层 archive 的对象：archive.archiveId 非空且以 "arc-" 开头、archive.status 为 "open"、archive.messageText/speaker/sentAt 与请求一致、archive.contextMessages 为 []、archive.attachments 为 []、archive.history 为 []；第二次返回 200 且 archive.archiveId 与第一次完全相同（幂等，不产生重复档案）；用相同 sourceMessageId 但不同 messageText 再次调用返回 409 且 error 为 "source_message_conflict"

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-1](./01-requirements.md#REQ-1)

负责开发任务：
- [t1-core 实现 IM 需求线索原始档案服务（建档/上下文/附件/详情/合并拆分 + 文件持久化）](./03-work-items.md#t1-core)

<a id="AC-2"></a>
## AC-2

- 给定：服务正常运行
- 当：分别执行：POST /api/archives 缺少 speaker（speaker 为空字符串）；GET /api/archives/arc-does-not-exist；POST /api/archives/:archiveId/context 向不存在的档案追加上下文
- 预期：建档缺参返回 400 且响应体 error 为 "invalid_request"（messageText/speaker/sentAt/sourceMessageId 必填且不得为空）；查询不存在档案返回 404 且 error 为 "not_found"；向不存在档案追加上下文返回 404 且 error 为 "not_found"

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-2](./01-requirements.md#REQ-2)

负责开发任务：
- [t1-core 实现 IM 需求线索原始档案服务（建档/上下文/附件/详情/合并拆分 + 文件持久化）](./03-work-items.md#t1-core)

<a id="AC-3"></a>
## AC-3

- 给定：已存在档案 arc-A（由 AC-1 建档）
- 当：依次调用 POST /api/archives/arc-A/context：第一次 messages 为 [ctx-001, ctx-002]，第二次 messages 为 [ctx-002, ctx-003]（ctx-002 重复投递）
- 预期：第一次返回 200 且 added 为 2、duplicated 为 0；第二次返回 200 且 added 为 1、duplicated 为 1；随后 GET /api/archives/arc-A 返回 200，archive.contextMessages 长度为 3、按追加顺序 msgId 依次为 ctx-001、ctx-002、ctx-003，每项均含 msgId、speaker、messageText、sentAt、collectedAt 字段（去重标记生效，无重复入库）

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-3](./01-requirements.md#REQ-3)

负责开发任务：
- [t1-core 实现 IM 需求线索原始档案服务（建档/上下文/附件/详情/合并拆分 + 文件持久化）](./03-work-items.md#t1-core)

<a id="AC-4"></a>
## AC-4

- 给定：已存在档案 arc-A，且本地有一个 2048 字节的 chat-logs.xlsx 文件
- 当：POST /api/archives/arc-A/attachments 以 multipart/form-data 字段 file 上传该文件；随后 GET /api/archives/arc-A/attachments/:attachmentId 下载；再上传一个 .exe 文件；最后向 GET /api/archives/arc-not-exist/attachments 上传
- 预期：上传返回 201，响应为 {"attachment":{...}}：attachment.attachmentId 非空、attachment.archiveId 为 "arc-A"、attachment.fileName 为 "chat-logs.xlsx"、attachment.fileType 为 "xlsx"、attachment.fileSize 为 2048；下载返回 200，响应体字节数为 2048 且响应头 Content-Disposition 为 attachment（可按档案ID下载原始文件）；上传 .exe 返回 400 且 error 为 "unsupported_file_type"；向不存在档案上传返回 404 且 error 为 "not_found"；GET /api/archives/arc-A 中 archive.attachments 长度为 1 且 fileType 为 "xlsx"

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-4](./01-requirements.md#REQ-4)

负责开发任务：
- [t1-core 实现 IM 需求线索原始档案服务（建档/上下文/附件/详情/合并拆分 + 文件持久化）](./03-work-items.md#t1-core)

<a id="AC-5"></a>
## AC-5

- 给定：已存在两个 status 为 "open" 的档案 arc-A（含 AC-3/AC-4 追加的上下文与附件）与 arc-B（含至少 1 条上下文消息 ctx-b1 和 1 个附件 att-b1），且服务已写入 ./data 持久化文件
- 当：重启服务进程后 GET /api/archives/arc-A；随后 POST /api/archives/arc-A/merge 请求体 {"sourceArchiveId":"arc-B"}；再对已合并的 arc-B 发起 POST /api/archives/arc-B/merge（以 arc-A 为 source）
- 预期：重启后 GET /api/archives/arc-A 返回 200 且档案数据与重启前一致（archiveId、status "open"、contextMessages 与 attachments 完整保留，持久化生效）；merge 返回 200，响应 archive.history 中含一条 action 为 "merge" 且 detail 含 "arc-B" 的记录，archive.contextMessages 与 archive.attachments 包含 arc-B 原有的 ctx-b1/att-b1 且位于 arc-A 原有条目之后，响应 sourceArchive.archiveId 为 "arc-B" 且 sourceArchive.status 为 "merged"；GET /api/archives/arc-B 返回 200 且 archive.status 为 "merged"、archive.history 含 action 为 "merge" 的记录；对已 merged 的档案再次 merge 返回 409 且 error 为 "invalid_state"

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-5](./01-requirements.md#REQ-5)

负责开发任务：
- [t1-core 实现 IM 需求线索原始档案服务（建档/上下文/附件/详情/合并拆分 + 文件持久化）](./03-work-items.md#t1-core)
