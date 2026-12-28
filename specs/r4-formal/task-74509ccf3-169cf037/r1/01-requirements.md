[← 返回 Wiki 首页](./index.md)

# 需求与范围

## 范围说明

目标：提供 IM 原始档案 HTTP 服务：登记@机器人那条消息形成可追溯原始档案（原文、发言人、发送时间、按外部消息ID去重幂等），归档同一话题的相关 IM 上下文消息（已采消息标记去重、可继续接驳追加不重复），以 JSON 方式存取附件文件本体（保存真实字节并自动记录大小/类型），并支持按档案ID查询完整原始档案（含上下文与附件清单）及档案合并/拆分并保留变更追溯记录。元数据与附件本体持久化到运行目录，服务重启后不丢失。

非目标：
- 不实现 IM 渠道对接、机器人消息推送或实时订阅（消息由调用方提交到本服务）
- 不实现自动上下文采集与筛选逻辑（含『@信息以上30条且不超过48小时、下至最新』的窗口采集与通过大模型筛选转化——该规则由外部采集方执行，本服务只提供已采消息标记去重与接驳追加存储能力，规则原文已在业务来源中照录留存）
- 不解析/转换附件内容（Excel/Pdf/Word/Md 内容提取），仅保存并返回原始字节
- 不实现用户认证、鉴权与多租户
- 不提供档案物理删除功能（合并/拆分后原档案始终保留可查）
- 入口为 src/server.js，监听 process.env.PORT
- 所有接口均为 JSON 契约：附件上传请求体含 fileName 与 contentBase64，下载响应对称返回含 fileSize 与 contentBase64 的 JSON；禁止 multipart/form-data
- 档案元数据、上下文消息、操作日志持久化到运行目录 data/ 下；附件本体以真实字节保存到运行目录（如 data/attachments/），服务重启后全部可恢复
- 档案登记按 externalMessageId 去重幂等：重复提交返回 200 且仅含原档案ID，不含档案正文
- 同一档案内已采集的上下文消息按 externalMessageId 标记去重，重复追加不产生重复存储，支持持续接驳追加
- 参数不合法（如 originalText/speaker 为空、sentAt 缺失、contentBase64 非法、附件扩展名不在 Excel/Pdf/Word/Md 范围）返回 400；查询不存在的档案ID或附件返回 404；对非 active 档案执行合并返回 409
- 档案ID由服务自动生成，全局唯一
- 档案详情中上下文消息与附件清单按追加顺序返回
- 附件扩展名白名单：xls/xlsx/pdf/doc/docx/md，服务按扩展名推导 contentType
- 档案状态枚举仅两种精确拼写：active、merged

<a id="REQ-1"></a>
## REQ-1：用完全相同的请求体（externalMessageId、speaker、sentAt、originalText 均相同）连续调用两次 POST /api/archives → 第一次返回 201，响应为 {"archive":{...}}，archive.archiveId 非空、archive.status 为 "active"、archive.mergedInto 为 null；第二次返回 200，响应体精确为 {"archiveId":"<第一次返回的 archiveId>"}，仅含档案ID、不含 archive 正文；两次得到的档案ID完全一致

