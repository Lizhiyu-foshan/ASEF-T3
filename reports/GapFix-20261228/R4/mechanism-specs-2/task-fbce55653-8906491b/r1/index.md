# 规格包概览与导航

- 项目：mechanism-rehearsal-p2
- 版本：1

## 目标

提供一个最小、可靠的内部办公文具申领登记 HTTP 服务，支持登记、查询、审批及跨重启的数据保留。

## 非目标

- 登录、认证、鉴权或用户管理
- 前端页面或静态资源服务
- 库存管理或库存扣减
- 申领单修改、删除、批量审批及 apiRoutes 之外的业务端点
- 服务入口固定为 src/server.js，监听 process.env.PORT。
- 持久化文件固定为 process.cwd()/requisitions.json，使用单个 JSON 文件保存完整申领单数组。
- 每次成功创建、批准或驳回后，必须先写同目录临时文件再原子 rename，且持久化完成后才返回成功响应。
- 服务启动时加载持久化文件；文件不存在时从空数组开始，重启后保留所有 id、业务字段和状态。
- 请求与响应均使用 JSON；仅暴露 apiRoutes 中的五个接口，错误响应统一为仅含 error 字段的平铺对象。

## 页面导航

| 页面 | 导读 |
| --- | --- |
| [需求与范围](./01-requirements.md) | 查看目标范围、逐条需求及其原始依据。 |
| [验收标准](./02-acceptance.md) | 按给定、当发生、预期结果核对验收条件。 |
| [任务拆分](./03-work-items.md) | 查看开发任务、依赖关系与读写边界。 |
| [来源与原始依据](./04-sources.md) | 追溯事实、需求claim与来源原文。 |

## 核心验收标准

- [AC-1](./02-acceptance.md#AC-1)：创建返回 201，响应为平铺对象且包含 id、item、qty、applicant、status 五个字段；id 为非空字符串，item="黑色签字笔"，qty=2，applicant="张三"，status="pending"；单查返回 200，响应对象与创建响应的五个字段及值完全相同。
- [AC-2](./02-acceptance.md#AC-2)：两个请求均返回 200；未过滤响应为 {"requisitions":[...]} 且 requisitions.length=3，过滤响应同样仅含 requisitions 数组字段且 requisitions.length=2；过滤结果中每项的 applicant 均为 "张三"，每项均含 id、item、qty、applicant、status 五个字段。
- [AC-3](./02-acceptance.md#AC-3)：四个非法创建请求均返回 400 和 {"error":"invalid requisition"}，随后查询列表时 requisitions.length 仍为 N；三个使用 missing-id 的请求均返回 404 和 {"error":"requisition not found"}。
- [AC-4](./02-acceptance.md#AC-4)：A 的首次 approve 返回 200 且 status="approved"，B 的首次 reject 返回 200 且 status="rejected"；两张单的所有后续审批请求均返回 409 和 {"error":"requisition already processed"}，随后单查可确认 A 仍为 approved、B 仍为 rejected。
- [AC-5](./02-acceptance.md#AC-5)：process.cwd()/requisitions.json 存在且为合法 JSON；重启后的列表返回 200，requisitions.length=2 并包含 A、B；两次单查均返回 200，id、item、qty、applicant 与重启前一致，A 的 status 仍为 "approved"，B 的 status 仍为 "pending"。

## 开发任务

- [t1-core 实现申领 HTTP 服务与原子持久化](./03-work-items.md#t1-core)
