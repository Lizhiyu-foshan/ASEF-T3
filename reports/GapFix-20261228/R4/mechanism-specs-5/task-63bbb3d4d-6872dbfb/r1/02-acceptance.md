[← 返回 Wiki 首页](./index.md)

# 验收标准

每条验收标准均按「给定 → 当发生 → 预期结果」阅读。

<a id="AC-1"></a>
## AC-1

- 给定：服务已启动，无任何前置申领单
- 当：POST /api/requisitions，请求体 {"item":"A4 纸","qty":2,"applicant":"张三"}
- 预期：返回 201，响应为平铺对象且包含 id(正整数)、item="A4 纸"、qty=2、applicant="张三"、status="pending"；随后 GET /api/requisitions 返回 200 且 body.requisitions 为长度 1 的数组，其中元素 status="pending"

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-1](./01-requirements.md#REQ-1)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务（路由、校验、状态机、文件持久化）](./03-work-items.md#t1-core)

<a id="AC-2"></a>
## AC-2

- 给定：服务已启动
- 当：分别 POST /api/requisitions：qty 为字符串 "3"；qty 为 0；item 为 "   "（仅空格）；缺失 applicant
- 预期：四种情况均返回 400，且响应体为 {"error":"<说明>"} 形式的 JSON 对象（含 error 字符串字段）；这些请求不产生任何新申领单

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-2](./01-requirements.md#REQ-2)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务（路由、校验、状态机、文件持久化）](./03-work-items.md#t1-core)

<a id="AC-3"></a>
## AC-3

- 给定：已存在 applicant 分别为 "张三" 与 "李四" 的两条申领单
- 当：GET /api/requisitions?applicant=张三
- 预期：返回 200，body.requisitions 仅含 applicant 完全等于 "张三" 的那条（长度 1）；GET /api/requisitions?applicant=张三3 与 ?applicant=张三3（大小写/后缀不同）均返回 {"requisitions":[]} 且状态码 200

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-3](./01-requirements.md#REQ-3)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务（路由、校验、状态机、文件持久化）](./03-work-items.md#t1-core)

<a id="AC-4"></a>
## AC-4

- 给定：已存在 status="pending" 的申领单 id=1
- 当：POST /api/requisitions/1/approve，随后再次 POST /api/requisitions/1/approve
- 预期：第一次返回 200 且 status="approved"；第二次返回 409 且响应体 {"error":"requisition not pending"}；另对 id=1 再调用 POST /api/requisitions/1/reject 也返回 409（rejected 同样不可再审批）

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-4](./01-requirements.md#REQ-4)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务（路由、校验、状态机、文件持久化）](./03-work-items.md#t1-core)

<a id="AC-5"></a>
## AC-5

- 给定：服务已启动；不存在 id=999 的申领单
- 当：分别请求 GET /api/requisitions/999、POST /api/requisitions/999/approve；另外对 pending 的 id=1 调用 POST /api/requisitions/1/reject 后重启服务并 GET /api/requisitions/1
- 预期：前两者返回 404 且响应体 {"error":"requisition not found"}；重启后 GET /api/requisitions/1 返回 200 且 status="rejected"，所有原有申领单数据与状态完整保留

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-5](./01-requirements.md#REQ-5)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务（路由、校验、状态机、文件持久化）](./03-work-items.md#t1-core)
