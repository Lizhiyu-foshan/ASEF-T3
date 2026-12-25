export interface DialogueMessage {
  id: string;
  at: string;
  speaker: string;
  role: string;
  text: string;
}

export interface CollectContextInput {
  messages: readonly DialogueMessage[];
  anchorMessageId: string;
  invokeModel: (prompt: string) => Promise<string>;
  maxAttempts?: number;
}

export interface ContextSelectedMessage {
  id: string;
  at: string;
  speaker: string;
  role: string;
  text: string;
}

export type CollectContextResult =
  | {
      status: "OK";
      includedMessageIds: string[];
      contextMessages: ContextSelectedMessage[];
      composedContextText: string;
      contextSourceRefs: string[];
      excludedMessageIds: string[];
      rationale: string;
      attempts: number;
    }
  | {
      status: "NEEDS_CONTEXT";
      needMoreContextPrompt: string;
      clarificationSuggested: true;
      selectedPreviewIds: string[];
      rationale: string;
      attempts: number;
    }
  | {
      status: "NEEDS_HUMAN";
      reasons: string[];
      attempts: number;
      includedMessageIds?: never;
    };

const DEFAULT_NEED_MORE_CONTEXT_PROMPT = "请补充说明该需求的具体对象、规则与期望结果";

function normalizeMaxAttempts(maxAttempts: number | undefined): number {
  if (maxAttempts === undefined) return 2;
  if (!Number.isFinite(maxAttempts) || maxAttempts < 1) return 1;
  return Math.floor(maxAttempts);
}

function buildPrompt(input: CollectContextInput, previousReasons: readonly string[]): string {
  const messageLines = input.messages.map((message, index) =>
    `${index + 1}. ${JSON.stringify({
      id: message.id,
      at: message.at,
      speaker: message.speaker,
      role: message.role,
      text: message.text,
    })}`,
  );
  const lines = [
    "请判断理解当前诉求所需的多句对话上下文，并且只输出一个 JSON 对象。",
    "候选消息如下，已按原始对话顺序编号：",
    ...messageLines,
    `锚点消息 anchorMessageId：${JSON.stringify(input.anchorMessageId)}`,
    "需纳入理解当前诉求所需的前因后果（如指代的前文规则、补充或修正条件的消息），排除无关闲聊。",
    `必须包含锚点消息 ${JSON.stringify(input.anchorMessageId)}；只能从给定消息 ID 中选择，严禁编造 ID。`,
    "输出格式：",
    '{"selectedMessageIds": string[], "excludedMessageReasons": [{"id": string, "reason": string}], "isSufficientToFormRequirement": boolean, "needMoreContextPrompt"?: string, "rationale": string}',
  ];
  if (previousReasons.length > 0) {
    lines.push(`上次失败原因：${previousReasons.join("; ")}，请修正后重新只输出 JSON`);
  }
  return lines.join("\n");
}

function parseModelOutput(raw: string): unknown {
  let candidate = raw.trim();
  const fenced = candidate.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const fencedContent = fenced?.[1];
  if (fencedContent !== undefined) candidate = fencedContent.trim();

  try {
    return JSON.parse(candidate) as unknown;
  } catch (originalError) {
    const firstBrace = candidate.indexOf("{");
    const lastBrace = candidate.lastIndexOf("}");
    if (firstBrace < 0 || lastBrace < firstBrace) throw originalError;
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as unknown;
  }
}

