import { createHash } from "node:crypto";
import canonicalize from "canonicalize";

/** Canonical JSON string per RFC 8785 (JCS). Returns undefined for non-JSON values. */
export function canonicalJson(value: unknown): string {
  const out = canonicalize(value);
  if (typeof out !== "string") throw new TypeError("value is not JSON-serializable");
  return out;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

type Mutable = Record<string, unknown>;

function omit<T extends Mutable>(obj: T, key: string): Mutable {
  const copy: Mutable = { ...obj };
  delete copy[key];
  return copy;
}

/**
 * contract_hash = "sha256:" + hex(sha256(canonicalJson(contract minus contract_hash)))
 * per ASEF requirements 01 section 4.1 (RFC 8785, self-hash excluded).
 */
export function computeContractHash(contract: Mutable): string {
  return "sha256:" + sha256Hex(canonicalJson(omit(contract, "contract_hash")));
}

export function verifyContractHash(contract: Mutable): boolean {
  const claimed = contract["contract_hash"];
  return claimed === computeContractHash(contract);
}

/**
 * event_hash = "sha256:" + hex(sha256(canonicalJson(event minus event_hash)))
 * per ASEF requirements 01 section 4.3.
 */
export function computeEventHash(event: Mutable): string {
  return "sha256:" + sha256Hex(canonicalJson(omit(event, "event_hash")));
}

export function verifyEventHash(event: Mutable): boolean {
  const claimed = event["event_hash"];
  return claimed === computeEventHash(event);
}
