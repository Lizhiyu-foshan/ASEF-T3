[← 返回 Wiki 首页](./index.md)

# 任务拆分与写域边界

每个任务只允许写自己 writeScope 的目录，禁止越界写其他目录或共享清单文件。

<a id="t1-core"></a>
## t1-core：实现申领登记 HTTP 接口服务与文件持久化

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

- 入口文件为 src/server.js，监听 process.env.PORT（未设置时可默认 3000）
- 申领单 ID 为自增整数，从 1 开始
- 持久化文件写入服务运行目录（进程 cwd）下，服务重启后数据与状态完整保留，并保证自增 ID 不回退
- approve/reject 接口忽略请求体：body 为空或含多余字段均不校验、不报错，直接按路径 ID 执行
- 路径中的 :id 非数字视为参数非法，返回 400
- 参数非法（item/qty/applicant 非法、:id 非数字）返回 400；ID 不存在返回 404；对已审批单据再次审批返回 409
- 响应 Content-Type 为 application/json
