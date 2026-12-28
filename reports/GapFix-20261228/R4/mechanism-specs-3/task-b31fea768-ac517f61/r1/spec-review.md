# 内部办公文具申领登记最小 HTTP 接口服务：支持登记申领单、按申请人过滤查询、单据查询、批准/驳回审批，数据文件持久化且重启后完整保留。

- 规格包 Wiki 首页：[index.md](./index.md)（互链页面：01-requirements / 02-acceptance / 03-work-items / 04-sources）
- 机器规格：`spec.json`、`acceptance.json`、`plan.json`
- 非目标：不需要登录、鉴权或权限控制；不需要前端页面或静态资源；不需要库存扣减或库存联动；不需要删除、编辑、撤回申领单的接口；不需要分页、排序、多字段组合查询

## 验收标准（AC）
- **AC-1**：GIVEN 服务已启动（src/server.js 监听 process.env.PORT），数据存储为空 / WHEN POST /api/requisitions，请求体 {"item":"A4复印纸","qty":10,"applicant":"张三"} / THEN 返回 201，响应为平铺 JSON 对象，含字段 id=1、item="A4复印纸"、qty=10、applicant="张三"、status="pending"；随后 GET /api/requisitions 返回 {"items":[...]}，items 数组长度为 1 且第一条 status 为 "pending"
- **AC-2**：GIVEN 已创建两条申领单：id=1 applicant="张三"，id=2 applicant="李四" / WHEN GET /api/requisitions?applicant=张三 / THEN 返回 200，响应为 {"items":[...]}，items 数组长度为 1，且 items[0].applicant 为 "张三"、items[0].id 为 1；字段名 items 与 apiContract 一致
- **AC-3**：GIVEN 已创建 id=1 申领单，状态为 "pending" / WHEN POST /api/requisitions/1/approve（请求体为空或含多余字段均可） / THEN 返回 200，响应为平铺对象且 status 为 "approved"；再次 POST /api/requisitions/1/approve 或 POST /api/requisitions/1/reject 时返回 409，响应体 {"error":"申领单已审批"}
- **AC-4**：GIVEN 数据存储为空（或无 id=99 的申领单） / WHEN 分别请求 GET /api/requisitions/99、POST /api/requisitions/99/approve、POST /api/requisitions/99/reject；以及请求 GET /api/requisitions/abc / THEN ID 不存在时均返回 404，响应体 {"error":"申领单不存在"}；路径 ID 非数字（abc）返回 400，响应体 {"error":"参数非法"}
- **AC-5**：GIVEN POST /api/requisitions 请求体非法（如 {"item":"","qty":0,"applicant":"张三"} 或 {"item":"笔","qty":1.5,"applicant":"李四"}） / WHEN 依次提交上述非法请求体 / THEN 均返回 400，响应体 {"error":"参数非法"}，且不创建任何申领单；重启服务进程后，GET /api/requisitions 返回的 items 与重启前一致（含 id、status 完整保留）

## 开发任务与写域
- **t1-core**（实现申领登记 HTTP 接口服务与文件持久化）：写域 `src`；依赖 无
