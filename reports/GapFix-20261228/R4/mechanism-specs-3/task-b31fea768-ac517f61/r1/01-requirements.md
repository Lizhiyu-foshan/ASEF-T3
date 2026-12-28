[← 返回 Wiki 首页](./index.md)

# 需求与范围

## 范围说明

目标：内部办公文具申领登记最小 HTTP 接口服务：支持登记申领单、按申请人过滤查询、单据查询、批准/驳回审批，数据文件持久化且重启后完整保留。

非目标：
- 不需要登录、鉴权或权限控制
- 不需要前端页面或静态资源
- 不需要库存扣减或库存联动
- 不需要删除、编辑、撤回申领单的接口
- 不需要分页、排序、多字段组合查询
- 入口文件为 src/server.js，监听 process.env.PORT（未设置时可默认 3000）
- 申领单 ID 为自增整数，从 1 开始
- 持久化文件写入服务运行目录（进程 cwd）下，服务重启后数据与状态完整保留，并保证自增 ID 不回退
- approve/reject 接口忽略请求体：body 为空或含多余字段均不校验、不报错，直接按路径 ID 执行
- 路径中的 :id 非数字视为参数非法，返回 400
- 参数非法（item/qty/applicant 非法、:id 非数字）返回 400；ID 不存在返回 404；对已审批单据再次审批返回 409
- 响应 Content-Type 为 application/json

<a id="REQ-1"></a>
## REQ-1：POST /api/requisitions，请求体 {"item":"A4复印纸","qty":10,"applicant":"张三"} → 返回 201，响应为平铺 JSON 对象，含字段 id=1、item="A4复印纸"、qty=10、applicant="张三"、status="pending"；随后 GET /api/requisitions 返回 {"items":[...]}，items 数组长度为 1 且第一条 status 为 "pending"

- 谁：业务用户
- 在什么场景：服务已启动（src/server.js 监听 process.env.PORT），数据存储为空
- 要什么：POST /api/requisitions，请求体 {"item":"A4复印纸","qty":10,"applicant":"张三"} → 返回 201，响应为平铺 JSON 对象，含字段 id=1、item="A4复印纸"、qty=10、applicant="张三"、status="pending"；随后 GET /api/requisitions 返回 {"items":[...]}，items 数组长度为 1 且第一条 status 为 "pending"
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-1](./02-acceptance.md#AC-1)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-2"></a>
## REQ-2：GET /api/requisitions?applicant=张三 → 返回 200，响应为 {"items":[...]}，items 数组长度为 1，且 items[0].applicant 为 "张三"、items[0].id 为 1；字段名 items 与 apiContract 一致

- 谁：业务用户
- 在什么场景：已创建两条申领单：id=1 applicant="张三"，id=2 applicant="李四"
- 要什么：GET /api/requisitions?applicant=张三 → 返回 200，响应为 {"items":[...]}，items 数组长度为 1，且 items[0].applicant 为 "张三"、items[0].id 为 1；字段名 items 与 apiContract 一致
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-2](./02-acceptance.md#AC-2)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-3"></a>
## REQ-3：POST /api/requisitions/1/approve（请求体为空或含多余字段均可） → 返回 200，响应为平铺对象且 status 为 "approved"；再次 POST /api/requisitions/1/approve 或 POST /api/requisitions/1/reject 时返回 409，响应体 {"error":"申领单已审批"}

- 谁：业务用户
- 在什么场景：已创建 id=1 申领单，状态为 "pending"
- 要什么：POST /api/requisitions/1/approve（请求体为空或含多余字段均可） → 返回 200，响应为平铺对象且 status 为 "approved"；再次 POST /api/requisitions/1/approve 或 POST /api/requisitions/1/reject 时返回 409，响应体 {"error":"申领单已审批"}
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-3](./02-acceptance.md#AC-3)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-4"></a>
## REQ-4：分别请求 GET /api/requisitions/99、POST /api/requisitions/99/approve、POST /api/requisitions/99/reject；以及请求 GET /api/requisitions/abc → ID 不存在时均返回 404，响应体 {"error":"申领单不存在"}；路径 ID 非数字（abc）返回 400，响应体 {"error":"参数非法"}

- 谁：业务用户
- 在什么场景：数据存储为空（或无 id=99 的申领单）
- 要什么：分别请求 GET /api/requisitions/99、POST /api/requisitions/99/approve、POST /api/requisitions/99/reject；以及请求 GET /api/requisitions/abc → ID 不存在时均返回 404，响应体 {"error":"申领单不存在"}；路径 ID 非数字（abc）返回 400，响应体 {"error":"参数非法"}
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-4](./02-acceptance.md#AC-4)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-5"></a>
## REQ-5：依次提交上述非法请求体 → 均返回 400，响应体 {"error":"参数非法"}，且不创建任何申领单；重启服务进程后，GET /api/requisitions 返回的 items 与重启前一致（含 id、status 完整保留）

- 谁：业务用户
- 在什么场景：POST /api/requisitions 请求体非法（如 {"item":"","qty":0,"applicant":"张三"} 或 {"item":"笔","qty":1.5,"applicant":"李四"}）
- 要什么：依次提交上述非法请求体 → 均返回 400，响应体 {"error":"参数非法"}，且不创建任何申领单；重启服务进程后，GET /api/requisitions 返回的 items 与重启前一致（含 id、status 完整保留）
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-5](./02-acceptance.md#AC-5)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)
