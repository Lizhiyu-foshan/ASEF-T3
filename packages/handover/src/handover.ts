import { createHash } from "node:crypto";

export interface HandoverPackage {
  packageId: string;
  planHash: string;
  fromHarness: string;
  toHarness: string;
  contextSummary: string;
  remainingWork: readonly string[];
  artifacts: readonly { name: string; sha256: string }[];
  unknowns: readonly string[];
  requested: { actions: readonly string[]; dataDomains: readonly string[]; network: boolean };
  digest: string;
}

export interface GrantedCapabilities {
  actions: readonly string[];
  dataDomains: readonly string[];
  network: boolean;
}

export type PackageState = "ABSENT" | "RECEIVED" | "COMMITTED";

export interface ReceiveResult {
  ok: boolean;
  code?: string;
  receiptId?: string;
  duplicate?: boolean;
}

export interface CommitResult {
  ok: boolean;
  code?: string;
  writerEpoch?: number;
}

export interface HandoverLedger {
  receive(
    pkg: HandoverPackage,
    input: {
      receiverHarness: string;
      receiverEpoch: number;
      currentEpoch: number;
      granted: GrantedCapabilities;
    },
  ): ReceiveResult;
  commit(packageId: string, receiverHarness: string, writerEpoch: number): CommitResult;
  hasWriteAuthority(packageId: string): boolean;
  stateOf(packageId: string): PackageState;
}

type HandoverPayload = Omit<HandoverPackage, "digest">;

function codedError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${entries.join(",")}}`;
}

export function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

function computeDigest(pkg: HandoverPayload): string {
  const { digest: _digest, ...rest } = pkg as HandoverPackage;
  return sha256Hex(canonicalJson(rest));
}

export function buildPackage(input: HandoverPayload): HandoverPackage {
  for (const artifact of input.artifacts ?? []) {
    if (!/^sha256:[a-f0-9]{64}$/.test(artifact.sha256)) {
      throw codedError("ARTIFACT_HASH_FORMAT");
    }
  }
  const pkg = { ...input } as HandoverPackage;
  pkg.digest = computeDigest(pkg);
  return pkg;
}

export function verifyDigest(pkg: HandoverPackage): void {
  if (computeDigest(pkg) !== pkg.digest) {
    throw codedError("DIGEST_MISMATCH");
  }
}

interface LedgerEntry {
  state: Exclude<PackageState, "ABSENT">;
  receiptId: string;
  receiverHarness: string;
  writerEpoch?: number;
}

function isSubset(requested: readonly string[], granted: readonly string[]): boolean {
  const allowed = new Set(granted);
  return requested.every((item) => allowed.has(item));
}

export function createHandoverLedger(): HandoverLedger {
  const entries = new Map<string, LedgerEntry>();

  return {
    receive(pkg, input): ReceiveResult {
      if (pkg.toHarness !== input.receiverHarness) {
        return { ok: false, code: "WRONG_RECIPIENT" };
      }
      if (typeof pkg.contextSummary !== "string" || pkg.contextSummary.trim().length === 0) {
        return { ok: false, code: "CONTEXT_MISSING" };
      }
      if (!Array.isArray(pkg.remainingWork) || pkg.remainingWork.length === 0) {
        return { ok: false, code: "REMAINING_WORK_MISSING" };
      }
      if (!Array.isArray(pkg.artifacts) || pkg.artifacts.length === 0) {
        return { ok: false, code: "ARTIFACT_MISSING" };
      }
      if (pkg.unknowns === undefined) {
        return { ok: false, code: "UNKNOWN_FIELD_MISSING" };
      }
      try {
        verifyDigest(pkg);
      } catch {
        return { ok: false, code: "DIGEST_MISMATCH" };
      }
      const { requested, granted } = { requested: pkg.requested, granted: input.granted };
      if (
        !isSubset(requested.actions, granted.actions) ||
        !isSubset(requested.dataDomains, granted.dataDomains) ||
        (requested.network === true && granted.network === false)
      ) {
        return { ok: false, code: "CAPABILITY_REQUEST_DENIED" };
      }
      // Note: stale-epoch check precedes COMMITTED so a stale writer replaying an
      // already-committed package gets EPOCH_MISMATCH (tests/m302.test.ts B.5),
      // while a current-epoch replay gets DUPLICATE_CONSUMED.
      if (input.receiverEpoch < input.currentEpoch) {
        return { ok: false, code: "EPOCH_MISMATCH" };
      }
      const existing = entries.get(pkg.packageId);
      if (existing?.state === "COMMITTED") {
        return { ok: false, code: "DUPLICATE_CONSUMED" };
      }
      const receiptId = `${pkg.packageId}/${input.receiverHarness}`;
      const duplicate = existing?.state === "RECEIVED";
      if (!duplicate) {
        entries.set(pkg.packageId, {
          state: "RECEIVED",
          receiptId,
          receiverHarness: input.receiverHarness,
        });
      }
      return { ok: true, receiptId, duplicate };
    },

    commit(packageId, receiverHarness, writerEpoch): CommitResult {
      const entry = entries.get(packageId);
      if (entry?.state === "COMMITTED") {
        return { ok: false, code: "DUPLICATE_CONSUMED" };
      }
      if (entry?.state !== "RECEIVED") {
        return { ok: false, code: "NOT_RECEIVED" };
      }
      if (receiverHarness !== entry.receiverHarness) {
        return { ok: false, code: "WRONG_RECEIVER" };
      }
      entry.state = "COMMITTED";
      entry.writerEpoch = writerEpoch;
      return { ok: true, writerEpoch };
    },

    hasWriteAuthority(packageId): boolean {
      return entries.get(packageId)?.state === "COMMITTED";
    },

    stateOf(packageId): PackageState {
      return entries.get(packageId)?.state ?? "ABSENT";
    },
  };
}
