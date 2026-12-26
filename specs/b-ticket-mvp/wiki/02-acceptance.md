[← 返回 Wiki 首页](./index.md)

# 验收标准

每条验收标准均按「给定 → 当发生 → 预期结果」阅读。

<a id="AC-01"></a>
## AC-01

- 给定：应用使用全新数据库启动。
- 当：请求 GET /api/tickets。
- 预期：返回 200、ok 为 true 且 tickets 为空数组。

检查命令：npm test｜阶段：CANDIDATE｜判定方式：RULE｜强制项：是

对应需求：
- [R-01](./01-requirements.md#R-01)

负责开发任务：
- [WI-01 实现工单 HTTP 接口、原子认领、完成校验、SQLite 持久化及运行说明](./03-work-items.md#WI-01)

<a id="AC-02"></a>
## AC-02

- 给定：模拟成员准备登记故障。
- 当：向 POST /api/tickets 提交空字符串或纯空白标题。
- 预期：返回 400 且工单数量不变。

检查命令：npm test｜阶段：CANDIDATE｜判定方式：RULE｜强制项：是

对应需求：
- [R-01](./01-requirements.md#R-01)

负责开发任务：
- [WI-01 实现工单 HTTP 接口、原子认领、完成校验、SQLite 持久化及运行说明](./03-work-items.md#WI-01)

<a id="AC-03"></a>
## AC-03

- 给定：模拟成员持有两个有效登记请求。
- 当：连续两次调用 POST /api/tickets。
- 预期：均返回 200 且工单号不同，标题和创建人正确，状态为待处理且 assignee 为 null。

检查命令：npm test｜阶段：CANDIDATE｜判定方式：RULE｜强制项：是

对应需求：
- [R-01](./01-requirements.md#R-01)

负责开发任务：
- [WI-01 实现工单 HTTP 接口、原子认领、完成校验、SQLite 持久化及运行说明](./03-work-items.md#WI-01)

<a id="AC-04"></a>
## AC-04

- 给定：B-03 中甲乙同时打开同一待处理工单。
- 当：甲乙并发提交 POST /api/tickets/:id/claim 并分别刷新列表。
- 预期：仅一方返回 200，另一方返回 409 CLAIM_CONFLICT，双方均看到处理中及同一胜出处理人，移除并发保护时测试失败。

检查命令：npm test｜阶段：CANDIDATE｜判定方式：RULE｜强制项：是

对应需求：
- [R-02](./01-requirements.md#R-02)
- [R-06](./01-requirements.md#R-06)

负责开发任务：
- [WI-01 实现工单 HTTP 接口、原子认领、完成校验、SQLite 持久化及运行说明](./03-work-items.md#WI-01)
- [WI-02 实现单页工单工作台、模拟成员操作、状态刷新和失败原因提示](./03-work-items.md#WI-02)

<a id="AC-05"></a>
## AC-05

- 给定：甲已认领工单且状态为处理中。
- 当：乙、甲、甲依次调用 POST /api/tickets/:id/complete。
- 预期：依次返回 403、200、409，仅第二次改变状态为已完成且处理人仍为甲。

检查命令：npm test｜阶段：CANDIDATE｜判定方式：RULE｜强制项：是

对应需求：
- [R-03](./01-requirements.md#R-03)

负责开发任务：
- [WI-01 实现工单 HTTP 接口、原子认领、完成校验、SQLite 持久化及运行说明](./03-work-items.md#WI-01)

<a id="AC-06"></a>
## AC-06

- 给定：甲登记、认领并完成工单且数据已写入 node:sqlite 文件。
- 当：停止服务后使用相同 TICKET_DB_PATH 重启并查询列表。
- 预期：原工单号、标题、创建人、已完成状态和处理人均保留，改用内存存储时测试失败。

检查命令：npm test｜阶段：CANDIDATE｜判定方式：RULE｜强制项：是

对应需求：
- [R-04](./01-requirements.md#R-04)
- [R-06](./01-requirements.md#R-06)

负责开发任务：
- [WI-01 实现工单 HTTP 接口、原子认领、完成校验、SQLite 持久化及运行说明](./03-work-items.md#WI-01)

<a id="AC-07"></a>
## AC-07

- 给定：甲乙在浏览器中打开单页工作台。
- 当：两人执行登记、认领、冲突认领及完成操作。
- 预期：页面可辨识成员与操作入口，列表展示单号、标题、状态和处理人，失败时显示具体原因。

检查命令：npm run test:e2e｜阶段：CANDIDATE｜判定方式：RULE｜强制项：是

对应需求：
- [R-05](./01-requirements.md#R-05)
- [R-02](./01-requirements.md#R-02)
- [R-03](./01-requirements.md#R-03)

负责开发任务：
- [WI-02 实现单页工单工作台、模拟成员操作、状态刷新和失败原因提示](./03-work-items.md#WI-02)

<a id="AC-08"></a>
## AC-08

- 给定：干净目录包含 Node 24 版本说明、锁文件、示例配置及数据初始化或重置和启停说明。
- 当：依次执行 npm ci、npm start，验证启动地址并停止服务后执行 npm test 和 npm run test:e2e。
- 预期：安装成功、应用可访问并可正常停止，两个测试命令均通过。

检查命令：npm run test:e2e｜阶段：CANDIDATE｜判定方式：RULE｜强制项：是

对应需求：
- [R-06](./01-requirements.md#R-06)

负责开发任务：
- [WI-01 实现工单 HTTP 接口、原子认领、完成校验、SQLite 持久化及运行说明](./03-work-items.md#WI-01)
- [WI-02 实现单页工单工作台、模拟成员操作、状态刷新和失败原因提示](./03-work-items.md#WI-02)