function orderedSelectedMessages(
  messages: readonly DialogueMessage[],
  selectedMessageIds: readonly string[],
): ContextSelectedMessage[] {
  const selectedIds = new Set(selectedMessageIds);
  const emittedIds = new Set<string>();
  const selected: ContextSelectedMessage[] = [];
  for (const message of messages) {
    if (!selectedIds.has(message.id) || emittedIds.has(message.id)) continue;
    emittedIds.add(message.id);
    selected.push({
      id: message.id,
      at: message.at,
      speaker: message.speaker,
      role: message.role,
      text: message.text,
    });
  }
  return selected;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function collectRequirementContext(
  input: CollectContextInput,
): Promise<CollectContextResult> {
  if (typeof input.anchorMessageId !== "string" || input.anchorMessageId.trim().length === 0) {
    return {
      status: "NEEDS_HUMAN",
      reasons: ["INVALID_ANCHOR_MESSAGE_ID"],
      attempts: 0,
    };
  }
  if (input.messages.length === 0) {
    return {
      status: "NEEDS_HUMAN",
      reasons: ["EMPTY_MESSAGES"],
      attempts: 0,
    };
  }

  const knownIds = new Set(input.messages.map((message) => message.id));
  if (!knownIds.has(input.anchorMessageId)) {
    return {
      status: "NEEDS_HUMAN",
      reasons: ["ANCHOR_NOT_FOUND"],
      attempts: 0,
    };
  }

  const maxAttempts = normalizeMaxAttempts(input.maxAttempts);
  let lastReasons: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let raw: string;
    try {
      raw = await input.invokeModel(buildPrompt(input, lastReasons));
    } catch (error) {
      lastReasons = [`MODEL_ERROR: ${errorMessage(error)}`];
      continue;
    }

    let parsed: unknown;
    try {
      if (typeof raw !== "string") throw new TypeError("model output is not a string");
      parsed = parseModelOutput(raw);
    } catch (error) {
      lastReasons = [`INVALID_JSON: ${errorMessage(error)}`];
      continue;
    }

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      lastReasons = ["INVALID_JSON: model output must be a JSON object"];
      continue;
    }

    const output = parsed as Record<string, unknown>;
    const selectedValue = output.selectedMessageIds;
    const reasons: string[] = [];
    let selectedMessageIds: string[] = [];

    if (
      !Array.isArray(selectedValue) ||
      selectedValue.length === 0 ||
      !selectedValue.every((id): id is string => typeof id === "string")
    ) {
      reasons.push("INVALID_SELECTED_MESSAGE_IDS");
    } else {
      selectedMessageIds = selectedValue;
      if (selectedMessageIds.some((id) => !knownIds.has(id))) {
        reasons.push("UNKNOWN_MESSAGE_ID");
      }
      if (!selectedMessageIds.includes(input.anchorMessageId)) {
        reasons.push("ANCHOR_MISSING");
      }
    }

    if (typeof output.isSufficientToFormRequirement !== "boolean") {
      reasons.push("INVALID_SUFFICIENCY_FLAG");
    }
    if (reasons.length > 0) {
      lastReasons = reasons;
      continue;
    }

    const contextMessages = orderedSelectedMessages(input.messages, selectedMessageIds);
    const includedMessageIds = contextMessages.map((message) => message.id);
    const rationale = typeof output.rationale === "string" ? output.rationale : "";

    if (output.isSufficientToFormRequirement === false) {
      const prompt = output.needMoreContextPrompt;
      return {
        status: "NEEDS_CONTEXT",
        needMoreContextPrompt:
          typeof prompt === "string" && prompt.trim().length > 0
            ? prompt
            : DEFAULT_NEED_MORE_CONTEXT_PROMPT,
        clarificationSuggested: true,
        selectedPreviewIds: includedMessageIds,
        rationale,
        attempts: attempt,
      };
    }

    const includedIds = new Set(includedMessageIds);
    return {
      status: "OK",
      includedMessageIds,
      contextMessages,
      composedContextText: contextMessages
        .map((message, index) => `[${index + 1}] (${message.speaker}) ${message.text}`)
        .join("\n"),
      contextSourceRefs: [...includedMessageIds],
      excludedMessageIds: input.messages
        .filter((message) => !includedIds.has(message.id))
        .map((message) => message.id),
      rationale,
      attempts: attempt,
    };
  }

  return {
    status: "NEEDS_HUMAN",
    reasons: lastReasons,
    attempts: maxAttempts,
  };
}
