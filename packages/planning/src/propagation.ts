export interface PropagationSource {
  sourceId: string;
  revision: string;
  contentHash?: string;
}

export interface PropagationAsset {
  assetId: string;
  kind: string;
  dependsOn: string[];
  status?: "ACTIVE" | "WITHDRAWN";
}

export interface PropagationInput {
  oldSources: readonly PropagationSource[];
  newSources: readonly PropagationSource[];
  oldContractDigest: string;
  newContractDigest: string;
  assets: readonly PropagationAsset[];
}

export type PropagationErrorCode =
  | "CYCLE_REJECTED"
  | "UNKNOWN_DEPENDENCY_REF"
  | "DUPLICATE_ASSET_ID"
  | "INVALID_INPUT";

export interface AffectedAssetDetail {
  assetId: string;
  reasons: Array<
    "SOURCE_REVISION_CHANGED" | "SOURCE_WITHDRAWN" | "CONTRACT_CHANGED" | "TRANSITIVE_INVALIDATION"
  >;
  viaAssetIds: string[];
  fromSourceIds: string[];
}

export interface PropagationSuccess {
  ok: true;
  changedSourceIds: string[];
  withdrawnSourceIds: string[];
  contractChanged: boolean;
  affected: AffectedAssetDetail[];
  invalidated: string[];
  authorizationRevoked: string[];
  withdrawnExcluded: string[];
  reverify: string[];
  reusable: Array<{ assetId: string; basis: "INPUT_AND_DEPENDENCY_CLOSURE_UNCHANGED" }>;
  unaffected: string[];
}

export type PropagationResult =
  | PropagationSuccess
  | { ok: false; code: PropagationErrorCode; detail?: string };

