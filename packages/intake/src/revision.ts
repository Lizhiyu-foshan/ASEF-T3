export interface DocClause {
  clauseId: string;
  sectionPath: string;
  status: "APPROVED" | "DRAFT" | "RESCINDED";
  excerpt: string;
  kind: "FUNCTIONAL" | "NON_FUNCTIONAL";
  acceptanceGivenWhenThen?: { given: string; when: string; then: string };
}

export interface RevisionImpact {
  revision: number;
  changedClauses: string[];
  addedClauses: string[];
  removedClauses: string[];
  affectedProposalIds: string[];
  unaffectedProposalIds: string[];
  requiresReapproval: true;
}

export function computeImpact(
  oldClauses: DocClause[],
  newClauses: DocClause[],
  revision: number,
  proposals: Array<{ proposalId: string; clauseRefs: string[] }>,
): RevisionImpact {
  const oldById = new Map(oldClauses.map((clause) => [clause.clauseId, clause]));
  const newById = new Map(newClauses.map((clause) => [clause.clauseId, clause]));

  const changedClauses: string[] = [];
  const addedClauses: string[] = [];
  const removedClauses: string[] = [];

  for (const [clauseId, newClause] of newById) {
    const oldClause = oldById.get(clauseId);
    if (oldClause === undefined) {
      addedClauses.push(clauseId);
    } else if (
      oldClause.excerpt !== newClause.excerpt ||
      oldClause.status !== newClause.status ||
      oldClause.acceptanceGivenWhenThen?.given !== newClause.acceptanceGivenWhenThen?.given ||
      oldClause.acceptanceGivenWhenThen?.when !== newClause.acceptanceGivenWhenThen?.when ||
      oldClause.acceptanceGivenWhenThen?.then !== newClause.acceptanceGivenWhenThen?.then
    ) {
      changedClauses.push(clauseId);
    }
  }

  for (const clauseId of oldById.keys()) {
    if (!newById.has(clauseId)) {
      removedClauses.push(clauseId);
    }
  }

  changedClauses.sort();
  addedClauses.sort();
  removedClauses.sort();

  const changedIds = new Set([...changedClauses, ...addedClauses, ...removedClauses]);
  const affectedProposalIds: string[] = [];
  const unaffectedProposalIds: string[] = [];

  for (const proposal of proposals) {
    if (proposal.clauseRefs.some((ref) => changedIds.has(ref))) {
      affectedProposalIds.push(proposal.proposalId);
    } else {
      unaffectedProposalIds.push(proposal.proposalId);
    }
  }

  return {
    revision,
    changedClauses,
    addedClauses,
    removedClauses,
    affectedProposalIds,
    unaffectedProposalIds,
    requiresReapproval: true,
  };
}

export interface WithdrawalRecord {
  snapshotRef: string;
  withdrawnAt: string;
  withdrawn: true;
}

export function withdrawAccess(
  registry: Array<{ snapshotRef: string; withdrawn: boolean; withdrawnAt?: string }>,
  targetSnapshotRef: string,
  withdrawnAt: string,
): WithdrawalRecord[] {
  if (!registry.some((record) => record.snapshotRef === targetSnapshotRef)) {
    const error = new Error(`Snapshot not found: ${targetSnapshotRef}`);
    (error as Error & { code: string }).code = "SNAPSHOT_NOT_FOUND";
    throw error;
  }

  return registry.map((record) =>
    record.snapshotRef === targetSnapshotRef
      ? { snapshotRef: record.snapshotRef, withdrawnAt, withdrawn: true }
      : { snapshotRef: record.snapshotRef, withdrawnAt: record.withdrawnAt ?? "", withdrawn: record.withdrawn as true },
  );
}

export function isApprovalValid(
  approval: { revision: number },
  currentRevision: number,
): boolean {
  return approval.revision === currentRevision;
}
