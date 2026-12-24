export interface DependencyAsset {
  assetId: string;
  kind: string;
  dependsOn: string[];
}

export interface DependencySource {
  sourceId: string;
  revision: string;
}

export interface DependencyGraph {
  nodes: number;
  edges: number;
}

export type BuildDependencyGraphResult =
  | { ok: true; graph: DependencyGraph }
  | { ok: false; code: "CYCLE_REJECTED" };

export interface InvalidationResult {
  invalidated: string[];
  reverify: string[];
  unaffected: string[];
}

export function buildDependencyGraph(
  assets: DependencyAsset[],
  _sources: DependencySource[],
): BuildDependencyGraphResult {
  const assetsById = new Map(assets.map((asset) => [asset.assetId, asset]));
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const hasCycle = (assetId: string): boolean => {
    if (visiting.has(assetId)) return true;
    if (visited.has(assetId)) return false;

    const asset = assetsById.get(assetId);
    if (asset === undefined) return false;

    visiting.add(assetId);
    for (const dependencyId of asset.dependsOn) {
      if (hasCycle(dependencyId)) return true;
    }
    visiting.delete(assetId);
    visited.add(assetId);
    return false;
  };

  if (assets.some((asset) => hasCycle(asset.assetId))) {
    return { ok: false, code: "CYCLE_REJECTED" };
  }

  return {
    ok: true,
    graph: {
      nodes: assets.length,
      edges: assets.reduce((total, asset) => total + asset.dependsOn.length, 0),
    },
  };
}

export function propagateInvalidation(
  graph: DependencyGraph,
  sources: DependencySource[],
  changedSourceIds: string[],
  assets: DependencyAsset[],
): InvalidationResult {
  if (graph.edges === 0) {
    return {
      invalidated: [],
      reverify: [],
      unaffected: assets.map((asset) => asset.assetId),
    };
  }

  const sourceIds = new Set(sources.map((source) => source.sourceId));
  const pending = changedSourceIds.filter((sourceId) => sourceIds.has(sourceId));
  const dependentsByDependency = new Map<string, string[]>();

  for (const asset of assets) {
    for (const dependencyId of asset.dependsOn) {
      const dependents = dependentsByDependency.get(dependencyId);
      if (dependents === undefined) {
        dependentsByDependency.set(dependencyId, [asset.assetId]);
      } else {
        dependents.push(asset.assetId);
      }
    }
  }

  const invalidatedIds = new Set<string>();
  const visitedIds = new Set<string>();
  for (let index = 0; index < pending.length; index += 1) {
    const dependencyId = pending[index];
    if (dependencyId === undefined || visitedIds.has(dependencyId)) continue;
    visitedIds.add(dependencyId);

    for (const dependentId of dependentsByDependency.get(dependencyId) ?? []) {
      invalidatedIds.add(dependentId);
      pending.push(dependentId);
    }
  }

  const invalidated = assets
    .filter((asset) => invalidatedIds.has(asset.assetId))
    .map((asset) => asset.assetId);
  const reverify = assets
    .filter((asset) => asset.kind === "TEST" && invalidatedIds.has(asset.assetId))
    .map((asset) => asset.assetId);
  const unaffected = assets
    .filter((asset) => !invalidatedIds.has(asset.assetId))
    .map((asset) => asset.assetId);

  return { invalidated, reverify, unaffected };
}
