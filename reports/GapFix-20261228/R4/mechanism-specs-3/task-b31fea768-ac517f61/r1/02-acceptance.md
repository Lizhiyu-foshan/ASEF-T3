[← 返回 Wiki 首页](./index.md)

# 验收标准

每条验收标准均按「给定 → 当发生 → 预期结果」阅读。

<a id="AC-1"></a>
## AC-1

- 给定：服务已启动（src/server.js 监听 process.env.PORT），数据存储为空
- 当：POST /api/requisitions，请求体 {"item":"A4复印纸","qty":10,"applicant":"张三"}
- 预期：返回 201，响应为平铺 JSON 对象，含字段 id=1、item="A4复印纸"、qty=10、applicant="张三"、status="pending"；随后 GET /api/requisitions 返回 {"items":[...]}，items 数组长度为 1 且第一条 status 为 "pending"

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-1](./01-requirements.md#REQ-1)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-2"></a>
## AC-2

- 给定：已创建两条申领单：id=1 applicant="张三"，id=2 applicant="李四"
- 当：GET /api/requisitions?applicant=张三
- 预期：返回 200，响应为 {"items":[...]}，items 数组长度为 1，且 items[0].applicant 为 "张三"、items[0].id 为 1；字段名 items 与 apiContract 一致

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-2](./01-requirements.md#REQ-2)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-3"></a>
## AC-3

- 给定：已创建 id=1 申领单，状态为 "pending"
- 当：POST /api/requisitions/1/approve（请求体为空或含多余字段均可）
- 预期：返回 200，响应为平铺对象且 status 为 "approved"；再次 POST /api/requisitions/1/approve 或 POST /api/requisitions/1/reject 时返回 409，响应体 {"error":"申领单已审批"}

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-3](./01-requirements.md#REQ-3)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-4"></a>
## AC-4

- 给定：数据存储为空（或无 id=99 的申领单）
- 当：分别请求 GET /api/requisitions/99、POST /api/requisitions/99/approve、POST /api/requisitions/99/reject；以及请求 GET /api/requisitions/abc
- 预期：ID 不存在时均返回 404，响应体 {"error":"申领单不存在"}；路径 ID 非数字（abc）返回 400，响应体 {"error":"参数非法"}

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-4](./01-requirements.md#REQ-4)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-5"></a>
## AC-5

- 给定：POST /api/requisitions 请求体非法（如 {"item":"","qty":0,"applicant":"张三"} 或 {"item":"笔","qty":1.5,"applicant":"李四"}）
- 当：依次提交上述非法请求体
- 预期：均返回 400，响应体 {"error":"参数非法"}，且不创建任何申领单；重启服务进程后，GET /api/requisitions 返回的 items 与重启前一致（含 id、status 完整保留）

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-5](./01-requirements.md#REQ-5)

负责开发任务：
- [t1-core 实现申领登记 HTTP 接口服务与文件持久化](./03-work-items.md#t1-core)
