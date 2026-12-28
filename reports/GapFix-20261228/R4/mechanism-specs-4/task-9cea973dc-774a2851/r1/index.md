# 规格包概览与导航

- 项目：mechanism-rehearsal-p4
- 版本：1

## 目标

提供一个内部办公文具申领登记的最小 HTTP 接口服务：可创建申领单、按申请人查询、按 ID 查询单个申领单，并对 pending 状态的申领单执行批准/驳回，数据持久化到本地文件，服务重启后数据与状态完整保留。

## 非目标

- 不实现登录、鉴权、权限或任何用户体系
- 不实现任何前端页面或静态资源
- 不实现库存扣减、库存查询或任何库存联动
- 不实现删除、修改（编辑）、撤销申领单的接口
- 不实现审批人记录、审批意见、通知、导出报表等附加功能
- 不引入数据库，只使用本地文件持久化
- 入口文件必须为 src/server.js，必须监听 process.env.PORT
- 数据必须写入服务运行目录下的文件（如 data/requisitions.json），服务重启后数据与状态完整保留
- 创建申领单的请求体仅接受 item（非空字符串）、qty（大于 0 的整数）、applicant（非空字符串），其余情况返回 400
- approve/reject 的请求体可选且忽略其内容，只校验 ID 与单据状态
- GET /api/requisitions 忽略未定义的查询参数（如 ?status=xxx），仅支持 ?applicant=xxx 过滤
- 只有 pending 状态可以审批；对 approved 或 rejected 的单据再次审批返回 409
- 参数非法返回 400，ID 不存在返回 404，重复审批返回 409
- 错误响应统一为 JSON 对象，形如 {"error":"<说明文字>"}

## 页面导航

| 页面 | 导读 |
| --- | --- |
| [需求与范围](./01-requirements.md) | 查看目标范围、逐条需求及其原始依据。 |
| [验收标准](./02-acceptance.md) | 按给定、当发生、预期结果核对验收条件。 |
| [任务拆分](./03-work-items.md) | 查看开发任务、依赖关系与读写边界。 |
| [来源与原始依据](./04-sources.md) | 追溯事实、需求claim与来源原文。 |

## 核心验收标准

- [AC-1](./02-acceptance.md#AC-1)：返回 201，响应为 {"requisition":{...}}，内层含 id（非空字符串）、item="A4 打印纸"、qty=3、applicant="张三"、status="pending"
- [AC-2](./02-acceptance.md#AC-2)：返回 200，响应为 {"requisitions":[...]}，数组长度为 1，且唯一元素 applicant="张三"；GET /api/requisitions?status=pending 等未定义参数被忽略，返回全部记录（数组长度为 2）
- [AC-3](./02-acceptance.md#AC-3)：第一次返回 200 且响应 {"requisition":{...}} 内 status="approved"；第二次 approve 返回 409 {"error":"requisition already decided"}；随后的 reject 也返回 409 {"error":"requisition already decided"}
- [AC-4](./02-acceptance.md#AC-4)：GET 返回 200 且 status="approved"（数据与状态完整保留）；reject 返回 409（状态机不因重启而重置）；GET /api/requisitions/999 返回 404 {"error":"requisition not found"}
- [AC-5](./02-acceptance.md#AC-5)：四种情况均返回 400，响应为 {"error":"<说明文字>"}；且不产生任何新申领单记录

## 开发任务

- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)
