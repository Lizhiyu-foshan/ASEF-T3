export interface BaselineVector {
  sources: Array<{ sourceId: string; revision: string }>;
  ac: Array<{ id: string; digest: string }>;
  codeSha: string;
  rules: Record<string, string>;
  permissions: string[];
  route: string[];
  environment: Record<string, string>;
}

export type ChangeClass = "NONE" | "BUSINESS" | "PLAN_OR_PERMISSION" | "ENV_OR_CHECK_ONLY";

export interface ImpactDiff {
  kind: ChangeClass;
  changedSources: string[];
  removedOrWithdrawnSources: string[];
  changedAcIds: string[];
  codeChanged: boolean;
  permissionsChanged: boolean;
  routeChanged: boolean;
  rulesChanged: string[];
  environmentChanged: string[];
}

export interface GrantToken {
  grantId: string;
  scope: "H1" | "H2" | "WRITE" | "HANDOVER";
}

export interface AssetInputFingerprint {
  assetId: string;
  inputHashes: string[];
  depHashes: string[];
  ruleDigests: string[];
}

function sortedSet(values: string[]): string[] {
  return [...new Set(values)].sort();
}

function sortedSetEq(a: string[], b: string[]): boolean {
  return JSON.stringify(sortedSet(a)) === JSON.stringify(sortedSet(b));
}

function changedRecordKeys(
  prev: Record<string, string>,
  next: Record<string, string>,
): string[] {
  // 并集比较（统筹修正：必须包含 next 中被删除的 key——删掉一条检查规则 lint 同样是规则变更，否则漏检）
  return [...new Set([...Object.keys(prev), ...Object.keys(next)])]
    .filter((key) => prev[key] !== next[key])
    .sort();
}

export function diffBaselines(prev: BaselineVector, next: BaselineVector): ImpactDiff {
  const prevSources = new Map(prev.sources.map((source) => [source.sourceId, source.revision]));
  const nextSources = new Map(next.sources.map((source) => [source.sourceId, source.revision]));
  const changedSources = [...nextSources]
    .filter(([sourceId, revision]) => prevSources.get(sourceId) !== revision)
    .map(([sourceId]) => sourceId)
    .sort();
  const removedOrWithdrawnSources = [...prevSources.keys()]
    .filter((sourceId) => !nextSources.has(sourceId))
    .sort();

  const prevAc = new Map(prev.ac.map((ac) => [ac.id, ac.digest]));
  const nextAc = new Map(next.ac.map((ac) => [ac.id, ac.digest]));
  const changedAcIds = [...new Set([...prevAc.keys(), ...nextAc.keys()])]
    .filter((id) => prevAc.get(id) !== nextAc.get(id))
    .sort();

  const codeChanged = prev.codeSha !== next.codeSha;
  const permissionsChanged = !sortedSetEq(prev.permissions, next.permissions);
  const routeChanged = JSON.stringify(prev.route) !== JSON.stringify(next.route);
  const rulesChanged = changedRecordKeys(prev.rules, next.rules);
  const environmentChanged = changedRecordKeys(prev.environment, next.environment);

  let kind: ChangeClass = "NONE";
  if (
    removedOrWithdrawnSources.length > 0 ||
    changedSources.length > 0 ||
    changedAcIds.length > 0 ||
    codeChanged
  ) {
    kind = "BUSINESS";
  } else if (permissionsChanged || routeChanged) {
    kind = "PLAN_OR_PERMISSION";
  } else if (rulesChanged.length > 0 || environmentChanged.length > 0) {
    kind = "ENV_OR_CHECK_ONLY";
  }

  return {
    kind,
    changedSources,
    removedOrWithdrawnSources,
    changedAcIds,
    codeChanged,
    permissionsChanged,
    routeChanged,
    rulesChanged,
    environmentChanged,
  };
}

export function isEvidenceAppendOnly(prevRefs: string[], nextRefs: string[]): boolean {
  const nextRefSet = new Set(nextRefs);
  return prevRefs.every((ref) => nextRefSet.has(ref));
}

export function canReuseUnrelatedAsset(
  prev: AssetInputFingerprint,
  next: AssetInputFingerprint,
): { reusable: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (prev.assetId !== next.assetId) reasons.push("assetId changed");
  if (!sortedSetEq(prev.inputHashes, next.inputHashes)) reasons.push("input changed");
  if (!sortedSetEq(prev.depHashes, next.depHashes)) reasons.push("dep changed");
  if (!sortedSetEq(prev.ruleDigests, next.ruleDigests)) reasons.push("rule changed");
  return { reusable: reasons.length === 0, reasons };
}

export function invalidateGrants(
  grants: GrantToken[],
  diff: ImpactDiff,
): { revokedGrantIds: string[]; stillValidGrantIds: string[] } {
  const revokedGrantIds: string[] = [];
  const stillValidGrantIds: string[] = [];

  for (const grant of grants) {
    const revoked =
      diff.kind === "BUSINESS" ||
      (diff.kind === "PLAN_OR_PERMISSION" && grant.scope !== "H1") ||
      (diff.kind === "ENV_OR_CHECK_ONLY" && grant.scope === "HANDOVER");
    if (revoked) {
      revokedGrantIds.push(grant.grantId);
    } else {
      stillValidGrantIds.push(grant.grantId);
    }
  }

  return { revokedGrantIds, stillValidGrantIds };
}

export function checkWriteAuthorization(input: {
  grant: GrantToken;
  baseSnapshot: BaselineVector;
  current: BaselineVector;
  revokedGrantIds?: string[];
  nowMs?: number;
  expiresAtMs?: number;
  approvedCandidateSha?: string;
  candidateSha?: string;
}): { allowed: boolean; code: string } {
  if ((input.revokedGrantIds ?? []).includes(input.grant.grantId)) {
    return { allowed: false, code: "GRANT_REVOKED" };
  }
  if (
    input.nowMs !== undefined &&
    input.expiresAtMs !== undefined &&
    input.nowMs >= input.expiresAtMs
  ) {
    return { allowed: false, code: "GRANT_EXPIRED" };
  }
  if (
    input.approvedCandidateSha !== undefined &&
    input.approvedCandidateSha.length > 0 &&
    input.candidateSha !== undefined &&
    input.candidateSha.length > 0 &&
    input.approvedCandidateSha !== input.candidateSha
  ) {
    return { allowed: false, code: "CANDIDATE_SHA_DRIFT" };
  }

  const diff = diffBaselines(input.baseSnapshot, input.current);
  if (diff.kind === "BUSINESS") {
    return { allowed: false, code: "BASELINE_BUSINESS_CHANGED" };
  }
  if (diff.kind === "PLAN_OR_PERMISSION" && input.grant.scope !== "H1") {
    return { allowed: false, code: "PERMISSION_OR_PLAN_DRIFT" };
  }
  if (diff.kind === "ENV_OR_CHECK_ONLY" && input.grant.scope === "HANDOVER") {
    return { allowed: false, code: "REVERIFY_REQUIRED" };
  }
  return { allowed: true, code: "OK" };
}
