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

- 服务入口固定为 src/server.js，并监听 process.env.PORT 指定的端口。
- 所有成功与业务错误响应均为 JSON，Content-Type 为 application/json; charset=utf-8。
- 申领单实体仅含 id、item、qty、applicant、status 五个字段；id 为从 1 开始递增且不复用的正整数，qty 为正整数，status 仅可为 pending、approved、rejected。
- item 与 applicant 必须为非空字符串；以 trim() 后的结果判断非空并保存 trim() 后的值；qty 只接受 JSON 数字中的正安全整数，不接受数字字符串、布尔值或自动类型转换。
- 路径参数 id 必须匹配十进制正安全整数；格式非法返回 400，格式合法但记录不存在返回 404。
- 创建接口请求体必须为合法 JSON 对象；缺字段、字段类型或取值非法、JSON 语法错误均返回 400；未声明的多余请求字段忽略且不得持久化。
- 列表始终按 id 升序返回；未提供 applicant 查询参数时返回全部，提供时按 trim() 后的申请人名称精确匹配，空白过滤值返回 400。
- 审批接口无需请求体；只有 pending 可迁移到目标状态，approved 或 rejected 上再次批准或驳回均返回 409 且不改变任何数据。
- 持久化文件固定为服务进程当前工作目录下的 data/requisitions.json，结构为 {"nextId":4,"requisitions":[...]}；启动时文件不存在则初始化为空且 nextId=1，存在则完整加载。
- 每次成功创建或审批后同步持久化实体与 nextId，采用同目录临时文件写入后原子重命名；单进程内串行处理数据变更，避免并发覆盖。
- 仅使用 Node.js 内置模块实现，不引入数据库或外部服务。
