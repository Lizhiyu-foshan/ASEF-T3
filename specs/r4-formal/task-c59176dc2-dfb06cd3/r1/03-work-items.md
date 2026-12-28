[← 返回 Wiki 首页](./index.md)

# 任务拆分与写域边界

每个任务只允许写自己 writeScope 的目录，禁止越界写其他目录或共享清单文件。

<a id="t1-core"></a>
## t1-core：实现 IM 需求线索原始档案服务（建档/上下文/附件/详情/合并拆分 + 文件持久化）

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

- 持久化：档案元数据写入运行目录 ./data/archives.json（原子写：临时文件+替换），附件本体写入 ./data/attachments/<archiveId>/<attachmentId><原始扩展名>；服务重启后所有档案、上下文、附件均可完整恢复
- 幂等：POST /api/archives 以 sourceMessageId 为幂等键；同一条外部 MsgId 且请求内容完全相同时返回 200 + 既有档案，不产生重复档案；同 MsgId 但内容不同返回 409
- 上下文采集规则：上下文消息按追加顺序保存并按 msgId 去重（已采消息做标记，不再重复入库），支持后续继续接驳追加且不产生重复；采集窗口为 @消息以上最多30条且不超过48小时、下至最新（该窗口由采集方执行，服务侧保证 msgId 去重与追加顺序）
- 附件类型白名单：xlsx、xls、pdf、doc、docx、md（大小写不敏感，fileType 统一为小写扩展名）；其余扩展名返回 400
- 错误响应体统一为 {"error":"<code>","message":"<说明>"}，code 取值固定为：invalid_request / not_found / source_message_conflict / unsupported_file_type / invalid_state
- ID 规则：archiveId（arc-前缀）、attachmentId（att-前缀）、traceId（trc-前缀）由服务自动生成且全局唯一，不接受外部指定
- 顺序保证：GET 档案详情时 contextMessages 与 attachments 严格按追加顺序返回；merge/split 迁移条目时保持原相对顺序
- 追溯：merge/split 均在相关档案的 history 数组追加 {traceId, action, detail, at} 记录，action 合法取值为 "merge"、"split"；被合并档案 status 置为 "merged"，档案 status 合法取值仅 "open"、"merged"
