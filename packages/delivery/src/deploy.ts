export interface DeployCandidate {
  artifactId: string;
  sha256: string;
}

export type RegisterCandidateResult =
  | { ok: true }
  | { ok: false; code: "DUPLICATE_ARTIFACT" | "INVALID_SHA" };

export type StageResult =
  | { ok: true }
  | { ok: false; code: "UNKNOWN_ARTIFACT" | "DEPLOY_DIGEST_MISMATCH" };

export interface DeployRegistry {
  registerCandidate(candidate: DeployCandidate): RegisterCandidateResult;
  stage(artifactId: string, observedSha256: string, at: string): StageResult;
}

export interface DeploymentReadback {
  digest: string;
  env: string;
  artifactId: string;
  deployedAt: string;
}

export interface DeploymentRecord {
  envId: string;
  digest: string;
  deployedAt: string;
}

export interface DeployAdapterOptions {
  registry: DeployRegistry;
  envId: string;
  readback: (artifactId: string) => DeploymentReadback;
}

export type DeployResult =
  | { ok: true; readback: DeploymentReadback }
  | { ok: false; code: "ARTIFACT_DRIFT" | "INVALID_SHA" | "UNKNOWN_ARTIFACT" };

export interface DeployAdapter {
  deploy(input: { artifactId: string; digest: string }): DeployResult;
  deploymentOf(artifactId: string): DeploymentRecord | undefined;
}

export function createDeployAdapter(options: DeployAdapterOptions): DeployAdapter {
  const deployments = new Map<string, DeploymentRecord>();

  return {
    deploy({ artifactId, digest }) {
      const registration = options.registry.registerCandidate({ artifactId, sha256: digest });
      if (!registration.ok && registration.code !== "DUPLICATE_ARTIFACT") {
        return { ok: false, code: registration.code };
      }

      const readback = options.readback(artifactId);
      const staged = options.registry.stage(artifactId, readback.digest, readback.deployedAt);
      if (!staged.ok) {
        return {
          ok: false,
          code: staged.code === "DEPLOY_DIGEST_MISMATCH" ? "ARTIFACT_DRIFT" : staged.code,
        };
      }
      if (readback.digest !== digest) return { ok: false, code: "ARTIFACT_DRIFT" };

      deployments.set(artifactId, {
        envId: options.envId,
        digest,
        deployedAt: readback.deployedAt,
      });
      return { ok: true, readback: { ...readback } };
    },

    deploymentOf(artifactId) {
      const deployment = deployments.get(artifactId);
      return deployment ? { ...deployment } : undefined;
    },
  };
}
