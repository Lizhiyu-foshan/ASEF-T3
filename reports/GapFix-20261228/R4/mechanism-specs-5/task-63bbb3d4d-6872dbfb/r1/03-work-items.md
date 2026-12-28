[← 返回 Wiki 首页](./index.md)

# 任务拆分与写域边界

每个任务只允许写自己 writeScope 的目录，禁止越界写其他目录或共享清单文件。

<a id="t1-core"></a>
## t1-core：实现申领登记 HTTP 接口服务（路由、校验、状态机、文件持久化）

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

- 入口文件为 src/server.js，监听 process.env.PORT（未设置时可用默认端口如 3000）
- 持久化文件位于服务运行目录下（如 <runDir>/data/requisitions.json），服务重启后数据与状态完整保留
- 参数校验为严格模式：qty 必须是 JSON 数字类型整数（大于 0，字符串 "3" 视为非法）；item/applicant 必须是非空字符串（仅空格视为非法）；缺失字段返回 400；多余未知字段忽略
- applicant 过滤为精确匹配且区分大小写
- 审批状态机：仅 pending 可审批；approved/rejected 再次审批返回 409；approve 后状态为 approved，reject 后状态为 rejected
- 所有错误响应统一为 {"error":"<说明>"} 的 JSON 对象
- 不需要前端页面、登录权限或库存扣减