- 谁：业务用户
- 在什么场景：服务已启动，数据库为空（或该 externalMessageId 从未登记过）
- 要什么：用完全相同的请求体（externalMessageId、speaker、sentAt、originalText 均相同）连续调用两次 POST /api/archives → 第一次返回 201，响应为 {"archive":{...}}，archive.archiveId 非空、archive.status 为 "active"、archive.mergedInto 为 null；第二次返回 200，响应体精确为 {"archiveId":"<第一次返回的 archiveId>"}，仅含档案ID、不含 archive 正文；两次得到的档案ID完全一致
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-1](./02-acceptance.md#AC-1)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-2"></a>
## REQ-2：向 POST /api/archives/:archiveId/messages 以同一批 messages（相同 externalMessageId 集合）连续追加两次 → 两次均返回 200；第一次响应 addedCount 等于本批消息条数、duplicateCount 为 0；第二次响应 addedCount 为 0、duplicateCount 等于本批消息条数；随后 GET /api/archives/:archiveId 返回 200，archive.messages 数组长度等于本批条数且 externalMessageId 无重复，证明已采消息被标记不再重采

- 谁：业务用户
- 在什么场景：已通过 POST /api/archives 登记得到一个档案ID
- 要什么：向 POST /api/archives/:archiveId/messages 以同一批 messages（相同 externalMessageId 集合）连续追加两次 → 两次均返回 200；第一次响应 addedCount 等于本批消息条数、duplicateCount 为 0；第二次响应 addedCount 为 0、duplicateCount 等于本批消息条数；随后 GET /api/archives/:archiveId 返回 200，archive.messages 数组长度等于本批条数且 externalMessageId 无重复，证明已采消息被标记不再重采
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-2](./02-acceptance.md#AC-2)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-3"></a>
## REQ-3：调用 POST /api/archives/:archiveId/attachments 提交 {"fileName":"数据.xlsx","contentBase64":"<该文件Base64>"}，再以返回的 attachmentId 调用 GET /api/archives/:archiveId/attachments/:attachmentId → 上传返回 201，attachment.fileName 为 "数据.xlsx"、attachment.contentType 为 "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"、attachment.fileSize 等于 N；下载返回 200，响应为平铺对象且 contentBase64 解码后与上传字节逐字节一致、fileSize 等于 N；GET /api/archives/:archiveId 的 archive.attachments 数组包含该 attachmentId

- 谁：业务用户
- 在什么场景：已通过 POST /api/archives 登记得到一个档案ID，并准备一个 N 字节文件的 Base64
- 要什么：调用 POST /api/archives/:archiveId/attachments 提交 {"fileName":"数据.xlsx","contentBase64":"<该文件Base64>"}，再以返回的 attachmentId 调用 GET /api/archives/:archiveId/attachments/:attachmentId → 上传返回 201，attachment.fileName 为 "数据.xlsx"、attachment.contentType 为 "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"、attachment.fileSize 等于 N；下载返回 200，响应为平铺对象且 contentBase64 解码后与上传字节逐字节一致、fileSize 等于 N；GET /api/archives/:archiveId 的 archive.attachments 数组包含该 attachmentId
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-3](./02-acceptance.md#AC-3)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-4"></a>
## REQ-4：调用 GET /api/archives/:archiveId 查询详情；另分别对：使用不存在的档案ID调用 GET /api/archives/:archiveId、以空 originalText 调用 POST /api/archives、以扩展名不在 xls/xlsx/pdf/doc/docx/md 范围的 fileName 调用 POST /api/archives/:archiveId/attachments → 详情返回 200 且 archive.messages 与 archive.attachments 的顺序均与追加顺序一致；不存在的档案ID返回 404 {"error":"archive not found"}；空 originalText 返回 400 且响应含 error 字段；非法扩展名返回 400 且响应含 error 字段

- 谁：业务用户
- 在什么场景：一个档案已按顺序追加了多条上下文消息和多个附件
- 要什么：调用 GET /api/archives/:archiveId 查询详情；另分别对：使用不存在的档案ID调用 GET /api/archives/:archiveId、以空 originalText 调用 POST /api/archives、以扩展名不在 xls/xlsx/pdf/doc/docx/md 范围的 fileName 调用 POST /api/archives/:archiveId/attachments → 详情返回 200 且 archive.messages 与 archive.attachments 的顺序均与追加顺序一致；不存在的档案ID返回 404 {"error":"archive not found"}；空 originalText 返回 400 且响应含 error 字段；非法扩展名返回 400 且响应含 error 字段
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-4](./02-acceptance.md#AC-4)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-5"></a>
## REQ-5：调用 POST /api/archives/:sourceArchiveId/merge，请求体 targetArchiveId 为目标档案ID；随后对目标档案中源档案迁入的部分 messageId 调用 POST /api/archives/:targetArchiveId/split → 合并返回 200，operation.operationType 为 "merge"、operation.sourceArchiveId 与 operation.targetArchiveId 分别等于请求双方档案ID；GET 源档案返回 200，archive.status 为 "merged"、archive.mergedInto 等于目标档案ID；GET 目标档案的 operations 含一条 operationType 为 "merge" 的日志且 messages 数组包含源档案原有的全部消息；拆分返回 201，operation.operationType 为 "split"，响应 archive.archiveId 为新建档案ID且其 messages 仅含被选中的 messageId，原目标档案 GET 仍返回 200 且其 operations 追加了 operationType 为 "split" 的日志

- 谁：业务用户
- 在什么场景：存在两个均处于 "active" 状态的档案（下称源档案与目标档案，均由接口动态创建并取返回的 archiveId）
- 要什么：调用 POST /api/archives/:sourceArchiveId/merge，请求体 targetArchiveId 为目标档案ID；随后对目标档案中源档案迁入的部分 messageId 调用 POST /api/archives/:targetArchiveId/split → 合并返回 200，operation.operationType 为 "merge"、operation.sourceArchiveId 与 operation.targetArchiveId 分别等于请求双方档案ID；GET 源档案返回 200，archive.status 为 "merged"、archive.mergedInto 等于目标档案ID；GET 目标档案的 operations 含一条 operationType 为 "merge" 的日志且 messages 数组包含源档案原有的全部消息；拆分返回 201，operation.operationType 为 "split"，响应 archive.archiveId 为新建档案ID且其 messages 仅含被选中的 messageId，原目标档案 GET 仍返回 200 且其 operations 追加了 operationType 为 "split" 的日志
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-5](./02-acceptance.md#AC-5)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)
