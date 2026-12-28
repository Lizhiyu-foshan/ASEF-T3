[← 返回 Wiki 首页](./index.md)

# 任务拆分与写域边界

每个任务只允许写自己 writeScope 的目录，禁止越界写其他目录或共享清单文件。

<a id="t1-core"></a>
## t1-core：实现申领 HTTP 服务与原子持久化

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

- 服务入口固定为 src/server.js，监听 process.env.PORT。
- 持久化文件固定为 process.cwd()/requisitions.json，使用单个 JSON 文件保存完整申领单数组。
- 每次成功创建、批准或驳回后，必须先写同目录临时文件再原子 rename，且持久化完成后才返回成功响应。
- 服务启动时加载持久化文件；文件不存在时从空数组开始，重启后保留所有 id、业务字段和状态。
- 请求与响应均使用 JSON；仅暴露 apiRoutes 中的五个接口，错误响应统一为仅含 error 字段的平铺对象。
