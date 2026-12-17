import { createHash } from "node:crypto";

export function mergeKey(prId: string, headSha: string): string {
  const canonical = JSON.stringify({ headSha, prId });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export type MergeState = "IDLE" | "MERGED" | "MERGE_UNKNOWN" | "FAILED";
export type MergeOutcome = { kind: "SUCCESS"; mergeSha: string } | { kind: "RESPONSE_LOST" };
export type MergeProbe = { kind: "MERGE_SHA"; mergeSha: string } | { kind: "ABSENT" } | { kind: "PROBE_UNKNOWN" };

export type MergeDispatchResult =
  | { ok: true; state: "MERGED"; mergeSha: string }
  | { ok: true; state: "MERGE_UNKNOWN" }
  | { ok: false; state: MergeState; code: "ALREADY_MERGED" | "UNKNOWN_RECONCILIATION_REQUIRED" | "FAILED_RETRYABLE" };

export type ReconcileResult =
  | { ok: true; state: "MERGED"; mergeSha: string }
  | { ok: true; state: "FAILED" }
  | { ok: false; state: "MERGE_UNKNOWN"; code: "STILL_UNKNOWN" }
  | { ok: false; state: MergeState; code: "NOT_RECONCILABLE" };

export interface MergeController {
  dispatch(key: string, outcome: MergeOutcome): MergeDispatchResult;
  reconcile(key: string, probe: MergeProbe): ReconcileResult;
  stateOf(key: string): MergeState;
  mergeShaOf(key: string): string | undefined;
  recordBuild(key: string, buildId: string, builtMergeSha: string): BuildResult;
  recordRelease(buildId: string): ReleaseResult;
  buildOf(buildId: string): { mergeSha: string; released: boolean } | undefined;
}

export type BuildResult =
  | { ok: true; buildId: string; mergeSha: string }
  | { ok: false; code: "NO_MERGE_NO_BUILD" | "SHA_MISMATCH" | "ALREADY_BUILT" };
export type ReleaseResult =
  | { ok: true; buildId: string }
  | { ok: false; code: "NO_BUILD_NO_RELEASE" | "ALREADY_RELEASED" };

interface MergeRecord {
  state: MergeState;
  mergeSha?: string;
}

interface BuildRecord {
  mergeSha: string;
  released: boolean;
}

export function createMergeController(): MergeController {
  const merges = new Map<string, MergeRecord>();
  const builds = new Map<string, BuildRecord>();

  const stateOf = (key: string): MergeState => merges.get(key)?.state ?? "IDLE";
  const mergeShaOf = (key: string): string | undefined => merges.get(key)?.mergeSha;

  const runMerge = (key: string, outcome: MergeOutcome): MergeDispatchResult => {
    if (outcome.kind === "SUCCESS") {
      merges.set(key, { state: "MERGED", mergeSha: outcome.mergeSha });
      return { ok: true, state: "MERGED", mergeSha: outcome.mergeSha };
    }
    merges.set(key, { state: "MERGE_UNKNOWN" });
    return { ok: true, state: "MERGE_UNKNOWN" };
  };

  return {
    dispatch(key: string, outcome: MergeOutcome): MergeDispatchResult {
      const state = stateOf(key);
      switch (state) {
        case "IDLE":
        case "FAILED":
          return runMerge(key, outcome);
        case "MERGED":
          return { ok: false, state: "MERGED", code: "ALREADY_MERGED" };
        case "MERGE_UNKNOWN":
          return { ok: false, state: "MERGE_UNKNOWN", code: "UNKNOWN_RECONCILIATION_REQUIRED" };
      }
    },

    reconcile(key: string, probe: MergeProbe): ReconcileResult {
      const state = stateOf(key);
      if (state !== "MERGE_UNKNOWN") {
        return { ok: false, state, code: "NOT_RECONCILABLE" };
      }
      switch (probe.kind) {
        case "MERGE_SHA":
          merges.set(key, { state: "MERGED", mergeSha: probe.mergeSha });
          return { ok: true, state: "MERGED", mergeSha: probe.mergeSha };
        case "ABSENT":
          merges.set(key, { state: "FAILED" });
          return { ok: true, state: "FAILED" };
        case "PROBE_UNKNOWN":
          return { ok: false, state: "MERGE_UNKNOWN", code: "STILL_UNKNOWN" };
      }
    },

    stateOf,

    mergeShaOf,

    recordBuild(key: string, buildId: string, builtMergeSha: string): BuildResult {
      if (stateOf(key) !== "MERGED") {
        return { ok: false, code: "NO_MERGE_NO_BUILD" };
      }
      const mergeSha = mergeShaOf(key);
      if (mergeSha === undefined || builtMergeSha !== mergeSha) {
        return { ok: false, code: "SHA_MISMATCH" };
      }
      if (builds.has(buildId)) {
        return { ok: false, code: "ALREADY_BUILT" };
      }
      builds.set(buildId, { mergeSha, released: false });
      return { ok: true, buildId, mergeSha };
    },

    recordRelease(buildId: string): ReleaseResult {
      const build = builds.get(buildId);
      if (!build) {
        return { ok: false, code: "NO_BUILD_NO_RELEASE" };
      }
      if (build.released) {
        return { ok: false, code: "ALREADY_RELEASED" };
      }
      build.released = true;
      return { ok: true, buildId };
    },

    buildOf(buildId: string): { mergeSha: string; released: boolean } | undefined {
      const build = builds.get(buildId);
      return build ? { mergeSha: build.mergeSha, released: build.released } : undefined;
    },
  };
}
