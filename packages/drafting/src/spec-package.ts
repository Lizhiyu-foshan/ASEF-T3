import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export interface SpecSource {
  id: string;
  sourceType: string;
  objectRef: string;
  revision: string;
  excerpt: string;
}

export interface SpecClaim {
  id: string;
  kind: "FACT" | "REQUIREMENT" | "ASSUMPTION" | "COUNTER";
  text: string;
  sourceRefs: string[];
}

export interface SpecRequirement {
  id: string;
  user: string;
  scenario: string;
  text: string;
  priority: "MUST" | "SHOULD" | "MAY";
  rationale: string;
  claimRefs: string[];
}

export interface SpecAc {
  id: string;
  requirementIds: string[];
  given: string;
  when: string;
  then: string;
  stage: string;
  judge: "RULE" | "HUMAN" | "MIXED";
  command?: string;
  protectedDigest?: string;
  mandatory: boolean;
}

export interface SpecWorkItem {
  id: string;
  title: string;
  dependsOn: string[];
  readScope: string[];
  writeScope: string[];
  acIds: string[];
}

export interface SpecPackageInput {
  projectId: string;
  proposalSlug: string;
  revision: number;
  goal: string;
  nonGoals: string[];
  sources: SpecSource[];
  claims: SpecClaim[];
  requirements: SpecRequirement[];
  acs: SpecAc[];
  workItems: SpecWorkItem[];
  constraints?: string[];
  resolvedCounters?: string[];
}

export interface ValidationIssue {
  code: string;
  path: string;
  message: string;
}

export interface ClarificationQuestion {
  id: string;
  topic: string;
  question: string;
  affects: string[];
}

const ID_PATTERN = /^[A-Za-z0-9._-]+$/;

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.keys(value)
    .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
    .sort()
    .map((key) => {
      const item = (value as Record<string, unknown>)[key];
      return `${JSON.stringify(key)}:${canonicalJson(item)}`;
    });
  return `{${entries.join(",")}}`;
}

function sha256(content: string | Buffer): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

