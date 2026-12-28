# 提供一个最小 HTTP 申领登记接口服务（入口 src/server.js，监听 process.env.PORT），支持办公文具申领单的登记、查询、审批（批准/驳回）与文件持久化。

- 规格包 Wiki 首页：[index.md](./index.md)（互链页面：01-requirements / 02-acceptance / 03-work-items / 04-sources）
- 机器规格：`spec.json`、`acceptance.json`、`plan.json`
- 非目标：不需要任何登录、鉴权或权限控制；不需要前端页面或静态资源服务；不做库存扣减或库存管理；不提供删除、修改申领单的接口；不提供申领单分页、模糊搜索或按状态过滤；不使用数据库，仅做本地文件持久化

## 验收标准（AC）
- **AC-1**：GIVEN 服务已启动，无任何前置申领单 / WHEN POST /api/requisitions，请求体 {"item":"A4 纸","qty":2,"applicant":"张三"} / THEN 返回 201，响应为平铺对象且包含 id(正整数)、item="A4 纸"、qty=2、applicant="张三"、status="pending"；随后 GET /api/requisitions 返回 200 且 body.requisitions 为长度 1 的数组，其中元素 status="pending"
- **AC-2**：GIVEN 服务已启动 / WHEN 分别 POST /api/requisitions：qty 为字符串 "3"；qty 为 0；item 为 "   "（仅空格）；缺失 applicant / THEN 四种情况均返回 400，且响应体为 {"error":"<说明>"} 形式的 JSON 对象（含 error 字符串字段）；这些请求不产生任何新申领单
- **AC-3**：GIVEN 已存在 applicant 分别为 "张三" 与 "李四" 的两条申领单 / WHEN GET /api/requisitions?applicant=张三 / THEN 返回 200，body.requisitions 仅含 applicant 完全等于 "张三" 的那条（长度 1）；GET /api/requisitions?applicant=张三3 与 ?applicant=张三3（大小写/后缀不同）均返回 {"requisitions":[]} 且状态码 200
- **AC-4**：GIVEN 已存在 status="pending" 的申领单 id=1 / WHEN POST /api/requisitions/1/approve，随后再次 POST /api/requisitions/1/approve / THEN 第一次返回 200 且 status="approved"；第二次返回 409 且响应体 {"error":"requisition not pending"}；另对 id=1 再调用 POST /api/requisitions/1/reject 也返回 409（rejected 同样不可再审批）
- **AC-5**：GIVEN 服务已启动；不存在 id=999 的申领单 / WHEN 分别请求 GET /api/requisitions/999、POST /api/requisitions/999/approve；另外对 pending 的 id=1 调用 POST /api/requisitions/1/reject 后重启服务并 GET /api/requisitions/1 / THEN 前两者返回 404 且响应体 {"error":"requisition not found"}；重启后 GET /api/requisitions/1 返回 200 且 status="rejected"，所有原有申领单数据与状态完整保留

## 开发任务与写域
- **t1-core**（实现申领登记 HTTP 接口服务（路由、校验、状态机、文件持久化））：写域 `src`；依赖 无
