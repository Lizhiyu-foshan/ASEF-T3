[← 返回 Wiki 首页](./index.md)

# 验收标准

每条验收标准均按「给定 → 当发生 → 预期结果」阅读。

<a id="AC-1"></a>
## AC-1

- 给定：服务已启动，运行目录中不存在 requisitions.json。
- 当：向 POST /api/requisitions 发送 {"item":"黑色签字笔","qty":2,"applicant":"张三"}，随后使用响应中的 id 请求 GET /api/requisitions/:id。
- 预期：创建返回 201，响应为平铺对象且包含 id、item、qty、applicant、status 五个字段；id 为非空字符串，item="黑色签字笔"，qty=2，applicant="张三"，status="pending"；单查返回 200，响应对象与创建响应的五个字段及值完全相同。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-1](./01-requirements.md#REQ-1)

负责开发任务：
- [t1-core 实现申领 HTTP 服务与原子持久化](./03-work-items.md#t1-core)

<a id="AC-2"></a>
## AC-2

- 给定：已依次创建三张申领单，其中两张 applicant="张三"，一张 applicant="李四"。
- 当：分别请求 GET /api/requisitions 和 GET /api/requisitions?applicant=%E5%BC%A0%E4%B8%89。
- 预期：两个请求均返回 200；未过滤响应为 {"requisitions":[...]} 且 requisitions.length=3，过滤响应同样仅含 requisitions 数组字段且 requisitions.length=2；过滤结果中每项的 applicant 均为 "张三"，每项均含 id、item、qty、applicant、status 五个字段。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-2](./01-requirements.md#REQ-2)

负责开发任务：
- [t1-core 实现申领 HTTP 服务与原子持久化](./03-work-items.md#t1-core)

<a id="AC-3"></a>
## AC-3

- 给定：服务中已有 N 张申领单，且不存在 id="missing-id"。
- 当：分别提交 item=""、qty=0、qty=1.5、applicant="" 的创建请求；再分别请求 GET /api/requisitions/missing-id、POST /api/requisitions/missing-id/approve 和 POST /api/requisitions/missing-id/reject。
- 预期：四个非法创建请求均返回 400 和 {"error":"invalid requisition"}，随后查询列表时 requisitions.length 仍为 N；三个使用 missing-id 的请求均返回 404 和 {"error":"requisition not found"}。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-3](./01-requirements.md#REQ-3)

负责开发任务：
- [t1-core 实现申领 HTTP 服务与原子持久化](./03-work-items.md#t1-core)

<a id="AC-4"></a>
## AC-4

- 给定：存在两张 status="pending" 的申领单 A 和 B。
- 当：对 A 调用 approve、对 B 调用 reject；之后对 A 再调用 approve 或 reject，并对 B 再调用 approve 或 reject。
- 预期：A 的首次 approve 返回 200 且 status="approved"，B 的首次 reject 返回 200 且 status="rejected"；两张单的所有后续审批请求均返回 409 和 {"error":"requisition already processed"}，随后单查可确认 A 仍为 approved、B 仍为 rejected。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-4](./01-requirements.md#REQ-4)

负责开发任务：
- [t1-core 实现申领 HTTP 服务与原子持久化](./03-work-items.md#t1-core)

<a id="AC-5"></a>
## AC-5

- 给定：在同一 process.cwd() 下已成功创建并持久化一张 status="approved" 的单据 A 和一张 status="pending" 的单据 B，且两张单据的字段值均已记录。
- 当：终止服务后在相同目录重启，再请求 GET /api/requisitions 以及分别 GET A、B 的 /api/requisitions/:id。
- 预期：process.cwd()/requisitions.json 存在且为合法 JSON；重启后的列表返回 200，requisitions.length=2 并包含 A、B；两次单查均返回 200，id、item、qty、applicant 与重启前一致，A 的 status 仍为 "approved"，B 的 status 仍为 "pending"。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-5](./01-requirements.md#REQ-5)

负责开发任务：
- [t1-core 实现申领 HTTP 服务与原子持久化](./03-work-items.md#t1-core)
