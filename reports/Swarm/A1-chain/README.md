# A1 端到端自动链跑报告（机器候选验证 PASS，待人工 H1/H3）

- **运行结果**：`MACHINE_CANDIDATE_VERIFIED_AWAITING_HUMAN_H3`
- **运行基线**：演练仓 `D:/ASEF-drill/repair-demo` 真实初始提交 `10bb2cf31c92b3002dbe85895f84346419ddae06`（未改动原演练仓本身，全部改动在隔离副本与导出补丁中）
- **模式声明**：`signerMode = POLICY_SELFTEST_EXPORT_ONLY`，`humanSigned = false`。**本报告证明机器自动链路与机器验证候选成立，不构成用户人工 H1/H2/H3 签署，也不等于完整 G09 现场验收（真实浏览器轨迹、2999/3000/3001 时钟边界与独立验收人复验尚未执行）。**

## 1. 各环节真实实测结果

| 环节 | 实测结果 |
|---|---|
| **基线复现（原版 RED）** | 受保护测试在干净基线克隆上 **pass=3, fail=2（exit=1）**，两个缺陷均真失败后才启动 |
| **双路真实收件** | 目录监听首扫收 1 条实测复现材料、二扫 0 重发；T3 Chat Room 读取真实 thread（`mcp:df7c8220-09cb-471b-bf70-40f208ccc7b4`）收 **1** 条用户消息、跳过 **4** 条 AI 回声，两条均 intake `ACCEPTED` |
| **无预填 AC 真模型提取** | 第 2 轮完整跑中模型提取 1 次通过（7 条 Claim：2 条需求＋现状 FACT；第 1 轮曾因把现状失败误标 COUNTER 被规则门真实拦停为 `NEEDS_HUMAN`，修正 prompt 分类定义后通过） |
| **Spec-Package 生成** | 目录 `spec-packages/repair-demo/a1-login-fix/r1/`，`packageHash = sha256:c55466421a310ded8e4757a87a254347b4af1206e808280c19b216baf6d1c4a7`，防篡改自验 `ok:true` |
| **正式 v2 合同** | `contract_hash = sha256:adff578acfec8e49e162a91d06f9e4ad7ac4497be8240325f1a4033444a4d821`，`validateTaskContract` 通过、哈希自洽 |
| **H1/H2 摘要绑定** | H1 binding `sha256:5e565a9de959892634c00b56183b4b8a307ab48d29a3570b0d5f014e06a27b31`；H2 binding `sha256:1f3a0987ad5055df9fabd372ec5e7707e9b995077d27806e9c6499b7cb755eb4`；`h2.test_digest` 已核对等于统筹独立受保护测试 sha256（`sha256:a7470a337e3defe8ce6915ec52ed4ebff8d1cf3b01ecb81dba387e96e06f8ce9`） |
| **Kimi 隔离编码＋独立验证** | `outcome = CANDIDATE`，`attemptsUsed = 1`，`failures = 0`——Kimi 在隔离副本仅改 `web/app.js`，干净克隆拷入统筹受保护测试一次通过 |
| **交付门（strictPin）** | `preDeliveryGate(..., { strictPin: true }) → ok: true` |
| **导出读回** | 补丁 `delivery/repair-demo-a1.patch`（sha256 `sha256:ecca03a4c68ded7ee533b9e34f30e50e6479b38abe7abff675e7785197ba18e2`，1256 字节）应用到另一全新克隆后跑回归＋受保护测试：**5 pass / 0 fail（exit=0）** |
| **退化 1：双请求注入** | 注入后 `caught: true`（1 pass / 1 fail） |
| **退化 2：丢失过期提示注入** | 注入后 `caught: true`（1 pass / 1 fail）——注：首轮驱动变异写法对 vm fetch 绑定未生效，已改用直接替换 `xxx.message` 表达式并在同一导出补丁上离线重测抓出，原始未改 |

## 2. 模型自动生成的 AC（未经人工预填）

1. `ac-mobile-login-single-request`：前置「repair-demo 登录页已加载，视口宽度为 375px，且登录操作可正常成功」→ 操作「用户单击一次登录」→ 预期「只发送 1 次登录请求，并进入成功状态」
2. `ac-expired-account-feedback`：前置「repair-demo 登录页已加载，且用于登录的账号已过期」→ 操作「用户提交登录」→ 预期「用户留在登录页，并看到包含“失效”或“过期”的明确账号失效提示」

注：`acceptance.json` 中模型自填的 `protectedDigest` 与中文 `stage` 属草稿字段——正式 `compiled-contract.json` 的 `stage` 已规范为枚举 `CANDIDATE`，正式 H2 绑定使用的是程序独立计算的受保护测试真实 sha256（见上）。

## 3. 最终导出补丁（Kimi 生成）

```diff
diff --git a/web/app.js b/web/app.js
index a3566d9..c9423a2 100644
--- a/web/app.js
+++ b/web/app.js
@@ -11,22 +11,19 @@
       method: "POST",
       headers: { "content-type": "application/json" },
       body: JSON.stringify({ account: account, password: password })
-    }).then(function (r) { return r.json(); }).then(function (data) {
-      if (data.ok) {
-        msg.textContent = "登录成功";
-        if (window.location) window.location.hash = "success";
-      } else {
-        // 现行提示未区分过期账号
-        msg.textContent = "操作失败，请稍后重试";
-      }
-      return data;
+    }).then(function (r) {
+      return r.json().then(function (data) {
+        if (r.ok && data.ok) {
+          msg.textContent = "登录成功";
+          if (window.location) window.location.hash = "success";
+        } else {
+          msg.textContent = data.message || "操作失败，请稍后重试";
+        }
+        return data;
+      });
     });
   }
 
   btn.addEventListener("click", submitLogin);
-  // 窄屏（<=480px，含 375px）额外绑定了第二个 click 监听器
-  if (window.innerWidth <= 480) {
-    btn.addEventListener("click", submitLogin);
-  }
   window.__submitLogin = submitLogin;
 })();

```

## 4. 中途三轮真跑暴露并修复的链路问题（全部保留证据）

1. **第 1 轮**：提取 prompt 把「现状测试失败」误分类为 COUNTER，被规则门正确拦下（EXIT=3 NEEDS_HUMAN）——修正 `buildExtractionPrompt` 分类定义并去掉了用户消息中的模拟回复元指令（原记录 `result-round2-upstream-ok.json` 前的首轮记录已在账本）。
2. **第 2 轮**：驱动脚本用 `status --porcelain` 先 trim 再 slice(3)，把 `" M web/app.js"` 切成 `"eb/app.js"` 造成假「越权」拦截（EXIT=4），Kimi 代码本身离线实测 5/5 通过——改为 `git diff --name-only`＋`ls-files`（提交 `5af4242`）。
3. **本轮编码验证段**：复用第 2 轮已验证的上游规格与合同（重验哈希），编码、验证、导出、读回全部全新真跑，一次通过；退化 2 构造方法离线修正后验证通过（已记录 `mutation2ReverifiedAt`）。

## 5. 现场查验

- 实现者真实工作现场保留在 `reports/Swarm/A1-chain/work/`（本地未删，`.gitignore` 排除提交）；T3 上实现线程：mcp:509d5a1b-e0c1-4b96-9b9a-5d8aa3a898ac。
- 全部检查 TAP 日志在 `logs/`；T3 Server 上无遗留待答问题（`workflow questions --json` 实测 `[]`）。
