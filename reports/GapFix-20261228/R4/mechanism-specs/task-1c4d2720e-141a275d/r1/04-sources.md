[← 返回 Wiki 首页](./index.md)

# 来源与原始依据追溯

## 原始依据

<a id="claim-cl-1"></a>
## cl-1（REQUIREMENT）

# 内部办公文具申领登记小接口

业务键: BK-MECH-01

请实现一个最小 HTTP 接口服务（入口 src/server.js，监听 process.env.PORT），需求如下：
1. 登记申领单：POST /api/requisitions，请求体 { item: 非空字符串, qty: 大于0整数, applicant: 非空字符串 }，创建后状态为 pending。
2. 查询：GET /api/requisitions 返回申领列表（支持 ?applicant=xxx 过滤）；GET /api/requisitions/:id 返回单个申领单。
3. 审批：POST /api/requisitions/:id/approve（批准）与 POST /api/requisitions/:id/reject（驳回）：只有 pending 状态可以审批；已审批（approved 或 rejected）的单据再次审批必须返回 409 冲突。
4. 持久化：数据写入服务运行目录下的文件，服务重启后重新启动时数据与状态完整保留。
5. 参数非法返回 400，ID 不存在返回 404。不需要登录权限、前端页面或库存扣减。

来源：
- [src-main](./04-sources.md#src-src-main)

<a id="claim-cl-clarify"></a>
## cl-clarify（ASSUMPTION）

澄清问答：
（本次未产生额外澄清问答，按需求原文合理设计并在规格中写明假设）

来源：
- [src-main](./04-sources.md#src-src-main)

## 来源原文

<a id="src-src-main"></a>
## 来源 src-main（INTAKE_EVENT）

- 出处位置：["mechanism-rehearsal-p1","biz","bk:BK-MECH-01"]
- 版本：1
- 原文摘要：# 内部办公文具申领登记小接口

业务键: BK-MECH-01

请实现一个最小 HTTP 接口服务（入口 src/server.js，监听 process.env.PORT），需求如下：
1. 登记申领单：POST /api/requisitions，请求体 { item: 非空字符串, qty: 大于0整数, applicant: 非空字符串 }，创建后状态为 pending。
2. 查询：GET /api/requisitions 返回申领列表（支持 ?applicant=xxx 过滤）；GET /api/requisitions/:id 返回单个申领单。
3. 审批：POST /api/requisitions/:id/approve（批准）与 POST /api/requisitions/:id/reject（驳回）：只有 pending 状态可以审批；已审批（approved 或 rejected）的单据再次审批必须返回 409 冲突。
4. 持久化：数据写入服务运行目录下的文件，服务重启后重新启动时数据与状态完整保留。
5. 参数非法返回 400，ID 不存在返回 404。不需要登录权限、前端页面或库存扣减。

引用该来源的原始依据：
- [cl-1](./04-sources.md#claim-cl-1)
- [cl-clarify](./04-sources.md#claim-cl-clarify)
