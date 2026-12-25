# SPEC — 多句对话上下文收集器 `packages/intake/src/context-collector.ts`

**角色与红线**：
- 你是受控沙箱实现者（KimiCode）。只允许**新建 1 个文件**：`packages/intake/src/context-collector.ts`。
- **严禁**修改/新增/删除任何测试文件（`packages/**/tests/**`、`scripts/tests/**`）、`tsconfig*.json`、`package.json`、`SPEC.md` 或任何既有源码。不执行 git commit/push，不离开沙箱目录。
- 只用 Node 内置模块或纯 TS，开启 `strict` 与 `noUncheckedIndexedAccess`（数组下标返回 `T | undefined`，必须处理）。
- 先读 `scripts/tests/context-collector-contract.test.mts` 逐条对齐断言。

## 验证命令（沙箱根目录全部 exit 0）
1. `npx vitest run scripts/tests/context-collector-contract.test.mts`
2. `npx vitest run packages/intake/tests`
3. `npx tsc -p packages/intake/tsconfig.json --noEmit`

## 设计意图（DEV-030）
现实需求常是**一段话或多句对话**（夹杂闲聊、指代前文），只看被 @ 的一句话会断章取义。**收集上下文到哪里为止由大模型判定**，但程序必须守住：①不能幻觉不存在的消息；②不能漏掉被 @ 锚点消息；③拼接顺序必须是原始对话顺序、逐字原文（禁止模型改写原话）；④上下文不足时交回调度层卡片追问；⑤模型异常有界重试，失败不交付半成品。

## 精确导出类型与函数
```ts
export interface DialogueMessage {
  id: string;
  at: string;
  speaker: string;
  role: string;   // 如 "user" / "bot" / "human" 等，原样透传
  text: string;
}

export interface CollectContextInput {
  messages: readonly DialogueMessage[];   // 候选对话流（单句为长度 1 特例）
  anchorMessageId: string;                // 被 @ / 触发本次诉求的锚点消息 ID
  invokeModel: (prompt: string) => Promise<string>; // 宿主注入模型调用（输出 JSON 文本）
  maxAttempts?: number;                   // 默认 2
}

export interface ContextSelectedMessage {
  id: string;
  at: string;
  speaker: string;
  role: string;
  text: string;                           // 原始消息原文，未改动
}

export type CollectContextResult =
  | {
      status: "OK";
      includedMessageIds: string[];       // 按原始对话流出现顺序排列
      contextMessages: ContextSelectedMessage[]; // 与 includedMessageIds 同顺序的原始消息逐字副本
      composedContextText: string;        // 由 contextMessages 程序拼接（含说话人与序号，不改原文）
      contextSourceRefs: string[];        // 等于 includedMessageIds（供下游 claim.sourceRefs 溯源）
      excludedMessageIds: string[];       // 输入中存在但未入选的消息 ID（按原顺序或排序均可，测试用 arrayContaining）
      rationale: string;
      attempts: number;
    }
  | {
      status: "NEEDS_CONTEXT";
      needMoreContextPrompt: string;      // 模型给出的追问提示（若非字符串则用默认追问文案）
      clarificationSuggested: true;       // 恒为 true（供调度层触发卡片追问）
      selectedPreviewIds: string[];       // 当前已选中的合法 ID 预览
      rationale: string;
      attempts: number;
    }
  | {
      status: "NEEDS_HUMAN";
      reasons: string[];                  // 最后一次失败原因（幻觉 ID/漏锚点/非 JSON/模型异常等）
      attempts: number;
      includedMessageIds?: never;         // 明确不返回半成品（TS 类型层面也排除）
    };
```

## 精确处理规则
1. **入参校验（立即失败返回 `NEEDS_HUMAN` 且 `attempts: 0`，不调用模型）**：
   - `anchorMessageId` 非非空字符串，或 `messages` 为空数组 → 立即返回 `NEEDS_HUMAN`。
   - `anchorMessageId` 不在 `messages` 的 `id` 集合中 → 立即返回 `NEEDS_HUMAN`。
2. **模型 prompt 内容**：把候选 `messages` 按原顺序编号列出（带 `id`、`at`、`speaker`、`role`、**原文 `text`**），明确标出 `anchorMessageId`，要求模型只输出一个 JSON：
   `{"selectedMessageIds": string[], "excludedMessageReasons": [{"id": string, "reason": string}], "isSufficientToFormRequirement": boolean, "needMoreContextPrompt"?: string, "rationale": string}`。
   并告诉模型：需纳入理解当前诉求所需的前因后果（如指代的前文规则、补充/修正条件的消息），排除无关闲聊；必须包含锚点消息 `anchorMessageId`；只能从给定消息 ID 中选择，严禁编造 ID。第 2 次及以后重试时在 prompt 末尾附上「上次失败原因：<上次 reasons 用分号连接>，请修正后重新只输出 JSON」。
3. **每轮解析与机械核验**（解析支持去 ```json 围栏、截取首尾 `{`...`}` 兜底；非 JSON 对象计一次失败进入下次重试）：
   - `selectedMessageIds` 必须是非空字符串数组；
   - 每个 ID 必须存在于 `messages` 的 ID 集合（发现任何不存在 ID → 本轮失败，原因记录含 `UNKNOWN_MESSAGE_ID`）；
   - 必须包含 `anchorMessageId`（不包含 → 本轮失败，原因记录含 `ANCHOR_MISSING`）；
   - 输入 `maxAttempts` 默认 2，若 `<1` 或非有限数按 1 处理；`invokeModel` 抛错也计一次失败（原因含 `MODEL_ERROR: ...`）。
   - **若某轮机械核验全部通过**（且 `isSufficientToFormRequirement` 是 boolean）：
     - 若 `isSufficientToFormRequirement === false` → **立即返回 `status: "NEEDS_CONTEXT"`**（不再重试！），`clarificationSuggested: true`，`needMoreContextPrompt` 取模型给出的非空字符串（无则默认 `"请补充说明该需求的具体对象、规则与期望结果"`），`selectedPreviewIds` 为本次合法选中 ID 按原顺序排列，`rationale` 取字符串或 `""`，`attempts` 为当前已尝试次数。
     - 若 `true` → 立即返回 `status: "OK"`：
       - **程序按输入 `messages` 原始顺序过滤出 ID 在 `selectedMessageIds` 中的消息**（去重且严格按 `messages` 顺序，**不信任模型给的乱序**——测试 4 会故意给 `["m5","m4","m3"]` 而期望输出 `["m3","m4","m5"]`！）；
       - `contextMessages` 为这些原始消息的逐字段副本（`{ id, at, speaker, role, text }`，绝不修改 `text`）；
       - `composedContextText` 由程序拼接（例如 `contextMessages.map((m, i) => `[${i + 1}] (${m.speaker}) ${m.text}`).join("\n")`——注意测试断言 `composedContextText` 不含 `"吃啥"` 和 `"羽毛球"`，只包含入选原文，格式自定）；
       - `contextSourceRefs = [...includedMessageIds]`，`excludedMessageIds` = 所有未入选输入消息 ID，`rationale` 为模型 rationale 字符串（或 `""`），`attempts` 为当前已尝试次数。
4. 循环跑满 `maxAttempts` 均未成功 → 返回 `{ status: "NEEDS_HUMAN", reasons: lastReasons, attempts: maxAttempts }`（**绝不含 `includedMessageIds` 字段**——测试用 `in` 检查该属性不存在！）。
