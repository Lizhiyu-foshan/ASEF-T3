[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$path = 'D:\ASEF-T3\reports\M4\M4-01\execution.md'
$acc = Get-Content $path -Encoding UTF8 -Raw

$acc += @'

## 6. 真实仓库接入记录（2026-12-17，用户批准方案 A 后执行）

### 6.1 仓库与通道

- 仓库：`github.com/Lizhiyu-foshan/T3-Test`（PRIVATE，gh repo create，账号 Lizhiyu-foshan）
- 本地工作副本：`D:\ASEF-T3\m4-repo\T3-Test`（主仓 gitignore 内）
- 凭据：gh keyring（设备码授权补 `workflow` scope——首次推送曾因缺该 scope 被拒，用户浏览器授权后恢复）；key 未经过对话
- CI：GitHub Actions `ci.yml`——`unit`＋`integration` 两检查；首跑即绿（run 50081886387，9s）

### 6.2 真实 PR #1 全流程（prpolicy × 真实远端快照）

评估日志逐条落盘：`pr-flow-evaluation.json`（本目录）

| 阶段 | 真实远端状态 | prpolicy 评估 |
|---|---|---|
| (a) 无审查 | PR #1 OPEN（agent/fix-217 → main，CI 绿） | **BLOCKED** `NOT_REVIEWED` |
| (b) 自批准尝试 | **平台拒绝**："Can not approve your own pull request"（真实行为留证，AC-46 相关） | — |
| (c) 注入失败（unit 退出 1） | **真实 CI 失败**（push 触发＋PR 触发两路 check 均 FAILURE） | **BLOCKED** `CHECK_FAILED:unit`×2＋`NOT_REVIEWED` |
| (d) CI 恢复 | 两路 check 均 success | **BLOCKED** `NOT_REVIEWED`（仅剩此因） |
| (e) 合并 | `gh pr merge --merge --admin`（单身份环境既定处置：GitHub 禁自批准，故由仓库所有者显式合并并留痕；模块评估记录在案） | 策略允许路径上的显式人工合并 |
| (f) 读回 | state=MERGED，mergeCommit `2447fd6` | 真实 PR_ONLY 合并 ✓ |

### 6.3 分支保护 ruleset

- 完整版（含"必须走 PR"）：**API 拒绝**（免费私有仓不可用，HTTP 422）→ 如实降级
- 基础版：**已生效**（ruleset 29816248，main：禁删除＋禁强推）
- 披露：平台级"必须走 PR"强制需付费套餐；当前边界＝平台层（禁删除/强推）＋策略层（prpolicy PR_ONLY 决策）＋审计（全部真实变更走 PR 路径）。直推 main 在平台层仍可行（已用探测验证并清理）
