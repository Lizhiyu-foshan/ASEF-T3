[← 返回 Wiki 首页](./index.md)

# 需求与范围

## 范围说明

目标：实现 BK-MECH-01 内部办公文具申领登记最小 HTTP 服务，支持申领创建、查询、按申请人过滤、批准、驳回及重启后的数据与状态持久化。

非目标：
- 不实现登录、用户认证或权限控制。
- 不实现前端页面或静态页面服务。
- 不实现库存管理、库存扣减或库存校验。
- 不实现申领单编辑、删除、取消、分页及其他未列出的业务端点。
- 服务入口固定为 src/server.js，并监听 process.env.PORT 指定的端口。
- 所有成功与业务错误响应均为 JSON，Content-Type 为 application/json; charset=utf-8。
- 申领单实体仅含 id、item、qty、applicant、status 五个字段；id 为从 1 开始递增且不复用的正整数，qty 为正整数，status 仅可为 pending、approved、rejected。
- item 与 applicant 必须为非空字符串；以 trim() 后的结果判断非空并保存 trim() 后的值；qty 只接受 JSON 数字中的正安全整数，不接受数字字符串、布尔值或自动类型转换。
- 路径参数 id 必须匹配十进制正安全整数；格式非法返回 400，格式合法但记录不存在返回 404。
- 创建接口请求体必须为合法 JSON 对象；缺字段、字段类型或取值非法、JSON 语法错误均返回 400；未声明的多余请求字段忽略且不得持久化。
- 列表始终按 id 升序返回；未提供 applicant 查询参数时返回全部，提供时按 trim() 后的申请人名称精确匹配，空白过滤值返回 400。
- 审批接口无需请求体；只有 pending 可迁移到目标状态，approved 或 rejected 上再次批准或驳回均返回 409 且不改变任何数据。
- 持久化文件固定为服务进程当前工作目录下的 data/requisitions.json，结构为 {"nextId":4,"requisitions":[...]}；启动时文件不存在则初始化为空且 nextId=1，存在则完整加载。
- 每次成功创建或审批后同步持久化实体与 nextId，采用同目录临时文件写入后原子重命名；单进程内串行处理数据变更，避免并发覆盖。
- 仅使用 Node.js 内置模块实现，不引入数据库或外部服务。

<a id="REQ-1"></a>
## REQ-1：向 POST /api/requisitions 发送 JSON 请求体 {"item":" 钢笔 ","qty":2,"applicant":" 张三 "}。 → 返回 HTTP 201；响应精确为 {"requisition":{"id":1,"item":"钢笔","qty":2,"applicant":"张三","status":"pending"}}；随后 GET /api/requisitions/1 返回 HTTP 200 且 requisition 内容完全相同。

