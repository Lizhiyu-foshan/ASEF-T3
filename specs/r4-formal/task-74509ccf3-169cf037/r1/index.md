# 规格包概览与导航

- 项目：formal-r4-normal-im2-proj
- 版本：1

## 目标

提供 IM 原始档案 HTTP 服务：登记@机器人那条消息形成可追溯原始档案（原文、发言人、发送时间、按外部消息ID去重幂等），归档同一话题的相关 IM 上下文消息（已采消息标记去重、可继续接驳追加不重复），以 JSON 方式存取附件文件本体（保存真实字节并自动记录大小/类型），并支持按档案ID查询完整原始档案（含上下文与附件清单）及档案合并/拆分并保留变更追溯记录。元数据与附件本体持久化到运行目录，服务重启后不丢失。

## 非目标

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

## 页面导航

| 页面 | 导读 |
| --- | --- |
| [需求与范围](./01-requirements.md) | 查看目标范围、逐条需求及其原始依据。 |
| [验收标准](./02-acceptance.md) | 按给定、当发生、预期结果核对验收条件。 |
| [任务拆分](./03-work-items.md) | 查看开发任务、依赖关系与读写边界。 |
| [来源与原始依据](./04-sources.md) | 追溯事实、需求claim与来源原文。 |

## 核心验收标准

- [AC-1](./02-acceptance.md#AC-1)：第一次返回 201，响应为 {"archive":{...}}，archive.archiveId 非空、archive.status 为 "active"、archive.mergedInto 为 null；第二次返回 200，响应体精确为 {"archiveId":"<第一次返回的 archiveId>"}，仅含档案ID、不含 archive 正文；两次得到的档案ID完全一致
- [AC-2](./02-acceptance.md#AC-2)：两次均返回 200；第一次响应 addedCount 等于本批消息条数、duplicateCount 为 0；第二次响应 addedCount 为 0、duplicateCount 等于本批消息条数；随后 GET /api/archives/:archiveId 返回 200，archive.messages 数组长度等于本批条数且 externalMessageId 无重复，证明已采消息被标记不再重采
- [AC-3](./02-acceptance.md#AC-3)：上传返回 201，attachment.fileName 为 "数据.xlsx"、attachment.contentType 为 "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"、attachment.fileSize 等于 N；下载返回 200，响应为平铺对象且 contentBase64 解码后与上传字节逐字节一致、fileSize 等于 N；GET /api/archives/:archiveId 的 archive.attachments 数组包含该 attachmentId
- [AC-4](./02-acceptance.md#AC-4)：详情返回 200 且 archive.messages 与 archive.attachments 的顺序均与追加顺序一致；不存在的档案ID返回 404 {"error":"archive not found"}；空 originalText 返回 400 且响应含 error 字段；非法扩展名返回 400 且响应含 error 字段
- [AC-5](./02-acceptance.md#AC-5)：合并返回 200，operation.operationType 为 "merge"、operation.sourceArchiveId 与 operation.targetArchiveId 分别等于请求双方档案ID；GET 源档案返回 200，archive.status 为 "merged"、archive.mergedInto 等于目标档案ID；GET 目标档案的 operations 含一条 operationType 为 "merge" 的日志且 messages 数组包含源档案原有的全部消息；拆分返回 201，operation.operationType 为 "split"，响应 archive.archiveId 为新建档案ID且其 messages 仅含被选中的 messageId，原目标档案 GET 仍返回 200 且其 operations 追加了 operationType 为 "split" 的日志

## 开发任务

- [t1-core 实现 IM 原始档案服务（服务端 + 持久化）](./03-work-items.md#t1-core)
