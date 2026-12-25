export type EnvProtection = "NONE" | "STAGING" | "PROD";
export type DecisionKind = "H3" | "H4";
export interface WindowSpec { openAt: string; closeAt: string; }

export interface DecisionRecord {
  decisionId: string;
  kind: DecisionKind;
  envId: string;
  digest: string;
  grantedTo: string;
  at: string;
  expiresAt: string;
  revoked: boolean;
  revokedAt?: string;
}

export interface ActiveRelease {
  releaseId: string;
  digest: string;
  state: "ACTIVE" | "UNKNOWN";
}

export type ReleaseRejectCode =
  | "UNREGISTERED_ENV" | "PROTECTION_MISSING" | "UNKNOWN_ARTIFACT" | "ARTIFACT_DRIFT"
  | "WINDOW_CLOSED" | "NO_VALID_DECISION" | "DECISION_EXPIRED" | "DECISION_REVOKED"
  | "ENV_MUTEX_HELD" | "INVALID_INPUT";

export interface HistoryEntry {
  releaseId: string;
  digest: string;
  decisionId: string;
  outcome: "RELEASED" | "COMPLETED" | "FAILED";
  at: string;
}

export interface ProductionGate {
  registerEnvironment(envId: string, protection: EnvProtection, window?: WindowSpec):
    { ok: true } | { ok: false; code: "DUPLICATE_ENV" | "INVALID_INPUT" | "INVALID_WINDOW" };

  bindArtifact(releaseId: string, artifact: { digest: string; mergeSha: string; builtAt: string }):
    { ok: true } | { ok: false; code: "DUPLICATE_RELEASE" | "INVALID_INPUT" };

  grantDecision(d: { decisionId: string; kind: DecisionKind; envId: string; digest: string;
                     grantedTo: string; at: string; expiresAt: string }):
    { ok: true } | { ok: false; code: "DUPLICATE_DECISION" | "UNKNOWN_ENV" | "INVALID_INPUT" };

  revokeDecision(decisionId: string, at: string):
    { ok: true } | { ok: false; code: "UNKNOWN_DECISION" | "INVALID_INPUT" };

  requestRelease(releaseId: string, envId: string, digest: string, at: string):
    | { ok: true; decisionId: string }
    | { ok: false; code: ReleaseRejectCode };

  /** H4 预案恢复专用授权（回滚/补偿；与 H3 正向发布 requestRelease 严格分离，互不冒用） */
  requestRecovery(releaseId: string, envId: string, digest: string, at: string):
    | { ok: true; decisionId: string }
    | { ok: false; code: ReleaseRejectCode };

  markUnknown(envId: string):
    { ok: true; state: "UNKNOWN" } | { ok: false; code: "NO_ACTIVE_RELEASE" | "UNKNOWN_ENV" };

  reconcileRelease(envId: string, probe: { kind: "COMPLETED" } | { kind: "ABSENT" }):
    { ok: true; state: "COMPLETED" | "FAILED" } | { ok: false; code: "NOT_UNKNOWN" | "UNKNOWN_ENV" };

  releaseMutex(envId: string, releaseId: string, at: string):
    { ok: true } | { ok: false; code: "NOT_HOLDER" | "UNKNOWN_ENV" | "INVALID_INPUT" | "RECONCILE_REQUIRED" };

  envState(envId: string):
    | { ok: true; envId: string; protection: EnvProtection; window?: WindowSpec;
        active?: ActiveRelease; history: readonly HistoryEntry[] }
    | { ok: false; code: "UNKNOWN_ENV" };
}

interface ArtifactBinding {
  digest: string;
  mergeSha: string;
  builtAt: string;
}

interface HeldRelease extends ActiveRelease {
  decisionId: string;
  at: string;
}

interface EnvironmentRecord {
  envId: string;
  protection: EnvProtection;
  window?: WindowSpec;
  active?: HeldRelease;
  history: HistoryEntry[];
}

const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const SHA256 = /^sha256:[0-9a-f]{64}$/;

function isValidIsoZ(value: string): boolean {
  if (!ISO_Z.test(value)) return false;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return false;

  const parsed = new Date(timestamp);
  return (
    parsed.getUTCFullYear() === Number(value.slice(0, 4)) &&
    parsed.getUTCMonth() + 1 === Number(value.slice(5, 7)) &&
    parsed.getUTCDate() === Number(value.slice(8, 10)) &&
    parsed.getUTCHours() === Number(value.slice(11, 13)) &&
    parsed.getUTCMinutes() === Number(value.slice(14, 16)) &&
    parsed.getUTCSeconds() === Number(value.slice(17, 19))
  );
}

