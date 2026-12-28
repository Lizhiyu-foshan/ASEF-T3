# 提供一个内部办公文具申领登记的最小 HTTP 接口服务：可创建申领单、按申请人查询、按 ID 查询单个申领单，并对 pending 状态的申领单执行批准/驳回，数据持久化到本地文件，服务重启后数据与状态完整保留。

- 规格包 Wiki 首页：[index.md](./index.md)（互链页面：01-requirements / 02-acceptance / 03-work-items / 04-sources）
- 机器规格：`spec.json`、`acceptance.json`、`plan.json`
- 非目标：不实现登录、鉴权、权限或任何用户体系；不实现任何前端页面或静态资源；不实现库存扣减、库存查询或任何库存联动；不实现删除、修改（编辑）、撤销申领单的接口；不实现审批人记录、审批意见、通知、导出报表等附加功能；不引入数据库，只使用本地文件持久化

## 验收标准（AC）
- **AC-1**：GIVEN 服务已启动并监听 process.env.PORT，持久化文件为空 / WHEN POST /api/requisitions，请求体 {"item":"A4 打印纸","qty":3,"applicant":"张三"} / THEN 返回 201，响应为 {"requisition":{...}}，内层含 id（非空字符串）、item="A4 打印纸"、qty=3、applicant="张三"、status="pending"
- **AC-2**：GIVEN 已存在两条申领单：applicant 均为“张三”的一条、applicant 为“李四”的一条 / WHEN GET /api/requisitions?applicant=张三 / THEN 返回 200，响应为 {"requisitions":[...]}，数组长度为 1，且唯一元素 applicant="张三"；GET /api/requisitions?status=pending 等未定义参数被忽略，返回全部记录（数组长度为 2）
- **AC-3**：GIVEN 已存在一条 status="pending"、id="1" 的申领单 / WHEN 先 POST /api/requisitions/1/approve（不带请求体），成功后再次 POST /api/requisitions/1/approve 与 POST /api/requisitions/1/reject / THEN 第一次返回 200 且响应 {"requisition":{...}} 内 status="approved"；第二次 approve 返回 409 {"error":"requisition already decided"}；随后的 reject 也返回 409 {"error":"requisition already decided"}
- **AC-4**：GIVEN 持久化文件中已写入一条 status="approved"、id="1" 的申领单，服务进程重启 / WHEN 重启后依次 GET /api/requisitions/1 与 POST /api/requisitions/1/reject / THEN GET 返回 200 且 status="approved"（数据与状态完整保留）；reject 返回 409（状态机不因重启而重置）；GET /api/requisitions/999 返回 404 {"error":"requisition not found"}
- **AC-5**：GIVEN 服务已启动 / WHEN 分别 POST /api/requisitions：{"item":"","qty":1,"applicant":"张三"}；{"item":"笔","qty":0,"applicant":"张三"}；{"item":"笔","qty":1.5,"applicant":"张三"}；{"item":"笔","qty":1} / THEN 四种情况均返回 400，响应为 {"error":"<说明文字>"}；且不产生任何新申领单记录

## 开发任务与写域
- **t1-core**（实现申领登记 HTTP 服务与文件持久化）：写域 `src`；依赖 无
