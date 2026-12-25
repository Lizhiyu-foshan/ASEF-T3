import { validateSpecPackageInput } from "./spec-package";
import type {
  SpecAc,
  SpecPackageInput,
  SpecRequirement,
  SpecSource,
  SpecWorkItem,
  ValidationIssue,
} from "./spec-package";

export interface ExtractedClaim {
  id: string;
  kind: "FACT" | "REQUIREMENT" | "ASSUMPTION" | "COUNTER";
  text: string;
  sourceRefs: string[];
}

export interface ExtractionValue {
  claims: ExtractedClaim[];
  conflicts: Array<{ topic: string; claimIds: string[] }>;
}

export interface ExtractionOutcome {
  status: "OK" | "NEEDS_HUMAN";
  attempts: number;
  claims: ExtractedClaim[];
  conflicts: ExtractionValue["conflicts"];
  errors: string[];
  reasons: string[];
}

export interface SpecCompileOutcome {
  status: "OK" | "NEEDS_HUMAN";
  attempts: number;
  packageInput?: SpecPackageInput;
  issues: ValidationIssue[];
  reasons: string[];
}

interface ModelSignal {
  id: string;
  source: string;
  text: string;
  locator?: string;
}

interface SpecDraft {
  nonGoals: string[];
  requirements: SpecRequirement[];
  acs: SpecAc[];
  workItems: SpecWorkItem[];
  constraints?: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isClaimKind(value: unknown): value is ExtractedClaim["kind"] {
  return value === "FACT" || value === "REQUIREMENT" || value === "ASSUMPTION" || value === "COUNTER";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeMaxAttempts(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 2;
  return Math.max(1, Math.floor(value));
}

function parseObjectPayload(raw: unknown): { value?: Record<string, unknown>; errors: string[] } {
  let parsed = raw;
  if (typeof raw === "string") {
    let text = raw.trim().replace(/^```(?:json)?/i, "").trimStart();
    if (text.endsWith("```")) text = text.slice(0, -3).trimEnd();
    try {
      parsed = JSON.parse(text) as unknown;
    } catch (error) {
      return { errors: [`payload is not valid JSON: ${errorMessage(error)}`] };
    }
  }
  if (!isRecord(parsed)) return { errors: ["payload must be a JSON object."] };
  return { value: parsed, errors: [] };
}

export function buildExtractionPrompt(signals: ModelSignal[]): string {
  const lines = [
    "请从输入信号中逐条提取 Claim，并只输出一个完整 JSON 对象。",
    `只允许引用以下 sourceIds：${signals.map((signal) => signal.id).join(", ")}`,
    "kind 只能是：FACT（事实：当前系统行为、实测现象、Bug 表现、旧版测试失败观察都归此类）、REQUIREMENT（需求：希望达到的目标、期望行为或验收标准）、ASSUMPTION（未证实的假设）、COUNTER（反证：反对或制约某需求本身不应成立的证据，例如另一材料明确要求相反做法）",
    "输出结构：{ \"claims\": [{ \"id\", \"kind\", \"text\", \"sourceRefs\": [...] }], \"conflicts\": [{ \"topic\", \"claimIds\": [...] }] }",
    "每条 Claim 必须逐条给出处 sourceRefs（非空字符串数组），且每个元素必须属于上述 sourceIds；不同材料真正冲突时保留双方 Claim 出处并在 conflicts 列出。",
    "严格区分现状 Bug 与反证：旧版测试失败、功能当前有缺陷、提示不友好等描述【现状与目标存在差距】的事实一律标 FACT，绝不标 COUNTER！只有直接否定或限制【需求目标本身】的证据才是 COUNTER。",
    "不要把对话里的操作回复指令当成业务需求，不要预写 AC 编号。以下为输入信号；每段 text 均为原文：",
  ];
  for (const signal of signals) {
    lines.push(
      `--- signal id: ${signal.id}`,
      `source: ${signal.source}`,
      ...(signal.locator === undefined ? [] : [`locator: ${signal.locator}`]),
      "text:",
      signal.text,
      "--- end signal",
    );
  }
  return lines.join("\n");
}

export function validateExtractionPayload(
  raw: unknown,
  allowedSourceIds: string[],
): { ok: boolean; errors: string[]; value?: ExtractionValue } {
  const parsed = parseObjectPayload(raw);
  if (parsed.value === undefined) return { ok: false, errors: parsed.errors };

  const errors: string[] = [];
  const allowedSources = new Set(allowedSourceIds);
  const claimIds = new Set<string>();
  const claims: ExtractedClaim[] = [];
  const rawClaims = parsed.value.claims;

  if (!Array.isArray(rawClaims)) {
    errors.push("claims must be an array");
  } else if (rawClaims.length === 0) {
    errors.push("claims must be non-empty");
  } else {
    for (const [index, claim] of rawClaims.entries()) {
      const path = `claims[${index}]`;
      if (!isRecord(claim)) {
        errors.push(`${path} must be an object`);
        continue;
      }

      let valid = true;
      const id = claim.id;
      if (!isNonBlankString(id)) {
        errors.push(`${path}.id must be a non-empty string`);
        valid = false;
      } else {
        if (claimIds.has(id)) errors.push(`${path}.id must not be duplicate: ${id}`);
        claimIds.add(id);
      }

      const kind = claim.kind;
      if (!isClaimKind(kind)) {
        errors.push(`${path}.kind must be FACT, REQUIREMENT, ASSUMPTION, or COUNTER`);
        valid = false;
      }

      const text = claim.text;
      if (!isNonBlankString(text)) {
        errors.push(`${path}.text must be a non-empty, non-blank string`);
        valid = false;
      }

      const sourceRefs = claim.sourceRefs;
      let normalizedSourceRefs: string[] = [];
      if (!isStringArray(sourceRefs) || sourceRefs.length === 0) {
        errors.push(`${path}.sourceRefs must be a non-empty string array`);
        valid = false;
      } else {
        normalizedSourceRefs = [...sourceRefs];
        for (const [refIndex, sourceRef] of sourceRefs.entries()) {
          if (!allowedSources.has(sourceRef)) {
            errors.push(`${path}.sourceRefs[${refIndex}] references unknown source id: ${sourceRef}`);
            valid = false;
          }
        }
      }

      if (valid && isNonBlankString(id) && isClaimKind(kind) && isNonBlankString(text)) {
        claims.push({ id, kind, text, sourceRefs: normalizedSourceRefs });
      }
    }
  }

  const conflicts: ExtractionValue["conflicts"] = [];
  const rawConflicts = parsed.value.conflicts;
  if (rawConflicts !== undefined && !Array.isArray(rawConflicts)) {
    errors.push("conflicts must be an array");
  } else if (Array.isArray(rawConflicts)) {
    for (const [index, conflict] of rawConflicts.entries()) {
      const path = `conflicts[${index}]`;
      if (!isRecord(conflict)) {
        errors.push(`${path} must be an object`);
        continue;
      }

      let valid = true;
      const topic = conflict.topic;
      if (!isNonBlankString(topic)) {
        errors.push(`${path}.topic must be a non-empty string`);
        valid = false;
      }

      const conflictClaimIds = conflict.claimIds;
      if (!isStringArray(conflictClaimIds) || conflictClaimIds.length === 0) {
        errors.push(`${path}.claimIds must be a non-empty string array`);
        valid = false;
      } else {
        for (const [claimIndex, claimId] of conflictClaimIds.entries()) {
          if (!claimIds.has(claimId)) {
            errors.push(`${path}.claimIds[${claimIndex}] references unknown claim id: ${claimId}`);
            valid = false;
          }
        }
      }

      if (valid && isNonBlankString(topic) && isStringArray(conflictClaimIds)) {
        conflicts.push({ topic, claimIds: [...conflictClaimIds] });
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, errors: [], value: { claims, conflicts } };
}

export async function extractClaimsWithModel(
  signals: ModelSignal[],
  invokeModel: (prompt: string, attemptNo: number) => Promise<unknown>,
  options?: { maxAttempts?: number },
): Promise<ExtractionOutcome> {
  const maxAttempts = normalizeMaxAttempts(options?.maxAttempts);
  const allowedSourceIds = signals.map((signal) => signal.id);
  let prompt = buildExtractionPrompt(signals);
  let lastErrors: string[] = [];
  let attempts = 0;

  for (let attemptNo = 1; attemptNo <= maxAttempts; attemptNo += 1) {
    if (attemptNo > 1) {
      prompt += `\n\n[上一次输出校验失败，请只修正格式或来源引用后重新输出完整 JSON。错误：${lastErrors.join("; ")}]`;
    }
    attempts = attemptNo;
    try {
      const raw = await invokeModel(prompt, attemptNo);
      const result = validateExtractionPayload(raw, allowedSourceIds);
      if (result.ok && result.value !== undefined) {
        return {
          status: "OK",
          attempts,
          claims: result.value.claims,
          conflicts: result.value.conflicts,
          errors: [],
          reasons: [],
        };
      }
      lastErrors = result.errors;
    } catch (error) {
      lastErrors = [`model error: ${errorMessage(error)}`];
    }
  }

  return {
    status: "NEEDS_HUMAN",
    attempts,
    claims: [],
    conflicts: [],
    errors: lastErrors,
    reasons: ["提取结果未通过结构/来源校验，转人工补证；未采用任何未验证条款"],
  };
}

function isSpecRequirement(value: unknown): value is SpecRequirement {
  if (!isRecord(value)) return false;
  return (
    isNonBlankString(value.id) &&
    typeof value.user === "string" &&
    typeof value.scenario === "string" &&
    typeof value.text === "string" &&
    (value.priority === "MUST" || value.priority === "SHOULD" || value.priority === "MAY") &&
    typeof value.rationale === "string" &&
    isStringArray(value.claimRefs)
  );
}

function isSpecAc(value: unknown): value is SpecAc {
  if (!isRecord(value)) return false;
  return (
    isNonBlankString(value.id) &&
    isStringArray(value.requirementIds) &&
    typeof value.given === "string" &&
    typeof value.when === "string" &&
    typeof value.then === "string" &&
    typeof value.stage === "string" &&
    (value.judge === "RULE" || value.judge === "HUMAN" || value.judge === "MIXED") &&
    (value.command === undefined || typeof value.command === "string") &&
    (value.protectedDigest === undefined || typeof value.protectedDigest === "string") &&
    typeof value.mandatory === "boolean"
  );
}

function isSpecWorkItem(value: unknown): value is SpecWorkItem {
  if (!isRecord(value)) return false;
  return (
    isNonBlankString(value.id) &&
    typeof value.title === "string" &&
    isStringArray(value.dependsOn) &&
    isStringArray(value.readScope) &&
    isStringArray(value.writeScope) &&
    isStringArray(value.acIds)
  );
}

function invalidDraftIssue(path: string, message: string): ValidationIssue {
  return { code: "INVALID_DRAFT", path, message };
}

function parseSpecDraft(raw: unknown): { draft?: SpecDraft; issues: ValidationIssue[] } {
  const parsed = parseObjectPayload(raw);
  if (parsed.value === undefined) {
    return {
      issues: parsed.errors.map((message) => invalidDraftIssue("draft", message)),
    };
  }

  const issues: ValidationIssue[] = [];
  const value = parsed.value;
  const nonGoals = value.nonGoals;
  const requirements = value.requirements;
  const acs = value.acs;
  const workItems = value.workItems;
  const constraints = value.constraints;

  if (!isStringArray(nonGoals)) issues.push(invalidDraftIssue("nonGoals", "nonGoals must be a string array."));
  if (!Array.isArray(requirements) || !requirements.every(isSpecRequirement)) {
    issues.push(invalidDraftIssue("requirements", "requirements must contain valid SpecRequirement objects."));
  }
  if (!Array.isArray(acs) || !acs.every(isSpecAc)) {
    issues.push(invalidDraftIssue("acs", "acs must contain valid SpecAc objects."));
  }
  if (!Array.isArray(workItems) || !workItems.every(isSpecWorkItem)) {
    issues.push(invalidDraftIssue("workItems", "workItems must contain valid SpecWorkItem objects."));
  }
  if (constraints !== undefined && !isStringArray(constraints)) {
    issues.push(invalidDraftIssue("constraints", "constraints must be a string array when provided."));
  }
  if (issues.length > 0) return { issues };

  return {
    draft: {
      nonGoals: nonGoals as string[],
      requirements: requirements as SpecRequirement[],
      acs: acs as SpecAc[],
      workItems: workItems as SpecWorkItem[],
      ...(constraints === undefined ? {} : { constraints: constraints as string[] }),
    },
    issues: [],
  };
}

function buildCompilePrompt(input: {
  projectId: string;
  proposalSlug: string;
  revision: number;
  goal: string;
  nonGoals: string[];
  sources: SpecSource[];
  claims: ExtractedClaim[];
  commandsByAcId?: Record<string, string[]>;
}): string {
  const commandCandidates = [...new Set(Object.values(input.commandsByAcId ?? {}).flat())];
  return [
    "请仅基于下列已给 claims 起草规格，并只输出一个完整 JSON 对象。",
    "不得新增、删除或改写 sources/claims；program 会使用调用方提供的可信来源集合，模型输出中的同名字段会被忽略。",
    "每个 requirement 的 claimRefs 只能引用给定 claims 的 id。自行编排 requirement、workItem 的 id，AC id 由你根据需求自编号，不使用任何预先写死的 AC id。",
    "每个强制 AC 必须具有 given/when/then/stage/judge/command/protectedDigest；workItems 的 acIds 必须覆盖全部强制 AC。",
    "提示测试命令例如 node --test test/login.test.js；protectedDigest 可为 64 位 sha256 字符串。",
    "若存在 COUNTER 未决冲突，只生成非冲突部分的草稿，冲突留给规则门阻断。",
    "输出结构：{ \"nonGoals\": string[], \"requirements\": SpecRequirement[], \"acs\": SpecAc[], \"workItems\": SpecWorkItem[], \"constraints\": string[] }。",
    "SpecRequirement 字段：id/user/scenario/text/priority(MUST|SHOULD|MAY)/rationale/claimRefs。",
    "SpecAc 字段：id/requirementIds/given/when/then/stage/judge(RULE|HUMAN|MIXED)/command/protectedDigest/mandatory。",
    "SpecWorkItem 字段：id/title/dependsOn/readScope/writeScope/acIds。",
    `goal：${input.goal}`,
    `nonGoals：${JSON.stringify(input.nonGoals)}`,
    `claims：${JSON.stringify(input.claims)}`,
    `sources：${JSON.stringify(input.sources)}`,
    ...(commandCandidates.length === 0
      ? []
      : [`可用命令候选（仅供选用，不绑定任何 AC 编号）：${JSON.stringify(commandCandidates)}`]),
  ].join("\n");
}

export async function compileSpecDraftWithModel(
  input: {
    projectId: string;
    proposalSlug: string;
    revision: number;
    goal: string;
    nonGoals: string[];
    sources: SpecSource[];
    claims: ExtractedClaim[];
    commandsByAcId?: Record<string, string[]>;
  },
  invokeModel: (prompt: string, attemptNo: number) => Promise<unknown>,
  options?: { maxAttempts?: number },
): Promise<SpecCompileOutcome> {
  const maxAttempts = normalizeMaxAttempts(options?.maxAttempts);
  let prompt = buildCompilePrompt(input);
  let lastIssues: ValidationIssue[] = [];
  let attempts = 0;

  for (let attemptNo = 1; attemptNo <= maxAttempts; attemptNo += 1) {
    if (attemptNo > 1) {
      const details = lastIssues.map((issue) => `${issue.code}: ${issue.message}`).join("; ");
      prompt += `\n\n[上一次输出未通过规格预编译规则校验，请只修正后重新输出完整 JSON。问题：${details}]`;
    }
    attempts = attemptNo;

    let raw: unknown;
    try {
      raw = await invokeModel(prompt, attemptNo);
    } catch (error) {
      lastIssues = [{ code: "MODEL_ERROR", path: "model", message: `model error: ${errorMessage(error)}` }];
      continue;
    }

    const parsed = parseSpecDraft(raw);
    if (parsed.draft === undefined) {
      lastIssues = parsed.issues;
      continue;
    }

    const packageInput: SpecPackageInput = {
      projectId: input.projectId,
      proposalSlug: input.proposalSlug,
      revision: input.revision,
      goal: input.goal,
      nonGoals: parsed.draft.nonGoals,
      sources: input.sources,
      claims: input.claims,
      requirements: parsed.draft.requirements,
      acs: parsed.draft.acs,
      workItems: parsed.draft.workItems,
      ...(parsed.draft.constraints === undefined ? {} : { constraints: parsed.draft.constraints }),
    };
    const issues = validateSpecPackageInput(packageInput);
    if (issues.length === 0) {
      return { status: "OK", attempts, packageInput, issues: [], reasons: [] };
    }
    lastIssues = issues;
  }

  return {
    status: "NEEDS_HUMAN",
    attempts,
    issues: lastIssues,
    reasons: ["规格草稿未通过预编译规则校验，转人工补证或 H1 裁定冲突"],
  };
}