- 谁：业务用户
- 在什么场景：服务使用全新的空运行目录启动，尚无申领单。
- 要什么：向 POST /api/requisitions 发送 JSON 请求体 {"item":" 钢笔 ","qty":2,"applicant":" 张三 "}。 → 返回 HTTP 201；响应精确为 {"requisition":{"id":1,"item":"钢笔","qty":2,"applicant":"张三","status":"pending"}}；随后 GET /api/requisitions/1 返回 HTTP 200 且 requisition 内容完全相同。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-1](./02-acceptance.md#AC-1)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-2"></a>
## REQ-2：分别向 POST /api/requisitions 提交以下非法输入：item 缺失、空白或非字符串；qty 缺失、为 0、负数、1.5、字符串 "2" 或非安全整数；applicant 缺失、空白或非字符串；以及语法错误的 JSON。 → 每次均返回 HTTP 400 和精确响应 {"error":"invalid requisition"}；所有请求完成后 GET /api/requisitions 返回 HTTP 200 且 requisitions 为长度 0 的数组，data/requisitions.json 中不得新增任何非法记录。

- 谁：业务用户
- 在什么场景：服务当前没有任何申领单。
- 要什么：分别向 POST /api/requisitions 提交以下非法输入：item 缺失、空白或非字符串；qty 缺失、为 0、负数、1.5、字符串 "2" 或非安全整数；applicant 缺失、空白或非字符串；以及语法错误的 JSON。 → 每次均返回 HTTP 400 和精确响应 {"error":"invalid requisition"}；所有请求完成后 GET /api/requisitions 返回 HTTP 200 且 requisitions 为长度 0 的数组，data/requisitions.json 中不得新增任何非法记录。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-2](./02-acceptance.md#AC-2)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-3"></a>
## REQ-3：依次请求 GET /api/requisitions、GET /api/requisitions?applicant=张三、GET /api/requisitions/2、GET /api/requisitions/999、GET /api/requisitions/abc，以及 GET /api/requisitions?applicant=%20%20。 → 全量请求返回 HTTP 200 且 requisitions 长度 3、id 顺序为 [1,2,3]；过滤请求返回 HTTP 200 且 requisitions 长度 2、id 为 [1,2] 且 applicant 均为张三；单查 id=2 返回 HTTP 200 且 requisition.id=2、requisition.status=pending；id=999 返回 HTTP 404 和 {"error":"requisition not found"}；id=abc 返回 HTTP 400 和 {"error":"invalid id"}；空白过滤值返回 HTTP 400 和 {"error":"invalid applicant filter"}。

- 谁：业务用户
- 在什么场景：已依次创建 id=1（applicant=张三）、id=2（applicant=张三）、id=3（applicant=李四）三条申领单，状态均为 pending。
- 要什么：依次请求 GET /api/requisitions、GET /api/requisitions?applicant=张三、GET /api/requisitions/2、GET /api/requisitions/999、GET /api/requisitions/abc，以及 GET /api/requisitions?applicant=%20%20。 → 全量请求返回 HTTP 200 且 requisitions 长度 3、id 顺序为 [1,2,3]；过滤请求返回 HTTP 200 且 requisitions 长度 2、id 为 [1,2] 且 applicant 均为张三；单查 id=2 返回 HTTP 200 且 requisition.id=2、requisition.status=pending；id=999 返回 HTTP 404 和 {"error":"requisition not found"}；id=abc 返回 HTTP 400 和 {"error":"invalid id"}；空白过滤值返回 HTTP 400 和 {"error":"invalid applicant filter"}。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-3](./02-acceptance.md#AC-3)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-4"></a>
## REQ-4：先调用 POST /api/requisitions/1/approve 和 POST /api/requisitions/2/reject；再分别对 id=1 调用 reject、对 id=2 调用 approve；最后分别调用 POST /api/requisitions/999/approve 与 POST /api/requisitions/999/reject。 → 首次批准与驳回均返回 HTTP 200，且响应分别为 requisition.id=1、status=approved 与 requisition.id=2、status=rejected；两次重复审批均返回 HTTP 409 和 {"error":"requisition is not pending"}，之后单查仍分别保持 approved、rejected 且其他字段不变；两个 id=999 审批请求均返回 HTTP 404 和 {"error":"requisition not found"}。

- 谁：业务用户
- 在什么场景：存在 id=1、id=2 两张 pending 申领单，且不存在 id=999。
- 要什么：先调用 POST /api/requisitions/1/approve 和 POST /api/requisitions/2/reject；再分别对 id=1 调用 reject、对 id=2 调用 approve；最后分别调用 POST /api/requisitions/999/approve 与 POST /api/requisitions/999/reject。 → 首次批准与驳回均返回 HTTP 200，且响应分别为 requisition.id=1、status=approved 与 requisition.id=2、status=rejected；两次重复审批均返回 HTTP 409 和 {"error":"requisition is not pending"}，之后单查仍分别保持 approved、rejected 且其他字段不变；两个 id=999 审批请求均返回 HTTP 404 和 {"error":"requisition not found"}。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-4](./02-acceptance.md#AC-4)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)

<a id="REQ-5"></a>
## REQ-5：完全停止服务后在同一运行目录重新启动，请求 GET /api/requisitions 并逐条 GET /api/requisitions/:id；随后再 POST /api/requisitions 创建一条合法申领单。 → 重启后列表请求返回 HTTP 200，requisitions 长度 3 且按 id 升序；三个单查均返回 HTTP 200，id、item、qty、applicant、status 与重启前逐项一致，状态仍依次为 approved、rejected、pending；新创建请求返回 HTTP 201，requisition.id=4 且 requisition.status=pending，证明数据、审批状态和 id 序列均被持久化。

- 谁：业务用户
- 在什么场景：运行目录的 data/requisitions.json 已保存三条完整记录：id=1 为 approved、id=2 为 rejected、id=3 为 pending，且 nextId=4。
- 要什么：完全停止服务后在同一运行目录重新启动，请求 GET /api/requisitions 并逐条 GET /api/requisitions/:id；随后再 POST /api/requisitions 创建一条合法申领单。 → 重启后列表请求返回 HTTP 200，requisitions 长度 3 且按 id 升序；三个单查均返回 HTTP 200，id、item、qty、applicant、status 与重启前逐项一致，状态仍依次为 approved、rejected、pending；新创建请求返回 HTTP 201，requisition.id=4 且 requisition.status=pending，证明数据、审批状态和 id 序列均被持久化。
- 优先级：MUST
- 依据说明：由已验收条款与澄清结论归纳

相关验收标准：
- [AC-5](./02-acceptance.md#AC-5)

原始依据：
- [cl-1](./04-sources.md#claim-cl-1)
