[← 返回 Wiki 首页](./index.md)

# 验收标准

每条验收标准均按「给定 → 当发生 → 预期结果」阅读。

<a id="AC-1"></a>
## AC-1

- 给定：服务使用全新的空运行目录启动，尚无申领单。
- 当：向 POST /api/requisitions 发送 JSON 请求体 {"item":" 钢笔 ","qty":2,"applicant":" 张三 "}。
- 预期：返回 HTTP 201；响应精确为 {"requisition":{"id":1,"item":"钢笔","qty":2,"applicant":"张三","status":"pending"}}；随后 GET /api/requisitions/1 返回 HTTP 200 且 requisition 内容完全相同。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-1](./01-requirements.md#REQ-1)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-2"></a>
## AC-2

- 给定：服务当前没有任何申领单。
- 当：分别向 POST /api/requisitions 提交以下非法输入：item 缺失、空白或非字符串；qty 缺失、为 0、负数、1.5、字符串 "2" 或非安全整数；applicant 缺失、空白或非字符串；以及语法错误的 JSON。
- 预期：每次均返回 HTTP 400 和精确响应 {"error":"invalid requisition"}；所有请求完成后 GET /api/requisitions 返回 HTTP 200 且 requisitions 为长度 0 的数组，data/requisitions.json 中不得新增任何非法记录。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-2](./01-requirements.md#REQ-2)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-3"></a>
## AC-3

- 给定：已依次创建 id=1（applicant=张三）、id=2（applicant=张三）、id=3（applicant=李四）三条申领单，状态均为 pending。
- 当：依次请求 GET /api/requisitions、GET /api/requisitions?applicant=张三、GET /api/requisitions/2、GET /api/requisitions/999、GET /api/requisitions/abc，以及 GET /api/requisitions?applicant=%20%20。
- 预期：全量请求返回 HTTP 200 且 requisitions 长度 3、id 顺序为 [1,2,3]；过滤请求返回 HTTP 200 且 requisitions 长度 2、id 为 [1,2] 且 applicant 均为张三；单查 id=2 返回 HTTP 200 且 requisition.id=2、requisition.status=pending；id=999 返回 HTTP 404 和 {"error":"requisition not found"}；id=abc 返回 HTTP 400 和 {"error":"invalid id"}；空白过滤值返回 HTTP 400 和 {"error":"invalid applicant filter"}。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-3](./01-requirements.md#REQ-3)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-4"></a>
## AC-4

- 给定：存在 id=1、id=2 两张 pending 申领单，且不存在 id=999。
- 当：先调用 POST /api/requisitions/1/approve 和 POST /api/requisitions/2/reject；再分别对 id=1 调用 reject、对 id=2 调用 approve；最后分别调用 POST /api/requisitions/999/approve 与 POST /api/requisitions/999/reject。
- 预期：首次批准与驳回均返回 HTTP 200，且响应分别为 requisition.id=1、status=approved 与 requisition.id=2、status=rejected；两次重复审批均返回 HTTP 409 和 {"error":"requisition is not pending"}，之后单查仍分别保持 approved、rejected 且其他字段不变；两个 id=999 审批请求均返回 HTTP 404 和 {"error":"requisition not found"}。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-4](./01-requirements.md#REQ-4)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)

<a id="AC-5"></a>
## AC-5

- 给定：运行目录的 data/requisitions.json 已保存三条完整记录：id=1 为 approved、id=2 为 rejected、id=3 为 pending，且 nextId=4。
- 当：完全停止服务后在同一运行目录重新启动，请求 GET /api/requisitions 并逐条 GET /api/requisitions/:id；随后再 POST /api/requisitions 创建一条合法申领单。
- 预期：重启后列表请求返回 HTTP 200，requisitions 长度 3 且按 id 升序；三个单查均返回 HTTP 200，id、item、qty、applicant、status 与重启前逐项一致，状态仍依次为 approved、rejected、pending；新创建请求返回 HTTP 201，requisition.id=4 且 requisition.status=pending，证明数据、审批状态和 id 序列均被持久化。

检查命令：（默认测试）｜阶段：M8｜判定方式：RULE｜强制项：是

对应需求：
- [REQ-5](./01-requirements.md#REQ-5)

负责开发任务：
- [t1-core 实现申领登记 HTTP 服务与文件持久化](./03-work-items.md#t1-core)
