# A1 证据更正附录（dated addendum，2026-12-28）

- **性质：追加更正，不覆盖历史。** 原 `spec-package/r1/acceptance.json`、原签署记录 `acceptance-record.json`、原 `evidence-for-h3.json` 与本地试用验收签署全部保持原字节不变（SHA-256 已在本轮复算前后核验未变）。
- **更正范围**：
  1. 原 `acceptance.json` 两条 AC 的 `protectedDigest` 分别为 60 / 62 位字符串，均非 `sha256:<64hex>` 标准摘要，也不等于真实保护测试文件摘要。
  2. 冻结 AC 文本未显式写入 `≤3000 ms` 毫秒阈值字段；旧证据脚本 `scripts/a1-final-evidence.mts` 曾把浏览器 `location.hash`（实际值为 `"#success"`）与 `"success"` 比较，并固定等待 1s、用 2999/3000/3001 常量比较表示门限。
- **更正后的权威绑定（与 `formal-meta.json` 执行凭据一致）**：保护测试真实 SHA-256 = `undefined`；执行元数据摘要与实际文件一致 = `true`。
- **干净隔离复跑**：基线 `10bb2cf31c92b3002dbe85895f84346419ddae06`＋原补丁（sha256 与已签证据一致 `true`）→ 提交 `efee2b5d57c9eb8afb56df46a0956dadea4af8f9`；保护测试套件实跑退出码 `0`（TAP pass=5 fail=0）。
- **逐条 AC 证据链**：严格 `AC → check_id → suite_digest → candidate_sha → result_id` 校验 ok=**true**（逐项 resultId 见 JSON 记录）。
- **受控延迟与首次可见时间补测**：页面内 `MutationObserver + performance.now()` 实测首次进入成功状态耗时：
  - 基线有效登录实测耗时：**77.5 ms**（阈值 ≤3000 ms）；
  - 代理注入 2650ms 响应延迟实测耗时：**2681 ms**（判 PASS）；
  - 代理注入 3350ms 响应延迟实测耗时：**3393.4 ms**（被 ≤3000ms 门限**正确判 FAIL**，证明门限非恒真）；
  - 确定性边界 `2999/3000/3001` 经 `evaluateDeadlineMs` 判定为 `true/true/false`。
- **机器明细与日志**：`reports/GapFix-20261228/R2/A1-correction-record.json`、`a1-timing-recheck-full.json`、`logs/`。
- **边界不变**：本更正不扩大 A1 签署范围（仍限 EXPORT_ONLY 本地交付），不代表 `PROD_VERIFIED` 或框架 MVP 总目标已签。
