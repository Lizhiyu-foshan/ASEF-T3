[← 返回 Wiki 首页](./index.md)

# 任务拆分与写域边界

每个任务只允许写自己 writeScope 的目录，禁止越界写其他目录或共享清单文件。

<a id="t1-core"></a>
## t1-core：实现 IM 原始档案服务（服务端 + 持久化）

- 允许写（writeScope）：src
- 允许读（readScope）：src
- 前置依赖：无

负责验收：
- [AC-1](./02-acceptance.md#AC-1)
- [AC-2](./02-acceptance.md#AC-2)
- [AC-3](./02-acceptance.md#AC-3)
- [AC-4](./02-acceptance.md#AC-4)
- [AC-5](./02-acceptance.md#AC-5)

## 全局约束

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
