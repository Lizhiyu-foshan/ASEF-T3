# synthetic_login@2 需求文档
## 目标
- REQ-GOAL: 375px 逻辑宽度设备上登录可用，单击发起且仅发起一次登录请求
- status: APPROVED
## 验收标准 1（正向）
- REQ-AC1: 单击只发一次请求，3 秒内成功返回
- status: APPROVED
- GIVEN: 375px 逻辑宽度的真实设备或等价仿真
- WHEN: 用户单击登录按钮
- THEN: 网络层恰好发出一次登录请求且 3 秒内收到成功响应
## 验收标准 2（反向）
- REQ-AC2: 过期账号单击后仍提示失败，不得静默
- status: APPROVED
- GIVEN: 过期测试账号 qa-expired@synthetic.local
- WHEN: 用户单击登录按钮
- THEN: 界面明确提示账号失效，不出现无反馈等待
## 非目标
- REQ-NONGOAL: 桌面端样式重构不在本需求范围内
- status: APPROVED
