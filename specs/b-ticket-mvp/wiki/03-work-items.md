[← 返回 Wiki 首页](./index.md)

# 任务拆分与写域边界

每个任务只允许写自己 writeScope 的目录，禁止越界写其他目录或共享清单文件。

<a id="WI-01"></a>
## WI-01：实现工单 HTTP 接口、原子认领、完成校验、SQLite 持久化及运行说明

- 允许写（writeScope）：src
- 允许读（readScope）：src、package.json、package-lock.json、test
- 前置依赖：无

负责验收：
- [AC-01](./02-acceptance.md#AC-01)
- [AC-02](./02-acceptance.md#AC-02)
- [AC-03](./02-acceptance.md#AC-03)
- [AC-04](./02-acceptance.md#AC-04)
- [AC-05](./02-acceptance.md#AC-05)
- [AC-06](./02-acceptance.md#AC-06)
- [AC-08](./02-acceptance.md#AC-08)

<a id="WI-02"></a>
## WI-02：实现单页工单工作台、模拟成员操作、状态刷新和失败原因提示

- 允许写（writeScope）：web
- 允许读（readScope）：web、src、package.json、test
- 前置依赖：无

负责验收：
- [AC-04](./02-acceptance.md#AC-04)
- [AC-07](./02-acceptance.md#AC-07)
- [AC-08](./02-acceptance.md#AC-08)

## 全局约束

- 限定单团队模拟成员，无真实登录，状态流固定为待处理→处理中→已完成。
- GET /api/tickets → 200 {ok:true,tickets:[...]}。
- POST /api/tickets {title,creator} 在 title.trim() 为空时返回 400，否则返回 200 {ok:true,ticket:{id,title,status:'待处理',creator,assignee:null}}。
- POST /api/tickets/:id/claim {member} 对未认领工单返回 200 {ok:true,ticket:{assignee:member,status:'处理中'}}，已认领时返回 409 {ok:false,code:'CLAIM_CONFLICT',ticket}。
- POST /api/tickets/:id/complete {member} 仅在 status 为处理中且 assignee===member 时返回 200 并设置 status 为已完成，处理中非认领人返回 403，状态不符返回 409。
- 运行时固定为 Node 24，使用内置 node:sqlite 本地文件数据库，PORT 默认 4173，TICKET_DB_PATH 默认 data/tickets.db。
- 初始化器预置 package.json，start=node src/server.js，test=node --test test/b-protected.test.js，test:e2e=node test/e2e-browser.mjs。
- 实现方禁止修改 package.json 和 test/，写入范围仅限各工作项指定的 src 或 web，根目录锁文件由初始化环境提供。
- 并发保护移除必须导致并发认领测试失败，文件存储替换为内存存储必须导致重启保留测试失败。
- 干净目录须支持 npm ci、npm start、npm test、npm run test:e2e，并提供运行时版本、锁文件、示例配置、数据初始化或重置说明、启动地址与停止方法。