export function validateSpecPackageInput(input: SpecPackageInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const addIssue = (code: string, path: string, message: string): void => {
    issues.push({ code, path, message });
  };

  for (const [path, value] of [
    ["projectId", input.projectId],
    ["proposalSlug", input.proposalSlug],
  ] as const) {
    if (!ID_PATTERN.test(value) || value === "." || value === "..") {
      addIssue("INVALID_ID", path, `"${path}" is not a safe path segment.`);
    }
  }

  const collections: Array<{ name: string; items: Array<{ id: string }> }> = [
    { name: "sources", items: input.sources },
    { name: "claims", items: input.claims },
    { name: "requirements", items: input.requirements },
    { name: "acs", items: input.acs },
    { name: "workItems", items: input.workItems },
  ];
  for (const { name, items } of collections) {
    const seen = new Set<string>();
    for (const [index, item] of items.entries()) {
      if (seen.has(item.id)) {
        addIssue("DUPLICATE_ID", `${name}[${index}].id`, `Duplicate id "${item.id}".`);
      }
      seen.add(item.id);
    }
  }

  if (input.sources.length === 0) {
    addIssue("SOURCE_EMPTY", "sources", "At least one source is required.");
  }

  const sourceIds = new Set(input.sources.map((source) => source.id));
  const claimsById = new Map(input.claims.map((claim) => [claim.id, claim]));
  for (const [index, requirement] of input.requirements.entries()) {
    if (requirement.priority !== "MUST") continue;
    let grounded = requirement.claimRefs.length > 0;
    for (const claimRef of requirement.claimRefs) {
      const claim = claimsById.get(claimRef);
      if (
        claim === undefined ||
        claim.sourceRefs.length === 0 ||
        claim.sourceRefs.some((sourceRef) => !sourceIds.has(sourceRef))
      ) {
        grounded = false;
        break;
      }
    }
    if (!grounded) {
      addIssue(
        "UNGROUNDED_REQUIREMENT",
        `requirements[${index}].claimRefs`,
        `MUST requirement "${requirement.id}" lacks complete source grounding.`,
      );
    }
  }

  const resolvedCounters = new Set(input.resolvedCounters ?? []);
  for (const [index, claim] of input.claims.entries()) {
    if (claim.kind === "COUNTER" && !resolvedCounters.has(claim.id)) {
      addIssue(
        "COUNTER_UNRESOLVED",
        `claims[${index}].id`,
        `Counter claim "${claim.id}" has not been resolved.`,
      );
    }
  }

  const mandatoryAcFields = ["given", "when", "then", "stage", "protectedDigest"] as const;
  for (const [index, ac] of input.acs.entries()) {
    if (!ac.mandatory) continue;
    for (const field of mandatoryAcFields) {
      if (!isNonBlankString(ac[field])) {
        addIssue("AC_FIELD_MISSING", `acs[${index}].${field}`, `Mandatory AC field "${field}" is blank.`);
      }
    }
    if (ac.judge !== "HUMAN" && !isNonBlankString(ac.command)) {
      addIssue("AC_FIELD_MISSING", `acs[${index}].command`, "A non-human mandatory AC needs a command.");
    }
  }

  const workItemIds = new Set(input.workItems.map((item) => item.id));
  const dependenciesById = new Map<string, string[]>();
  for (const [index, item] of input.workItems.entries()) {
    for (const [dependencyIndex, dependency] of item.dependsOn.entries()) {
      if (!workItemIds.has(dependency)) {
        addIssue(
          "DANGLING_DEP",
          `workItems[${index}].dependsOn[${dependencyIndex}]`,
          `Work item "${item.id}" depends on unknown item "${dependency}".`,
        );
      }
    }
    dependenciesById.set(
      item.id,
      item.dependsOn.filter((dependency) => workItemIds.has(dependency)),
    );
  }

  // Kahn's algorithm detects direct and indirect cycles without recursion.
  const dependentsById = new Map<string, string[]>();
  const indegreeById = new Map<string, number>();
  for (const id of workItemIds) {
    dependentsById.set(id, []);
    indegreeById.set(id, 0);
  }
  for (const item of input.workItems) {
    const dependencies = new Set(dependenciesById.get(item.id) ?? []);
    indegreeById.set(item.id, dependencies.size);
    for (const dependency of dependencies) {
      dependentsById.get(dependency)?.push(item.id);
    }
  }
  const queue = [...workItemIds].filter((id) => indegreeById.get(id) === 0);
  let visitedCount = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index];
    if (id === undefined) continue;
    visitedCount += 1;
    for (const dependent of dependentsById.get(id) ?? []) {
      const indegree = (indegreeById.get(dependent) ?? 0) - 1;
      indegreeById.set(dependent, indegree);
      if (indegree === 0) queue.push(dependent);
    }
  }
  if (visitedCount < workItemIds.size) {
    addIssue("CYCLE_IN_PLAN", "workItems", "The work-item dependency graph contains a cycle.");
  }

  const acIds = new Set(input.acs.map((ac) => ac.id));
  const coveredAcIds = new Set<string>();
  for (const [index, item] of input.workItems.entries()) {
    for (const [acIndex, acId] of item.acIds.entries()) {
      coveredAcIds.add(acId);
      if (!acIds.has(acId)) {
        addIssue(
          "UNKNOWN_AC_REF",
          `workItems[${index}].acIds[${acIndex}]`,
          `Work item "${item.id}" references unknown AC "${acId}".`,
        );
      }
    }
  }
  for (const [index, ac] of input.acs.entries()) {
    if (ac.mandatory && !coveredAcIds.has(ac.id)) {
      addIssue("AC_UNCOVERED", `acs[${index}].id`, `Mandatory AC "${ac.id}" is not covered by a work item.`);
    }
  }

  const reachabilityById = new Map<string, Set<string>>();
  for (const id of workItemIds) {
    const reachable = new Set<string>();
    const stack = [id];
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === undefined) continue;
      for (const dependency of dependenciesById.get(current) ?? []) {
        if (!reachable.has(dependency)) {
          reachable.add(dependency);
          stack.push(dependency);
        }
      }
    }
    reachabilityById.set(id, reachable);
  }

  for (let leftIndex = 0; leftIndex < input.workItems.length; leftIndex += 1) {
    const left = input.workItems[leftIndex];
    if (left === undefined) continue;
    for (let rightIndex = leftIndex + 1; rightIndex < input.workItems.length; rightIndex += 1) {
      const right = input.workItems[rightIndex];
      if (right === undefined || left.id === right.id) continue;
      const ordered =
        reachabilityById.get(left.id)?.has(right.id) === true ||
        reachabilityById.get(right.id)?.has(left.id) === true;
      if (ordered) continue;

      const normalize = (scope: string): string => scope.replace(/\\/g, "/");
      const rightScopes = new Set(
        right.writeScope.filter((scope) => scope.trim().length > 0).map(normalize),
      );
      const sharedScope = left.writeScope
        .filter((scope) => scope.trim().length > 0)
        .map(normalize)
        .find((scope) => rightScopes.has(scope));
      if (sharedScope !== undefined) {
        addIssue(
          "WRITE_SCOPE_CONFLICT",
          `workItems[${leftIndex}].writeScope`,
          `Unordered work items "${left.id}" and "${right.id}" both write "${sharedScope}".`,
        );
      }
    }
  }

  return issues;
}

