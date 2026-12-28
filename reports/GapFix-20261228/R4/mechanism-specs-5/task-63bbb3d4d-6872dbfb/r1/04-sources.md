[← 返回 Wiki 首页](./index.md)

# 来源与原始依据追溯

## 原始依据

<a id="claim-cl-1"></a>
## cl-1（REQUIREMENT）

# 内部办公文具申领登记小接口

业务键: BK-MECH-05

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
1. 问：POST /api/requisitions 的参数校验严格到什么程度？这直接决定哪些请求算 400：
   答：严格模式：qty 必须是 JSON 数字类型的整数（"3" 这类字符串一律 400），item/applicant 必须是非空字符串（仅空格视为非法），缺失字段返回 400，多余的未知字段忽略
2. 问：GET /api/requisitions?applicant=xxx 的过滤匹配规则是什么？
   答：精确匹配且区分大小写：applicant 字段与参数完全相等才返回

来源：
- [src-main](./04-sources.md#src-src-main)

## 来源原文

<a id="src-src-main"></a>
## 来源 src-main（INTAKE_EVENT）

- 出处位置：["mechanism-rehearsal-p5","biz","bk:BK-MECH-05"]
- 版本：1
- 原文摘要：# 内部办公文具申领登记小接口

业务键: BK-MECH-05

请实现一个最小 HTTP 接口服务（入口 src/server.js，监听 process.env.PORT），需求如下：
1. 登记申领单：POST /api/requisitions，请求体 { item: 非空字符串, qty: 大于0整数, applicant: 非空字符串 }，创建后状态为 pending。
2. 查询：GET /api/requisitions 返回申领列表（支持 ?applicant=xxx 过滤）；GET /api/requisitions/:id 返回单个申领单。
3. 审批：POST /api/requisitions/:id/approve（批准）与 POST /api/requisitions/:id/reject（驳回）：只有 pending 状态可以审批；已审批（approved 或 rejected）的单据再次审批必须返回 409 冲突。
4. 持久化：数据写入服务运行目录下的文件，服务重启后重新启动时数据与状态完整保留。
5. 参数非法返回 400，ID 不存在返回 404。不需要登录权限、前端页面或库存扣减。

引用该来源的原始依据：
- [cl-1](./04-sources.md#claim-cl-1)
- [cl-clarify](./04-sources.md#claim-cl-clarify)
