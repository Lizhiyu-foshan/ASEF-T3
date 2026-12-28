[← 返回 Wiki 首页](./index.md)

# 验收标准

每条验收标准均按「给定 → 当发生 → 预期结果」阅读。

<a id="AC-1"></a>
## AC-1

- 给定：服务已启动并监听 process.env.PORT，持久化文件为空
- 当：POST /api/requisitions，请求体 {"item":"A4 打印纸","qty":3,"applicant":"张三"}
- 预期：返回 201，响应为 {"requisition":{...}}，内层含 id（非空字符串）、item="A4 打印纸"、qty=3、applicant="张三"、status="pending"

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-1](./01-requirements.md#REQ-1)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-2"></a>
## AC-2

- 给定：已存在两条申领单：applicant 均为“张三”的一条、applicant 为“李四”的一条
- 当：GET /api/requisitions?applicant=张三
- 预期：返回 200，响应为 {"requisitions":[...]}，数组长度为 1，且唯一元素 applicant="张三"；GET /api/requisitions?status=pending 等未定义参数被忽略，返回全部记录（数组长度为 2）

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-2](./01-requirements.md#REQ-2)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-3"></a>
## AC-3

- 给定：已存在一条 status="pending"、id="1" 的申领单
- 当：先 POST /api/requisitions/1/approve（不带请求体），成功后再次 POST /api/requisitions/1/approve 与 POST /api/requisitions/1/reject
- 预期：第一次返回 200 且响应 {"requisition":{...}} 内 status="approved"；第二次 approve 返回 409 {"error":"requisition already decided"}；随后的 reject 也返回 409 {"error":"requisition already decided"}

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-3](./01-requirements.md#REQ-3)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-4"></a>
## AC-4

- 给定：持久化文件中已写入一条 status="approved"、id="1" 的申领单，服务进程重启
- 当：重启后依次 GET /api/requisitions/1 与 POST /api/requisitions/1/reject
- 预期：GET 返回 200 且 status="approved"（数据与状态完整保留）；reject 返回 409（状态机不因重启而重置）；GET /api/requisitions/999 返回 404 {"error":"requisition not found"}

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-4](./01-requirements.md#REQ-4)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-5"></a>
## AC-5

- 给定：服务已启动
- 当：分别 POST /api/requisitions：{"item":"","qty":1,"applicant":"张三"}；{"item":"笔","qty":0,"applicant":"张三"}；{"item":"笔","qty":1.5,"applicant":"张三"}；{"item":"笔","qty":1}
- 预期：四种情况均返回 400，响应为 {"error":"<说明文字>"}；且不产生任何新申领单记录

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-5](./01-requirements.md#REQ-5)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)
