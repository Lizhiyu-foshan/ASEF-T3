# M8 回溯性补记（AUD-01 二测触发，2026-12-23，统筹对话）

针对 cross-audit-M8-20261223T161136.md 四项 FAIL。本补记不改动历史内容。

## A1. M8-02/M8-04 DONE 范围降级披露（backlog 验收缺口如实化）

- **M8-02**：backlog 验收要求「真实 Issue、批準 PRD 和六类来源回放证据」——本阶段交付并
  验证的是**机制层**（NormalizedClaim 映射器/游标/R04 修复）；真实渠道适配器（IM/纪要/
  日志/GitHub Issue 推送等真实接入）未实现（SPEC §3 明示后延，M8-03+ 渠道层）。因此
  M8-02 的 DONE 应读作 **DONE（模块级·机制层；真实渠道接入后延至试点准备）**——backlog
  级验收缺口由此如实化，不视为已满足。
- **M8-04**：backlog 要求「沿依赖图生成失效和重跑清单」——本阶段交付的 changeImpact 为
  **直接绑定失效**（来源修订/契约摘要→绑定资产）；跨资产传递闭包未实现（报告 §4 已披露）。
  DONE 应读作 **DONE（模块级·直接失效；传递闭包后延 M9+ 评估）**。

## A2. M8-06「同一 Run」表述更正＋Run ID／文件哈希证据补强

1. **表述更正**：E2E 的重跑为**同一效果键（opKey）下的新宿主 Run**——按原键查证效果账
   （EXECUTED→跳过导出），符合 backlog「重启按原键查证」语义；原报告「同一 Run」措辞
   不准确，更正为「同键新 Run」。
2. **Run ID 补录**（Server workflow_runs 表现时查询，全部 completed）：
   - m86-probe-1：c387cf3f… 　m86-probe-2：1c5aea0b…
   - m86-caseA-login-1：84a83562… 　m86-caseA-login-2：d81fe234…
   - m86-caseB-resetpwd-1：a2163f3d… 　m86-caseB-resetpwd-2：f1d0e00f…
3. **文件稳定性证据补强**：除内容比对外，导出制品 mtime 未变（重跑跳过写入＝效果账
   EXECUTED 短路，非重复写入后内容巧合一致）；「相同内容被重复写入」的排除依据＝效果账
   opKey 唯一约束（第二个 Run 的 recordIntent 会 DUPLICATE_OP_KEY，dispatch 无新意图可派发）。
4. **阶段计数更正**：S1（1 项）＋S2–S6（14 项）＝**15 项**；原报告「14 阶段」漏计 S1。

## A3. intake 计数口径

56/56 为**集成时点 m802 沙箱总数**；当前主仓 intake 全套 60 例（含 merge.isolation/
merge.permutations 等 M2 既有套件）——口径同 M7 A2（沙箱 vs 主仓、时点不同），不再并用。

## A4. 评审门

M8 收口行已记录评审门 23/23（机械审计 M8-20261223T145025.md 在案）——门真实有效。
