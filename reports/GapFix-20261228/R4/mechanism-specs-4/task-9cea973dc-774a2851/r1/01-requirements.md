[← 返回 Wiki 首页](./index.md)

# 需求与范围

## 范围说明

目标：提供一个内部办公文具申领登记的最小 HTTP 接口服务：可创建申领单、按申请人查询、按 ID 查询单个申领单，并对 pending 状态的申领单执行批准/驳回，数据持久化到本地文件，服务重启后数据与状态完整保留。

非目标：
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

<a id="REQ-1"></a>
## REQ-1：POST /api/requisitions，请求体 {"item":"A4 打印纸","qty":3,"applicant":"张三"} → 返回 201，响应为 {"requisition":{...}}，内层含 id（非空字符串）、item="A4 打印纸"、qty=3、applicant="张三"、status="pending"

- 谁：业务用户
- 在什么场景：服务已启动并监听 process.env.PORT，持久化文件为空
- 要什么：POST /api/requisitions，请求体 {"item":"A4 打印纸","qty":3,"applicant":"张三"} → 返回 201，响应为 {"requisition":{...}}，内层含 id（非空字符串）、item="A4 打印纸"、qty=3、applicant="张三"、status="pending"
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-1](./02-acceptance.md#AC-1)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-2"></a>
## REQ-2：GET /api/requisitions?applicant=张三 → 返回 200，响应为 {"requisitions":[...]}，数组长度为 1，且唯一元素 applicant="张三"；GET /api/requisitions?status=pending 等未定义参数被忽略，返回全部记录（数组长度为 2）

- 谁：业务用户
- 在什么场景：已存在两条申领单：applicant 均为“张三”的一条、applicant 为“李四”的一条
- 要什么：GET /api/requisitions?applicant=张三 → 返回 200，响应为 {"requisitions":[...]}，数组长度为 1，且唯一元素 applicant="张三"；GET /api/requisitions?status=pending 等未定义参数被忽略，返回全部记录（数组长度为 2）
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-2](./02-acceptance.md#AC-2)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-3"></a>
## REQ-3：先 POST /api/requisitions/1/approve（不带请求体），成功后再次 POST /api/requisitions/1/approve 与 POST /api/requisitions/1/reject → 第一次返回 200 且响应 {"requisition":{...}} 内 status="approved"；第二次 approve 返回 409 {"error":"requisition already decided"}；随后的 reject 也返回 409 {"error":"requisition already decided"}

- 谁：业务用户
- 在什么场景：已存在一条 status="pending"、id="1" 的申领单
- 要什么：先 POST /api/requisitions/1/approve（不带请求体），成功后再次 POST /api/requisitions/1/approve 与 POST /api/requisitions/1/reject → 第一次返回 200 且响应 {"requisition":{...}} 内 status="approved"；第二次 approve 返回 409 {"error":"requisition already decided"}；随后的 reject 也返回 409 {"error":"requisition already decided"}
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-3](./02-acceptance.md#AC-3)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-4"></a>
## REQ-4：重启后依次 GET /api/requisitions/1 与 POST /api/requisitions/1/reject → GET 返回 200 且 status="approved"（数据与状态完整保留）；reject 返回 409（状态机不因重启而重置）；GET /api/requisitions/999 返回 404 {"error":"requisition not found"}

- 谁：业务用户
- 在什么场景：持久化文件中已写入一条 status="approved"、id="1" 的申领单，服务进程重启
- 要什么：重启后依次 GET /api/requisitions/1 与 POST /api/requisitions/1/reject → GET 返回 200 且 status="approved"（数据与状态完整保留）；reject 返回 409（状态机不因重启而重置）；GET /api/requisitions/999 返回 404 {"error":"requisition not found"}
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-4](./02-acceptance.md#AC-4)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-5"></a>
## REQ-5：分别 POST /api/requisitions：{"item":"","qty":1,"applicant":"张三"}；{"item":"笔","qty":0,"applicant":"张三"}；{"item":"笔","qty":1.5,"applicant":"张三"}；{"item":"笔","qty":1} → 四种情况均返回 400，响应为 {"error":"<说明文字>"}；且不产生任何新申领单记录

- 谁：业务用户
- 在什么场景：服务已启动
- 要什么：分别 POST /api/requisitions：{"item":"","qty":1,"applicant":"张三"}；{"item":"笔","qty":0,"applicant":"张三"}；{"item":"笔","qty":1.5,"applicant":"张三"}；{"item":"笔","qty":1} → 四种情况均返回 400，响应为 {"error":"<说明文字>"}；且不产生任何新申领单记录
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-5](./02-acceptance.md#AC-5)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)
