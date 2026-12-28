[← 返回 Wiki 首页](./index.md)

# 需求与范围

## 范围说明

目标：提供一个最小、可靠的内部办公文具申领登记 HTTP 服务，支持登记、查询、审批及跨重启的数据保留。

非目标：
- 登录、认证、鉴权或用户管理
- 前端页面或静态资源服务
- 库存管理或库存扣减
- 申领单修改、删除、批量审批及 apiRoutes 之外的业务端点
- 服务入口固定为 src/server.js，监听 process.env.PORT。
- 持久化文件固定为 process.cwd()/requisitions.json，使用单个 JSON 文件保存完整申领单数组。
- 每次成功创建、批准或驳回后，必须先写同目录临时文件再原子 rename，且持久化完成后才返回成功响应。
- 服务启动时加载持久化文件；文件不存在时从空数组开始，重启后保留所有 id、业务字段和状态。
- 请求与响应均使用 JSON；仅暴露 apiRoutes 中的五个接口，错误响应统一为仅含 error 字段的平铺对象。

<a id="REQ-1"></a>
## REQ-1：向 POST /api/requisitions 发送 {"item":"黑色签字笔","qty":2,"applicant":"张三"}，随后使用响应中的 id 请求 GET /api/requisitions/:id。 → 创建返回 201，响应为平铺对象且包含 id、item、qty、applicant、status 五个字段；id 为非空字符串，item="黑色签字笔"，qty=2，applicant="张三"，status="pending"；单查返回 200，响应对象与创建响应的五个字段及值完全相同。

- 谁：业务用户
- 在什么场景：服务已启动，运行目录中不存在 requisitions.json。
- 要什么：向 POST /api/requisitions 发送 {"item":"黑色签字笔","qty":2,"applicant":"张三"}，随后使用响应中的 id 请求 GET /api/requisitions/:id。 → 创建返回 201，响应为平铺对象且包含 id、item、qty、applicant、status 五个字段；id 为非空字符串，item="黑色签字笔"，qty=2，applicant="张三"，status="pending"；单查返回 200，响应对象与创建响应的五个字段及值完全相同。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-1](./02-acceptance.md#AC-1)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-2"></a>
## REQ-2：分别请求 GET /api/requisitions 和 GET /api/requisitions?applicant=%E5%BC%A0%E4%B8%89。 → 两个请求均返回 200；未过滤响应为 {"requisitions":[...]} 且 requisitions.length=3，过滤响应同样仅含 requisitions 数组字段且 requisitions.length=2；过滤结果中每项的 applicant 均为 "张三"，每项均含 id、item、qty、applicant、status 五个字段。

- 谁：业务用户
- 在什么场景：已依次创建三张申领单，其中两张 applicant="张三"，一张 applicant="李四"。
- 要什么：分别请求 GET /api/requisitions 和 GET /api/requisitions?applicant=%E5%BC%A0%E4%B8%89。 → 两个请求均返回 200；未过滤响应为 {"requisitions":[...]} 且 requisitions.length=3，过滤响应同样仅含 requisitions 数组字段且 requisitions.length=2；过滤结果中每项的 applicant 均为 "张三"，每项均含 id、item、qty、applicant、status 五个字段。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-2](./02-acceptance.md#AC-2)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-3"></a>
## REQ-3：分别提交 item=""、qty=0、qty=1.5、applicant="" 的创建请求；再分别请求 GET /api/requisitions/missing-id、POST /api/requisitions/missing-id/approve 和 POST /api/requisitions/missing-id/reject。 → 四个非法创建请求均返回 400 和 {"error":"invalid requisition"}，随后查询列表时 requisitions.length 仍为 N；三个使用 missing-id 的请求均返回 404 和 {"error":"requisition not found"}。

- 谁：业务用户
- 在什么场景：服务中已有 N 张申领单，且不存在 id="missing-id"。
- 要什么：分别提交 item=""、qty=0、qty=1.5、applicant="" 的创建请求；再分别请求 GET /api/requisitions/missing-id、POST /api/requisitions/missing-id/approve 和 POST /api/requisitions/missing-id/reject。 → 四个非法创建请求均返回 400 和 {"error":"invalid requisition"}，随后查询列表时 requisitions.length 仍为 N；三个使用 missing-id 的请求均返回 404 和 {"error":"requisition not found"}。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-3](./02-acceptance.md#AC-3)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-4"></a>
## REQ-4：对 A 调用 approve、对 B 调用 reject；之后对 A 再调用 approve 或 reject，并对 B 再调用 approve 或 reject。 → A 的首次 approve 返回 200 且 status="approved"，B 的首次 reject 返回 200 且 status="rejected"；两张单的所有后续审批请求均返回 409 和 {"error":"requisition already processed"}，随后单查可确认 A 仍为 approved、B 仍为 rejected。

- 谁：业务用户
- 在什么场景：存在两张 status="pending" 的申领单 A 和 B。
- 要什么：对 A 调用 approve、对 B 调用 reject；之后对 A 再调用 approve 或 reject，并对 B 再调用 approve 或 reject。 → A 的首次 approve 返回 200 且 status="approved"，B 的首次 reject 返回 200 且 status="rejected"；两张单的所有后续审批请求均返回 409 和 {"error":"requisition already processed"}，随后单查可确认 A 仍为 approved、B 仍为 rejected。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-4](./02-acceptance.md#AC-4)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-5"></a>
## REQ-5：终止服务后在相同目录重启，再请求 GET /api/requisitions 以及分别 GET A、B 的 /api/requisitions/:id。 → process.cwd()/requisitions.json 存在且为合法 JSON；重启后的列表返回 200，requisitions.length=2 并包含 A、B；两次单查均返回 200，id、item、qty、applicant 与重启前一致，A 的 status 仍为 "approved"，B 的 status 仍为 "pending"。

- 谁：业务用户
- 在什么场景：在同一 process.cwd() 下已成功创建并持久化一张 status="approved" 的单据 A 和一张 status="pending" 的单据 B，且两张单据的字段值均已记录。
- 要什么：终止服务后在相同目录重启，再请求 GET /api/requisitions 以及分别 GET A、B 的 /api/requisitions/:id。 → process.cwd()/requisitions.json 存在且为合法 JSON；重启后的列表返回 200，requisitions.length=2 并包含 A、B；两次单查均返回 200，id、item、qty、applicant 与重启前一致，A 的 status 仍为 "approved"，B 的 status 仍为 "pending"。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-5](./02-acceptance.md#AC-5)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)
