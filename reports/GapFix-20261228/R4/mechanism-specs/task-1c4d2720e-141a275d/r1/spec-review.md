# 实现 BK-MECH-01 内部办公文具申领登记最小 HTTP 服务，支持申领创建、查询、按申请人过滤、批准、驳回及重启后的数据与状态持久化。

- 规格包 Wiki 首页：[index.md](./index.md)（互链页面：01-requirements / 02-acceptance / 03-work-items / 04-sources）
- 机器规格：`spec.json`、`acceptance.json`、`plan.json`
- 非目标：不实现登录、用户认证或权限控制。；不实现前端页面或静态页面服务。；不实现库存管理、库存扣减或库存校验。；不实现申领单编辑、删除、取消、分页及其他未列出的业务端点。

## 验收标准（AC）
- **AC-1**：GIVEN 服务使用全新的空运行目录启动，尚无申领单。 / WHEN 向 POST /api/requisitions 发送 JSON 请求体 {"item":" 钢笔 ","qty":2,"applicant":" 张三 "}。 / THEN 返回 HTTP 201；响应精确为 {"requisition":{"id":1,"item":"钢笔","qty":2,"applicant":"张三","status":"pending"}}；随后 GET /api/requisitions/1 返回 HTTP 200 且 requisition 内容完全相同。
- **AC-2**：GIVEN 服务当前没有任何申领单。 / WHEN 分别向 POST /api/requisitions 提交以下非法输入：item 缺失、空白或非字符串；qty 缺失、为 0、负数、1.5、字符串 "2" 或非安全整数；applicant 缺失、空白或非字符串；以及语法错误的 JSON。 / THEN 每次均返回 HTTP 400 和精确响应 {"error":"invalid requisition"}；所有请求完成后 GET /api/requisitions 返回 HTTP 200 且 requisitions 为长度 0 的数组，data/requisitions.json 中不得新增任何非法记录。
- **AC-3**：GIVEN 已依次创建 id=1（applicant=张三）、id=2（applicant=张三）、id=3（applicant=李四）三条申领单，状态均为 pending。 / WHEN 依次请求 GET /api/requisitions、GET /api/requisitions?applicant=张三、GET /api/requisitions/2、GET /api/requisitions/999、GET /api/requisitions/abc，以及 GET /api/requisitions?applicant=%20%20。 / THEN 全量请求返回 HTTP 200 且 requisitions 长度 3、id 顺序为 [1,2,3]；过滤请求返回 HTTP 200 且 requisitions 长度 2、id 为 [1,2] 且 applicant 均为张三；单查 id=2 返回 HTTP 200 且 requisition.id=2、requisition.status=pending；id=999 返回 HTTP 404 和 {"error":"requisition not found"}；id=abc 返回 HTTP 400 和 {"error":"invalid id"}；空白过滤值返回 HTTP 400 和 {"error":"invalid applicant filter"}。
- **AC-4**：GIVEN 存在 id=1、id=2 两张 pending 申领单，且不存在 id=999。 / WHEN 先调用 POST /api/requisitions/1/approve 和 POST /api/requisitions/2/reject；再分别对 id=1 调用 reject、对 id=2 调用 approve；最后分别调用 POST /api/requisitions/999/approve 与 POST /api/requisitions/999/reject。 / THEN 首次批准与驳回均返回 HTTP 200，且响应分别为 requisition.id=1、status=approved 与 requisition.id=2、status=rejected；两次重复审批均返回 HTTP 409 和 {"error":"requisition is not pending"}，之后单查仍分别保持 approved、rejected 且其他字段不变；两个 id=999 审批请求均返回 HTTP 404 和 {"error":"requisition not found"}。
- **AC-5**：GIVEN 运行目录的 data/requisitions.json 已保存三条完整记录：id=1 为 approved、id=2 为 rejected、id=3 为 pending，且 nextId=4。 / WHEN 完全停止服务后在同一运行目录重新启动，请求 GET /api/requisitions 并逐条 GET /api/requisitions/:id；随后再 POST /api/requisitions 创建一条合法申领单。 / THEN 重启后列表请求返回 HTTP 200，requisitions 长度 3 且按 id 升序；三个单查均返回 HTTP 200，id、item、qty、applicant、status 与重启前逐项一致，状态仍依次为 approved、rejected、pending；新创建请求返回 HTTP 201，requisition.id=4 且 requisition.status=pending，证明数据、审批状态和 id 序列均被持久化。

## 开发任务与写域
- **t1-core**（实现申领登记 HTTP 服务与文件持久化）：写域 `src`；依赖 无
