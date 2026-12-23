import { createHash } from "node:crypto";

export interface BaselineSource {
  source: string;
  instance: string;
  objectId: string;
  revision: string;
  contentHash: string;
}

export interface SnapshotBaselineInput {
  sources: BaselineSource[];
  contractDigest: string;
  checkRules: string[];
  harness: string;
}

export interface BaselineSnapshot extends SnapshotBaselineInput {
  digest: string;
}

export interface BoundAsset {
  assetId: string;
  kind: string;
  boundContractDigest: string;
  boundSourceRevisions: string[];
  status: "ACTIVE" | "WITHDRAWN";
}

export interface InvalidatedAsset {
  assetId: string;
  reason: "SOURCE_REVISION_CHANGED" | "CONTRACT_CHANGED";
  note?: string;
}

export interface ChangeImpactRecord {
  invalidated: InvalidatedAsset[];
  reverify: string[];
  unaffected: string[];
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

function sourceKey(source: BaselineSource): string {
  return JSON.stringify([source.source, source.instance, source.objectId]);
}

export function snapshotBaseline(input: SnapshotBaselineInput): BaselineSnapshot {
  const snapshot = {
    sources: input.sources.map((source) => ({ ...source })),
    contractDigest: input.contractDigest,
    checkRules: [...input.checkRules],
    harness: input.harness,
  };
  const normalized = JSON.stringify(canonicalize(snapshot));
  return {
    ...snapshot,
    digest: `sha256:${createHash("sha256").update(normalized).digest("hex")}`,
  };
}

export function changeImpact(
  oldSnapshot: BaselineSnapshot,
  newSnapshot: BaselineSnapshot,
  assets: BoundAsset[],
): ChangeImpactRecord {
  const newSourcesByKey = new Map(
    newSnapshot.sources.map((source) => [sourceKey(source), source]),
  );
  const changedSourceRevisions = new Set<string>();

  for (const oldSource of oldSnapshot.sources) {
    const newSource = newSourcesByKey.get(sourceKey(oldSource));
    if (
      newSource !== undefined &&
      (oldSource.revision !== newSource.revision ||
        oldSource.contentHash !== newSource.contentHash)
    ) {
      changedSourceRevisions.add(oldSource.revision);
    }
  }

  const contractChanged = oldSnapshot.contractDigest !== newSnapshot.contractDigest;
  const invalidated: InvalidatedAsset[] = [];
  const reverify: string[] = [];
  const unaffected: string[] = [];

  for (const asset of assets) {
    const sourceChanged = asset.boundSourceRevisions.some((revision) =>
      changedSourceRevisions.has(revision),
    );
    const authorizationContractChanged =
      contractChanged &&
      asset.kind === "AUTHORIZATION" &&
      asset.boundContractDigest === oldSnapshot.contractDigest;

    if (!sourceChanged && !authorizationContractChanged) {
      unaffected.push(asset.assetId);
      continue;
    }

    const entry: InvalidatedAsset = {
      assetId: asset.assetId,
      reason: sourceChanged ? "SOURCE_REVISION_CHANGED" : "CONTRACT_CHANGED",
    };
    if (asset.status === "WITHDRAWN") {
      entry.note = "WITHDRAWN asset: must not be reused (不得复用).";
    }
    invalidated.push(entry);

    if (sourceChanged && asset.kind === "TEST" && asset.status === "ACTIVE") {
      reverify.push(asset.assetId);
    }
  }

  return { invalidated, reverify, unaffected };
}