export function renderSummaryMarkdown(input: SpecPackageInput): string {
  const resolvedCounters = new Set(input.resolvedCounters ?? []);
  const unresolvedCounters = input.claims.filter(
    (claim) => claim.kind === "COUNTER" && !resolvedCounters.has(claim.id),
  );
  const lines = [
    `# ${input.goal}`,
    "",
    "## 目标",
    input.goal,
    "",
    "## 非目标",
    ...(input.nonGoals.length > 0 ? input.nonGoals.map((nonGoal) => `- ${nonGoal}`) : ["- 无"]),
    "",
    "## 数量概览",
    `- 来源数：${input.sources.length}`,
    `- 需求数：${input.requirements.length}（MUST：${input.requirements.filter((requirement) => requirement.priority === "MUST").length}）`,
    `- AC 数：${input.acs.length}（mandatory：${input.acs.filter((ac) => ac.mandatory).length}）`,
    `- 待办项数：${input.workItems.length}`,
    "",
    "## 缺项风险",
  ];
  if (unresolvedCounters.length === 0) {
    lines.push("- 无未解决的 COUNTER 反证。");
  } else {
    lines.push("- 待决冲突（未解决 COUNTER）：");
    for (const counter of unresolvedCounters) {
      lines.push(`  - ${counter.id}：${counter.text}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function jsonText(value: unknown): string {
  const text = JSON.stringify(value, null, 2);
  if (text === undefined) throw new Error("Spec-package JSON serialization failed.");
  return `${text}\n`;
}

export function writeSpecPackage(rootDir: string, input: SpecPackageInput): {
  dir: string;
  manifestPath: string;
  files: string[];
  packageHash: string;
} {
  const issues = validateSpecPackageInput(input);
  if (issues.length > 0) {
    const error = new Error("Invalid spec package input.") as Error & {
      code: "INVALID_SPEC_PACKAGE";
      issues: ValidationIssue[];
    };
    error.code = "INVALID_SPEC_PACKAGE";
    error.issues = issues;
    throw error;
  }

  const dir = resolve(
    rootDir,
    "spec-packages",
    input.projectId,
    input.proposalSlug,
    `r${input.revision}`,
  );
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(dir, "tests"), { recursive: true });
  mkdirSync(join(dir, "contracts"), { recursive: true });

  const requirementsById = new Map(input.requirements.map((requirement) => [requirement.id, requirement]));
  const claimsById = new Map(input.claims.map((claim) => [claim.id, claim]));
  const trace = input.acs.map((ac) => {
    const sourceRefs = new Set<string>();
    for (const requirementId of ac.requirementIds) {
      const requirement = requirementsById.get(requirementId);
      if (requirement === undefined) continue;
      for (const claimRef of requirement.claimRefs) {
        const claim = claimsById.get(claimRef);
        if (claim === undefined) continue;
        for (const sourceRef of claim.sourceRefs) sourceRefs.add(sourceRef);
      }
    }
    return {
      ac_id: ac.id,
      requirement_ids: ac.requirementIds,
      source_refs: [...sourceRefs],
      work_items: input.workItems.filter((item) => item.acIds.includes(ac.id)).map((item) => item.id),
      checks: ac.command ? [ac.command] : [],
      stage: ac.stage,
      judge: ac.judge,
    };
  });

  const contents: Record<string, string> = {
    "sources.json": jsonText(input.sources),
    "requirements.json": jsonText(input.requirements),
    "spec.json": jsonText({ goal: input.goal, non_goals: input.nonGoals }),
    "constraints.json": jsonText({ constraints: input.constraints ?? [] }),
    "baseline.json": jsonText({
      requirement_revision: input.revision,
      ac_revision: input.revision,
      note: "baseline pins requirement/ac revision",
    }),
    "acceptance.json": jsonText(input.acs),
    "backlog.json": jsonText(input.workItems),
    "plan.json": jsonText({ work_items: input.workItems }),
    "trace.json": jsonText(trace),
    "review.json": jsonText({ status: "PENDING_INDEPENDENT_REVIEW", reviews: [] }),
    "summary.md": renderSummaryMarkdown(input),
  };
  const fileNames = Object.keys(contents).sort();
  for (const fileName of fileNames) {
    const content = contents[fileName];
    if (content !== undefined) writeFileSync(join(dir, fileName), content, "utf8");
  }

  const files: Record<string, string> = {};
  for (const fileName of fileNames) {
    files[fileName] = sha256(readFileSync(join(dir, fileName)));
  }
  const manifestCore = {
    format_version: "asef.spec-manifest/v1",
    project_id: input.projectId,
    proposal_ref: `${input.proposalSlug}@${input.revision}`,
    revision: input.revision,
    files,
  };
  const packageHash = sha256(canonicalJson(manifestCore));
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(
    manifestPath,
    jsonText({ ...manifestCore, package_hash: packageHash }),
    "utf8",
  );

  return { dir, manifestPath, files: Object.keys(files), packageHash };
}

export function verifyWrittenSpecPackage(dir: string): {
  ok: boolean;
  errors: string[];
  packageHash?: string;
} {
  let manifest: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    if (!isRecord(parsed)) {
      return { ok: false, errors: ["manifest.json must contain a JSON object."] };
    }
    manifest = parsed;
  } catch {
    return { ok: false, errors: ["manifest.json is missing or is not valid JSON."] };
  }

  const errors: string[] = [];
  const recordedPackageHash = manifest.package_hash;
  const packageHash = typeof recordedPackageHash === "string" ? recordedPackageHash : undefined;
  const manifestFiles = manifest.files;
  if (!isRecord(manifestFiles) || Object.keys(manifestFiles).length === 0) {
    errors.push("manifest.files must be a non-empty object.");
  } else {
    const baseDir = resolve(dir);
    for (const fileName of Object.keys(manifestFiles).sort()) {
      const expectedDigest = manifestFiles[fileName];
      if (typeof expectedDigest !== "string") {
        errors.push(`Digest for "${fileName}" must be a string.`);
        continue;
      }
      const filePath = resolve(baseDir, fileName);
      const relativePath = relative(baseDir, filePath);
      if (
        fileName.length === 0 ||
        isAbsolute(fileName) ||
        relativePath === ".." ||
        relativePath.startsWith(`..${sep}`) ||
        isAbsolute(relativePath)
      ) {
        errors.push(`Manifest file path "${fileName}" is not relative to the package.`);
        continue;
      }
      try {
        if (sha256(readFileSync(filePath)) !== expectedDigest) {
          errors.push(`Digest mismatch for "${fileName}".`);
        }
      } catch {
        errors.push(`Manifest file "${fileName}" is missing or unreadable.`);
      }
    }
  }

  if (typeof recordedPackageHash !== "string") {
    errors.push("manifest.package_hash must be a string.");
  } else {
    const manifestCore: Record<string, unknown> = {};
    for (const key of Object.keys(manifest)) {
      if (key !== "package_hash") manifestCore[key] = manifest[key];
    }
    if (sha256(canonicalJson(manifestCore)) !== recordedPackageHash) {
      errors.push("manifest.package_hash does not match the manifest contents.");
    }
  }

  try {
    const trace: unknown = JSON.parse(readFileSync(join(dir, "trace.json"), "utf8"));
    if (!Array.isArray(trace) || trace.length === 0) {
      errors.push("trace.json must contain a non-empty array.");
    }
  } catch {
    errors.push("trace.json is missing or is not valid JSON.");
  }

  return {
    ok: errors.length === 0,
    errors,
    ...(packageHash === undefined ? {} : { packageHash }),
  };
}

export function identifyClarificationGaps(
  facts: Record<string, unknown>,
): ClarificationQuestion[] {
  const questions: ClarificationQuestion[] = [];
  const whoCreates = facts.whoCreates;
  const creatorAnswered =
    typeof whoCreates === "string"
      ? whoCreates.trim().length > 0
      : Array.isArray(whoCreates)
        ? whoCreates.length > 0
        : Boolean(whoCreates);
  if (!creatorAnswered) {
    questions.push({
      id: "Q-CREATOR",
      topic: "actor",
      question: "谁来登记工单？",
      affects: ["scope", "ui", "api"],
    });
  }

  const claimerCount = facts.claimerCount;
  if (claimerCount === undefined || claimerCount === null || claimerCount === "") {
    questions.push({
      id: "Q-CLAIMER-COUNT",
      topic: "concurrency_ownership",
      question: "同一张工单允许几位处理人？",
      affects: ["interface", "data_model", "ac"],
    });
  }

  if (typeof facts.persistAcrossRestart !== "boolean") {
    questions.push({
      id: "Q-PERSIST",
      topic: "persistence",
      question: "重启后需要保留记录吗？",
      affects: ["storage", "ac", "tests"],
    });
  }

  const statusFlow = facts.statusFlow;
  if (!Array.isArray(statusFlow) || statusFlow.length === 0) {
    questions.push({
      id: "Q-STATUS-FLOW",
      topic: "state_machine",
      question: "工单状态怎样变化（例如待处理→处理中→已完成）？",
      affects: ["spec", "ac", "ui"],
    });
  }

  return questions;
}
