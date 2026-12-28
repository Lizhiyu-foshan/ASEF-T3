# 规格包概览与导航

- 项目：mechanism-rehearsal-p5
- 版本：1

## 目标

提供一个最小 HTTP 申领登记接口服务（入口 src/server.js，监听 process.env.PORT），支持办公文具申领单的登记、查询、审批（批准/驳回）与文件持久化。

## 非目标

- 不需要任何登录、鉴权或权限控制
- 不需要前端页面或静态资源服务
- 不做库存扣减或库存管理
- 不提供删除、修改申领单的接口
- 不提供申领单分页、模糊搜索或按状态过滤
- 不使用数据库，仅做本地文件持久化
- 入口文件为 src/server.js，监听 process.env.PORT（未设置时可用默认端口如 3000）
- 持久化文件位于服务运行目录下（如 <runDir>/data/requisitions.json），服务重启后数据与状态完整保留
- 参数校验为严格模式：qty 必须是 JSON 数字类型整数（大于 0，字符串 "3" 视为非法）；item/applicant 必须是非空字符串（仅空格视为非法）；缺失字段返回 400；多余未知字段忽略
- applicant 过滤为精确匹配且区分大小写
- 审批状态机：仅 pending 可审批；approved/rejected 再次审批返回 409；approve 后状态为 approved，reject 后状态为 rejected
- 所有错误响应统一为 {"error":"<说明>"} 的 JSON 对象
- 不需要前端页面、登录权限或库存扣减

## 页面导航

| 页面 | 导读 |
| --- | --- |
| [需求与范围](./01-requirements.md) | 查看目标范围、逐条需求及其原始依据。 |
| [验收标准](./02-acceptance.md) | 按给定、当发生、预期结果核对验收条件。 |
| [任务拆分](./03-work-items.md) | 查看开发任务、依赖关系与读写边界。 |
| [来源与原始依据](./04-sources.md) | 追溯事实、需求claim与来源原文。 |

## 核心验收标准

- [AC-1](./02-acceptance.md#AC-1)：返回 201，响应为平铺对象且包含 id(正整数)、item="A4 纸"、qty=2、applicant="张三"、status="pending"；随后 GET /api/requisitions 返回 200 且 body.requisitions 为长度 1 的数组，其中元素 status="pending"
- [AC-2](./02-acceptance.md#AC-2)：四种情况均返回 400，且响应体为 {"error":"<说明>"} 形式的 JSON 对象（含 error 字符串字段）；这些请求不产生任何新申领单
- [AC-3](./02-acceptance.md#AC-3)：返回 200，body.requisitions 仅含 applicant 完全等于 "张三" 的那条（长度 1）；GET /api/requisitions?applicant=张三3 与 ?applicant=张三3（大小写/后缀不同）均返回 {"requisitions":[]} 且状态码 200
- [AC-4](./02-acceptance.md#AC-4)：第一次返回 200 且 status="approved"；第二次返回 409 且响应体 {"error":"requisition not pending"}；另对 id=1 再调用 POST /api/requisitions/1/reject 也返回 409（rejected 同样不可再审批）
- [AC-5](./02-acceptance.md#AC-5)：前两者返回 404 且响应体 {"error":"requisition not found"}；重启后 GET /api/requisitions/1 返回 200 且 status="rejected"，所有原有申领单数据与状态完整保留

## 开发任务

- [t1-core 实现申领登记 HTTP 接口服务（路由、校验、状态机、文件持久化）](./03-work-items.md#t1-core)
