# A2 证据更正附录（dated addendum，2026-12-28）

- **性质：追加更正，不覆盖历史。** 原 `r2/acceptance.json`、`acceptance-record.json` 与既有签署全部保持原字节不变（前后 SHA-256 核验未变）。
- **问题**：原 `acceptance.json` 4 条 AC 的 `protectedDigest` 均为裸 `e3b0c442…`（无 `sha256:` 前缀，且其十六进制值为空文件内容 SHA-256），与实际保护测试文件 `reset-a2-protected.test.js` 非空内容不符（规格与执行证据不一致）。
- **更正后的权威绑定（与 `a2-meta.json` 执行凭据一致）**：保护测试真实摘要 `undefined`；执行元数据摘要与实际文件一致 = `true`。
- **干净隔离复跑**：应用原 A2 补丁后提交 `d046d8fa37771369331ffd5b48eed414d94b65eb`；`reset-a2-protected.test.js` 实跑退出码 `0`（TAP pass=5 fail=0）。
- **逐条 AC 证据链**：严格 `AC → check_id → suite_digest → candidate_sha → result_id` 校验 ok=**true**（每条 AC 独立按测试编号模式实跑，0 用例假绿会被拒绝）。
- **机器明细与日志**：`reports/GapFix-20261228/R2/A2-correction-record.json` 与 `logs/`。
- **边界不变**：原 A2 H1/H2/H3 签署依然有效（仅限本地交付），本更正不扩大至生产或部署授权。
