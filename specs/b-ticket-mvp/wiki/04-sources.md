[← 返回 Wiki 首页](./index.md)

# 来源与原始依据追溯

## 原始依据

<a id="claim-C-01"></a>
## C-01（FACT）

群成员希望登记故障后能够查看谁在处理。

来源：
- [sig-a7163cd873d21d6c59619380](./04-sources.md#src-sig-a7163cd873d21d6c59619380)

<a id="claim-C-02"></a>
## C-02（REQUIREMENT）

单团队模拟成员无需真实登录即可登记工单，初始列表为空，标题不能为空，工单号唯一。

来源：
- [clarif-operator-confirmed](./04-sources.md#src-clarif-operator-confirmed)
- [proposal-b-fixed-acceptance](./04-sources.md#src-proposal-b-fixed-acceptance)

<a id="claim-C-03"></a>
## C-03（REQUIREMENT）

工单按待处理、处理中、已完成的顺序流转，每单最多一位处理人。

来源：
- [clarif-operator-confirmed](./04-sources.md#src-clarif-operator-confirmed)

<a id="claim-C-04"></a>
## C-04（REQUIREMENT）

B-03 要求并发认领仅一人成功，另一人收到冲突提示，刷新后双方看到同一处理人。

来源：
- [clarif-operator-confirmed](./04-sources.md#src-clarif-operator-confirmed)
- [proposal-b-fixed-acceptance](./04-sources.md#src-proposal-b-fixed-acceptance)

<a id="claim-C-05"></a>
## C-05（REQUIREMENT）

仅认领人可将处理中的工单标为已完成。

来源：
- [clarif-operator-confirmed](./04-sources.md#src-clarif-operator-confirmed)

<a id="claim-C-06"></a>
## C-06（REQUIREMENT）

使用 Node 24 内置 node:sqlite 和本地文件数据库，重启后保留工单、状态与处理人。

来源：
- [clarif-operator-confirmed](./04-sources.md#src-clarif-operator-confirmed)
- [proposal-b-fixed-acceptance](./04-sources.md#src-proposal-b-fixed-acceptance)

<a id="claim-C-07"></a>
## C-07（REQUIREMENT）

单页工作台提供登记表单、工单列表、认领与完成操作及失败原因提示。

来源：
- [clarif-operator-confirmed](./04-sources.md#src-clarif-operator-confirmed)

<a id="claim-C-08"></a>
## C-08（REQUIREMENT）

干净目录可通过规定的 npm 命令复验，测试必须检出并发保护移除和存储退化为内存两种缺陷。

来源：
- [proposal-b-fixed-acceptance](./04-sources.md#src-proposal-b-fixed-acceptance)

## 来源原文

<a id="src-sig-a7163cd873d21d6c59619380"></a>
## 来源 sig-a7163cd873d21d6c59619380（T3_CHAT_BOT_RELAY）

- 出处位置：t3chat:mcp:136a1394-5fae-4a1e-aca3-a67a1a7d0aaf
- 版本：1
- 原文摘要：报了故障以后，想看谁在处理，能先做个小工具吗？

引用该来源的原始依据：
- [C-01](./04-sources.md#claim-C-01)

<a id="src-clarif-operator-confirmed"></a>
## 来源 clarif-operator-confirmed（OPERATOR_CARD_CLARIFICATION）

- 出处位置：clarification-rounds-verbatim.json
- 版本：1
- 原文摘要：{"creator":"单团队模拟成员可登记（如模拟成员甲、乙，无真实登录）","claim":"每单最多 1 位处理人；并发认领仅 1 人成功，另一人收到冲突提示（B-03）；仅认领人可把处理中工单标为已完成","persist":"使用 Node 24 内置 node:sqlite 持久化到本地文件数据库，重启后记录与处理人保留","statusFlow":["待处理","处理中","已完成"],"pages":"单页工作台（登记表单＋工单列表显示单号/标题/状态/处理人＋认领/完成操作＋冲突或错误原因提示区）"}

引用该来源的原始依据：
- [C-02](./04-sources.md#claim-C-02)
- [C-03](./04-sources.md#claim-C-03)
- [C-04](./04-sources.md#claim-C-04)
- [C-05](./04-sources.md#claim-C-05)
- [C-06](./04-sources.md#claim-C-06)
- [C-07](./04-sources.md#claim-C-07)

<a id="src-proposal-b-fixed-acceptance"></a>
## 来源 proposal-b-fixed-acceptance（PROPOSAL_SECTION_8_1_B）

- 出处位置：docs/11#8.1
- 版本：2026-12-25
- 原文摘要：提案 §8.1 B 固定判据：单团队、模拟成员、状态流待处理→处理中→已完成，不做真实单点登录、外部通知、多租户。 B-03：一条待处理工单，甲乙同时打开 → 甲乙分别提交认领 → 仅一人成功，另一人收到冲突提示，刷新后双方看到同一处理人。 打开应用从空列表开始，空标题被拒，正常登记生成唯一工单号；可查处理人和状态，完成后重启仍保留。 两个退化必须被测试检出：故意移除并发保护 → 并发认领测试失败；改用内存存储 → 重启保留测试失败。 干净目录可复验：提供 npm ci / npm start / npm test / npm run test:e2e、运行时版本与锁文件、示例配置、初始化或重置数据说明、启动地址与停止方法。

引用该来源的原始依据：
- [C-02](./04-sources.md#claim-C-02)
- [C-04](./04-sources.md#claim-C-04)
- [C-06](./04-sources.md#claim-C-06)
- [C-08](./04-sources.md#claim-C-08)
