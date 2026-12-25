# 真实基线复现记录（由受保护测试自动运行生成）

时间：2026-12-25T11:46:28.595Z
基线提交：10bb2cf31c92b3002dbe85895f84346419ddae06

受保护验收测试在原版代码上运行结果：pass=3, fail=2（未通过）。
失败断言摘要：
```
not ok 1 - PROTECTED-A1-1: 375px 单击一次只发送 1 次登录请求且进入成功状态
error: |-
not ok 2 - PROTECTED-A1-2: 过期账号留在登录页并显示明确失效提示
error: 'expected clear expired-account message (含失效/过期), got: "操作失败，请稍后重试"'
```