type AffectedReason = AffectedAssetDetail["reasons"][number];

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortedUnique<T extends string>(values: Iterable<T>): T[] {
  return [...new Set(values)].sort(compareStrings);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function setFor<T>(map: Map<string, Set<T>>, key: string): Set<T> {
  const existing = map.get(key);
  if (existing !== undefined) return existing;
  const created = new Set<T>();
  map.set(key, created);
  return created;
}

export function computeBaselinePropagation(input: PropagationInput): PropagationResult {
  const rawInput: unknown = input;
  if (!isRecord(rawInput)) return { ok: false, code: "INVALID_INPUT" };

  const rawOldSources = rawInput.oldSources;
  const rawNewSources = rawInput.newSources;
  const rawAssets = rawInput.assets;
  const oldContractDigest = rawInput.oldContractDigest;
  const newContractDigest = rawInput.newContractDigest;
  if (
    !Array.isArray(rawOldSources) ||
    !Array.isArray(rawNewSources) ||
    !Array.isArray(rawAssets) ||
    typeof oldContractDigest !== "string" ||
    typeof newContractDigest !== "string"
  ) {
    return { ok: false, code: "INVALID_INPUT" };
  }

  const oldSources: PropagationSource[] = [];
  const newSources: PropagationSource[] = [];
  for (const [sources, rawSources] of [
    [oldSources, rawOldSources],
    [newSources, rawNewSources],
  ] as const) {
    for (const rawSource of rawSources) {
      if (
        !isRecord(rawSource) ||
        !isNonEmptyString(rawSource.sourceId) ||
        !isNonEmptyString(rawSource.revision) ||
        (rawSource.contentHash !== undefined && typeof rawSource.contentHash !== "string")
      ) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      const source: PropagationSource = {
        sourceId: rawSource.sourceId,
        revision: rawSource.revision,
      };
      if (rawSource.contentHash !== undefined) source.contentHash = rawSource.contentHash;
      sources.push(source);
    }
  }

  const assets: PropagationAsset[] = [];
  for (const rawAsset of rawAssets) {
    if (
      !isRecord(rawAsset) ||
      !isNonEmptyString(rawAsset.assetId) ||
      typeof rawAsset.kind !== "string" ||
      !isStringArray(rawAsset.dependsOn) ||
      (rawAsset.status !== undefined &&
        rawAsset.status !== "ACTIVE" &&
        rawAsset.status !== "WITHDRAWN")
    ) {
      return { ok: false, code: "INVALID_INPUT" };
    }
    const asset: PropagationAsset = {
      assetId: rawAsset.assetId,
      kind: rawAsset.kind,
      dependsOn: [...rawAsset.dependsOn],
    };
    if (rawAsset.status !== undefined) asset.status = rawAsset.status;
    assets.push(asset);
  }

  const assetById = new Map<string, PropagationAsset>();
  for (const asset of assets) {
    if (assetById.has(asset.assetId)) return { ok: false, code: "DUPLICATE_ASSET_ID" };
    assetById.set(asset.assetId, asset);
  }

  const knownSourceIds = new Set([
    ...oldSources.map((source) => source.sourceId),
    ...newSources.map((source) => source.sourceId),
  ]);
  const knownReferences = new Set([...knownSourceIds, ...assetById.keys()]);
  for (const asset of assets) {
    if (asset.dependsOn.some((dependencyId) => !knownReferences.has(dependencyId))) {
      return { ok: false, code: "UNKNOWN_DEPENDENCY_REF" };
    }
  }

  const sortedAssets = [...assets].sort((left, right) => compareStrings(left.assetId, right.assetId));
  const upstreamByAsset = new Map<string, string[]>();
  const dependentsByUpstream = new Map<string, Set<string>>();
  for (const asset of sortedAssets) {
    const upstreams = sortedUnique(
      asset.dependsOn.filter((dependencyId) => assetById.has(dependencyId)),
    );
    upstreamByAsset.set(asset.assetId, upstreams);
    for (const upstream of upstreams) {
      setFor(dependentsByUpstream, upstream).add(asset.assetId);
    }
  }

  const pendingCounts = new Map(
    sortedAssets.map((asset) => [asset.assetId, upstreamByAsset.get(asset.assetId)?.length ?? 0]),
  );
  const ready = sortedAssets
    .filter((asset) => pendingCounts.get(asset.assetId) === 0)
    .map((asset) => asset.assetId);
  const topologicalOrder: PropagationAsset[] = [];
  while (ready.length > 0) {
    ready.sort(compareStrings);
    const assetId = ready.shift();
    if (assetId === undefined) break;
    const asset = assetById.get(assetId);
    if (asset === undefined) continue;
    topologicalOrder.push(asset);

    for (const dependentId of dependentsByUpstream.get(assetId) ?? []) {
      const pending = pendingCounts.get(dependentId);
      if (pending === undefined) continue;
      pendingCounts.set(dependentId, pending - 1);
      if (pending === 1) ready.push(dependentId);
    }
  }
  if (topologicalOrder.length !== assets.length) {
    return { ok: false, code: "CYCLE_REJECTED" };
  }

  const oldSourcesById = new Map(oldSources.map((source) => [source.sourceId, source]));
  const newSourcesById = new Map(newSources.map((source) => [source.sourceId, source]));
  const changedSourceIds: string[] = [];
  const withdrawnSourceIds: string[] = [];
  for (const [sourceId, oldSource] of oldSourcesById) {
    const newSource = newSourcesById.get(sourceId);
    if (newSource === undefined) {
      withdrawnSourceIds.push(sourceId);
      continue;
    }
    const contentHashChanged =
      (oldSource.contentHash !== undefined || newSource.contentHash !== undefined) &&
      (oldSource.contentHash ?? "") !== (newSource.contentHash ?? "");
    if (oldSource.revision !== newSource.revision || contentHashChanged) {
      changedSourceIds.push(sourceId);
    }
  }

  const changed = new Set(changedSourceIds);
  const withdrawn = new Set(withdrawnSourceIds);
  const contractChanged = oldContractDigest !== newContractDigest;
  const reasonsByAsset = new Map<string, Set<AffectedReason>>();
  const viaByAsset = new Map<string, Set<string>>();
  const rootSourcesByAsset = new Map<string, Set<string>>();

  for (const asset of sortedAssets) {
    for (const dependencyId of asset.dependsOn) {
      if (changed.has(dependencyId)) {
        setFor(reasonsByAsset, asset.assetId).add("SOURCE_REVISION_CHANGED");
        setFor(rootSourcesByAsset, asset.assetId).add(dependencyId);
      }
      if (withdrawn.has(dependencyId)) {
        setFor(reasonsByAsset, asset.assetId).add("SOURCE_WITHDRAWN");
        setFor(rootSourcesByAsset, asset.assetId).add(dependencyId);
      }
    }
    if (contractChanged && asset.kind === "AUTHORIZATION") {
      setFor(reasonsByAsset, asset.assetId).add("CONTRACT_CHANGED");
    }
  }

  for (const asset of topologicalOrder) {
    const affectedUpstreams = (upstreamByAsset.get(asset.assetId) ?? []).filter((upstream) =>
      reasonsByAsset.has(upstream),
    );
    if (affectedUpstreams.length === 0) continue;

    setFor(reasonsByAsset, asset.assetId).add("TRANSITIVE_INVALIDATION");
    const viaAssetIds = setFor(viaByAsset, asset.assetId);
    const rootSources = setFor(rootSourcesByAsset, asset.assetId);
    for (const upstream of affectedUpstreams) {
      viaAssetIds.add(upstream);
      const upstreamRoots = rootSourcesByAsset.get(upstream);
      if (upstreamRoots === undefined) continue;
      for (const sourceId of upstreamRoots) rootSources.add(sourceId);
    }
  }

  const affected: AffectedAssetDetail[] = [];
  for (const asset of sortedAssets) {
    const reasons = reasonsByAsset.get(asset.assetId);
    if (reasons === undefined) continue;
    affected.push({
      assetId: asset.assetId,
      reasons: sortedUnique(reasons),
      viaAssetIds: sortedUnique(viaByAsset.get(asset.assetId) ?? new Set<string>()),
      fromSourceIds: sortedUnique(rootSourcesByAsset.get(asset.assetId) ?? new Set<string>()),
    });
  }
  const affectedIds = new Set(affected.map((asset) => asset.assetId));
  const invalidated = sortedAssets
    .filter((asset) => affectedIds.has(asset.assetId) && asset.status !== "WITHDRAWN")
    .map((asset) => asset.assetId);
  const authorizationRevoked = sortedAssets
    .filter((asset) => affectedIds.has(asset.assetId) && asset.kind === "AUTHORIZATION")
    .map((asset) => asset.assetId);
  const withdrawnExcluded = sortedAssets
    .filter((asset) => asset.status === "WITHDRAWN")
    .map((asset) => asset.assetId);
  const reverify = sortedAssets
    .filter(
      (asset) =>
        affectedIds.has(asset.assetId) && asset.status !== "WITHDRAWN" && asset.kind === "TEST",
    )
    .map((asset) => asset.assetId);
  const unaffected = sortedAssets
    .filter((asset) => !affectedIds.has(asset.assetId) && asset.status !== "WITHDRAWN")
    .map((asset) => asset.assetId);

  return {
    ok: true,
    changedSourceIds: sortedUnique(changedSourceIds),
    withdrawnSourceIds: sortedUnique(withdrawnSourceIds),
    contractChanged,
    affected,
    invalidated,
    authorizationRevoked,
    withdrawnExcluded,
    reverify,
    reusable: unaffected.map((assetId) => ({
      assetId,
      basis: "INPUT_AND_DEPENDENCY_CLOSURE_UNCHANGED",
    })),
    unaffected,
  };
}
