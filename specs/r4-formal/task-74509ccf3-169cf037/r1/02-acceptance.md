[← 返回 Wiki 首页](./index.md)

# 验收标准

每条验收标准均按「给定 → 当发生 → 预期结果」阅读。

<a id="AC-1"></a>
## AC-1

- 给定：服务已启动，数据库为空（或该 externalMessageId 从未登记过）
- 当：用完全相同的请求体（externalMessageId、speaker、sentAt、originalText 均相同）连续调用两次 POST /api/archives
- 预期：第一次返回 201，响应为 {"archive":{...}}，archive.archiveId 非空、archive.status 为 "active"、archive.mergedInto 为 null；第二次返回 200，响应体精确为 {"archiveId":"<第一次返回的 archiveId>"}，仅含档案ID、不含 archive 正文；两次得到的档案ID完全一致

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-1](./01-requirements.md#REQ-1)

负责开发任务：
- [t1-core 实现 IM 原始档案服务（服务端 + 持久化）](./03-work-items.md#t1-core)

<a id="AC-2"></a>
## AC-2

- 给定：已通过 POST /api/archives 登记得到一个档案ID
- 当：向 POST /api/archives/:archiveId/messages 以同一批 messages（相同 externalMessageId 集合）连续追加两次
- 预期：两次均返回 200；第一次响应 addedCount 等于本批消息条数、duplicateCount 为 0；第二次响应 addedCount 为 0、duplicateCount 等于本批消息条数；随后 GET /api/archives/:archiveId 返回 200，archive.messages 数组长度等于本批条数且 externalMessageId 无重复，证明已采消息被标记不再重采

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-2](./01-requirements.md#REQ-2)

负责开发任务：
- [t1-core 实现 IM 原始档案服务（服务端 + 持久化）](./03-work-items.md#t1-core)

<a id="AC-3"></a>
## AC-3

- 给定：已通过 POST /api/archives 登记得到一个档案ID，并准备一个 N 字节文件的 Base64
- 当：调用 POST /api/archives/:archiveId/attachments 提交 {"fileName":"数据.xlsx","contentBase64":"<该文件Base64>"}，再以返回的 attachmentId 调用 GET /api/archives/:archiveId/attachments/:attachmentId
- 预期：上传返回 201，attachment.fileName 为 "数据.xlsx"、attachment.contentType 为 "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"、attachment.fileSize 等于 N；下载返回 200，响应为平铺对象且 contentBase64 解码后与上传字节逐字节一致、fileSize 等于 N；GET /api/archives/:archiveId 的 archive.attachments 数组包含该 attachmentId

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-3](./01-requirements.md#REQ-3)

负责开发任务：
- [t1-core 实现 IM 原始档案服务（服务端 + 持久化）](./03-work-items.md#t1-core)

<a id="AC-4"></a>
## AC-4

- 给定：一个档案已按顺序追加了多条上下文消息和多个附件
- 当：调用 GET /api/archives/:archiveId 查询详情；另分别对：使用不存在的档案ID调用 GET /api/archives/:archiveId、以空 originalText 调用 POST /api/archives、以扩展名不在 xls/xlsx/pdf/doc/docx/md 范围的 fileName 调用 POST /api/archives/:archiveId/attachments
- 预期：详情返回 200 且 archive.messages 与 archive.attachments 的顺序均与追加顺序一致；不存在的档案ID返回 404 {"error":"archive not found"}；空 originalText 返回 400 且响应含 error 字段；非法扩展名返回 400 且响应含 error 字段

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-4](./01-requirements.md#REQ-4)

负责开发任务：
- [t1-core 实现 IM 原始档案服务（服务端 + 持久化）](./03-work-items.md#t1-core)

<a id="AC-5"></a>
## AC-5

- 给定：存在两个均处于 "active" 状态的档案（下称源档案与目标档案，均由接口动态创建并取返回的 archiveId）
- 当：调用 POST /api/archives/:sourceArchiveId/merge，请求体 targetArchiveId 为目标档案ID；随后对目标档案中源档案迁入的部分 messageId 调用 POST /api/archives/:targetArchiveId/split
- 预期：合并返回 200，operation.operationType 为 "merge"、operation.sourceArchiveId 与 operation.targetArchiveId 分别等于请求双方档案ID；GET 源档案返回 200，archive.status 为 "merged"、archive.mergedInto 等于目标档案ID；GET 目标档案的 operations 含一条 operationType 为 "merge" 的日志且 messages 数组包含源档案原有的全部消息；拆分返回 201，operation.operationType 为 "split"，响应 archive.archiveId 为新建档案ID且其 messages 仅含被选中的 messageId，原目标档案 GET 仍返回 200 且其 operations 追加了 operationType 为 "split" 的日志

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-5](./01-requirements.md#REQ-5)

负责开发任务：
- [t1-core 实现 IM 原始档案服务（服务端 + 持久化）](./03-work-items.md#t1-core)
