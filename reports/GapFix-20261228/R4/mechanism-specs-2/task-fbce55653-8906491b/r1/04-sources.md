[← 返回 Wiki 首页](./index.md)

# 来源与原始依据追溯

## 原始依据

<a id="claim-cl-1"></a>
## cl-1（REQUIREMENT）

# 内部办公文具申领登记小接口

业务键: BK-MECH-02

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
1. 问：创建与查询的成功响应契约应如何约定（状态码与响应体结构）？这直接影响验收脚本对返回值和 id 的读取方式。
   答：POST /api/requisitions 返回 201 + 完整申领单对象（含服务端生成的 id、item、qty、applicant、status=pending）；GET 列表返回裸 JSON 数组；GET /:id 返回单个对象；approve/reject 返回更新后的完整对象
2. 问：第 4 条“服务运行目录下的文件”如何落地？具体指文件位置与写入时机，直接影响重启持久化验收（含异常退出场景）。
   答：在 process.cwd()（启动时所在目录）下写单个 JSON 文件，每次成功操作后立即原子写入（先写临时文件再 rename），异常退出最多丢最后一次未完成的操作

来源：
- [src-main](./04-sources.md#src-src-main)

## 来源原文

<a id="src-src-main"></a>
## 来源 src-main（INTAKE_EVENT）

- 出处位置：["mechanism-rehearsal-p2","biz","bk:BK-MECH-02"]
- 版本：1
- 原文摘要：# 内部办公文具申领登记小接口

业务键: BK-MECH-02

请实现一个最小 HTTP 接口服务（入口 src/server.js，监听 process.env.PORT），需求如下：
1. 登记申领单：POST /api/requisitions，请求体 { item: 非空字符串, qty: 大于0整数, applicant: 非空字符串 }，创建后状态为 pending。
2. 查询：GET /api/requisitions 返回申领列表（支持 ?applicant=xxx 过滤）；GET /api/requisitions/:id 返回单个申领单。
3. 审批：POST /api/requisitions/:id/approve（批准）与 POST /api/requisitions/:id/reject（驳回）：只有 pending 状态可以审批；已审批（approved 或 rejected）的单据再次审批必须返回 409 冲突。
4. 持久化：数据写入服务运行目录下的文件，服务重启后重新启动时数据与状态完整保留。
5. 参数非法返回 400，ID 不存在返回 404。不需要登录权限、前端页面或库存扣减。

引用该来源的原始依据：
- [cl-1](./04-sources.md#claim-cl-1)
- [cl-clarify](./04-sources.md#claim-cl-clarify)