export function createProductionGate(): ProductionGate {
  const environments = new Map<string, EnvironmentRecord>();
  const artifacts = new Map<string, ArtifactBinding>();
  const decisions = new Map<string, DecisionRecord>();

  function appendHistory(
    env: EnvironmentRecord,
    active: HeldRelease,
    outcome: HistoryEntry["outcome"],
    at: string,
  ): void {
    env.history.push({
      releaseId: active.releaseId,
      digest: active.digest,
      decisionId: active.decisionId,
      outcome,
      at,
    });
  }

  return {
    registerEnvironment(envId, protection, window) {
      if (!envId) return { ok: false, code: "INVALID_INPUT" };
      if (window !== undefined) {
        if (
          !window.openAt ||
          !window.closeAt ||
          !ISO_Z.test(window.openAt) ||
          !ISO_Z.test(window.closeAt) ||
          window.openAt >= window.closeAt
        ) {
          return { ok: false, code: "INVALID_WINDOW" };
        }
      }
      if (environments.has(envId)) return { ok: false, code: "DUPLICATE_ENV" };

      const env: EnvironmentRecord = { envId, protection, history: [] };
      if (window !== undefined) env.window = { ...window };
      environments.set(envId, env);
      return { ok: true };
    },

    bindArtifact(releaseId, artifact) {
      if (!releaseId || !artifact.digest || !artifact.mergeSha || !artifact.builtAt) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (!SHA256.test(artifact.digest)) return { ok: false, code: "INVALID_INPUT" };
      if (artifacts.has(releaseId)) return { ok: false, code: "DUPLICATE_RELEASE" };

      artifacts.set(releaseId, { ...artifact });
      return { ok: true };
    },

    grantDecision(d) {
      if (
        !d.decisionId ||
        !d.kind ||
        !d.envId ||
        !d.digest ||
        !d.grantedTo ||
        !d.at ||
        !d.expiresAt
      ) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (!isValidIsoZ(d.at) || !isValidIsoZ(d.expiresAt)) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (!environments.has(d.envId)) return { ok: false, code: "UNKNOWN_ENV" };
      if (decisions.has(d.decisionId)) return { ok: false, code: "DUPLICATE_DECISION" };
      if (Date.parse(d.expiresAt) <= Date.parse(d.at)) {
        return { ok: false, code: "INVALID_INPUT" };
      }

      decisions.set(d.decisionId, { ...d, revoked: false });
      return { ok: true };
    },

    revokeDecision(decisionId, at) {
      if (!decisionId) return { ok: false, code: "INVALID_INPUT" };
      const decision = decisions.get(decisionId);
      if (decision === undefined) return { ok: false, code: "UNKNOWN_DECISION" };
      if (!decision.revoked) {
        decision.revoked = true;
        decision.revokedAt = at;
      }
      return { ok: true };
    },

    requestRelease(releaseId, envId, digest, at) {
      if (!releaseId || !envId || !digest || !isValidIsoZ(at)) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      const env = environments.get(envId);
      if (env === undefined) return { ok: false, code: "UNREGISTERED_ENV" };
      if (env.protection === "NONE") return { ok: false, code: "PROTECTION_MISSING" };

      const artifact = artifacts.get(releaseId);
      if (artifact === undefined) return { ok: false, code: "UNKNOWN_ARTIFACT" };
      if (artifact.digest !== digest) return { ok: false, code: "ARTIFACT_DRIFT" };
      if (
        env.window !== undefined &&
        (at < env.window.openAt || at > env.window.closeAt)
      ) {
        return { ok: false, code: "WINDOW_CLOSED" };
      }

      const matching = [...decisions.values()].filter(
        (decision) =>
          decision.kind === "H3" && decision.envId === envId && decision.digest === digest,
      );
      if (matching.length === 0) return { ok: false, code: "NO_VALID_DECISION" };

      const requestTime = Date.parse(at);
      const unrevoked = matching.filter((decision) => !decision.revoked);
      const usable = unrevoked.filter(
        (decision) =>
          Date.parse(decision.at) <= requestTime && Date.parse(decision.expiresAt) >= requestTime,
      );
      if (usable.length === 0) {
        const hasStartedDecision = unrevoked.some((decision) => Date.parse(decision.at) <= requestTime);
        return {
          ok: false,
          code:
            unrevoked.length === 0
              ? "DECISION_REVOKED"
              : hasStartedDecision
                ? "DECISION_EXPIRED"
                : "NO_VALID_DECISION",
        };
      }
      const selected = usable.reduce((latest, decision) =>
        Date.parse(decision.expiresAt) > Date.parse(latest.expiresAt) ? decision : latest,
      );

      if (env.active !== undefined) {
        if (env.active.releaseId === releaseId) {
          return { ok: true, decisionId: env.active.decisionId };
        }
        return { ok: false, code: "ENV_MUTEX_HELD" };
      }

      env.active = {
        releaseId,
        digest,
        state: "ACTIVE",
        decisionId: selected.decisionId,
        at,
      };
      return { ok: true, decisionId: selected.decisionId };
    },

    requestRecovery(releaseId, envId, digest, at) {
      if (!releaseId || !envId || !digest || !isValidIsoZ(at)) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      const env = environments.get(envId);
      if (env === undefined) return { ok: false, code: "UNREGISTERED_ENV" };
      if (env.protection === "NONE") return { ok: false, code: "PROTECTION_MISSING" };

      const artifact = artifacts.get(releaseId);
      if (artifact === undefined) return { ok: false, code: "UNKNOWN_ARTIFACT" };
      if (artifact.digest !== digest) return { ok: false, code: "ARTIFACT_DRIFT" };
      if (env.window !== undefined && (at < env.window.openAt || at > env.window.closeAt)) {
        return { ok: false, code: "WINDOW_CLOSED" };
      }

      // 仅接受 H4 预案决定（H3 正向发布授权不得冒用为恢复授权）
      const matching = [...decisions.values()].filter(
        (decision) => decision.kind === "H4" && decision.envId === envId && decision.digest === digest,
      );
      if (matching.length === 0) return { ok: false, code: "NO_VALID_DECISION" };

      const requestTime = Date.parse(at);
      const unrevoked = matching.filter((decision) => !decision.revoked);
      const usable = unrevoked.filter(
        (decision) => Date.parse(decision.at) <= requestTime && Date.parse(decision.expiresAt) >= requestTime,
      );
      if (usable.length === 0) {
        const hasStartedDecision = unrevoked.some((decision) => Date.parse(decision.at) <= requestTime);
        return {
          ok: false,
          code: unrevoked.length === 0 ? "DECISION_REVOKED" : hasStartedDecision ? "DECISION_EXPIRED" : "NO_VALID_DECISION",
        };
      }
      const selected = usable.reduce((latest, decision) =>
        Date.parse(decision.expiresAt) > Date.parse(latest.expiresAt) ? decision : latest,
      );

      if (env.active !== undefined) {
        if (env.active.releaseId === releaseId) return { ok: true, decisionId: env.active.decisionId };
        return { ok: false, code: "ENV_MUTEX_HELD" };
      }

      env.active = { releaseId, digest, state: "ACTIVE", decisionId: selected.decisionId, at };
      return { ok: true, decisionId: selected.decisionId };
    },

    markUnknown(envId) {
      const env = environments.get(envId);
      if (env === undefined) return { ok: false, code: "UNKNOWN_ENV" };
      if (env.active === undefined) return { ok: false, code: "NO_ACTIVE_RELEASE" };
      env.active.state = "UNKNOWN";
      return { ok: true, state: "UNKNOWN" };
    },

    reconcileRelease(envId, probe) {
      const env = environments.get(envId);
      if (env === undefined) return { ok: false, code: "UNKNOWN_ENV" };
      const active = env.active;
      if (active === undefined || active.state !== "UNKNOWN") {
        return { ok: false, code: "NOT_UNKNOWN" };
      }

      if (probe.kind === "COMPLETED") {
        appendHistory(env, active, "COMPLETED", active.at);
        delete env.active;
        return { ok: true, state: "COMPLETED" };
      }
      appendHistory(env, active, "FAILED", active.at);
      delete env.active;
      return { ok: true, state: "FAILED" };
    },

    releaseMutex(envId, releaseId, at) {
      if (!envId || !releaseId || !at) return { ok: false, code: "INVALID_INPUT" };
      const env = environments.get(envId);
      if (env === undefined) return { ok: false, code: "UNKNOWN_ENV" };
      const active = env.active;
      if (active === undefined || active.releaseId !== releaseId) {
        return { ok: false, code: "NOT_HOLDER" };
      }
      if (active.state === "UNKNOWN") {
        return { ok: false, code: "RECONCILE_REQUIRED" };
      }

      appendHistory(env, active, "RELEASED", at);
      delete env.active;
      return { ok: true };
    },

    envState(envId) {
      const env = environments.get(envId);
      if (env === undefined) return { ok: false, code: "UNKNOWN_ENV" };

      const snapshot: {
        ok: true;
        envId: string;
        protection: EnvProtection;
        window?: WindowSpec;
        active?: ActiveRelease;
        history: readonly HistoryEntry[];
      } = {
        ok: true,
        envId: env.envId,
        protection: env.protection,
        active: undefined,
        history: env.history.map((entry) => ({ ...entry })),
      };
      if (env.window !== undefined) snapshot.window = { ...env.window };
      if (env.active !== undefined) {
        snapshot.active = {
          releaseId: env.active.releaseId,
          digest: env.active.digest,
          state: env.active.state,
        };
      }
      return snapshot;
    },
  };
}
