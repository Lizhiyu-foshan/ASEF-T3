export interface CandidateRecord {
  artifactId: string;
  sha256: string;
  builtFromMergeSha?: string;
  techChecksPassedAt?: string;
}

export type AcceptanceMode = "RULE" | "HUMAN" | "MIXED" | "HYBRID";
export type AcceptanceDecision = "ACCEPTED" | "REJECTED";

export interface AcceptanceRecord {
  mode: AcceptanceMode;
  signatory: string;
  decision: AcceptanceDecision;
  at: string;
}

export interface DeploymentReadback {
  env: "STAGING";
  artifactId: string;
  sha256: string;
  deployedAt: string;
}

export interface StagingRegistry {
  registerCandidate(
    c: CandidateRecord,
  ): { ok: true } | { ok: false; code: "DUPLICATE_ARTIFACT" | "INVALID_SHA" };
  stage(
    artifactId: string,
    observedSha256: string,
    at: string,
  ):
    | { ok: true; deployment: DeploymentReadback }
    | { ok: false; code: "UNKNOWN_ARTIFACT" | "DEPLOY_DIGEST_MISMATCH" };
  recordAcceptance(
    artifactId: string,
    rec: {
      mode: AcceptanceMode;
      signatory: string;
      decision: AcceptanceDecision;
      at: string;
    },
  ):
    | { ok: true }
    | { ok: false; code: "UNKNOWN_ARTIFACT" | "INVALID_MODE" | "DUPLICATE_ACCEPTANCE" };
  acceptanceState(artifactId: string):
    | {
        ok: true;
        staged: boolean;
        stagedAt?: string;
        sha256?: string;
        acceptances: readonly AcceptanceRecord[];
        accepted: boolean;
        releaseReady: boolean;
      }
    | { ok: false; code: "UNKNOWN_ARTIFACT" };
}

const SHA256_PATTERN = /^sha256:[a-f0-9]{64}$/;
const ACCEPTANCE_MODES: readonly AcceptanceMode[] = ["RULE", "HUMAN", "MIXED", "HYBRID"];

interface Entry {
  candidate: CandidateRecord;
  deployment?: DeploymentReadback;
  acceptances: AcceptanceRecord[];
}

export function createStagingRegistry(): StagingRegistry {
  const entries = new Map<string, Entry>();

  return {
    registerCandidate(c) {
      if (!SHA256_PATTERN.test(c.sha256)) {
        return { ok: false, code: "INVALID_SHA" };
      }
      if (entries.has(c.artifactId)) {
        return { ok: false, code: "DUPLICATE_ARTIFACT" };
      }
      entries.set(c.artifactId, {
        candidate: { ...c },
        acceptances: [],
      });
      return { ok: true };
    },

    stage(artifactId, observedSha256, at) {
      const entry = entries.get(artifactId);
      if (!entry) {
        return { ok: false, code: "UNKNOWN_ARTIFACT" };
      }
      if (observedSha256 !== entry.candidate.sha256) {
        return { ok: false, code: "DEPLOY_DIGEST_MISMATCH" };
      }
      if (!entry.deployment) {
        entry.deployment = {
          env: "STAGING",
          artifactId,
          sha256: entry.candidate.sha256,
          deployedAt: at,
        };
      }
      return { ok: true, deployment: { ...entry.deployment } };
    },

    recordAcceptance(artifactId, rec) {
      const entry = entries.get(artifactId);
      if (!entry) {
        return { ok: false, code: "UNKNOWN_ARTIFACT" };
      }
      if (!ACCEPTANCE_MODES.includes(rec.mode)) {
        return { ok: false, code: "INVALID_MODE" };
      }
      if (entry.acceptances.some((a) => a.mode === rec.mode)) {
        return { ok: false, code: "DUPLICATE_ACCEPTANCE" };
      }
      entry.acceptances.push({
        mode: rec.mode,
        signatory: rec.signatory,
        decision: rec.decision,
        at: rec.at,
      });
      return { ok: true };
    },

    acceptanceState(artifactId) {
      const entry = entries.get(artifactId);
      if (!entry) {
        return { ok: false, code: "UNKNOWN_ARTIFACT" };
      }
      const acceptances = entry.acceptances.map((a) => ({ ...a }));
      const accepted = acceptances.length > 0 && acceptances.every((a) => a.decision === "ACCEPTED");
      const staged = entry.deployment !== undefined;
      return {
        ok: true,
        staged,
        ...(entry.deployment ? { stagedAt: entry.deployment.deployedAt } : {}),
        sha256: entry.candidate.sha256,
        acceptances,
        accepted,
        releaseReady: staged && accepted,
      };
    },
  };
}
