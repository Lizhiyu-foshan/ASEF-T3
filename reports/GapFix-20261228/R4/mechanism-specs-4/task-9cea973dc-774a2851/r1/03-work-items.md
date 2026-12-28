[← 返回 Wiki 首页](./index.md)

# 任务拆分与写域边界

每个任务只允许写自己 writeScope 的目录，禁止越界写其他目录或共享清单文件。

<a id="t1-core"></a>
## t1-core：实现申领登记 HTTP 服务与文件持久化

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

- 入口文件必须为 src/server.js，必须监听 process.env.PORT
- 数据必须写入服务运行目录下的文件（如 data/requisitions.json），服务重启后数据与状态完整保留
- 创建申领单的请求体仅接受 item（非空字符串）、qty（大于 0 的整数）、applicant（非空字符串），其余情况返回 400
- approve/reject 的请求体可选且忽略其内容，只校验 ID 与单据状态
- GET /api/requisitions 忽略未定义的查询参数（如 ?status=xxx），仅支持 ?applicant=xxx 过滤
- 只有 pending 状态可以审批；对 approved 或 rejected 的单据再次审批返回 409
- 参数非法返回 400，ID 不存在返回 404，重复审批返回 409
- 错误响应统一为 JSON 对象，形如 {"error":"<说明文字>"}
